'use strict';

/**
 * Bambuddy (fork: ebrodeur/JusttPrint): import the spools of its own inventory over its API. Its
 * address and an API key are kept in the bambuddy setting, which the settings API never reads or
 * writes; browsers learn only whether a key is set. A key with only "Read status" is enough: it
 * can read the inventory and change nothing. The spools themselves go through
 * core/bambuddy-import.js, which also takes Bambuddy's CSV export.
 */

const database = require('../core/database');
const fs = require('fs');
const path = require('path');
const { importBambuddy } = require('../core/bambuddy-import');
const { parseZipPath } = require('../core/library-paths');
const { extractZipEntryBuffer } = require('../core/zip-extract');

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

/**
 * What a browser may know: the address, the address browsers open Bambuddy at when it is not the
 * same (openUrl, fork: Send to Bambuddy), whether a key is set, the last import.
 */
function status() {
  const config = read();
  return { url: config.url || '', openUrl: config.openUrl || '', keySet: !!config.apiKey, lastImport: config.lastImport || null };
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
 * Save the address, the browsers' address and the API key (left out: kept; '' or null: removed).
 * Admins only.
 * @param {{ url?: string, openUrl?: string, apiKey?: string | null }} input
 */
function save(input = {}) {
  const config = read();
  if (input.url !== undefined) config.url = cleanUrl(input.url);
  if (input.openUrl !== undefined) config.openUrl = cleanUrl(input.openUrl);
  if (input.apiKey !== undefined) {
    const key = String(input.apiKey || '').trim();
    if (key && !/^[\w.~+/=-]{16,500}$/.test(key)) throw new Error('That does not look like a Bambuddy API key');
    config.apiKey = key || null;
  }
  write(config);
  return status();
}

/** Why a request never reached Bambuddy, in words (fork). */
function unreachable(config, error) {
  const code = error.cause?.code || '';
  if (code === 'ECONNREFUSED')
    return `Nothing answers at ${config.url}: use the address Bambuddy itself runs at (not the printer's), for example http://192.168.1.10:8000`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return `JusttPrint cannot find ${new URL(config.url).hostname}: use Bambuddy's IP address instead of its name`;
  return `Could not reach Bambuddy at ${config.url}: ${code || error.message}`;
}

/**
 * Call one of Bambuddy's API paths; its JSON answer. `need` names the API key permission the
 * call takes, for the 403 message; `notFound` is the 404 message.
 * @param {{ url: string, apiKey: string }} config
 * @param {string} path
 * @param {typeof fetch} fetchImpl
 * @param {{ method?: string, body?: any, timeout?: number, need?: string, notFound?: string }} [options]
 */
async function request(config, path, fetchImpl, { method = 'GET', body, timeout = TIMEOUT_MS, need = 'Read status', notFound } = {}) {
  let response;
  try {
    response = await fetchImpl(`${config.url}${path}`, {
      method,
      body,
      headers: {
        'x-api-key': config.apiKey,
        accept: 'application/json',
        'user-agent': 'JusttPrint',
        ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {})
      },
      signal: AbortSignal.timeout(timeout)
    });
  } catch (error) {
    throw new Error(unreachable(config, error), { cause: error });
  }
  if (response.status === 401) throw new Error('Bambuddy refused the API key (401): check it, or make a new one in Bambuddy under Settings → API Keys');
  if (response.status === 403) throw new Error(`Bambuddy’s API key may not do this (403): in Bambuddy, Settings → API Keys, give it the ${need} permission`);
  if (response.status === 404) throw new Error(notFound || `Bambuddy at ${config.url} has no spool inventory (404): is this Bambuddy’s address?`);
  if (response.status === 413) throw new Error('The file is too large for Bambuddy (413)');
  if (!response.ok) throw new Error(`Bambuddy answered ${response.status}${await detail(response)}`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error('Bambuddy’s answer is too large');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Bambuddy at ${config.url} did not answer with JSON: is this Bambuddy’s address?`, { cause: error });
  }
}

/** Bambuddy's own reason for a refusal (FastAPI's { detail }), if it gave one. */
async function detail(response) {
  try {
    const found = JSON.parse(await response.text()).detail;
    return typeof found === 'string' && found ? `: ${found.slice(0, 300)}` : '';
  } catch (_) {
    return '';
  }
}

const get = (config, path, fetchImpl) => request(config, path, fetchImpl);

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

/*
 * Send to Bambuddy (fork): model files go into a "JusttPrint" folder of Bambuddy's File Manager,
 * where Bambuddy slices them (its Bambu Studio sidecar) and prints them. The API key needs Manage
 * Library. A file already there with the same name and size is not sent again.
 */
const SEND_FOLDER = 'JusttPrint';
const MAX_SEND_FILES = 20;
const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const LIBRARY = 'Manage Library';
const NO_LIBRARY = 'This Bambuddy has no File Manager (404): update Bambuddy';

/** The id of the top-level JusttPrint folder in Bambuddy's File Manager, made when missing. */
async function sendFolder(config, fetchImpl) {
  const folders = await request(config, '/api/v1/library/folders', fetchImpl, { need: LIBRARY, notFound: NO_LIBRARY });
  const found = (Array.isArray(folders) ? folders : []).find((f) => f && !f.parent_id && !f.is_external && f.name === SEND_FOLDER);
  if (found) return Number(found.id);
  const made = await request(config, '/api/v1/library/folders', fetchImpl, {
    method: 'POST',
    body: JSON.stringify({ name: SEND_FOLDER }),
    need: LIBRARY,
    notFound: NO_LIBRARY
  });
  return Number(made.id);
}

/** A library file's name and contents (a Blob); a file inside a ZIP is read out of it. */
async function readModel(filePath) {
  const info = parseZipPath(filePath);
  if (info.isZipEntry) return { name: path.basename(info.entryPath), blob: new Blob([await extractZipEntryBuffer(info.zipPath, info.entryPath)]) };
  if (!fs.existsSync(filePath)) throw new Error(`${path.basename(filePath)} is no longer there`);
  return { name: path.basename(filePath), blob: await fs.openAsBlob(filePath) };
}

/**
 * Send library files to Bambuddy. Answers { folderId, files: [{ name, id, already }], url }: url
 * opens Bambuddy's File Manager at the file (or at the folder, for several).
 * @param {string[]} filePaths library paths (checked by the caller)
 */
async function sendModels(filePaths, { fetchImpl = fetch, read: readFile = readModel } = {}) {
  const paths = (Array.isArray(filePaths) ? filePaths : []).filter((p) => typeof p === 'string' && p);
  if (!paths.length) throw new Error('No model files to send to Bambuddy');
  if (paths.length > MAX_SEND_FILES) throw new Error(`Send up to ${MAX_SEND_FILES} files to Bambuddy at a time`);
  const config = configured();
  const folderId = await sendFolder(config, fetchImpl);
  const there = await request(config, `/api/v1/library/files?folder_id=${folderId}&include_root=false`, fetchImpl, { need: LIBRARY, notFound: NO_LIBRARY });
  const files = [];
  for (const filePath of paths) {
    const { name, blob } = await readFile(filePath);
    const same = (Array.isArray(there) ? there : []).find((f) => f && f.filename === name && Number(f.file_size) === blob.size);
    if (same) {
      files.push({ name, id: Number(same.id), already: true });
      continue;
    }
    const form = new FormData();
    form.append('file', blob, name);
    const sent = await request(config, `/api/v1/library/files?folder_id=${folderId}&generate_stl_thumbnails=true`, fetchImpl, {
      method: 'POST',
      body: form,
      timeout: UPLOAD_TIMEOUT_MS,
      need: LIBRARY,
      notFound: NO_LIBRARY
    });
    files.push({ name, id: Number(sent.id), already: false });
  }
  const base = config.openUrl || config.url;
  const url = files.length === 1 ? `${base}/files?highlight=${files[0].id}` : `${base}/files?folder=${folderId}`;
  console.log(`[Bambuddy] Sent ${files.filter((f) => !f.already).length} of ${files.length} file(s) to its ${SEND_FOLDER} folder`);
  return { folderId, files, url };
}

module.exports = { status, save, test, importSpools, fetchInventory, sendModels, cleanUrl };
