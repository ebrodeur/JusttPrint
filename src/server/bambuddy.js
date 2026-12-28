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
  return {
    url: config.url || '',
    openUrl: config.openUrl || '',
    keySet: !!config.apiKey,
    lastImport: config.lastImport || null,
    importPrints: config.importPrints !== false,
    lastPrintSync: config.lastPrintSync || null,
    syncSpools: spoolsSyncOn(config),
    lastSpoolSync: config.lastSpoolSync || null
  };
}

/**
 * Bambuddy's spools kept up to date every 10 minutes (fork): an import with Update spools
 * imported before. On once spools were imported from Bambuddy, unless an admin turned it off.
 */
function spoolsSyncOn(config) {
  return config.syncSpools === undefined ? !!config.lastImport : config.syncSpools !== false;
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
 * @param {{ url?: string, openUrl?: string, apiKey?: string | null, importPrints?: boolean, syncSpools?: boolean }} input
 */
function save(input = {}) {
  const config = read();
  if (input.url !== undefined) config.url = cleanUrl(input.url);
  if (input.openUrl !== undefined) config.openUrl = cleanUrl(input.openUrl);
  if (input.importPrints !== undefined) config.importPrints = input.importPrints !== false;
  if (input.syncSpools !== undefined) config.syncSpools = input.syncSpools !== false;
  if (input.apiKey !== undefined) {
    const key = String(input.apiKey || '').trim();
    if (key && !/^[\w.~+/=-]{16,500}$/.test(key)) throw new Error('That does not look like a Bambuddy API key');
    config.apiKey = key || null;
  }
  write(config);
  startPrints();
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

/*
 * Bambuddy's prints in the print history (fork; core/bambuddy-prints.js): every 10 minutes, the
 * prints Bambuddy logged since a day before the last look (all of them the first time) are logged
 * on the library models of the same name, or merged with the ones JusttPrint logged itself. Read
 * Status is enough. On while Bambuddy is set up, unless an admin turns it off.
 */
const PRINTS_EVERY_MS = 10 * 60 * 1000;
const PRINTS_FIRST_MS = 60 * 1000;
const PRINTS_PAGE = 500;
const OVERLAP_DAYS = 2;
/** @type {NodeJS.Timeout | null} */
let printsTimer = null;
/** @type {NodeJS.Timeout | null} */
let printsFirst = null;
/** @type {Promise<any> | null} */
let printsRunning = null;

const day = (time) => new Date(time).toISOString().slice(0, 10);

/** The model a Bambuddy print's names point to (sliced-inbox.js matching), else null. */
function matchNames(db) {
  const { matchModel } = require('./sliced-inbox');
  return (names) => {
    for (const name of names) {
      try {
        const found = matchModel(db, name);
        if (found.model) return Number(found.model.id);
      } catch (_) {
        /* no models table yet */
      }
    }
    return null;
  };
}

const keyOf = (name) => require('./sliced-inbox').words(name);

/** Bambuddy's prints that ended from `from` (a date) on, every page. */
async function fetchPrintRuns(config, from, fetchImpl, now = Date.now()) {
  const to = day(now + 24 * 3600 * 1000);
  const runs = [];
  for (let offset = 0; offset < 100000; offset += PRINTS_PAGE) {
    const page = await request(config, `/api/v1/archives/prints?date_from=${from}&date_to=${to}&tz=UTC&limit=${PRINTS_PAGE}&offset=${offset}`, fetchImpl, {
      notFound: `Bambuddy at ${config.url} has no print log (404): update Bambuddy`
    });
    const items = Array.isArray(page && page.items) ? page.items : [];
    runs.push(...items);
    if (items.length < PRINTS_PAGE || runs.length >= Number(page.total || 0)) break;
  }
  return runs;
}

/** The file name and name of each new print's archive (one call per archive not seen before). */
async function fetchArchives(config, db, runs, fetchImpl) {
  const known = new Set(
    db
      .prepare('SELECT run_id FROM bambuddy_prints')
      .all()
      .map((row) => row.run_id)
  );
  const { OUTCOMES } = require('../core/bambuddy-prints');
  const ended = (run) => run && run.completed_at && OUTCOMES[String(run.status || '').toLowerCase()];
  const ids = [...new Set(runs.filter((run) => ended(run) && !known.has(Number(run.id)) && run.archive_id).map((run) => Number(run.archive_id)))];
  const archives = new Map();
  for (const id of ids) {
    try {
      const archive = await request(config, `/api/v1/archives/${id}`, fetchImpl, { notFound: 'gone' });
      archives.set(id, { filename: archive && archive.filename, print_name: archive && archive.print_name });
    } catch (_) {
      /* deleted since: its print still has a name */
    }
  }
  return archives;
}

/**
 * Bring Bambuddy's new prints into the print history now. Answers what it did:
 * { added, merged, unmatched, ignored, at }.
 */
async function syncPrints({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (printsRunning) return printsRunning;
  printsRunning = (async () => {
    const config = configured();
    const db = database.db;
    const prints = require('../core/bambuddy-prints');
    prints.ensureSchema(db);
    const from = config.printsSince ? day(Date.parse(config.printsSince) - OVERLAP_DAYS * 24 * 3600 * 1000) : '2000-01-01';
    try {
      const runs = await fetchPrintRuns(config, from, fetchImpl, now);
      const archives = await fetchArchives(config, db, runs, fetchImpl);
      prints.storeRuns(db, runs, archives, keyOf);
      const done = prints.logWaiting(db, matchNames(db));
      const summary = { ...done, at: new Date(now).toISOString() };
      const latest = read();
      latest.printsSince = summary.at;
      latest.lastPrintSync = { ...summary, error: null };
      write(latest);
      if (done.added || done.merged) {
        console.log(`[Bambuddy] Prints: ${done.added} added, ${done.merged} merged with ones logged here, ${done.unmatched} not in the library`);
        changedPrints();
      }
      return summary;
    } catch (error) {
      const latest = read();
      latest.lastPrintSync = { ...(latest.lastPrintSync || {}), error: error.message, failedAt: new Date(now).toISOString() };
      write(latest);
      throw error;
    }
  })();
  try {
    return await printsRunning;
  } finally {
    printsRunning = null;
  }
}

/** Browsers and alerts hear that prints came in, as after Log Print. */
function changedPrints() {
  for (const [module, fn] of [
    ['./low-stock-alerts', 'soon'],
    ['./personal-alerts', 'soon'],
    ['./notifications', 'checkDueReminders']
  ]) {
    try {
      require(module)[fn]();
    } catch (_) {
      /* not set up */
    }
  }
  const events = require('./events');
  events.broadcast('models-changed', { filePaths: [], by: null });
  events.broadcast('bambuddy-prints-changed');
}

/** What the Print Queue page shows: whether it is on, the last run, and the names waiting for a model. */
function printsStatus() {
  const config = read();
  const prints = require('../core/bambuddy-prints');
  const db = database.db;
  const on = !!(config.url && config.apiKey) && config.importPrints !== false;
  const match = (name) => {
    try {
      return require('./sliced-inbox').matchModel(db, name).suggestions || [];
    } catch (_) {
      return [];
    }
  };
  return {
    on,
    configured: !!(config.url && config.apiKey),
    last: config.lastPrintSync || null,
    counts: prints.counts(db),
    unmatched: prints.unmatched(db).map((row) => ({ ...row, suggestions: match(row.fileName || row.name).slice(0, 6) })),
    ignored: prints.ignoredNames(db)
  };
}

/** Log a name's prints on a library model (and the next ones of that name), or ignore it (filePath null). */
function choosePrintModel(key, filePath) {
  const db = database.db;
  let modelId = null;
  if (filePath) {
    const row = db.prepare('SELECT id FROM models WHERE filePath = ?').get(String(filePath));
    if (!row) throw new Error('That model is not in the library');
    modelId = row.id;
  }
  const done = require('../core/bambuddy-prints').choose(db, String(key), modelId, matchNames(db));
  changedPrints();
  return done;
}

function unignorePrints(key) {
  const db = database.db;
  const done = require('../core/bambuddy-prints').unignore(db, String(key), matchNames(db));
  changedPrints();
  return done;
}

/**
 * The spools again, with Update: new ones come in, and the ones imported before take Bambuddy's
 * grams used and archived. Kept in lastSpoolSync; browsers and alerts hear of a change.
 */
async function syncSpools({ fetchImpl = fetch, now = Date.now() } = {}) {
  try {
    const summary = await importSpools({ update: true }, { fetchImpl });
    const latest = read();
    latest.lastSpoolSync = { at: new Date(now).toISOString(), imported: summary.imported, updated: summary.updated, error: null };
    write(latest);
    if (summary.imported || summary.updated) {
      console.log(`[Bambuddy] Spools: ${summary.imported} new, ${summary.updated} updated from Bambuddy`);
      for (const [module, fn] of [
        ['./low-stock-alerts', 'soon'],
        ['./personal-alerts', 'soon'],
        ['./home-assistant', 'pushSoon']
      ]) {
        try {
          require(module)[fn]();
        } catch (_) {
          /* not set up */
        }
      }
      require('./events').broadcast('filament-check-changed');
    }
    return summary;
  } catch (error) {
    const latest = read();
    latest.lastSpoolSync = { ...(latest.lastSpoolSync || {}), error: error.message, failedAt: new Date(now).toISOString() };
    write(latest);
    throw error;
  }
}

/**
 * Every 10 minutes while Bambuddy is set up: its prints (unless turned off) and its spools (when
 * on). save() starts it again.
 */
function startPrints() {
  stopPrints();
  const config = read();
  if (!config.url || !config.apiKey) return;
  const prints = config.importPrints !== false;
  if (!prints && !spoolsSyncOn(config)) return;
  const run = async () => {
    const latest = read();
    if (latest.importPrints !== false) await syncPrints().catch((error) => console.warn(`[Bambuddy] Could not import prints: ${error.message}`));
    if (spoolsSyncOn(latest)) await syncSpools().catch((error) => console.warn(`[Bambuddy] Could not update spools: ${error.message}`));
  };
  const first = setTimeout(run, PRINTS_FIRST_MS);
  first.unref?.();
  printsFirst = first;
  const every = setInterval(run, PRINTS_EVERY_MS);
  every.unref?.();
  printsTimer = every;
}

function stopPrints() {
  if (printsFirst) clearTimeout(printsFirst);
  if (printsTimer) clearInterval(printsTimer);
  printsFirst = null;
  printsTimer = null;
}

module.exports = {
  status,
  save,
  test,
  importSpools,
  fetchInventory,
  sendModels,
  cleanUrl,
  syncPrints,
  syncSpools,
  printsStatus,
  choosePrintModel,
  unignorePrints,
  startPrints,
  stopPrints
};
