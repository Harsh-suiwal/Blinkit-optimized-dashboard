// Monthly sales history for the Monthly Comparison page and the Brand Overview trend.
// Every order row is filed under the calendar month of its Order Date, per brand, as
// pre-aggregated totals (overall, per city, per product, and each product's cities). Stored in kv `salesMonthly`
// as { slots: [...] }, one slot per (brand, platform, month). An upload replaces only the
// (brand, platform, month) slots it contains; everything else stays. `platform` is
// 'blinkit' today; Zepto / Flipkart Minutes uploads will add their own slots later.
// A slot also keeps units per product, supply city and day (`products[].supply`, `supplyTo`) for the Cities screen.
// Blinkit's month export also carries the 1st of the NEXT month. Those spill-over rows never become a month of
// their own and never replace one (keepableSlots); a month that an older version overwrote with them is ignored
// until it is uploaded again (withoutLeftovers), so no page can show "1-1 Oct".
const kv = require('../store/kv');

const KEY = 'salesMonthly';
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PLATFORM_RE = /^[a-z0-9-]{1,30}$/;
const DEFAULT_PLATFORM = 'blinkit';

const round2 = (n) => Math.round(n * 100) / 100;
const pad2 = (n) => String(n).padStart(2, '0');
const brandKey = (brand) => String(brand || 'Unknown').trim().toLowerCase();
const platformOf = (slot) => slot.platform || DEFAULT_PLATFORM;
const slotKey = (s) => `${brandKey(s.brandName)}|${platformOf(s)}|${s.monthKey}`;

const { parseOrderDate } = require('./orderDate');
const { pickMonth, monthSummary } = require('./salesMonth');
const { previousMonthKey } = require('./salesMonthView');

function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

function daysInMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** True when the uploaded orders don't cover the month from its 1st to its last day. */
function isPartial(monthKey, from, to) {
  return from !== `${monthKey}-01` || to !== `${monthKey}-${pad2(daysInMonth(monthKey))}`;
}

/** How many calendar days a slot's orders span (1st to 18th = 18). */
function spanDays(slot) {
  return Math.round((Date.parse(slot.to) - Date.parse(slot.from)) / 86400000) + 1;
}

const onlyFirstDay = (s) => s.from === `${s.monthKey}-01` && s.to === s.from;

function newTotals() {
  return { revenue: 0, units: 0, orderIds: new Set() };
}

function addTo(t, row) {
  t.revenue += row.revenue;
  t.units += row.quantity;
  t.orderIds.add(row.orderId);
}

/** Adds a row to the totals of its day of the month (Map of day number -> totals). */
function addToDay(days, day, row) {
  if (!days.has(day)) days.set(day, newTotals());
  addTo(days.get(day), row);
}

/** Per-day totals as [[day, revenue, units, orders], ...], 1st first; days without orders are left out. */
function finishDays(days) {
  return Array.from(days, ([day, t]) => [day, round2(t.revenue), t.units, t.orderIds.size]).sort((a, b) => a[0] - b[0]);
}

/** "Vadodara|Gujarat" -> { city, state } */
function placeOf(place) {
  const cut = place.lastIndexOf('|');
  return { city: place.slice(0, cut), state: place.slice(cut + 1) };
}

function finishTotals(t) {
  const orderCount = t.orderIds.size;
  return {
    revenue: round2(t.revenue),
    units: t.units,
    orderCount,
    avgOrderValue: orderCount > 0 ? round2(t.revenue / orderCount) : 0,
  };
}

/**
 * Turns parsed sales rows (parseSalesRows output, brandName already filled in) into one
 * slot per (brand, month). Rows whose Order Date can't be read are counted in skippedRows.
 */
function buildMonthSlots(salesRows, fileName, uploadedAt, platform = DEFAULT_PLATFORM) {
  const groups = new Map();
  let skippedRows = 0;
  for (const row of salesRows) {
    const date = parseOrderDate(row.orderDate);
    if (!date) { skippedRows += 1; continue; }
    const monthKey = `${date.y}-${pad2(date.m)}`;
    const day = `${monthKey}-${pad2(date.d)}`;
    const brandName = row.brandName || 'Unknown';
    const key = `${brandKey(brandName)}|${monthKey}`;
    if (!groups.has(key)) {
      groups.set(key, { brandName, monthKey, from: day, to: day, totals: newTotals(), cities: new Map(), days: new Map(), products: new Map(), productCities: new Map(), productDays: new Map(), productSupply: new Map(), supplyTo: new Map() });
    }
    const g = groups.get(key);
    if (day < g.from) g.from = day;
    if (day > g.to) g.to = day;
    addTo(g.totals, row);
    addToDay(g.days, date.d, row);
    const city = row.customerCity || 'Unknown';
    if (!g.cities.has(city)) g.cities.set(city, newTotals());
    addTo(g.cities.get(city), row);
    if (row.productName) {
      if (!g.products.has(row.productName)) g.products.set(row.productName, newTotals());
      addTo(g.products.get(row.productName), row);
      if (!g.productDays.has(row.productName)) g.productDays.set(row.productName, new Map());
      addToDay(g.productDays.get(row.productName), date.d, row);
      // The same product in each city: orders are the orders that contain the product, as in the product totals.
      // The same product per day in each supply city (where the order was sent from), for the Cities screen.
      if (row.supplyCity) {
        const place = `${row.supplyCity}|${row.supplyState || ''}`;
        if (!g.productSupply.has(row.productName)) g.productSupply.set(row.productName, new Map());
        const byPlace = g.productSupply.get(row.productName);
        if (!byPlace.has(place)) byPlace.set(place, new Map());
        addToDay(byPlace.get(place), date.d, row);
        if (!g.supplyTo.has(place)) g.supplyTo.set(place, new Map());
        const to = g.supplyTo.get(place);
        to.set(city, (to.get(city) || 0) + row.quantity);
      }
      if (!g.productCities.has(row.productName)) g.productCities.set(row.productName, new Map());
      const byCity = g.productCities.get(row.productName);
      if (!byCity.has(city)) byCity.set(city, newTotals());
      addTo(byCity.get(city), row);
    }
  }

  const slots = Array.from(groups.values()).map((g) => {
    const cities = Array.from(g.cities, ([city, t]) => {
      const f = finishTotals(t);
      return { city, revenue: f.revenue, units: f.units, orderCount: f.orderCount };
    }).sort((a, b) => b.revenue - a.revenue);
    const products = Array.from(g.products, ([productName, t]) => {
      const f = finishTotals(t);
      const productCities = Array.from(g.productCities.get(productName) || [], ([city, ct]) => {
        const c = finishTotals(ct);
        return { city, revenue: c.revenue, units: c.units, orderCount: c.orderCount };
      }).sort((a, b) => b.revenue - a.revenue);
      return {
        productName, revenue: f.revenue, units: f.units, orderCount: f.orderCount, cities: productCities,
        days: finishDays(g.productDays.get(productName)),
        ...(g.supplyTo.size ? { supply: Array.from(g.productSupply.get(productName) || [], ([place, days]) => ({ ...placeOf(place), days: finishDays(days) })) } : {}),
      };
    }).sort((a, b) => b.revenue - a.revenue);
    return {
      brandName: g.brandName,
      platform,
      monthKey: g.monthKey,
      from: g.from,
      to: g.to,
      fileName: fileName || '',
      uploadedAt: uploadedAt || '',
      totals: { ...finishTotals(g.totals), cityCount: cities.length, productCount: products.length },
      days: finishDays(g.days),
      cities,
      products,
      // Which customer cities each supply city sent units to. Absent = this report had no Supply City column, or the
      // month was uploaded before it was kept: upload that month's sales report again to fill it in.
      ...(g.supplyTo.size ? { supplyTo: Array.from(g.supplyTo, ([place, to]) => ({ ...placeOf(place), to: Array.from(to).sort((a, b) => b[1] - a[1]) })) } : {}),
    };
  }).sort((a, b) => a.monthKey.localeCompare(b.monthKey) || a.brandName.localeCompare(b.brandName));

  return { slots, skippedRows };
}

/**
 * Which slots of one uploaded file may be stored. The month the file is about (`mainMonth`, or the month with the
 * most rows) always is. The others are left out when they are
 *  - 'next-month': the 1st of the month after another month of the file, which is only Blinkit's spill-over
 *    (judged for the whole file, all brands together), or
 *  - 'fuller-month': shorter than what is already stored for that brand and month.
 * Returns { keep, leftOut: [{ brandName, monthKey, label, from, to, orderCount, reason }] }.
 */
function keepableSlots(slots, salesRows, mainMonth = '') {
  const main = pickMonth(salesRows, mainMonth);
  const inFile = monthSummary(salesRows);
  const stored = new Map(peekSlots().map((s) => [slotKey(s), s]));
  const keep = [];
  const leftOut = [];
  for (const slot of slots) {
    const old = stored.get(slotKey(slot));
    let reason = '';
    if (slot.monthKey !== main) {
      if (onlyFirstDay(inFile.get(slot.monthKey)) && inFile.has(previousMonthKey(slot.monthKey))) reason = 'next-month';
      else if (old && spanDays(old) > spanDays(slot)) reason = 'fuller-month';
    }
    if (!reason) keep.push(slot);
    else {
      leftOut.push({
        brandName: slot.brandName, monthKey: slot.monthKey, label: monthLabel(slot.monthKey),
        from: slot.from, to: slot.to, orderCount: slot.totals.orderCount, reason,
      });
    }
  }
  return { keep, leftOut };
}

/**
 * Stored slots without the leftovers of older versions, which filed the spill-over rows as a month: a slot of only
 * the 1st that came from the very file of the month before. Slots stored now have products with `days`, so they are
 * never taken for one.
 */
function withoutLeftovers(slots) {
  const byKey = new Map(slots.map((s) => [slotKey(s), s]));
  return slots.filter((s) => {
    if (!onlyFirstDay(s) || (s.products || []).some((p) => Array.isArray(p.days))) return true;
    const before = byKey.get(slotKey({ ...s, monthKey: previousMonthKey(s.monthKey) }));
    return !(before && before.fileName && before.fileName === s.fileName);
  });
}

/** READ-ONLY view of the stored slots (never mutate). */
function peekSlots() {
  const store = kv.peek(KEY, null);
  return store && Array.isArray(store.slots) ? withoutLeftovers(store.slots) : [];
}

/** A private copy of the stored slots, for code that changes and saves them. */
function slotsForWrite() {
  const store = kv.get(KEY, null);
  return store && Array.isArray(store.slots) ? withoutLeftovers(store.slots) : [];
}

/** Stores slots; each replaces the stored slot for the same (brand, platform, month). */
async function upsertMonthSlots(newSlots) {
  const slots = slotsForWrite();
  const replaced = new Set(newSlots.map(slotKey));
  const kept = slots.filter((s) => !replaced.has(slotKey(s)));
  await kv.set(KEY, { slots: kept.concat(newSlots) });
}

/** brand '' = every brand; platform '' = every platform. */
function slotsFor(brand, platform = '') {
  return peekSlots().filter((s) =>
    (!brand || brandKey(s.brandName) === brandKey(brand)) && (!platform || platformOf(s) === platform));
}

/** Platforms that have monthly data for a brand ('' = any brand), e.g. ['blinkit']. */
function listMonthlyPlatforms(brand) {
  return Array.from(new Set(slotsFor(brand).map(platformOf))).sort();
}

/** Brand names that have monthly data. */
function listMonthlyBrands() {
  const byKey = new Map();
  peekSlots().forEach((s) => byKey.set(brandKey(s.brandName), s.brandName));
  return Array.from(byKey.values());
}

/**
 * Months available for a brand ('' = all brands combined) on a platform ('' = all platforms
 * combined), oldest first, with headline totals.
 * With all brands, orders are summed per brand (an order with two brands counts once in each),
 * the same rule as the Sales tab.
 */
function listMonths(brand, platform = '') {
  const byMonth = new Map();
  for (const s of slotsFor(brand, platform)) {
    if (!byMonth.has(s.monthKey)) {
      byMonth.set(s.monthKey, { monthKey: s.monthKey, from: s.from, to: s.to, revenue: 0, units: 0, orderCount: 0, brands: [] });
    }
    const m = byMonth.get(s.monthKey);
    if (s.from < m.from) m.from = s.from;
    if (s.to > m.to) m.to = s.to;
    m.revenue += s.totals.revenue;
    m.units += s.totals.units;
    m.orderCount += s.totals.orderCount;
    if (!m.brands.includes(s.brandName)) m.brands.push(s.brandName);
  }
  return Array.from(byMonth.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((m) => ({
      ...m,
      label: monthLabel(m.monthKey),
      partial: isPartial(m.monthKey, m.from, m.to),
      revenue: round2(m.revenue),
      avgOrderValue: m.orderCount > 0 ? round2(m.revenue / m.orderCount) : 0,
    }));
}

/**
 * One month day by day, for the daily sales chart: the total and every product, from the first to the last
 * uploaded day. Days are [day, revenue, units, orders]; a day without orders is 0. `missing` lists the brands whose
 * month was uploaded before daily totals were kept (upload that month's report again to fill them in); there are
 * no days then. `brands` says which days each brand covers.
 */
function monthDays(brand, monthKey, platform = '') {
  const info = listMonths(brand, platform).find((m) => m.monthKey === monthKey);
  if (!info) return null;
  const slots = slotsFor(brand, platform).filter((s) => s.monthKey === monthKey);
  const missing = slots.filter((s) => !s.products.every((p) => Array.isArray(p.days))).map((s) => s.brandName);
  const first = Number(info.from.slice(8, 10));
  const last = Number(info.to.slice(8, 10));
  const series = (lists) => {
    const byDay = new Map();
    for (const [day, revenue, units, orderCount] of lists.flat()) {
      if (!byDay.has(day)) byDay.set(day, { revenue: 0, units: 0, orderCount: 0 });
      addMetrics(byDay.get(day), { revenue, units, orderCount });
    }
    return Array.from({ length: last - first + 1 }, (_, i) => {
      const m = byDay.get(first + i);
      return m ? [first + i, round2(m.revenue), m.units, m.orderCount] : [first + i, 0, 0, 0];
    });
  };
  const ready = missing.length === 0;
  return {
    monthKey, label: info.label, from: info.from, to: info.to, partial: info.partial, daysInMonth: daysInMonth(monthKey), missing,
    brands: slots.map((s) => ({ brandName: s.brandName, from: s.from, to: s.to })),
    days: ready ? series(slots.map((s) => s.days)) : [],
    products: ready
      ? slots.flatMap((s) => s.products.map((p) => ({ productName: p.productName, brandName: s.brandName, days: series([p.days]) })))
      : [],
  };
}

function addMetrics(target, src) {
  target.revenue += src.revenue;
  target.units += src.units;
  target.orderCount += src.orderCount;
}

function finishMetrics(m) {
  return {
    revenue: round2(m.revenue),
    units: m.units,
    orderCount: m.orderCount,
    avgOrderValue: m.orderCount > 0 ? round2(m.revenue / m.orderCount) : 0,
  };
}

/**
 * Side-by-side figures for the requested months (sorted oldest first; unknown months are
 * dropped). Cities and products carry one entry per month in `byMonth` (missing = no sales).
 */
function compareMonths(brand, monthKeys, platform = '') {
  const wanted = Array.from(new Set(monthKeys.filter((k) => MONTH_KEY_RE.test(k)))).sort();
  const available = new Map(listMonths(brand, platform).map((m) => [m.monthKey, m]));
  const months = wanted.filter((k) => available.has(k));
  const monthSet = new Set(months);
  const zero = () => ({ revenue: 0, units: 0, orderCount: 0 });

  const totals = new Map(months.map((k) => [k, zero()]));
  const cities = new Map();
  const products = new Map();
  for (const s of slotsFor(brand, platform)) {
    if (!monthSet.has(s.monthKey)) continue;
    addMetrics(totals.get(s.monthKey), s.totals);
    for (const c of s.cities) {
      if (!cities.has(c.city)) cities.set(c.city, { city: c.city, byMonth: {} });
      const entry = cities.get(c.city);
      entry.byMonth[s.monthKey] = entry.byMonth[s.monthKey] || zero();
      addMetrics(entry.byMonth[s.monthKey], c);
    }
    for (const p of s.products) {
      const key = `${p.productName}::${brandKey(s.brandName)}`;
      if (!products.has(key)) products.set(key, { productName: p.productName, brandName: s.brandName, byMonth: {} });
      const entry = products.get(key);
      entry.byMonth[s.monthKey] = entry.byMonth[s.monthKey] || zero();
      addMetrics(entry.byMonth[s.monthKey], p);
    }
  }

  const finishRow = (row) => ({
    ...row,
    byMonth: Object.fromEntries(Object.entries(row.byMonth).map(([k, v]) => [k, finishMetrics(v)])),
  });
  return {
    months: months.map((k) => {
      const m = available.get(k);
      return { monthKey: k, label: m.label, from: m.from, to: m.to, partial: m.partial, ...finishMetrics(totals.get(k)) };
    }),
    cities: Array.from(cities.values()).map(finishRow),
    products: Array.from(products.values()).map(finishRow),
  };
}

/** Removes one brand's month on one platform. Returns the removed slot (for undo) or null. */
async function removeMonth(brand, monthKey, platform = DEFAULT_PLATFORM) {
  const slots = slotsForWrite();
  const index = slots.findIndex((s) =>
    brandKey(s.brandName) === brandKey(brand) && s.monthKey === monthKey && platformOf(s) === platform);
  if (index === -1) return null;
  const [removed] = slots.splice(index, 1);
  await kv.set(KEY, { slots });
  return removed;
}

/** Removes every stored month of one brand, on every platform. Returns how many months were removed. */
async function removeBrandMonths(brand) {
  const store = kv.get(KEY, null) || { slots: [] };
  const slots = Array.isArray(store.slots) ? store.slots : [];
  const kept = slots.filter((s) => brandKey(s.brandName) !== brandKey(brand));
  const removed = slots.length - kept.length;
  if (removed) await kv.set(KEY, { slots: kept });
  return removed;
}

/** Checks a slot sent back by the client for undo. Returns the cleaned slot or null. */
function validSlot(slot) {
  if (!slot || typeof slot !== 'object') return null;
  if (typeof slot.brandName !== 'string' || !slot.brandName.trim()) return null;
  if (typeof slot.monthKey !== 'string' || !MONTH_KEY_RE.test(slot.monthKey)) return null;
  if (!slot.totals || typeof slot.totals !== 'object') return null;
  if (!Array.isArray(slot.cities) || !Array.isArray(slot.products)) return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const metrics = (r) => ({ revenue: num(r.revenue), units: num(r.units), orderCount: num(r.orderCount) });
  // Older months have no daily totals: keep them absent (never invent data), keep them when present.
  const days = (r) => (Array.isArray(r.days)
    ? { days: r.days.filter((d) => Array.isArray(d) && d[0] >= 1 && d[0] <= 31).map((d) => [num(d[0]), num(d[1]), num(d[2]), num(d[3])]) }
    : {});
  // The same for the supply cities of the Cities screen.
  const place = (r) => ({ city: String(r.city), state: String(r.state || '') });
  const places = (list) => list.filter((r) => r && typeof r.city === 'string');
  return {
    brandName: slot.brandName.trim(),
    platform: typeof slot.platform === 'string' && PLATFORM_RE.test(slot.platform) ? slot.platform : DEFAULT_PLATFORM,
    monthKey: slot.monthKey,
    from: String(slot.from || `${slot.monthKey}-01`),
    to: String(slot.to || `${slot.monthKey}-01`),
    fileName: String(slot.fileName || ''),
    uploadedAt: String(slot.uploadedAt || ''),
    totals: {
      ...metrics(slot.totals),
      avgOrderValue: num(slot.totals.avgOrderValue),
      cityCount: num(slot.totals.cityCount),
      productCount: num(slot.totals.productCount),
    },
    ...days(slot),
    cities: slot.cities.filter((c) => c && typeof c.city === 'string').map((c) => ({ city: c.city, ...metrics(c) })),
    products: slot.products.filter((p) => p && typeof p.productName === 'string').map((p) => ({
      productName: p.productName,
      ...metrics(p),
      // Older months have no cities: keep them absent (never invent data), keep them when present.
      ...(Array.isArray(p.cities)
        ? { cities: p.cities.filter((c) => c && typeof c.city === 'string').map((c) => ({ city: c.city, ...metrics(c) })) }
        : {}),
      ...days(p),
      ...(Array.isArray(p.supply) ? { supply: places(p.supply).map((r) => ({ ...place(r), days: days(r).days || [] })) } : {}),
    })),
    ...(Array.isArray(slot.supplyTo)
      ? { supplyTo: places(slot.supplyTo).map((r) => ({ ...place(r), to: (Array.isArray(r.to) ? r.to : []).filter((t) => Array.isArray(t)).map((t) => [String(t[0]), num(t[1])]) })) }
      : {}),
  };
}

/** Puts an undone slot back (replacing any slot for the same brand, platform and month). */
async function restoreMonth(slot) {
  const clean = validSlot(slot);
  if (!clean) return false;
  await upsertMonthSlots([clean]);
  return true;
}

/** First and last readable order date in these rows, as { from, to } (YYYY-MM-DD), or {} if none. */
function orderDateRange(salesRows) {
  let from = null;
  let to = null;
  for (const row of salesRows) {
    const date = parseOrderDate(row.orderDate);
    if (!date) continue;
    const day = `${date.y}-${pad2(date.m)}-${pad2(date.d)}`;
    if (!from || day < from) from = day;
    if (!to || day > to) to = day;
  }
  return from ? { from, to } : {};
}

module.exports = {
  parseOrderDate,
  orderDateRange,
  isPartial,
  monthLabel,
  buildMonthSlots,
  keepableSlots,
  upsertMonthSlots,
  listMonthlyBrands,
  listMonthlyPlatforms,
  listMonths,
  slotsFor,
  monthDays,
  compareMonths,
  removeMonth,
  removeBrandMonths,
  restoreMonth,
  MONTH_KEY_RE,
  PLATFORM_RE,
};