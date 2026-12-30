// Data for the Cities screen, and the units sold shown on the Stock tab (pure: the server passes everything in).
//
// Units sold come from the SALES report: true sales per product, supply city and day. Stock in hand and on the way come
// from the stock report. Supply cities and warehouses are filed under 11 feeder cities (parser/feederCity.js).
// The advice itself (healthy stock, order or not) is worked out in the browser, client/src/app/core/city-plan.ts, so the
// look-ahead slider and the settings answer at once.
const { FEEDERS, feederOfWarehouse, feederOfSupply } = require('./feederCity');
const { previousMonthKey } = require('./salesMonthView');
const { productKey } = require('./parseBrandCosts');
const { resolveCost, resolveSettings, apportion } = require('./profitView');

const DAY_MS = 86400000;
const WINDOW_DAYS = 30;
const MIN_SALES_DAYS = 7;  // fewer days than this say too little: the stock report's own 7 / 15 / 30 day figures are used
const GAP_DAYS = 7;        // a brand can have some days without orders; a longer hole means a report is missing

const round2 = (n) => Math.round(n * 100) / 100;
const dayNo = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const pad2 = (n) => String(n).padStart(2, '0');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * The newest days that have sales per supply city, up to `want` days, without a hole between the months.
 * Returns { slots, end, from, days } (day numbers; days 0 = nothing) and `missing`, every month needed for `want` days
 * that was uploaded before supply cities were kept, newest first.
 */
function salesWindow(slots, want) {
  const newest = slots.slice().sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  const out = { slots: [], end: null, from: null, days: 0, missing: [] };
  let last = null;
  let end = null;
  for (const slot of newest) {
    if (last && slot.monthKey !== previousMonthKey(last.monthKey)) break;
    if (last && dayNo(last.from) - dayNo(slot.to) - 1 > GAP_DAYS) break;
    if (!last) end = dayNo(slot.to);
    last = slot;
    // The first order of a month can be some days after its 1st; those days count as days without sales.
    const from = Number(slot.from.slice(8, 10)) <= GAP_DAYS ? dayNo(`${slot.monthKey}-01`) : dayNo(slot.from);
    if (!Array.isArray(slot.supplyTo)) out.missing.push(slot.monthKey);
    else if (!out.missing.length) {
      out.slots.push(slot);
      out.end = end;
      out.from = from;
    }
    if (end - from + 1 >= want) break;
  }
  if (out.end === null) return out;
  out.days = Math.min(want, out.end - out.from + 1);
  out.from = out.end - out.days + 1;
  return out;
}

/**
 * Units and rupees per product, feeder city and day of a sales window.
 * Returns { products: Map(key -> { name, feeders: Map(feeder -> { days: [], revenue }) }), unknown: Map(place -> units) }.
 */
function soldPerFeeder(window) {
  const products = new Map();
  const unknown = new Map();
  for (const slot of window.slots) {
    for (const p of slot.products || []) {
      for (const place of p.supply || []) {
        const feeder = feederOfSupply(place.city, place.state);
        for (const [day, revenue, units] of place.days) {
          const i = dayNo(`${slot.monthKey}-${pad2(day)}`) - window.from;
          if (i < 0 || i >= window.days) continue;
          if (!feeder) { unknown.set(place.city, (unknown.get(place.city) || 0) + units); continue; }
          const key = productKey(p.productName);
          if (!products.has(key)) products.set(key, { name: p.productName, feeders: new Map() });
          const { feeders } = products.get(key);
          if (!feeders.has(feeder)) feeders.set(feeder, { days: new Array(window.days).fill(0), revenue: 0 });
          const cell = feeders.get(feeder);
          cell.days[i] += units;
          cell.revenue += revenue;
        }
      }
    }
  }
  return { products, unknown };
}

const sumLast = (days, n) => days.slice(-n).reduce((a, b) => a + b, 0);

/** Customer cities each feeder's stock was sent to in these months, biggest first: { feeder: [[city, percent], ...] }. */
function customersPerFeeder(slots) {
  const byFeeder = new Map();
  for (const slot of slots) {
    for (const place of slot.supplyTo || []) {
      const feeder = feederOfSupply(place.city, place.state);
      if (!feeder) continue;
      if (!byFeeder.has(feeder)) byFeeder.set(feeder, new Map());
      const to = byFeeder.get(feeder);
      for (const [city, units] of place.to) {
        const name = String(city).split(' (')[0].trim();
        to.set(name, (to.get(name) || 0) + units);
      }
    }
  }
  return Object.fromEntries(Array.from(byFeeder, ([feeder, to]) => {
    const total = Array.from(to.values()).reduce((a, b) => a + b, 0) || 1;
    return [feeder, Array.from(to).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([c, u]) => [c, Math.round((u / total) * 100)])];
  }));
}

/**
 * Everything the Cities screen needs for one brand.
 * slots: slotsFor(brand, platform) · stockRows: the brand's stock rows · stockUpload: { date, fileName } or null
 * costs: getBrandCosts(brand) · withProfit: this account may see profit.
 */
function buildCityData({ slots = [], stockRows = [], stockUpload = null, costs = null, withProfit = false }) {
  const window = salesWindow(slots, WINDOW_DAYS);
  const fromSales = window.days >= MIN_SALES_DAYS;
  const sold = fromSales ? soldPerFeeder(window) : { products: new Map(), unknown: new Map() };
  const unknownWarehouses = new Set();
  const products = new Map();
  const productOf = (name) => {
    const key = productKey(name);
    if (!products.has(key)) products.set(key, { id: key, name, cells: {} });
    return products.get(key);
  };
  const cellOf = (product, feeder) => {
    if (!product.cells[feeder]) product.cells[feeder] = { stock: 0, incoming: 0, sold: [0, 0, 0], days: null, revenue: null, profit: null };
    return product.cells[feeder];
  };

  for (const row of stockRows) {
    const feeder = feederOfWarehouse(row.warehouseName);
    if (!feeder) { unknownWarehouses.add(row.warehouseName); continue; }
    const cell = cellOf(productOf(row.productName), feeder);
    cell.stock += num(row.totalStockAvailable);
    cell.incoming += num(row.incomingInventory);
    if (!fromSales) {
      const own = row.reportSold || row; // reportSold: the stock report's own figures, see fillUnitsSold
      cell.sold = [cell.sold[0] + num(own.unitsSold7), cell.sold[1] + num(own.unitsSold15), cell.sold[2] + num(own.unitsSold30)];
    }
  }
  for (const p of sold.products.values()) {
    const product = productOf(p.name);
    for (const [feeder, s] of p.feeders) {
      const cell = cellOf(product, feeder);
      cell.days = s.days;
      cell.sold = [sumLast(s.days, 7), sumLast(s.days, 15), sumLast(s.days, WINDOW_DAYS)];
      cell.revenue = round2(s.revenue);
    }
  }

  // Selling price: what buyers really paid per unit in these months; else the price on the cost sheet.
  const paid = new Map();
  for (const slot of (window.slots.length ? window.slots : slots.slice(-3))) {
    for (const p of slot.products || []) {
      const t = paid.get(productKey(p.productName)) || { revenue: 0, units: 0 };
      t.revenue += num(p.revenue);
      t.units += num(p.units);
      paid.set(productKey(p.productName), t);
    }
  }
  const settings = resolveSettings(costs && costs.manual && costs.manual.settings);
  const sheet = new Map(((costs && costs.products) || []).map((p) => [productKey(p.productName), p]));
  const typed = (costs && costs.manual && costs.manual.products) || {};

  const list = [];
  for (const product of products.values()) {
    for (const [feeder, c] of Object.entries(product.cells)) {
      if (!c.stock && !c.incoming && !c.sold[2]) delete product.cells[feeder];
      else if (fromSales && !c.days) c.days = new Array(window.days).fill(0);
    }
    if (!Object.keys(product.cells).length) continue;
    const cost = resolveCost(sheet.get(product.id), typed[product.id], settings);
    const t = paid.get(product.id);
    const price = t && t.units > 0 && t.revenue > 0 ? round2(t.revenue / t.units) : cost.sellingPrice || null;
    for (const c of Object.values(product.cells)) {
      if (c.revenue === null && price !== null) c.revenue = round2(c.sold[2] * price);
      if (withProfit && cost.hasCogs && c.revenue !== null) {
        const net = c.revenue / (1 + cost.taxPct / 100);
        c.profit = round2(net - (c.revenue * cost.commissionPct) / 100 - c.sold[2] * (cost.cogs + cost.inward + cost.fulfilment + cost.storage));
      }
    }
    list.push({ ...product, price });
  }

  return {
    feeders: FEEDERS,
    soldFrom: fromSales ? 'sales' : 'stock',
    from: fromSales ? isoOf(window.from) : null,
    to: fromSales ? isoOf(window.end) : null,
    days: fromSales ? window.days : WINDOW_DAYS,
    missingMonths: window.days < WINDOW_DAYS ? window.missing : [],
    hasSales: slots.length > 0,
    stock: stockRows.length ? { date: (stockUpload && stockUpload.date) || null } : null,
    unknown: { warehouses: Array.from(unknownWarehouses).sort(), supplyCities: Array.from(sold.unknown.keys()).sort() },
    customers: customersPerFeeder(window.slots),
    products: list,
  };
}

const SOLD_COLUMNS = [[7, 'unitsSold7'], [15, 'unitsSold15'], [30, 'unitsSold30'], [45, 'unitsSold45'], [60, 'unitsSold60']];

/**
 * Fills the "units sold" columns of one brand's stock rows from its sales reports (changes the rows). The stock report's
 * own figures stay in row.reportSold, and restoreReportSold() puts them back before anything is saved.
 * The sales report knows the supply city, not the warehouse: where one feeder city has several warehouses (Delhi NCR),
 * its units are shared between them the way the stock report shares them.
 * Needs 30 days of sales; 45 and 60 days are filled when that many days are there. Returns { from, to } or null.
 */
function fillUnitsSold(rows, slots) {
  const window = salesWindow(slots, 60);
  if (window.days < WINDOW_DAYS) return null;
  const { products } = soldPerFeeder(window);
  const groups = new Map();
  for (const row of rows) {
    const feeder = feederOfWarehouse(row.warehouseName);
    if (!feeder) continue; // an unknown warehouse keeps the stock report's figures
    const key = `${productKey(row.productName)}|${feeder}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const [key, group] of groups) {
    const [product, feeder] = key.split('|');
    const cell = products.has(product) ? products.get(product).feeders.get(feeder) : null;
    const own = group.map((r) => Object.fromEntries(SOLD_COLUMNS.map(([, col]) => [col, r[col] === undefined ? null : r[col]])));
    group.forEach((r, i) => { r.reportSold = own[i]; });
    const shareBy = [(o) => num(o.unitsSold30), (_, i) => num(group[i].totalStockAvailable), () => 1];
    for (const [days, col] of SOLD_COLUMNS) {
      if (window.days < days) {
        // Not enough days of sales: keep the figure worked out from older stock uploads, unless it is below the 30 days.
        group.forEach((r) => { if (r[col] !== null && num(r[col]) < r.unitsSold30) r[col] = null; });
        continue;
      }
      const total = Math.round(cell ? sumLast(cell.days, days) : 0);
      const pick = [(o) => num(o[col]), ...shareBy].map((f) => own.map(f)).find((w) => w.some((v) => v > 0));
      const all = pick.reduce((a, b) => a + b, 0);
      apportion(pick.map((w) => (total * w) / all), total).forEach((units, i) => { group[i][col] = units; });
    }
  }
  return { from: isoOf(window.from + window.days - WINDOW_DAYS), to: isoOf(window.end) };
}

/** Rows with the stock report's own units sold, for saving: the figures from sales are worked out again on every read. */
function restoreReportSold(rows) {
  return (rows || []).map(({ reportSold, ...row }) => (reportSold ? { ...row, ...reportSold } : row));
}

module.exports = { WINDOW_DAYS, MIN_SALES_DAYS, salesWindow, buildCityData, fillUnitsSold, restoreReportSold };
