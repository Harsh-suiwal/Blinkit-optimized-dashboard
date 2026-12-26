// Offline test for daily sales totals and the "1st of the next month" rule (no database, no .env).
// Usage: node scripts/sales-days-smoke.js
const assert = require('assert');

// An in-memory stand-in for kv, with the functions the monthly store uses.
const kvPath = require.resolve('../store/kv');
const memory = new Map();
const copy = (v) => JSON.parse(JSON.stringify(v));
const kvStub = {
  peek: (k, f = null) => (memory.has(k) ? memory.get(k) : f),
  get: (k, f = null) => (memory.has(k) ? copy(memory.get(k)) : f),
  set: async (k, v) => { memory.set(k, copy(v)); },
};
require.cache[kvPath] = { id: kvPath, filename: kvPath, loaded: true, exports: kvStub };
const { buildMonthSlots, keepableSlots, upsertMonthSlots, listMonths, monthDays, removeMonth, restoreMonth } = require('../parser/salesMonthly');
const { dateCoverage } = require('../parser/campaignStore');

let orderNo = 0;
const row = (orderDate, revenue, quantity = 1, productName = 'Demo Spoon', brandName = 'Demo Brand') =>
  ({ orderDate, revenue, quantity, productName, brandName, customerCity: 'Jaipur', orderId: `O${orderNo += 1}` });
/** One order a day, 100 rupees each, from day 1 to `last`. */
const month = (key, last, brandName) => Array.from({ length: last }, (_, i) => row(`${key}-${String(i + 1).padStart(2, '0')}`, 100, 1, 'Demo Spoon', brandName));
/** What /api/sales-upload and /api/sales-month-upload do with a file's rows. */
async function upload(rows, fileName, mainMonth) {
  const { keep, leftOut } = keepableSlots(buildMonthSlots(rows, fileName, '2026-11-02').slots, rows, mainMonth);
  await upsertMonthSlots(keep);
  return leftOut.map((m) => `${m.monthKey} ${m.reason}`);
}
const ranges = (brand = 'Demo Brand') => listMonths(brand).map((m) => `${m.from}..${m.to} ${m.revenue}`);

(async () => {
  // Blinkit's September export also holds 1 October. Uploaded after October, it must not touch October.
  const october = month('2026-10', 31).concat(row('2026-11-01', 999));
  const september = month('2026-09', 30).concat(row('2026-10-01', 999));
  assert.deepStrictEqual(await upload(october, 'oct.xlsx'), ['2026-11 next-month']);
  assert.deepStrictEqual(await upload(september, 'sep.xlsx'), ['2026-10 next-month']);
  assert.deepStrictEqual(ranges(), ['2026-09-01..2026-09-30 3000', '2026-10-01..2026-10-31 3100']);

  // A real first day of a month (a file about that day only) is kept.
  assert.deepStrictEqual(await upload([row('2026-11-01', 250)], 'nov-1.xlsx'), []);
  assert.strictEqual(ranges()[2], '2026-11-01..2026-11-01 250');

  // A file never replaces a fuller month it is not about; a file about that month always does.
  assert.deepStrictEqual(await upload(month('2026-11', 12), 'nov-12.xlsx'), []);
  assert.deepStrictEqual(await upload(month('2026-10', 31).concat(month('2026-11', 3)), 'oct-nov.xlsx'), ['2026-11 fuller-month']);
  assert.strictEqual(ranges()[2], '2026-11-01..2026-11-12 1200');
  assert.deepStrictEqual(await upload(month('2026-11', 5), 'nov-5.xlsx'), []);
  assert.strictEqual(ranges()[2], '2026-11-01..2026-11-05 500');

  // Daily totals: every day of the uploaded range, and they add up to the month (all products and per product).
  await upload([row('2026-08-01', 100, 2), row('2026-08-01', 50, 1, 'Demo Fork'), row('2026-08-04', 70)], 'aug.xlsx');
  const august = monthDays('Demo Brand', '2026-08');
  assert.deepStrictEqual(august.days, [[1, 150, 3, 2], [2, 0, 0, 0], [3, 0, 0, 0], [4, 70, 1, 1]]);
  assert.deepStrictEqual(august.products.find((p) => p.productName === 'Demo Fork').days[0], [1, 50, 1, 1]);
  assert.deepStrictEqual({ from: august.from, to: august.to, partial: august.partial, missing: august.missing },
    { from: '2026-08-01', to: '2026-08-04', partial: true, missing: [] });
  assert.strictEqual(monthDays('Demo Brand', '2026-01'), null);

  // All brands together: the days of every brand are added up.
  await upload(month('2026-08', 6, 'Other Brand'), 'aug-other.xlsx');
  assert.deepStrictEqual(monthDays('', '2026-08').days.map((d) => d[1]), [250, 100, 100, 170, 100, 100]);

  // Deleting a month and undoing it keeps its daily totals.
  const removed = await removeMonth('Demo Brand', '2026-08');
  assert.strictEqual(monthDays('Demo Brand', '2026-08'), null);
  await restoreMonth(copy(removed));
  assert.deepStrictEqual(monthDays('Demo Brand', '2026-08').days, august.days);

  // Data saved by older versions: no daily totals, and an October that September's file cut down to "1-1 Oct".
  const old = (rows, fileName) => buildMonthSlots(rows, fileName, '2026-11-02').slots.map(({ days, ...slot }) => ({
    ...slot, products: slot.products.map(({ days: productDays, ...p }) => p),
  }));
  memory.set('salesMonthly', { slots: old(september, 'sep.xlsx') });
  assert.deepStrictEqual(ranges(), ['2026-09-01..2026-09-30 3000'], 'the broken month is not shown');
  const before = monthDays('Demo Brand', '2026-09');
  assert.deepStrictEqual([before.missing, before.days], [['Demo Brand'], []], 'no daily totals are made up');
  await upload(october, 'oct.xlsx');
  assert.deepStrictEqual(ranges(), ['2026-09-01..2026-09-30 3000', '2026-10-01..2026-10-31 3100'], 'uploading October again brings it back');

  // Which days an ads report covers, with the days it has no rows for.
  assert.strictEqual(dateCoverage([]), null);
  assert.deepStrictEqual(dateCoverage([{ date: '2026-09-04' }, { date: '2026-09-01' }, { date: '2026-09-02' }]),
    { from: '2026-09-01', to: '2026-09-04', missingDays: ['2026-09-03'] });

  console.log('sales days smoke test passed');
})().catch((error) => { console.error(error); process.exit(1); });
