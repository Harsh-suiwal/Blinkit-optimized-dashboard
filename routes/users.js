/**
 * Users & Role Permissions (permission manageUsers). Mounted at /api/users.
 * A Super admin manages everyone. Anyone else with manageUsers (an Admin) sees and changes only people whose brands are
 * all their own, gives only their own brands and the roles allowed by store/accounts.js, and cannot use the routes
 * marked (S). A user outside their reach answers "User not found.", so no other name, brand or count leaks.
 *   GET    /api/users                    list users, roles, brands, and current role permissions
 *   POST   /api/users                    create a user (email, password, name, role, brands, active)
 *   PATCH  /api/users/:id                change name, role, brands, active
 *   POST   /api/users/:id/password       set or reset a password (users cannot change their own)
 *   GET    /api/users/permissions        (S) get role-permission matrix, labels, and metadata
 *   PUT    /api/users/permissions        (S) update and persist role permissions
 *   POST   /api/users/permissions/reset  (S) restore default built-in role permissions
 *   POST   /api/users/roles              (S) add a custom role
 *   DELETE /api/users/roles/:key         (S) delete a custom role (only if no user has it)
 *   POST/DELETE /api/users/brands         (S) add or remove a brand name
 *   GET    /api/users/log                 (S) activity log, newest first (?limit=, up to 1000)
 * Passwords are stored as bcrypt hashes and are never sent back. Deactivating a user or resetting a
 * password ends that user's sessions at once. The last active Super admin cannot be demoted or deactivated.
 */
const express = require('express');
const bcrypt = require('bcrypt');
const supabase = require('../db/supabase');
const kv = require('../store/kv');
const accounts = require('../store/accounts');
const accessLog = require('../store/accessLog');
const brandRegistry = require('../store/brandRegistry');
const { requirePerm } = require('../middleware/access');
const {
  SUPER_ADMIN,
  BUILT_IN_ROLES,
  PERM_KEYS,
  PERM_META,
  getRolePermissions,
  getRoleLabels,
  saveRolePermissions,
  addRole,
  deleteRole,
  resetRolePermissions,
} = require('../config/permissions');

const BCRYPT_ROUNDS = 12;
const PERM_LABELS = Object.fromEntries(PERM_META.map((p) => [p.key, p.label]));
const NO_END_DATE = 'A Super admin cannot have an access end date.';

function wrap(handler) {
  return (req, res) => Promise.resolve(handler(req, res)).catch((err) => {
    console.error(`${req.method} ${req.path} failed:`, err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Saving failed. Please try again.' });
  });
}

function createUsersRouter({ knownBrands, dataBrands }) {
  const router = express.Router();
  router.use(requirePerm('manageUsers'));

  const superOnly = (req, res, next) => (accounts.isSuperAdmin(req.account)
    ? next()
    : res.status(403).json({ error: 'Only a Super admin can do this.' }));

  /** The user with this id when the signed-in account may manage them, else undefined. */
  const manageable = (users, req) => users.find((u) => u.id === req.params.id && accounts.canManageUser(req.account, u));

  async function allUsers() {
    const { data, error } = await supabase.from('admin_users').select('id, email, role');
    if (error) throw new Error(error.message);
    return (data || []).map((row) => {
      const profile = accounts.profileOf(row.id);
      return { id: row.id, email: row.email, role: row.role, name: profile.name, brands: profile.brands, active: profile.active, accessUntil: profile.accessUntil };
    });
  }

  router.get('/log', superOnly, wrap(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), accessLog.MAX_ENTRIES);
    res.json(accessLog.latest(limit));
  }));

  router.get('/', wrap(async (req, res) => {
    const everyone = await allUsers();
    if (!accounts.isSuperAdmin(req.account)) {
      return res.json({
        superAdmin: false,
        users: everyone.filter((u) => accounts.canManageUser(req.account, u)),
        roles: accounts.roleOptions(req.account),
        brands: accounts.brandsToGive(req.account, knownBrands()),
      });
    }
    res.json({
      superAdmin: true,
      users: everyone,
      roles: accounts.roleOptions(),
      brands: knownBrands(),
      permissions: getRolePermissions(),
      roleLabels: getRoleLabels(),
      builtInRoles: BUILT_IN_ROLES,
      permKeys: PERM_KEYS,
      permMeta: PERM_META,
    });
  }));

  router.get('/permissions', superOnly, wrap(async (req, res) => {
    res.json({
      roles: getRolePermissions(),
      roleLabels: getRoleLabels(),
      roleOptions: accounts.roleOptions(),
      builtInRoles: BUILT_IN_ROLES,
      permKeys: PERM_KEYS,
      permMeta: PERM_META,
    });
  }));

  router.put('/permissions', superOnly, wrap(async (req, res) => {
    const before = getRolePermissions();
    const result = await kv.withLock(() => saveRolePermissions(req.body && req.body.roles));
    if (result.error) return res.status(400).json({ error: result.error });
    const changed = accessLog.describeRoleChange(before, result.value, getRoleLabels(), PERM_LABELS);
    if (changed.length) await accessLog.record(req.account, 'Role permissions', changed.join('; '));
    res.json({ ok: true, roles: result.value, roleLabels: getRoleLabels(), roleOptions: accounts.roleOptions() });
  }));

  router.post('/permissions/reset', superOnly, wrap(async (req, res) => {
    const roles = await kv.withLock(() => resetRolePermissions());
    await accessLog.record(req.account, 'Role permissions', 'built-in roles restored to their defaults');
    res.json({ ok: true, roles, roleLabels: getRoleLabels(), roleOptions: accounts.roleOptions() });
  }));

  router.post('/roles', superOnly, wrap(async (req, res) => {
    const result = await kv.withLock(() => addRole(req.body || {}));
    if (result.error) return res.status(400).json({ error: result.error });
    const given = PERM_KEYS.filter((key) => result.value.roles[result.value.key][key]).map((key) => PERM_LABELS[key]);
    await accessLog.record(req.account, `Role "${result.value.label}"`, `role created (${given.join(', ') || 'no permissions'})`);
    res.status(201).json({
      ok: true,
      ...result.value,
      roleOptions: accounts.roleOptions(),
      builtInRoles: BUILT_IN_ROLES,
    });
  }));

  router.delete('/roles/:key', superOnly, wrap(async (req, res) => {
    const roleKey = String(req.params.key || '').trim();
    const users = await allUsers();
    if (users.some((u) => u.role === roleKey)) {
      return res.status(409).json({ error: 'A user still has this role. Reassign them first.' });
    }
    const label = getRoleLabels()[roleKey] || roleKey;
    const result = await kv.withLock(() => deleteRole(roleKey));
    if (result.error) return res.status(400).json({ error: result.error });
    await accessLog.record(req.account, `Role "${label}"`, 'role deleted');
    res.json({
      ok: true,
      ...result.value,
      roleOptions: accounts.roleOptions(),
      builtInRoles: BUILT_IN_ROLES,
    });
  }));

  router.post('/', wrap(async (req, res) => {
    const checked = accounts.validateNewUser(req.body || {}, accounts.brandsToGive(req.account, knownBrands()));
    if (checked.error) return res.status(400).json({ error: checked.error });
    const v = checked.value;
    const blocked = accounts.changeBlocked(req.account, v);
    if (blocked) return res.status(403).json({ error: blocked });
    if (v.role === SUPER_ADMIN && v.accessUntil) return res.status(400).json({ error: NO_END_DATE });

    const hash = await bcrypt.hash(v.password, BCRYPT_ROUNDS);
    const { data, error } = await supabase
      .from('admin_users')
      .insert({ email: v.email, password: hash, role: v.role })
      .select('id, email, role')
      .single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'A user with this email already exists.' });
      throw new Error(error.message);
    }
    const profile = { name: v.name, brands: v.brands, active: v.active, accessUntil: v.accessUntil };
    await accounts.saveProfile(data.id, profile);
    const facts = [`user created as ${getRoleLabels()[v.role] || v.role}`, `brands: ${v.brands.join(', ') || 'none ticked'}`];
    if (!v.active) facts.push('not active yet');
    if (v.accessUntil) facts.push(`access ends after ${v.accessUntil}`);
    await accessLog.record(req.account, { name: v.name, email: v.email }, facts.join('; '));
    res.status(201).json({ user: { ...data, ...profile } });
  }));

  router.patch('/:id', wrap(async (req, res) => {
    const users = await allUsers();
    const target = manageable(users, req);
    if (!target) return res.status(404).json({ error: 'User not found.' });

    const checked = accounts.validateUserPatch(req.body || {}, accounts.brandsToGive(req.account, knownBrands()));
    if (checked.error) return res.status(400).json({ error: checked.error });
    const v = checked.value;

    const nextRole = v.role !== undefined ? v.role : target.role;
    const nextActive = v.active !== undefined ? v.active : target.active;
    const blocked = accounts.changeBlocked(req.account, { role: nextRole, brands: v.brands !== undefined ? v.brands : target.brands });
    if (blocked) return res.status(403).json({ error: blocked });
    if (nextRole === SUPER_ADMIN && v.accessUntil) return res.status(400).json({ error: NO_END_DATE });
    if (nextRole === SUPER_ADMIN && target.accessUntil) v.accessUntil = ''; // promoted: the old end date goes
    if (accounts.lastSuperAdminBlocked(users, target.id, nextRole, nextActive)) {
      return res.status(409).json({ error: 'At least one active Super admin must remain.' });
    }

    if (v.role !== undefined && v.role !== target.role) {
      const { error } = await supabase.from('admin_users').update({ role: v.role }).eq('id', target.id);
      if (error) throw new Error(error.message);
    }
    const profilePatch = {};
    if (v.name !== undefined) profilePatch.name = v.name;
    if (v.brands !== undefined) profilePatch.brands = v.brands;
    if (v.active !== undefined) profilePatch.active = v.active;
    if (v.accessUntil !== undefined) profilePatch.accessUntil = v.accessUntil;
    if (Object.keys(profilePatch).length) await accounts.saveProfile(target.id, profilePatch);
    if (nextActive === false) await accounts.endSessionsOf(target.id);

    const after = (await allUsers()).find((u) => u.id === target.id);
    const changed = accessLog.describeUserChange(target, after, getRoleLabels());
    if (changed.length) await accessLog.record(req.account, after, changed.join('; '));
    res.json({ user: after });
  }));

  router.post('/:id/password', wrap(async (req, res) => {
    const checked = accounts.validatePassword(req.body || {});
    if (checked.error) return res.status(400).json({ error: checked.error });

    const row = manageable(await allUsers(), req);
    if (!row) return res.status(404).json({ error: 'User not found.' });

    const hash = await bcrypt.hash(checked.value, BCRYPT_ROUNDS);
    const { error } = await supabase.from('admin_users').update({ password: hash }).eq('id', row.id);
    if (error) throw new Error(error.message);
    await accounts.endSessionsOf(row.id);
    await accessLog.record(req.account, row, 'password changed');
    res.json({ ok: true });
  }));

  // Brand names an admin can add without any uploaded data.
  router.post('/brands', superOnly, wrap(async (req, res) => {
    const result = await brandRegistry.add((req.body || {}).name, knownBrands());
    if (result.error) return res.status(400).json({ error: result.error });
    await accessLog.record(req.account, `Brand "${result.value}"`, 'brand added');
    res.status(201).json({ brands: knownBrands() });
  }));

  // Removes a registry-only brand. Refused while it has uploaded data or a user has it ticked.
  router.delete('/brands', superOnly, wrap(async (req, res) => {
    const name = String((req.query && req.query.name) || '').trim();
    const lower = name.toLowerCase();
    if (dataBrands().some((b) => b.toLowerCase() === lower)) {
      return res.status(409).json({ error: 'This brand has uploaded data. Delete its data first.' });
    }
    const users = await allUsers();
    if (users.some((u) => u.brands.some((b) => b.toLowerCase() === lower))) {
      return res.status(409).json({ error: 'A user still has this brand. Untick it first.' });
    }
    const result = await brandRegistry.remove(name);
    if (result.error) return res.status(404).json({ error: result.error });
    await accessLog.record(req.account, `Brand "${name}"`, 'brand removed from the list');
    res.json({ brands: knownBrands() });
  }));

  return router;
}

module.exports = { createUsersRouter };