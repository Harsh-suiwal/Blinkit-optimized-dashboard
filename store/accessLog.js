/**
 * Activity log: who changed whose access, and when (Users page, Super admin only).
 * kv "accessLog": [{ at, by, who, what }], oldest first, the last MAX_ENTRIES kept. Names are stored as text, so an
 * entry still reads right after a rename. Passwords are never written, only that one was changed.
 */
const kv = require('./kv');

const KEY = 'accessLog';
const MAX_ENTRIES = 1000;

const nameOf = (person) => (person && (person.name || person.email)) || 'Unknown';

/** Adds one entry. The change itself is already saved, so a failed log write is reported and never undoes it. */
async function record(actor, who, what) {
  const entry = { at: new Date().toISOString(), by: nameOf(actor), who: typeof who === 'string' ? who : nameOf(who), what };
  try {
    await kv.withLock(async () => {
      const all = kv.get(KEY, []) || [];
      all.push(entry);
      await kv.set(KEY, all.slice(-MAX_ENTRIES));
    });
  } catch (err) {
    console.error('Activity log write failed:', err.message);
  }
}

/** Newest first. */
function latest(limit = 50) {
  const all = kv.peek(KEY, []) || [];
  return { total: all.length, entries: all.slice(-limit).reverse() };
}

/** What changed between two versions of a user, in words (pure). [] = nothing. */
function describeUserChange(before, after, roleLabels) {
  const out = [];
  const label = (role) => roleLabels[role] || role;
  if (before.name !== after.name) out.push(`name: "${before.name || '-'}" to "${after.name || '-'}"`);
  if (before.role !== after.role) out.push(`role: ${label(before.role)} to ${label(after.role)}`);
  const added = after.brands.filter((b) => !before.brands.includes(b));
  const removed = before.brands.filter((b) => !after.brands.includes(b));
  if (added.length) out.push(`brands added: ${added.join(', ')}`);
  if (removed.length) out.push(`brands removed: ${removed.join(', ')}`);
  if (before.active !== after.active) out.push(after.active ? 'reactivated' : 'deactivated');
  if (before.accessUntil !== after.accessUntil) out.push(after.accessUntil ? `access ends after ${after.accessUntil}` : 'access end date removed');
  return out;
}

/** Every permission that changed between two role tables, in words (pure). */
function describeRoleChange(before, after, roleLabels, permLabels) {
  const out = [];
  for (const role of Object.keys(after)) {
    for (const key of Object.keys(after[role])) {
      if (before[role] && before[role][key] === after[role][key]) continue;
      out.push(`${roleLabels[role] || role}: ${permLabels[key] || key} ${after[role][key] ? 'on' : 'off'}`);
    }
  }
  return out;
}

module.exports = { record, latest, describeUserChange, describeRoleChange, MAX_ENTRIES };
