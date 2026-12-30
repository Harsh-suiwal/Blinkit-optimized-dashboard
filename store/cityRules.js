/**
 * Rules of the Cities screen, per brand: the settings behind "healthy stock" and the exceptions marked by hand.
 * kv "cityRules": { [brand lower-case]: { settings: { lead, spare, high, highFalling, drop, min }, exceptions: [...] } }
 *   exception: { id, product, city, kind, low, high, why, till, by, at }
 *   product '' = every product, city '' = every city; kind ok | order | none | own ("own" carries low and high, in units);
 *   till = last day it counts (YYYY-MM-DD), '' = no end. The most exact one wins (client/src/app/core/city-plan.ts).
 * Healthy stock itself is never stored: it is worked out from sales every time.
 */
const crypto = require('crypto');
const kv = require('./kv');
const { FEEDERS } = require('../parser/feederCity');

const KEY = 'cityRules';
const MAX_EXCEPTIONS = 300;
// Days for a new order to arrive, spare days on top, most days worth keeping (and when sales are falling), how far sales
// must drop to count as falling (percent), and the fewest units a month that count as selling.
const DEFAULTS = Object.freeze({ lead: 15, spare: 7, high: 60, highFalling: 40, drop: 30, min: 3 });
const LIMITS = Object.freeze({ lead: [1, 60], spare: [0, 60], high: [5, 365], highFalling: [5, 365], drop: [5, 95], min: [1, 100] });
const KINDS = new Set(['ok', 'order', 'none', 'own']);

const brandKey = (brand) => String(brand || '').trim().toLowerCase();
const bad = (message) => Object.assign(new Error(message), { status: 400 });

function entryOf(store, brand) {
  const entry = store && store[brandKey(brand)];
  return {
    settings: { ...DEFAULTS, ...(entry && entry.settings) },
    exceptions: entry && Array.isArray(entry.exceptions) ? entry.exceptions : [],
  };
}

/** { settings, exceptions } of a brand, with the defaults filled in. */
function rulesOf(brand) {
  return { ...entryOf(kv.peek(KEY, {}), brand), defaults: DEFAULTS, limits: LIMITS };
}

async function change(brand, edit) {
  const store = kv.get(KEY, {}) || {};
  const entry = entryOf(store, brand);
  edit(entry);
  store[brandKey(brand)] = entry;
  await kv.set(KEY, store);
  return rulesOf(brand);
}

/** Saves the settings given (whole numbers inside LIMITS); null puts every setting back to its default. */
function saveSettings(brand, patch) {
  return change(brand, (entry) => {
    if (patch === null) { entry.settings = { ...DEFAULTS }; return; }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad('settings are required.');
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.prototype.hasOwnProperty.call(LIMITS, key)) throw bad(`Unknown setting "${key}".`);
      const [min, max] = LIMITS[key];
      if (!Number.isInteger(value) || value < min || value > max) throw bad(`This number must be from ${min} to ${max}.`);
      entry.settings[key] = value;
    }
    // "Too much when falling" can never be above the normal limit.
    if (entry.settings.highFalling > entry.settings.high) {
      if ('highFalling' in patch && !('high' in patch)) entry.settings.high = entry.settings.highFalling;
      else entry.settings.highFalling = entry.settings.high;
    }
  });
}

/** Adds an exception; it replaces the one for the same product and city. `actor` is the signed-in account. */
function addException(brand, input, actor, today) {
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const x = { product: text(input && input.product, 300), city: text(input && input.city, 40), kind: input && input.kind, why: text(input && input.why, 200), till: text(input && input.till, 10) };
  if (!KINDS.has(x.kind)) throw bad('Pick what this should say.');
  if (x.city && !FEEDERS.includes(x.city)) throw bad('Unknown city.');
  if (!x.product && !x.city) throw bad('Pick a product or a city. To change everything, use the settings at the top.');
  if (x.till && (!/^\d{4}-\d{2}-\d{2}$/.test(x.till) || Number.isNaN(Date.parse(x.till)))) throw bad('The end date is not a date.');
  if (x.till && x.till < today) throw bad('That date has already passed.');
  if (x.kind === 'own') {
    if (!x.product || !x.city) throw bad('Own healthy stock needs one product and one city.');
    if (!Number.isInteger(input.low) || !Number.isInteger(input.high) || input.low < 1 || input.high <= input.low || input.high > 1000000) {
      throw bad('The second number must be bigger than the first.');
    }
    x.low = input.low;
    x.high = input.high;
  }
  x.id = crypto.randomUUID();
  x.by = (actor && (actor.name || actor.email)) || '';
  x.at = today;
  return change(brand, (entry) => {
    entry.exceptions = [x, ...entry.exceptions.filter((e) => !(e.product === x.product && e.city === x.city))];
    if (entry.exceptions.length > MAX_EXCEPTIONS) throw bad(`A brand can have ${MAX_EXCEPTIONS} exceptions. Remove an old one first.`);
  });
}

function removeException(brand, id) {
  return change(brand, (entry) => { entry.exceptions = entry.exceptions.filter((e) => e.id !== id); });
}

/** Forgets a brand's rules (whole-brand delete). */
async function removeBrandRules(brand) {
  const store = kv.get(KEY, {}) || {};
  if (!store[brandKey(brand)]) return false;
  delete store[brandKey(brand)];
  await kv.set(KEY, store);
  return true;
}

module.exports = { rulesOf, saveSettings, addException, removeException, removeBrandRules, DEFAULTS, LIMITS };
