'use strict';

/**
 * Downloading LEGO sets from BrickForge (brickforge.xyz) into the library: Add LEGO Set.
 *
 * BrickForge has no account and no published API; JusttPrint asks what its own pages ask, at the
 * pace they do (the wait BrickForge gives between progress checks), and only brickforge.xyz (and
 * Rebrickable's picture server for the set's photo). A set is converted on request: the request
 * waits in BrickForge's queue, the parts are converted, then a ZIP is ready for 2 hours. Sets the
 * Parts Library has finished are ready to download at once.
 *
 * The ZIP goes into a folder of its own in the Upload folder ("[BrickForge] LEGO [10281-1] Bonsai
 * Tree" with the usual folder format): its 3MF projects become the model (src/core/brickforge.js
 * planFiles), the parts list goes to other/, and the files keep BrickForge's names.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const database = require('../core/database');
const core = require('../core/brickforge');
const { httpsFetch, readLimited, USER_AGENT } = require('./link-import');

const TIMEOUT_MS = 20000;
/** The longest a set may take on BrickForge (queue and conversion), before JusttPrint stops waiting. */
const MAX_WAIT_MS = 3 * 3600 * 1000;
const MIN_POLL_MS = 2000;
const MAX_POLL_MS = 60000;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const PICTURE_HOSTS = ['cdn.rebrickable.com'];

/** 1, or 0 in tests: no waiting between progress checks. */
let pollScale = 1;

/** Imports running now, by set and source: stopping one cancels BrickForge's request too. */
const running = new Map();

const runKey = (source, set) => `${core.sourceOf(source)}:${set}`;

function siteError(message, extra = {}) {
  return Object.assign(new Error(message), extra);
}

/**
 * A BrickForge answer as JSON: { status, ok, data, headers }.
 * @param {typeof httpsFetch} fetchImpl
 * @param {string} apiPath
 * @param {{ method?: string, body?: object | null, raw?: { body: Buffer, type: string } | null, token?: string | null, signal?: AbortSignal | null, headers?: Record<string, string> }} [options]
 *   `raw`: a body sent as it is (a file upload), with its content type.
 * @returns {Promise<{ status: number, ok: boolean, data: any, headers: Headers }>}
 */
async function call(fetchImpl, apiPath, { method = 'GET', body = null, raw = null, token = null, signal = null, headers = {} } = {}) {
  const response = await fetchImpl(`${core.HOST}${apiPath}`, {
    method,
    headers: {
      'user-agent': USER_AGENT,
      accept: 'application/json',
      ...(raw ? { 'content-type': raw.type, 'content-length': String(raw.body.length) } : body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: raw ? raw.body : body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS)
  });
  const text = (await readLimited(response, MAX_JSON_BYTES)).toString('utf8');
  if (/<title>\s*Just a moment/i.test(text)) throw siteError('BrickForge asked for a browser check and did not answer. Try again later');
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (_) {
    if (response.ok) throw siteError(`BrickForge did not answer as expected (${response.status})`);
  }
  return { status: response.status, ok: response.ok, data, headers: response.headers };
}

/** BrickForge's own words for what went wrong, else `fallback`. */
function errorMessage(data, fallback) {
  if (data && data.error && typeof data.error === 'object' && data.error.message) return String(data.error.message);
  if (data && typeof data.error === 'string') return data.error;
  return fallback;
}

/**
 * A set, as the import dialog shows it before downloading: { set, name, parts, image, partsLibrary,
 * existing }. `partsLibrary`: what the Parts Library has of it ({ available, total, missing,
 * complete, ready: ['bambu', 'none'], minifigures, stickers }), or null when it cannot say.
 * `existing`: library models whose source is this set, per source.
 * @param {string} ref a set number or a set's page
 */
async function lookUp(ref, { fetchImpl = httpsFetch } = {}) {
  const wanted = core.parseSetRef(ref);
  if (!wanted) throw siteError('Not a LEGO set number (such as 10281 or 10281-1) or a set page', { notFound: true });
  const preview = await call(fetchImpl, `/preview_set/${encodeURIComponent(wanted)}`);
  if (preview.status === 404 || (!preview.ok && preview.data && preview.data.error)) {
    throw siteError(errorMessage(preview.data, `BrickForge has no set ${wanted}`), { notFound: preview.status === 404 });
  }
  if (!preview.ok) throw siteError(`BrickForge answered ${preview.status}`);
  const set = core.parseSetRef(String(preview.data.set_number || '')) || wanted;
  /** @type {ReturnType<typeof partsCoverage> | null} */
  let partsLibrary = null;
  try {
    const check = await call(fetchImpl, `/brickforge-parts/check/${encodeURIComponent(set)}`);
    if (check.ok) partsLibrary = partsCoverage(check.data);
  } catch (_) {
    /* the converter still works */
  }
  return {
    set,
    name: String(preview.data.name || '').trim() || null,
    parts: Number(preview.data.parts) || null,
    image: allowedPicture(preview.data.image) ? String(preview.data.image) : null,
    partsLibrary,
    existing: existingModels(set)
  };
}

/** What the Parts Library has of a set, from its check answer. @param {any} data */
function partsCoverage(data) {
  const complete = !!data.listed_complete;
  const total = Number(data.build_total_unique || data.total_unique) || 0;
  const available = complete ? total : Number(data.build_available_unique ?? data.available_unique) || 0;
  const missing = complete ? [] : (data.build_missing_numbers || data.missing_numbers || []).map(String);
  const ready = data.ready_downloads || {};
  const count = (list) => (Array.isArray(list) ? list.length : 0);
  return {
    available,
    total,
    missing,
    complete,
    ready: [ready.bambu ? 'bambu' : null, ready.stl ? 'none' : null].filter(Boolean),
    readyPaths: { bambu: typeof ready.bambu === 'string' ? ready.bambu : null, none: typeof ready.stl === 'string' ? ready.stl : null },
    minifigures: count(data.minifigures),
    stickers: count(data.sticker_numbers)
  };
}

const allowedPicture = (raw) => {
  try {
    const url = new URL(String(raw || ''));
    return url.protocol === 'https:' && PICTURE_HOSTS.includes(url.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
};

/** Library models from this set: { converter: [{ filePath, fileName }], parts: [...] }. */
function existingModels(set) {
  const out = { converter: [], parts: [] };
  if (!database.db) return out;
  for (const source of /** @type {('converter' | 'parts')[]} */ (['converter', 'parts'])) {
    const url = core.SOURCES[source].url(set);
    // The main models only (a set's other 3MF projects are its parts), where parts exist.
    const notPart = require('../core/model-parts').notPartSql(database.db);
    out[source] = database.db.prepare(`SELECT filePath, fileName FROM models WHERE source = ? AND ${notPart} ORDER BY id LIMIT 5`).all(url);
  }
  return out;
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(stoppedError());
    const timer = setTimeout(resolve, ms);
    if (signal)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(stoppedError());
        },
        { once: true }
      );
    return undefined;
  });

const stoppedError = () => siteError('Stopped', { code: 'STOPPED' });

/** How long BrickForge asks to wait before the next progress check. */
function pollDelay(headers, data) {
  const fromHeader = Number(headers && headers.get && headers.get('retry-after'));
  const fromBody = Number(data && data.poll_after_seconds);
  const seconds = fromHeader > 0 ? fromHeader : fromBody > 0 ? fromBody : 5;
  return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, seconds * 1000)) * pollScale;
}

/**
 * A multipart/form-data body (what a browser sends for a file upload): { body, type }.
 * @param {Record<string, string>} fields
 * @param {{ field: string, name: string, data: Buffer }} file
 */
function multipart(fields, file) {
  const boundary = `----JusttPrint${crypto.randomBytes(12).toString('hex')}`;
  const quoted = (text) => String(text).replace(/["\r\n\\]/g, '_');
  const parts = Object.entries(fields).map(([name, value]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${quoted(name)}"\r\n\r\n${value}\r\n`)
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(file.field)}"; filename="${quoted(file.name)}"\r\nContent-Type: application/octet-stream\r\n\r\n`
    ),
    Buffer.from(file.data),
    Buffer.from(`\r\n--${boundary}--\r\n`)
  );
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` };
}

/**
 * Ask BrickForge to make the set's files and wait until they are ready: the address of the ZIP,
 * and what was converted ({ url, converted }). A Parts Library set that is ready is not made again.
 * `moc`: a custom model's parts list file instead of a set ({ fileName, data }), made the same way.
 * @param {{ source: string, set?: string | null, moc?: { fileName: string, data: Buffer } | null, format: string, coverage?: any }} request
 * @param {{ fetchImpl?: typeof httpsFetch, signal?: AbortSignal | null, onStatus?: (text: string) => void, job?: any }} [options]
 */
async function filesReady(
  { source, set = null, moc = null, format, coverage = null },
  { fetchImpl = httpsFetch, signal = null, onStatus = () => {}, job = {} } = {}
) {
  const what = moc ? 'model' : 'set';
  const ready = coverage && coverage.readyPaths && coverage.readyPaths[format];
  if (core.sourceOf(source) === 'parts' && ready && /^\/brickforge-parts\/ready\//.test(ready)) {
    return { url: `${core.HOST}${ready}`, converted: coverage.total ? { done: coverage.available, total: coverage.total } : null };
  }
  onStatus('Asking BrickForge for the files');
  const parts = core.sourceOf(source) === 'parts';
  const endpoint = moc
    ? parts
      ? '/api/v2/conversions/brickforge-parts-mocs'
      : '/api/v2/conversions/mocs'
    : parts
      ? '/api/v2/conversions/brickforge-parts-sets'
      : '/api/v2/conversions/sets';
  // The converter makes a custom model's 3MF for Bambu Studio and Orca Slicer both; the Parts Library as asked.
  /** @type {Record<string, string>} */
  const fields = parts ? { resolution: 'standard', three_mf_format: format } : { resolution: 'standard' };
  const created = await call(fetchImpl, endpoint, {
    method: 'POST',
    ...(moc
      ? { raw: multipart(fields, { field: 'file', name: moc.fileName, data: moc.data }) }
      : { body: { set_number: set, resolution: 'standard', three_mf_format: format } }),
    headers: { 'idempotency-key': crypto.randomUUID() },
    signal
  });
  if (!created.ok || !created.data.task_id || !created.data.subscriber_token) {
    throw siteError(errorMessage(created.data, `BrickForge could not start the ${what} (${created.status})`));
  }
  const task = String(created.data.task_id);
  const token = String(created.data.subscriber_token);
  job.cancel = () => call(fetchImpl, `/api/v2/conversions/${encodeURIComponent(task)}/subscription`, { method: 'DELETE', token }).catch(() => null);
  const started = Date.now();
  let data = created.data;
  let delay = pollDelay(created.headers, data);
  let failures = 0;
  while (data.status !== 'SUCCESS') {
    if (['FAILURE', 'CANCELLED', 'EXPIRED'].includes(data.status)) {
      throw siteError(
        errorMessage(
          data,
          data.status === 'EXPIRED' ? 'BrickForge let the files expire' : `BrickForge could not make the ${what} (${data.status.toLowerCase()})`
        )
      );
    }
    if (Date.now() - started > MAX_WAIT_MS) throw siteError('BrickForge took more than 3 hours. Try again later');
    onStatus(core.progressText(data));
    await sleep(delay, signal);
    try {
      const polled = await call(fetchImpl, `/api/v2/conversions/${encodeURIComponent(task)}`, { token, signal });
      if (!polled.ok) throw siteError(errorMessage(polled.data, `BrickForge answered ${polled.status}`));
      data = polled.data;
      delay = pollDelay(polled.headers, data);
      failures = 0;
    } catch (error) {
      if (error.code === 'STOPPED' || (signal && signal.aborted)) throw stoppedError();
      // A few missed checks in a row are only a busy server; more is an error.
      if (++failures >= 5) throw error;
      delay = Math.min(MAX_POLL_MS * pollScale, delay * 2);
    }
  }
  job.cancel = null;
  const progress = data.progress || {};
  const grant = await call(fetchImpl, `/api/v2/conversions/${encodeURIComponent(task)}/downloads`, { method: 'POST', token, signal });
  if (!grant.ok || !grant.data.artifact_id || !grant.data.grant) throw siteError(errorMessage(grant.data, 'BrickForge did not give the download'));
  return {
    url: `${core.HOST}/api/v2/artifacts/${encodeURIComponent(grant.data.artifact_id)}/download?grant=${encodeURIComponent(grant.data.grant)}`,
    converted: progress.total_parts ? { done: Number(progress.completed_parts) || 0, total: Number(progress.total_parts) } : null
  };
}

/**
 * Put a set's ZIP into its folder (planFiles): 3MF projects (or, without them, the STL files with
 * their color folders) into `target`, the rest into other/; the ZIP itself into other/ when it holds
 * STL files that were not unpacked, else removed. A file already there with the same size is kept.
 * Answers { models: [rel], other: [rel], main, zip } (`zip`: the kept ZIP's path relative to `target`).
 * @param {string} target
 * @param {string} zipPath
 * @param {string} zipName the name to keep the ZIP under
 */
async function unpackSet(target, zipPath, zipName) {
  const StreamZip = require('node-stream-zip');
  const { safeEntryPath } = require('./makerworld-zip');
  const { placeWithoutReplacing } = require('./uploads');
  const zip = new StreamZip.async({ file: zipPath, skipEntryNameValidation: true });
  const placed = {
    models: /** @type {string[]} */ ([]),
    other: /** @type {string[]} */ ([]),
    main: /** @type {string | null} */ (null),
    zip: /** @type {string | null} */ (null)
  };
  let plan;
  try {
    const entries = Object.values(await zip.entries()).filter((entry) => !entry.isDirectory);
    const byRel = new Map();
    for (const entry of entries) {
      const rel = safeEntryPath(entry.name);
      if (rel && !byRel.has(rel)) byRel.set(rel, entry);
    }
    if (byRel.size > 20000) throw siteError('The set has more than 20,000 files');
    plan = core.planFiles([...byRel.keys()]);
    const put = async (rel, into, name) => {
      const entry = byRel.get(rel);
      if (!path.resolve(into).startsWith(path.resolve(target))) return null;
      fs.mkdirSync(into, { recursive: true });
      const existing = path.join(into, name);
      if (fs.existsSync(existing) && fs.statSync(existing).size === Number(entry.size)) return existing;
      const tempPath = path.join(into, `.justtprint-${crypto.randomBytes(6).toString('hex')}.part`);
      try {
        await zip.extract(entry.name, tempPath);
        return placeWithoutReplacing(tempPath, into, name);
      } finally {
        fs.rmSync(tempPath, { force: true });
      }
    };
    for (const rel of plan.models) {
      const file = await put(rel, path.join(target, path.dirname(rel)), path.basename(rel));
      if (!file) continue;
      const own = path.relative(target, file);
      placed.models.push(own);
      if (rel === plan.main) placed.main = own;
    }
    for (const rel of plan.other) {
      const file = await put(rel, path.join(target, 'other'), path.basename(rel));
      if (file) placed.other.push(path.relative(target, file));
    }
  } finally {
    await zip.close();
  }
  if (plan.keepZip) {
    const { plainName } = require('./site-files');
    const into = path.join(target, 'other');
    const name = plainName(zipName, 'set.zip');
    fs.mkdirSync(into, { recursive: true });
    // Downloaded again: the same ZIP is kept once.
    const same = path.join(into, name);
    if (fs.existsSync(same) && fs.statSync(same).size === fs.statSync(zipPath).size) {
      fs.rmSync(zipPath, { force: true });
      placed.zip = path.relative(target, same);
    } else placed.zip = path.relative(target, placeWithoutReplacing(zipPath, into, name));
  } else fs.rmSync(zipPath, { force: true });
  return placed;
}

/** The library folder of an earlier download of this set (same source), when JusttPrint can still write to it. */
function earlierFolder(sourceUrl, ctx) {
  const modelFolders = require('./model-folders');
  const rows = database.db.prepare("SELECT filePath FROM models WHERE source = ? AND filePath NOT LIKE 'url::%' ORDER BY id DESC").all(sourceUrl);
  for (const { filePath } of rows) {
    const folder = modelFolders.folderOfFile(filePath);
    if (!folder) continue;
    try {
      return require('./uploads').checkWritableFolder(folder, ctx);
    } catch (_) {
      /* moved, or read-only: the next one, else a new folder */
    }
  }
  return null;
}

/** The ZIP's own name, from the download's answer, else `fallback` ("10281-1 Bonsai Tree.zip"); `fallback` when BrickForge's name is only a number ("moc-b539c6606b05.zip"). */
function zipNameOf(headers, fallback) {
  const disposition = String((headers && headers.get && headers.get('content-disposition')) || '');
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  let given = match ? match[1].trim() : '';
  try {
    given = decodeURIComponent(given);
  } catch (_) {
    /* kept as written */
  }
  return /\.zip$/i.test(given) && !/^moc-[0-9a-f]+\.zip$/i.test(given) ? given : fallback;
}

/**
 * Run one download (a set or a custom model) as a job that Stop can end: `work(job)` gets
 * { controller, cancel }, where `cancel` (set while BrickForge is working) cancels BrickForge's request.
 * @template T
 * @param {string} key
 * @param {string} busyMessage
 * @param {(job: { cancel: (() => Promise<any>) | null, controller: AbortController }) => Promise<T>} work
 * @returns {Promise<T>}
 */
async function asJob(key, busyMessage, work) {
  if (running.has(key)) throw siteError(busyMessage);
  const controller = new AbortController();
  /** @type {{ cancel: (() => Promise<any>) | null, controller: AbortController }} */
  const job = { cancel: null, controller };
  running.set(key, job);
  try {
    return await work(job);
  } catch (error) {
    if (controller.signal.aborted || error.code === 'STOPPED') {
      if (job.cancel) await job.cancel();
      throw stoppedError();
    }
    throw error;
  } finally {
    running.delete(key);
  }
}

/**
 * The files BrickForge made, into the library: the ZIP downloaded into `target` and unpacked
 * (unpackSet), the folder scanned (one model, the others its parts), the main model's title and
 * description, and the picture (when there is one) as the cover. Answers what importSet answers.
 * @param {{ target: string, details: any, link: { site: string, id: string, url: string }, ready: { url: string, converted: { done: number, total: number } | null },
 *   title: string, description: string, image?: string | null, imageName?: string, zipName: string, label: string, missing?: string[], keep?: { name: string, data: Buffer } | null }} what
 * @param {{ fetchImpl: typeof httpsFetch, controller: AbortController, onStatus: (text: string) => void, onProgress: ((received: number, total: number | null) => void) | null, ctx: any }} options
 */
async function deliver(what, { fetchImpl, controller, onStatus, onProgress, ctx }) {
  const { maxUploadBytes, notAddedFiles, placeWithoutReplacing } = require('./uploads');
  const siteDetails = require('./site-details');
  const { target, details, link, ready } = what;
  const tempPath = path.join(target, `.justtprint-${crypto.randomBytes(6).toString('hex')}.part`);
  /** @type {any} */
  let headers = null;
  const fetchKeepingHeaders = /** @type {typeof httpsFetch} */ (
    async (url, options) => {
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      headers = response.headers;
      return response;
    }
  );
  onStatus('Downloading the files');
  let placed;
  try {
    await siteDetails.saveTo(ready.url, tempPath, { fetchImpl: fetchKeepingHeaders, maxBytes: maxUploadBytes(), onProgress });
    onStatus('Unpacking the files');
    placed = await unpackSet(target, tempPath, zipNameOf(headers, what.zipName));
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    if (controller.signal.aborted) throw stoppedError();
    throw error;
  }
  if (!placed.models.length) throw siteError('BrickForge’s download holds no 3MF or STL files');
  // A custom model's parts list, as it was uploaded, stays with it.
  if (what.keep) {
    const { plainName } = require('./site-files');
    const into = path.join(target, 'other');
    const name = plainName(what.keep.name, 'parts-list');
    fs.mkdirSync(into, { recursive: true });
    const same = path.join(into, name);
    if (!(fs.existsSync(same) && fs.readFileSync(same).equals(what.keep.data))) {
      const temp = path.join(into, `.justtprint-${crypto.randomBytes(6).toString('hex')}.part`);
      fs.writeFileSync(temp, what.keep.data);
      placeWithoutReplacing(temp, into, name);
    }
    placed.other.push(path.join('other', name));
  }

  onStatus('Adding it to the library');
  const finished = await siteDetails.finishFolder(target, details, link, placed.main, ctx);
  if (finished.mainFile) {
    database.db
      .prepare(
        `UPDATE models SET
          title = CASE WHEN title IS NULL OR title = '' OR title = ? THEN ? ELSE title END,
          description = CASE WHEN description IS NULL OR description = '' THEN ? ELSE description END
        WHERE filePath = ?`
      )
      .run(path.basename(finished.mainFile).replace(/\.[^.]+$/, ''), what.title, what.description, finished.mainFile);
  }
  // The set's photo (Rebrickable's) becomes the folder's cover, and so the model's first picture.
  if (what.image) {
    const modelFolders = require('./model-folders');
    try {
      const name = await modelFolders.saveFromSite(target, what.image, what.imageName || null, {
        fetchImpl,
        allowedHost: allowedPicture,
        maxBytes: 20 * 1024 * 1024,
        kind: 'image'
      });
      await modelFolders.coverIfNone(target, { preferred: name });
      // A main model in a color folder (STL files only) is not directly in the set's folder,
      // where the cover goes by itself: it gets the photo first too.
      if (finished.mainFile && path.dirname(finished.mainFile) !== target) {
        const row = database.db.prepare('SELECT cover_thumbnail FROM model_folders WHERE path = ?').get(modelFolders.folderKey(target));
        if (row && row.cover_thumbnail) modelFolders.putFirst(finished.mainFile, row.cover_thumbnail, null);
      }
    } catch (error) {
      console.warn(`[BrickForge] ${what.label}: no picture: ${error.message}`);
    }
  }
  const converted = ready.converted;
  const missing = what.missing || [];
  const notConverted = converted && converted.done < converted.total ? converted.total - converted.done : 0;
  const warning =
    converted && notConverted
      ? `${notConverted} of ${converted.total} part types could not be converted: the parts list (under Other Files) marks them in red`
      : missing.length
        ? `${missing.length} of the set's part types are not in the Parts Library yet`
        : null;
  const notAdded = notAddedFiles(
    placed.models.map((rel) => path.join(target, rel)),
    'its file type is not scanned (Settings → Scanning → File Types)'
  );
  console.log(`[BrickForge] ${what.label}: ${placed.models.length} model file(s) into ${target}`);
  return { folder: target, ...finished, saved: placed.models, other: placed.other, zip: placed.zip, converted, warning, notAdded };
}

/**
 * Download a LEGO set from BrickForge into a folder of its own in `folder` (the Upload folder), or
 * the folder of an earlier download of the same set and source. Answers { folder, set, name,
 * mainFile, inLibrary, saved, other, zip, warning, converted, notAdded }.
 * @param {{ set: string, source?: string, format?: string, folder: string }} request
 * @param {{ fetchImpl?: typeof httpsFetch, onStatus?: (text: string) => void, onProgress?: ((received: number, total: number | null) => void) | null }} [options]
 */
async function importSet(
  { set: ref, source: wantedSource = 'converter', format: wantedFormat = 'bambu', folder },
  { fetchImpl = httpsFetch, onStatus = () => {}, onProgress = null } = {}
) {
  const source = core.sourceOf(wantedSource);
  const format = core.formatFor(source, wantedFormat);
  const set = core.parseSetRef(ref);
  if (!set) throw siteError('Not a LEGO set number (such as 10281 or 10281-1)');
  return asJob(runKey(source, set), `Set ${set} is already being downloaded`, async (job) => {
    const { checkWritableFolder } = require('./uploads');
    const ctx = require('./path-context').networkPathContext();
    const parent = checkWritableFolder(folder, ctx);

    onStatus('Looking up the set');
    const info = await lookUp(set, { fetchImpl });
    if (source === 'parts' && info.partsLibrary && !info.partsLibrary.available) {
      throw siteError('The BrickForge Parts Library has none of this set’s pieces yet');
    }
    const ready = await filesReady({ source, set: info.set, format, coverage: info.partsLibrary }, { fetchImpl, signal: job.controller.signal, onStatus, job });
    const sourceUrl = core.SOURCES[source].url(info.set);
    const details = core.folderDetails({ source, set: info.set, name: info.name });
    const target = earlierFolder(sourceUrl, ctx) || require('./site-details').makeModelFolder(parent, details);
    const missing = source === 'parts' && info.partsLibrary ? info.partsLibrary.missing : [];
    const result = await deliver(
      {
        target,
        details,
        link: { site: details.site, id: info.set, url: sourceUrl },
        ready,
        title: `${info.set} ${info.name || 'LEGO set'}`,
        description: core.describeSet({ source, set: info.set, name: info.name, parts: info.parts, format, converted: ready.converted, missing }),
        image: info.image,
        imageName: `${info.set}.jpg`,
        zipName: `${info.set}${info.name ? ` ${info.name}` : ''}.zip`,
        label: `${info.set} (${core.SOURCES[source].label}, ${format})`,
        missing
      },
      { fetchImpl, controller: job.controller, onStatus, onProgress, ctx }
    );
    return { ...result, set: info.set, name: info.name };
  });
}

/** The largest parts list file a custom model may have (a Studio .io file holds a picture too). */
const MAX_MOC_BYTES = 20 * 1024 * 1024;

/**
 * Make a custom model (a MOC) printable with BrickForge from its parts list file (Studio .io,
 * LDraw .ldr, BrickStore .bsx, BrickLink .xml, .csv or .pbg) into a folder of its
 * own in `folder` (the Upload folder), or the folder of an earlier one of the same name and source.
 * The parts list file is kept under Other Files. Answers { folder, name, mainFile, inLibrary, saved,
 * other, zip, warning, converted, notAdded }.
 * @param {{ fileName: string, data: string | Buffer, name?: string | null, source?: string, format?: string, folder: string }} request
 *   `data`: the file (base64, or a data URL); `name`: the model's name (the file's name without its extension when not given).
 * @param {{ fetchImpl?: typeof httpsFetch, onStatus?: (text: string) => void, onProgress?: ((received: number, total: number | null) => void) | null }} [options]
 */
async function importMoc(
  { fileName, data, name: wantedName = null, source: wantedSource = 'converter', format: wantedFormat = 'bambu', folder },
  { fetchImpl = httpsFetch, onStatus = () => {}, onProgress = null } = {}
) {
  const source = core.sourceOf(wantedSource);
  const format = core.formatFor(source, wantedFormat);
  if (!core.isMocFile(fileName)) throw siteError(`Not a parts list BrickForge reads (${core.MOC_EXTENSIONS.join(', ')})`);
  const text = Buffer.isBuffer(data) ? '' : String(data || '');
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(text.startsWith('data:') ? text.slice(text.indexOf(',') + 1) : text, 'base64');
  if (!bytes.length) throw siteError('The parts list file is empty');
  if (bytes.length > MAX_MOC_BYTES) throw siteError('The parts list file is larger than 20 MB');
  const name = core.mocName(wantedName || fileName);
  return asJob(`${source}:moc:${name.toLowerCase()}`, `${name} is already being made`, async (job) => {
    const { checkWritableFolder } = require('./uploads');
    const ctx = require('./path-context').networkPathContext();
    const parent = checkWritableFolder(folder, ctx);
    const ready = await filesReady(
      { source, moc: { fileName: require('./site-files').plainName(fileName, 'model.ldr'), data: bytes }, format },
      {
        fetchImpl,
        signal: job.controller.signal,
        onStatus,
        job
      }
    );
    const sourceUrl = core.SOURCES[source].mocUrl(name);
    const details = core.mocFolderDetails({ source, name });
    const target = earlierFolder(sourceUrl, ctx) || require('./site-details').makeModelFolder(parent, details);
    const result = await deliver(
      {
        target,
        details,
        link: { site: details.site, id: name, url: sourceUrl },
        ready,
        title: name,
        description: core.describeMoc({ source, name, fileName, format, converted: ready.converted }),
        zipName: `${name}.zip`,
        label: `${name} (custom model, ${core.SOURCES[source].label})`,
        keep: { name: fileName, data: bytes }
      },
      { fetchImpl, controller: job.controller, onStatus, onProgress, ctx }
    );
    return { ...result, name };
  });
}

/**
 * Stop a download (BrickForge's request is cancelled too): { set } or { moc } (the custom model's
 * name), and its source. False when none is running.
 * @param {{ set?: string | null, moc?: string | null, source?: string }} which
 */
function stop({ set = null, moc = null, source = 'converter' }) {
  const key = moc ? `${core.sourceOf(source)}:moc:${core.mocName(moc).toLowerCase()}` : runKey(source, core.parseSetRef(String(set || '')) || String(set));
  const job = running.get(key);
  if (!job) return false;
  job.controller.abort();
  return true;
}

/** For tests: 0 checks progress without waiting. */
const setPollScale = (scale) => {
  pollScale = scale;
};

module.exports = { filesReady, importMoc, importSet, lookUp, multipart, partsCoverage, pollDelay, setPollScale, stop, unpackSet, zipNameOf };
