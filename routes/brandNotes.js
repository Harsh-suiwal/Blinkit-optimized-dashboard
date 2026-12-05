/**
 * Brand notes: remarks and urgent items per brand, shown on the Overview page. Mounted at /api/brand-notes.
 *   GET    /api/brand-notes?brand=           the brand's notes, urgent first, then newest first
 *   POST   /api/brand-notes {brand, body, urgent}         adds a note
 *   PATCH  /api/brand-notes/:id {brand, body?, urgent?, hidden?}   changes the text, the urgent flag, or (admins) hidden
 *   DELETE /api/brand-notes/:id?brand=       removes a note and returns it as `removed` (for undo)
 *   POST   /api/brand-notes/restore {brand, note}         puts a removed note back (same id, author and dates)
 * Stored in the Supabase table brand_notes (db/brand-notes.sql), not in kv_store, through the server's service key.
 * Each note is tied to the user who wrote it (author_id). Who may do what: anyone who can see the brand reads and adds
 * notes; a note's author edits or deletes it, and so does an admin (an account with the manageUsers permission).
 * Admins see every note and can hide one from everyone else (PATCH {hidden: true}); a hidden note is left out of every
 * answer to non-admins, even its author, until an admin shows it again. Brand access is enforced before this router by
 * middleware/access.js (brandGuard); every query here is also limited to the brand named in the request, so a
 * note id from another brand is "Not found.".
 */
const express = require('express');
const supabase = require('../db/supabase');

const TABLE = 'brand_notes';
const MAX_BODY = 2000;
const MAX_NOTES = 200; // per brand, newest kept on screen
const COLUMNS = 'id, brand, body, urgent, hidden, hidden_by_name, hidden_at, author_id, author_name, created_at, updated_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const brandKey = (b) => String(b || '').trim().toLowerCase();

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error(`${req.method} ${req.originalUrl} failed:`, err && err.message ? err.message : err);
  if (!res.headersSent) res.status(err && err.status ? err.status : 500).json({ error: err && err.status ? err.message : 'Saving the note failed. Please try again.' });
});

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function brandFrom(req) {
  const value = (req.body && req.body.brand !== undefined) ? req.body.brand : req.query.brand;
  if (typeof value !== 'string' || !value.trim()) throw fail(400, 'Choose a brand first.');
  return value.trim();
}

function cleanBody(value) {
  if (typeof value !== 'string') throw fail(400, 'Write something in the note first.');
  const body = value.trim();
  if (!body) throw fail(400, 'Write something in the note first.');
  if (body.length > MAX_BODY) throw fail(400, `A note can be at most ${MAX_BODY} characters.`);
  return body;
}

const isAdmin = (account) => Boolean(account && account.perms.manageUsers);

function canChange(account, row) {
  return Boolean(account && (isAdmin(account) || (row.author_id && row.author_id === account.id)));
}

/** What the browser gets: no ids of other users, just whether this one may change the note. */
function toNote(row, account) {
  return {
    id: row.id,
    brand: row.brand,
    body: row.body,
    urgent: Boolean(row.urgent),
    author: row.author_name || 'Unknown',
    mine: Boolean(account && row.author_id && row.author_id === account.id),
    canEdit: canChange(account, row),
    canHide: isAdmin(account),
    // Only admins ever receive hidden notes, so only they see who hid one.
    hidden: Boolean(row.hidden),
    hiddenBy: row.hidden ? row.hidden_by_name || '' : '',
    hiddenAt: row.hidden ? row.hidden_at : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function check(error) {
  if (error) throw new Error(error.message);
}

async function findNote(id, brand, account) {
  if (!UUID_RE.test(String(id || ''))) throw fail(404, 'Note not found.');
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).eq('id', id).eq('brand_key', brandKey(brand)).maybeSingle();
  check(error);
  if (!data || (data.hidden && !isAdmin(account))) throw fail(404, 'Note not found.');
  return data;
}

function createBrandNotesRouter() {
  const router = express.Router();

  router.get('/', wrap(async (req, res) => {
    const brand = brandFrom(req);
    let query = supabase
      .from(TABLE)
      .select(COLUMNS)
      .eq('brand_key', brandKey(brand));
    if (!isAdmin(req.account)) query = query.eq('hidden', false); // hidden notes: admins only
    const { data, error } = await query
      .order('urgent', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(MAX_NOTES);
    check(error);
    res.json({ brand, notes: (data || []).map((row) => toNote(row, req.account)) });
  }));

  router.post('/', wrap(async (req, res) => {
    const brand = brandFrom(req);
    const body = cleanBody(req.body.body);
    const account = req.account;
    const row = {
      brand,
      brand_key: brandKey(brand),
      body,
      urgent: req.body.urgent === true,
      author_id: account.id,
      author_name: account.name || account.email || '',
    };
    const { data, error } = await supabase.from(TABLE).insert(row).select(COLUMNS).single();
    check(error);
    res.status(201).json({ note: toNote(data, account) });
  }));

  router.post('/restore', wrap(async (req, res) => {
    const brand = brandFrom(req);
    const note = req.body.note;
    if (!note || typeof note !== 'object' || !UUID_RE.test(String(note.id || ''))) throw fail(400, 'Nothing to restore.');
    if (brandKey(note.brand) !== brandKey(brand)) throw fail(404, 'Note not found.');
    const { data: existing, error: findError } = await supabase.from(TABLE).select('id').eq('id', note.id).maybeSingle();
    check(findError);
    if (existing) return res.json({ ok: true, alreadyThere: true });
    const account = req.account;
    // The restored note keeps its author: the id kept at delete time, else (after a restart) the caller if it was theirs.
    const authorId = lastRemoved.get(note.id) || (note.mine ? account.id : null);
    if (!canChange(account, { author_id: authorId })) throw fail(403, 'Not available for your role.');
    const row = {
      id: note.id,
      brand,
      brand_key: brandKey(brand),
      body: cleanBody(note.body),
      urgent: note.urgent === true,
      author_id: authorId,
      author_name: typeof note.author === 'string' ? note.author.slice(0, 200) : '',
    };
    // A hidden note comes back hidden (only an admin can have deleted it).
    if (note.hidden === true && isAdmin(account)) {
      Object.assign(row, { hidden: true, hidden_by: account.id, hidden_by_name: typeof note.hiddenBy === 'string' ? note.hiddenBy.slice(0, 200) : '', hidden_at: typeof note.hiddenAt === 'string' && !Number.isNaN(Date.parse(note.hiddenAt)) ? note.hiddenAt : new Date().toISOString() });
    }
    if (typeof note.createdAt === 'string' && !Number.isNaN(Date.parse(note.createdAt))) row.created_at = note.createdAt;
    if (typeof note.updatedAt === 'string' && !Number.isNaN(Date.parse(note.updatedAt))) row.updated_at = note.updatedAt;
    const { data, error } = await supabase.from(TABLE).insert(row).select(COLUMNS).single();
    check(error);
    lastRemoved.delete(note.id);
    res.json({ ok: true, note: toNote(data, account) });
  }));

  router.patch('/:id', wrap(async (req, res) => {
    const brand = brandFrom(req);
    const current = await findNote(req.params.id, brand, req.account);
    if (!canChange(req.account, current)) throw fail(403, 'Only the person who wrote this note (or an admin) can change it.');
    if (req.body.hidden !== undefined && !isAdmin(req.account)) throw fail(403, 'Only an admin can hide or show a note.');
    const changes = { updated_at: new Date().toISOString() };
    if (req.body.body !== undefined) changes.body = cleanBody(req.body.body);
    if (req.body.urgent !== undefined) changes.urgent = req.body.urgent === true;
    if (req.body.hidden !== undefined) {
      changes.hidden = req.body.hidden === true;
      changes.hidden_by = changes.hidden ? req.account.id : null;
      changes.hidden_by_name = changes.hidden ? req.account.name || req.account.email || '' : null;
      changes.hidden_at = changes.hidden ? new Date().toISOString() : null;
      delete changes.updated_at; // hiding is not an edit of the text
    }
    const { data, error } = await supabase.from(TABLE).update(changes).eq('id', current.id).select(COLUMNS).single();
    check(error);
    res.json({ note: toNote(data, req.account) });
  }));

  router.delete('/:id', wrap(async (req, res) => {
    const brand = brandFrom(req);
    const current = await findNote(req.params.id, brand, req.account);
    if (!canChange(req.account, current)) throw fail(403, 'Only the person who wrote this note (or an admin) can delete it.');
    const { error } = await supabase.from(TABLE).delete().eq('id', current.id);
    check(error);
    if (current.author_id) {
      lastRemoved.set(current.id, current.author_id);
      if (lastRemoved.size > 200) lastRemoved.delete(lastRemoved.keys().next().value);
    }
    res.json({ ok: true, removed: toNote(current, req.account) });
  }));

  return router;
}

// note id -> author id of recently deleted notes, so an undo keeps the original author (memory only; lost on restart).
const lastRemoved = new Map();

module.exports = { createBrandNotesRouter };
