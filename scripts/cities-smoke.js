// Offline test for the Cities screen and the units sold from sales (no database, no .env).
// Usage: node scripts/cities-smoke.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// An in-memory stand-in for kv.
const kvPath = require.resolve('../store/kv');
const memory = new Map();
const copy = (v) => JSON.parse(JSON.stringify(v));
require.cache[kvPath] = { id: kvPath, filename: kvPath, loaded: true, exports: {
  peek: (k, f = null) => (memory.has(k) ? memory.get(k) : f),
  get: (k, f = null) => (memory.has(k) ? copy(memory.get(k)) : f),
  set: async (k, v) => { memory.set(k, copy(v)); },
} };
const { FEEDERS, feederOfWarehouse, feederOfSupply } = require('../parser/feederCity');
const { salesWindow, buildCityData, fillUnitsSold, restoreReportSold } = require('../parser/cityPlan');
const { buildMonthSlots, upsertMonthSlots, slotsFor, removeMonth, restoreMonth } = require('../parser/salesMonthly');
const { getRolePermissions } = require('../config/permissions');
const rules = require('../store/cityRules');

let orderNo = 0;
const pad = (n) => String(n).padStart(2, '0');
const order = (orderDate, supplyCity, supplyState, quantity = 1, productName = 'Demo Spoon') => ({
  orderDate, revenue: 100 * quantity, quantity, productName, brandName: 'Demo Brand', customerCity: 'Agra', orderId: `O${orderNo += 1}`, supplyCity, supplyState,
});
const daily = (key, first, last, city, state, quantity) => Array.from({ length: last - first + 1 }, (_, i) => order(`${key}-${pad(first + i)}`, city, state, quantity));
const slotsOf = (rows) => buildMonthSlots(rows, 'test.xlsx', '2026-11-12').slots;
const stockRow = (warehouseName, stock, sold30, incoming = 0) => ({
  productName: 'Demo Spoon', brandName: 'Demo Brand', warehouseName, totalStockAvailable: stock, incomingInventory: incoming,
  unitsSold7: 1, unitsSold15: 2, unitsSold30: sold30, unitsSold45: 500, unitsSold60: null,
});

(async () => {
  // Warehouses and supply cities land in the right feeder city; unknown names are not guessed.
  assert.strictEqual(FEEDERS.length, 11);
  assert.strictEqual(feederOfWarehouse('Noida N1 - Feeder'), 'Delhi NCR');
  assert.strictEqual(feederOfWarehouse('Mumbai M10 - Feeder'), 'Mumbai');
  assert.strictEqual(feederOfWarehouse('Atlantis'), null);
  assert.strictEqual(feederOfSupply('UP-NCR', 'Uttar Pradesh'), 'Delhi NCR');
  assert.strictEqual(feederOfSupply('Kanpur', 'Uttar Pradesh'), 'Lucknow');
  assert.strictEqual(feederOfSupply('Atlantis', ''), null);

  // October: 2 a day from Delhi NCR. November 1 to 11: 3 a day from Delhi NCR, 1 a day from Pune.
  const october = daily('2026-10', 1, 31, 'UP-NCR', 'Uttar Pradesh', 2);
  const november = [...daily('2026-11', 1, 11, 'UP-NCR', 'Uttar Pradesh', 3), ...daily('2026-11', 1, 11, 'Pune', 'Maharashtra', 1)];
  await upsertMonthSlots(slotsOf([...october, ...november]));
  const slots = slotsFor('Demo Brand', 'blinkit');
  let w = salesWindow(slots, 30);
  assert.deepStrictEqual([w.days, w.missing], [30, []]);

  // Undo of a deleted month keeps the supply cities.
  const removed = await removeMonth('Demo Brand', '2026-10');
  await restoreMonth(copy(removed));
  assert.deepStrictEqual(slotsFor('Demo Brand', 'blinkit').find((s) => s.monthKey === '2026-10').products[0].supply, slots.find((s) => s.monthKey === '2026-10').products[0].supply);

  // A month without supply cities, or a missing month, ends the window.
  const old = copy(slots).map((s) => { if (s.monthKey === '2026-10') { delete s.supplyTo; s.products.forEach((p) => delete p.supply); } return s; });
  w = salesWindow(old, 30);
  assert.deepStrictEqual([w.days, w.missing], [11, ['2026-10']]);
  // Every month that is needed is named at once, not one after the other.
  const allOld = copy(slots).map(({ supplyTo, ...s }) => s);
  w = salesWindow(allOld, 30);
  assert.deepStrictEqual([w.days, w.missing], [0, ['2026-11', '2026-10']]);
  assert.deepStrictEqual(buildCityData({ slots: allOld }).missingMonths, ['2026-11', '2026-10']);
  assert.strictEqual(salesWindow(slotsOf([...daily('2026-09', 1, 30, 'Pune', 'Maharashtra', 1), ...november]), 30).days, 11);

  // The screen: units sold from sales, stock from the stock report.
  const stock = [stockRow('Noida N1 - Feeder', 40, 30), stockRow('Kundli - Feeder', 10, 10, 5), stockRow('Atlantis', 9, 9)];
  const data = buildCityData({ slots, stockRows: stock, stockUpload: { date: '2026-11-12' } });
  const cells = data.products[0].cells;
  assert.deepStrictEqual([data.soldFrom, data.from, data.to, data.days], ['sales', '2026-10-13', '2026-11-11', 30]);
  assert.deepStrictEqual(cells['Delhi NCR'].sold, [21, 11 * 3 + 4 * 2, 11 * 3 + 19 * 2]);
  assert.deepStrictEqual([cells['Delhi NCR'].stock, cells['Delhi NCR'].incoming, cells['Delhi NCR'].revenue, cells['Delhi NCR'].profit], [50, 5, 7100, null]);
  assert.deepStrictEqual(cells.Pune.sold, [7, 11, 11]);
  assert.deepStrictEqual(data.unknown, { warehouses: ['Atlantis'], supplyCities: [] });
  assert.strictEqual(buildCityData({ slots: [], stockRows: stock }).soldFrom, 'stock');

  // Profit appears only for accounts that may see it, and only with a cost.
  const costs = { products: [{ productName: 'Demo Spoon', cogs: 40 }] };
  assert.strictEqual(buildCityData({ slots, stockRows: stock, costs }).products[0].cells.Pune.profit, null);
  assert.ok(Number.isFinite(buildCityData({ slots, stockRows: stock, costs, withProfit: true }).products[0].cells.Pune.profit));

  // Stock tab: units from sales, shared over Delhi NCR's warehouses as the stock report does; saving keeps the report's own.
  const rows = copy(stock);
  assert.deepStrictEqual(fillUnitsSold(rows, slots), { from: '2026-10-13', to: '2026-11-11' });
  assert.strictEqual(rows[0].unitsSold30 + rows[1].unitsSold30, 71);
  assert.ok(rows[0].unitsSold30 > rows[1].unitsSold30);
  assert.strictEqual(rows[2].unitsSold30, 9); // unknown warehouse: untouched
  assert.deepStrictEqual(restoreReportSold(rows), stock);
  const few = copy(stock);
  assert.strictEqual(fillUnitsSold(few, old), null); // fewer than 30 days of sales: nothing changes
  assert.deepStrictEqual(few, stock);

  // Rules per brand, with limits.
  const rejects = (run, text) => assert.rejects(async () => run(), (e) => e.status === 400 && e.message.includes(text));
  await rules.saveSettings('Demo Brand', { lead: 20, high: 30 });
  assert.deepStrictEqual([rules.rulesOf('demo brand').settings.lead, rules.rulesOf('Demo Brand').settings.highFalling, rules.rulesOf('Other').settings.lead], [20, 30, 15]);
  await rejects(() => rules.saveSettings('Demo Brand', { lead: 61 }), 'from 1 to 60');
  await rejects(() => rules.saveSettings('Demo Brand', { constructor: 1 }), 'Unknown setting');
  await rules.saveSettings('Demo Brand', null);
  assert.strictEqual(rules.rulesOf('Demo Brand').settings.lead, 15);
  const add = (x) => rules.addException('Demo Brand', x, { name: 'Tester' }, '2026-11-12');
  await rejects(() => add({ kind: 'ok' }), 'Pick a product or a city');
  await rejects(() => add({ kind: 'own', product: 'demo spoon', city: 'Pune', low: 9, high: 9 }), 'bigger');
  await rejects(() => add({ kind: 'ok', city: 'Pune', till: '2026-11-11' }), 'already passed');
  await add({ kind: 'ok', city: 'Pune' });
  const { exceptions } = await add({ kind: 'none', city: 'Pune', why: 'Shop closed' });
  assert.deepStrictEqual(exceptions.map((e) => [e.kind, e.by]), [['none', 'Tester']]); // the newer one replaces the older
  assert.strictEqual((await rules.removeException('Demo Brand', exceptions[0].id)).exceptions.length, 0);

  // Who may change the rules.
  const roles = getRolePermissions();
  const may = Object.fromEntries(Object.keys(roles).map((r) => [r, roles[r].stockRules]));
  assert.deepStrictEqual([may.super_admin, may.admin, may.moderator, may.ecom_manager, may.ecom_executive], [true, true, true, true, false]);

  // The advice (client/src/app/core/city-plan.ts), when the client's TypeScript is installed.
  const tsPath = path.join(__dirname, '../client/node_modules/typescript');
  if (!fs.existsSync(tsPath)) { console.log('cities smoke test passed (advice not checked: run npm install in client first)'); return; }
  const ts = require(tsPath);
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../client/src/app/core/city-plan.ts'), 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText;
  const plan = {};
  new Function('exports', 'require', code)(plan, () => ({}));
  const s = { ...rules.DEFAULTS };
  const cell = (perDay, stockNow, incoming = 0) => ({ stock: stockNow, incoming, sold: [7 * perDay, 15 * perDay, 30 * perDay], days: new Array(30).fill(perDay), revenue: 0, profit: null });
  const say = (c, mark = null) => { const v = plan.judge(plan.paceOf(c, 'p', 'Pune', 30), s, mark); return [v.status, v.order || 0]; };
  // 4 a day: lowest = 4 x 22 + 1.3 x 2 x root 22 (13) = 101, highest = 240, an order fills to 171.
  assert.deepStrictEqual(say(cell(4, 50)), ['order', 121]);
  assert.strictEqual(say(cell(4, 50, 200))[0], 'way');
  assert.strictEqual(say(cell(4, 150))[0], 'ok');
  assert.strictEqual(say(cell(4, 300))[0], 'over');
  assert.strictEqual(say({ ...cell(0, 20) })[0], 'none');
  assert.strictEqual(say(cell(4, 50), { kind: 'none' })[0], 'none');
  assert.strictEqual(plan.lookAhead(plan.paceOf(cell(4, 50), 'p', 'Pune', 30), 5, 15).stock, 30);
  const spike = plan.paceOf({ ...cell(1, 50), sold: [37, 45, 60], days: [...new Array(29).fill(1), 31] }, 'p', 'Pune', 30);
  assert.strictEqual(spike.cap, 6); // one very big day counts as 3 normal days at most
  console.log('cities smoke test passed');
})().catch((err) => { console.error(err); process.exit(1); });
