/**
 * POST /api/view-as (Super admin only): see the dashboard exactly as somebody else would, without signing in as them.
 *   { userId }                                 a saved user, with their saved role and brands
 *   { draft: { name, role, perms, brands } }   settings that are not saved anywhere (a new role, a new user, an edit)
 *   { stop: true }                             back to normal
 * The choice lives in the Super admin's own session. middleware/access.js then answers every request as that person
 * and refuses every change, so a preview can never alter data.
 */
const { PERM_KEYS } = require('../config/permissions');
const accounts = require('../store/accounts');
const { accountForSession, permsFor } = require('../middleware/access');

/** Checks a draft. Returns { value } or { error }. Pure. */
function cleanDraft(draft, knownBrands) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return { error: 'Nothing to preview.' };
  const name = accounts.cleanText(draft.name, 'Name', 80);
  if (name.error) return name;
  const brands = accounts.cleanBrands(draft.brands, knownBrands);
  if (brands.error) return brands;
  const role = accounts.isKnownRole(draft.role) ? draft.role : 'preview_role'; // a role that does not exist yet
  let perms = permsFor(role);
  if (draft.perms !== undefined) {
    if (!draft.perms || typeof draft.perms !== 'object' || PERM_KEYS.some((key) => typeof draft.perms[key] !== 'boolean')) {
      return { error: 'Every permission must be true or false.' };
    }
    perms = Object.fromEntries(PERM_KEYS.map((key) => [key, draft.perms[key]]));
    perms.upload = perms.upload && perms.allBrands;
  }
  return { value: { name: name.value || 'Preview', role, perms, brands: brands.value } };
}

function createViewAsHandler({ knownBrands }) {
  return async (req, res) => {
    try {
      if (!accounts.isSuperAdmin(req.signedAccount)) return res.status(403).json({ error: 'Only a Super admin can do this.' });
      const body = req.body || {};
      if (body.stop === true) {
        delete req.session.viewAs;
      } else if (typeof body.userId === 'string') {
        req.session.viewAs = { userId: body.userId };
        const { preview } = await accountForSession(req.session);
        if (!preview) return res.status(404).json({ error: 'User not found.' });
      } else {
        const checked = cleanDraft(body.draft, knownBrands());
        if (checked.error) return res.status(400).json({ error: checked.error });
        req.session.viewAs = { draft: checked.value };
      }
      return req.session.save((err) => (err ? res.status(500).json({ error: 'Saving failed. Please try again.' }) : res.json({ ok: true })));
    } catch (err) {
      console.error('View as failed:', err.message);
      return res.status(500).json({ error: 'Internal server error.' });
    }
  };
}

module.exports = { createViewAsHandler, cleanDraft };
