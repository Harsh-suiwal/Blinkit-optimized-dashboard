/**
 * User accounts.
 *   admin_users (Supabase) : id, email, password (bcrypt), role
 *   kv "userProfiles"      : { "<user id>": { name, brands: ["Brand", ...], active: true|false, accessUntil: "YYYY-MM-DD" } }
 *                            accessUntil = the last day the user can sign in (Indian time); missing or '' = no end date.
 * A user with no profile yet counts as active, with no name and no brands.
 *
 * The validators below are plain functions (no Express, no database) so they can be tested on their own.
 */
const kv = require('./kv');
const supabase = require('../db/supabase');
const { SUPER_ADMIN, getRolePermissions, getRoleLabels } = require('../config/permissions');

const PROFILES_KEY = 'userProfiles';
const SUPER_READY_KEY = 'superAdminReady';
const SESSION_PREFIX = 'session:';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const MAX_NAME = 80;

function profileOf(userId) {
  const all = kv.peek(PROFILES_KEY, {}) || {};
  const p = all[userId] || {};
  return {
    name: typeof p.name === 'string' ? p.name : '',
    brands: Array.isArray(p.brands) ? p.brands.filter((b) => typeof b === 'string') : [],
    active: p.active !== false,
    accessUntil: isDay(p.accessUntil) ? p.accessUntil : '',
  };
}

/** A real calendar day written YYYY-MM-DD. */
function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Today's date in India, YYYY-MM-DD (the server itself runs on UTC). */
const todayInIndia = (now = Date.now()) => new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** May this profile sign in and use the app now? Active, and not past the last day of access. */
function hasAccessNow(profile, today = todayInIndia()) {
  return profile.active && (!profile.accessUntil || today <= profile.accessUntil);
}

/** Merges `patch` into one user's profile and saves the whole map (one write at a time). */
function saveProfile(userId, patch) {
  return kv.withLock(async () => {
    const all = kv.get(PROFILES_KEY, {}) || {};
    all[userId] = { ...profileOf(userId), ...patch };
    await kv.set(PROFILES_KEY, all);
    return all[userId];
  });
}

/** Ends every login session of one user (after a password reset or deactivation). */
async function endSessionsOf(userId) {
  for (const key of kv.keys()) {
    if (!key.startsWith(SESSION_PREFIX)) continue;
    const row = kv.peek(key, null);
    if (row && row.sess && row.sess.user && row.sess.user.id === userId) await kv.delete(key);
  }
}

/** Roles in the live permission table have a name; a role missing from the table gets no access. Fails closed. */
function isKnownRole(role) {
  if (typeof role !== 'string') return false;
  const roles = getRolePermissions();
  return Object.prototype.hasOwnProperty.call(roles, role);
}

/**
 * One-time start-up step: any account whose role is not in the table (for example the old "viewer")
 * becomes Ecom executive, which sees no brand until an admin ticks one. Returns how many were changed.
 */
async function migrateUnknownRoles() {
  const { data, error } = await supabase.from('admin_users').select('id, role');
  if (error) throw new Error(`role check failed: ${error.message}`);
  let changed = 0;
  for (const row of data || []) {
    if (isKnownRole(row.role)) continue;
    const { error: updateError } = await supabase.from('admin_users').update({ role: 'ecom_executive' }).eq('id', row.id);
    if (updateError) throw new Error(`role update failed: ${updateError.message}`);
    changed += 1;
  }
  return changed;
}

/**
 * Which accounts become Super admin the first time this version starts (pure). `users` = [{ id, role, active, brands }].
 * Active admins with no brand ticked (they saw every brand on purpose). If every active admin has ticks, all of them,
 * so nobody is locked out. Nobody when a Super admin already exists.
 */
function superAdminCandidates(users) {
  if (users.some((u) => u.role === SUPER_ADMIN)) return [];
  const admins = users.filter((u) => u.role === 'admin' && u.active);
  const unticked = admins.filter((u) => !u.brands.length);
  return (unticked.length ? unticked : admins).map((u) => u.id);
}

/** One-time start-up step (kv flag "superAdminReady"). Returns how many accounts became Super admin. */
async function migrateSuperAdmins() {
  if (kv.get(SUPER_READY_KEY, false)) return 0;
  const { data, error } = await supabase.from('admin_users').select('id, role');
  if (error) throw new Error(`super admin check failed: ${error.message}`);
  const users = (data || []).map((row) => ({ ...row, ...profileOf(row.id) }));
  const ids = superAdminCandidates(users);
  for (const id of ids) {
    const { error: updateError } = await supabase.from('admin_users').update({ role: SUPER_ADMIN }).eq('id', id);
    if (updateError) throw new Error(`super admin update failed: ${updateError.message}`);
  }
  // Only done once a Super admin exists, so an empty database is not marked.
  if (ids.length || users.some((u) => u.role === SUPER_ADMIN)) await kv.set(SUPER_READY_KEY, true);
  return ids.length;
}

// --- Who may manage whom (pure) ---------------------------------------------------
// `actor` is the signed-in account: { id, role, brands, perms }. Only a Super admin is unlimited.

const isSuperAdmin = (account) => Boolean(account && account.role === SUPER_ADMIN);
const hasBrand = (list, brand) => list.some((b) => b.trim().toLowerCase() === String(brand).trim().toLowerCase());

/** May `actor` give this role to somebody? Others never give out every-brand or user-managing roles, nor more than they have. */
function canGiveRole(actor, role) {
  const roles = getRolePermissions();
  if (!Object.prototype.hasOwnProperty.call(roles, role)) return false;
  if (isSuperAdmin(actor)) return true;
  const perms = roles[role];
  if (role === SUPER_ADMIN || role === 'admin' || perms.allBrands || perms.manageUsers) return false;
  return Object.keys(perms).every((key) => !perms[key] || actor.perms[key]);
}

/** May `actor` see and change this user? Others: only people whose brands are all their own, never themselves. */
function canManageUser(actor, target) {
  if (isSuperAdmin(actor)) return true;
  if (target.id === actor.id || !canGiveRole(actor, target.role)) return false;
  return target.brands.length > 0 && target.brands.every((b) => hasBrand(actor.brands, b));
}

/** The brands `actor` may tick for others. */
function brandsToGive(actor, knownBrands) {
  return isSuperAdmin(actor) ? knownBrands : knownBrands.filter((b) => hasBrand(actor.brands, b));
}

/** The reason a new or changed user would break the actor's limits, or null. */
function changeBlocked(actor, next) {
  if (isSuperAdmin(actor)) return null;
  if (!canGiveRole(actor, next.role)) return 'You cannot give this role. Ask a Super admin.';
  if (!next.brands.length) return 'Tick at least one brand for this person.';
  return null;
}

// --- Validation (pure) ---------------------------------------------------------

/** Trims a text field; returns { value } or { error }. */
function cleanText(value, field, max) {
  if (value === undefined || value === null) return { value: '' };
  if (typeof value !== 'string') return { error: `${field} must be text.` };
  const trimmed = value.trim();
  if (trimmed.length > max) return { error: `${field} must be ${max} characters or fewer.` };
  return { value: trimmed };
}

/**
 * Brand ticks must be names the app already knows. Matching ignores case; the stored name is the
 * canonical spelling from `knownBrands`. Returns { value: [names] } or { error }.
 */
function cleanBrands(list, knownBrands) {
  if (list === undefined || list === null) return { value: [] };
  if (!Array.isArray(list) || list.some((b) => typeof b !== 'string')) return { error: 'brands must be a list of brand names.' };
  const byKey = new Map(knownBrands.map((b) => [b.toLowerCase(), b]));
  const out = [];
  for (const raw of list) {
    const canonical = byKey.get(raw.trim().toLowerCase());
    if (!canonical) return { error: 'One of the brands is not a known brand.' };
    if (!out.includes(canonical)) out.push(canonical);
  }
  return { value: out };
}

/** The last day of access: '' or null = no end date. Returns { value } or { error }. */
function cleanAccessUntil(value) {
  if (value === undefined || value === null || value === '') return { value: '' };
  return isDay(value) ? { value } : { error: 'The access end date must be a real date.' };
}

function cleanRole(role) {
  if (!isKnownRole(role)) return { error: 'Choose a role from the list.' };
  return { value: role };
}

/** Input for creating a user: email, password, role are required. Returns { value } or { error }. */
function validateNewUser(input, knownBrands) {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!email || email.length > 200 || !EMAIL_RE.test(email)) return { error: 'Enter a valid email address.' };
  if (typeof input.password !== 'string' || input.password.length < MIN_PASSWORD) {
    return { error: `Password must be at least ${MIN_PASSWORD} characters.` };
  }
  const name = cleanText(input.name, 'Name', MAX_NAME);
  if (name.error) return name;
  const role = cleanRole(input.role);
  if (role.error) return role;
  const brands = cleanBrands(input.brands, knownBrands);
  if (brands.error) return brands;
  if (input.active !== undefined && typeof input.active !== 'boolean') return { error: 'active must be true or false.' };
  const until = cleanAccessUntil(input.accessUntil);
  if (until.error) return until;
  return {
    value: { email, password: input.password, name: name.value, role: role.value, brands: brands.value, active: input.active !== false, accessUntil: until.value },
  };
}

/** Input for editing a user: only the fields sent are checked and returned. Returns { value } or { error }. */
function validateUserPatch(input, knownBrands) {
  const value = {};
  if (input.name !== undefined) {
    const name = cleanText(input.name, 'Name', MAX_NAME);
    if (name.error) return name;
    value.name = name.value;
  }
  if (input.role !== undefined) {
    const role = cleanRole(input.role);
    if (role.error) return role;
    value.role = role.value;
  }
  if (input.brands !== undefined) {
    const brands = cleanBrands(input.brands, knownBrands);
    if (brands.error) return brands;
    value.brands = brands.value;
  }
  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') return { error: 'active must be true or false.' };
    value.active = input.active;
  }
  if (input.accessUntil !== undefined) {
    const until = cleanAccessUntil(input.accessUntil);
    if (until.error) return until;
    value.accessUntil = until.value;
  }
  return { value };
}

/** Input for a new password (an admin sets or resets it). Returns { value } or { error }. */
function validatePassword(input) {
  if (!input || typeof input.password !== 'string' || input.password.length < MIN_PASSWORD) {
    return { error: `Password must be at least ${MIN_PASSWORD} characters.` };
  }
  return { value: input.password };
}

/**
 * True when the change would leave no active Super admin. `users` = [{ id, role, active }].
 * Demoting or deactivating the last one is refused; one of several is fine.
 */
function lastSuperAdminBlocked(users, userId, nextRole, nextActive) {
  const current = users.find((u) => u.id === userId);
  if (!current) return false;
  const wasActive = current.role === SUPER_ADMIN && current.active;
  const willBeActive = nextRole === SUPER_ADMIN && nextActive;
  if (!wasActive || willBeActive) return false;
  return !users.some((u) => u.id !== userId && u.role === SUPER_ADMIN && u.active);
}

/** The role list for the Users page: [{ value, label }]. With an actor: only the roles they may give. */
function roleOptions(actor) {
  const roles = getRolePermissions();
  const labels = getRoleLabels();
  return Object.keys(roles).filter((value) => !actor || canGiveRole(actor, value)).map((value) => ({ value, label: labels[value] || value }));
}

module.exports = {
  profileOf,
  todayInIndia,
  hasAccessNow,
  cleanText,
  cleanBrands,
  saveProfile,
  endSessionsOf,
  migrateUnknownRoles,
  superAdminCandidates,
  migrateSuperAdmins,
  isSuperAdmin,
  canGiveRole,
  canManageUser,
  brandsToGive,
  changeBlocked,
  isKnownRole,
  validateNewUser,
  validateUserPatch,
  validatePassword,
  lastSuperAdminBlocked,
  roleOptions,
  MIN_PASSWORD,
};
