/**
 * Cities screen: supply and demand per product and feeder city. Mounted at /api/cities.
 *   GET    /?brand=                                    everything the screen needs (parser/cityPlan.js) + rules + canEdit
 *   PUT    /settings   {brand, settings|null}          healthy stock settings; null = back to the defaults
 *   POST   /exceptions {brand, exception}              mark a product and/or city by hand
 *   DELETE /exceptions/:id?brand=                      remove a mark
 * Changing rules needs the permission stockRules. Brand access is checked before this router (middleware/access.js).
 */
const express = require('express');
const kv = require('../store/kv');
const cityRules = require('../store/cityRules');
const { requirePerm } = require('../middleware/access');
const { requireAuth } = require('../middleware/auth');

const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((err) => {
  if (err && err.status) return res.status(err.status).json({ error: err.message });
  console.error(`${req.method} ${req.originalUrl} failed:`, err && err.stack ? err.stack : err);
  if (!res.headersSent) res.status(500).json({ error: 'Saving failed. Please try again.' });
  return undefined;
});

function brandFrom(value) {
  const brand = typeof value === 'string' ? value.trim() : '';
  if (!brand) throw Object.assign(new Error('brand is required.'), { status: 400 });
  return brand;
}

/** getData(brand, { withProfit }) -> buildCityData(...); today() -> YYYY-MM-DD */
function createCitiesRouter({ getData, today }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/', wrap((req, res) => {
    const brand = brandFrom(req.query.brand);
    const { perms } = req.account;
    res.json({ brand, today: today(), canEdit: Boolean(perms.stockRules), ...getData(brand, { withProfit: Boolean(perms.profit) }), rules: cityRules.rulesOf(brand) });
  }));

  const save = (fn) => [requirePerm('stockRules'), wrap(async (req, res) => {
    const rules = await kv.withLock(() => fn(req));
    res.json({ ok: true, rules });
  })];
  router.put('/settings', ...save((req) => cityRules.saveSettings(brandFrom(req.body && req.body.brand), req.body.settings)));
  router.post('/exceptions', ...save((req) => cityRules.addException(brandFrom(req.body && req.body.brand), req.body.exception, req.account, today())));
  router.delete('/exceptions/:id', ...save((req) => cityRules.removeException(brandFrom(req.query.brand), req.params.id)));
  return router;
}

module.exports = { createCitiesRouter };
