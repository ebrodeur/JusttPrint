'use strict';

/**
 * Bambuddy (fork: ebrodeur/JusttPrint): import the spools of its own inventory over its API. Its
 * address and an API key are kept in the bambuddy setting, which the settings API never reads or
 * writes; browsers learn only whether a key is set. A key with only "Read status" is enough: it
 * can read the inventory and change nothing. The spools themselves go through
 * core/bambuddy-import.js, which also takes Bambuddy's CSV export.
 */

const database = require('../core/database');
const { importBambuddy } = require('../core/bambuddy-import');

const KEY = 'bambuddy';
const TIMEOUT_MS = 15000;
const MAX_BYTES = 20 * 1024 * 1024;

function read() {
  try {
    const row = database.db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY);
    return row && row.value ? JSON.parse(row.value) : {};
  } catch (_) {
    return {};
  }
}

function write(config) {
  database.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(KEY, JSON.stringify(config));
}

/** What a browser may know: the address, whether a key is set, the last import. */
function status() {
  const config = read();
  return { url: config.url || '', keySet: !!config.apiKey, lastImport: config.lastImport || null };
}

/** "http://tron:8000/" → "http://tron:8000"; anything else is refused. */
function cleanUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try {
    url = new URL(/^[a-z][\w+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch (error) {
    throw new Error('Bambuddy’s address looks like http://192.168.1.10:8000', { cause: error });
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('Bambuddy’s address starts with http:// or https://');
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * Save the address and the API key (left out: kept; '' or null: removed). Admins only.
 * @param {{ url?: string, apiKey?: string | null }} input
 */
function save(input = {}) {
  const config = read();
  if (input.url !== undefined) config.url = cleanUrl(input.url);
  if (input.apiKey !== undefined) {
    const key = String(input.apiKey || '').trim();
    if (key && !/^[\w.~+/=-]{16,500}$/.test(key)) throw new Error('That does not look like a Bambuddy API key');
    config.apiKey = key || null;
  }
  write(config);
  return status();
}

/** GET one of Bambuddy's API paths as JSON. */
async function get(config, path, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(`${config.url}${path}`, {
      headers: { 'x-api-key': config.apiKey, accept: 'application/json', 'user-agent': 'JusttPrint' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (error) {
    throw new Error(`Could not reach Bambuddy at ${config.url}: ${error.cause?.code || error.message}`, { cause: error });
  }
  if (response.status === 401) throw new Error('Bambuddy refused the API key (401): check it, or make a new one in Bambuddy under Settings → API Keys');
  if (response.status === 403) throw new Error('Bambuddy’s API key may not read the inventory (403): give it the Read status permission');
  if (response.status === 404) throw new Error(`Bambuddy at ${config.url} has no spool inventory (404): is this Bambuddy’s address?`);
  if (!response.ok) throw new Error(`Bambuddy answered ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error('Bambuddy’s answer is too large');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Bambuddy at ${config.url} did not answer with JSON: is this Bambuddy’s address?`, { cause: error });
  }
}

function configured() {
  const config = read();
  if (!config.url || !config.apiKey) throw new Error('Enter Bambuddy’s address and an API key first');
  return config;
}

/** Bambuddy's spools (archived ones too) and its places by id. */
async function fetchInventory({ fetchImpl = fetch } = {}) {
  const config = configured();
  const spools = await get(config, '/api/v1/inventory/spools?include_archived=true', fetchImpl);
  if (!Array.isArray(spools)) throw new Error('Bambuddy’s spool list was not a list');
  const locations = new Map();
  try {
    const places = await get(config, '/api/v1/inventory/locations', fetchImpl);
    if (Array.isArray(places)) for (const place of places) if (place && place.id) locations.set(Number(place.id), String(place.name || ''));
  } catch (_) {
    // Older Bambuddy without places: spools still carry storage_location.
  }
  return { spools, locations };
}

/** Check the address and key: { ok, message } (an answer, not an error: a failed test is what Test is for). */
async function test({ fetchImpl = fetch } = {}) {
  try {
    const { spools } = await fetchInventory({ fetchImpl });
    const active = spools.filter((s) => !s.archived_at).length;
    return {
      ok: true,
      message: `Connected: Bambuddy has ${active} ${active === 1 ? 'spool' : 'spools'}${spools.length > active ? ` (and ${spools.length - active} archived)` : ''}.`
    };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

/**
 * Import Bambuddy's spools: from its API (no `csv`), or from the CSV its Inventory page exports.
 * @param {{ csv?: string, update?: boolean }} input
 */
async function importSpools(input = {}, { userId = null, fetchImpl = fetch } = {}) {
  const update = input.update !== false;
  if (typeof input.csv === 'string') return importBambuddy(database.db, input.csv, { userId, update });
  const { spools, locations } = await fetchInventory({ fetchImpl });
  const summary = importBambuddy(database.db, spools, { userId, update, locations });
  const config = read();
  config.lastImport = { at: new Date().toISOString(), imported: summary.imported, updated: summary.updated };
  write(config);
  return summary;
}

module.exports = { status, save, test, importSpools, fetchInventory, cleanUrl };
