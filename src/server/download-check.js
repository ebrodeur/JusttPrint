'use strict';

/**
 * Complete-download check: for a model downloaded from MakerWorld, Printables or Thingiverse,
 * which of the files the site lists are in its folder. A file counts as there when it was
 * downloaded (site_files: `file:<id>` for Printables and Thingiverse, the profile id for a
 * MakerWorld print profile, `mwfile:<folder><name>` for a MakerWorld model file), or when a
 * file of the same name and size is anywhere in the model's folder (added by hand). G-code and
 * SLA files are sliced for one printer: they are not counted unless downloaded.
 *
 * The details panel shows a model's check (get-site-details); Check Downloads runs it over every
 * downloaded model (check-site-downloads).
 */

const { fileKey } = require('../core/file-key');
const fs = require('fs');
const path = require('path');
const database = require('../core/database');

const PRINTER_KINDS = new Set(['gcode', 'sla']);
const PRINTER_EXTENSIONS = /\.(gcode|gco|bgcode|sl1|sl1s|ctb|cbddlp|goo|prz|pwm[a-z0-9]*|photon[a-z]*|lgs)$/i;
/** How deep a model folder is searched for files added by hand. */
const MAX_DEPTH = 4;
const MAX_FILES = 5000;
/** Between two models when the sites are asked again (they limit how fast a client may ask). */
const REFRESH_GAP_MS = 2500;

const isPrinterFile = (file) => PRINTER_KINDS.has(String(file.type || '').toLowerCase()) || PRINTER_EXTENSIONS.test(String(file.name || ''));

/** The id a downloaded MakerWorld model file is kept under in site_files. */
const makerWorldFileId = (file) => `mwfile:${file.folder || ''}${file.name}`;

/** The model folder a downloaded file is in: the nearest model folder above it, else its own folder. */
function modelFolderOf(filePath) {
  const modelFolders = require('./model-folders');
  let dir = path.dirname(filePath);
  for (let i = 0; i < MAX_DEPTH && dir !== path.dirname(dir); i++) {
    if (modelFolders.isModelFolder(dir)) return dir;
    dir = path.dirname(dir);
  }
  const own = path.dirname(filePath);
  return modelFolders.isMediaFolder(own) ? path.dirname(own) : own;
}

/** Every file under `dir` (to MAX_DEPTH), as "name|size" keys and names. Hidden files are left out. */
function filesIn(dir) {
  const sized = new Set();
  const names = new Set();
  let count = 0;
  const walk = (current, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || count >= MAX_FILES) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) walk(full, depth + 1);
      } else if (entry.isFile()) {
        count++;
        // By the name as a browser may spell it too (Printables: "heavy-duty-clip.stl"; core/file-key.js).
        names.add(fileKey(entry.name));
        try {
          sized.add(`${fileKey(entry.name)}|${fs.statSync(full).size}`);
        } catch (_) {
          /* gone meanwhile */
        }
      }
    }
  };
  walk(dir, 0);
  return { sized, names };
}

/**
 * One model's check from its site details and downloads (get-site-details' `downloads`):
 * { folders, files: { total, have, missing, printerSkipped }, profiles } or null when the site
 * gave no file list. `files.missing` lists [{ id, name, folder, size }]; `profiles` (MakerWorld)
 * { total, have, missing: [{ id, name }] }.
 * @param {any} details
 * @param {{ profileId: string, filePath: string }[]} downloads
 */
function checkModel(details, downloads) {
  if (!details) return null;
  const list = Array.isArray(details.files) ? details.files : [];
  if (!list.length && details.filesNeedToken) return null;
  const ids = new Set(downloads.map((d) => String(d.profileId)));
  const folders = [...new Set(downloads.map((d) => modelFolderOf(d.filePath)))];
  const onDisk = { sized: new Set(), names: new Set() };
  for (const folder of folders) {
    const found = filesIn(folder);
    for (const key of found.sized) onDisk.sized.add(key);
    for (const name of found.names) onDisk.names.add(name);
  }
  const makerWorld = details.site === 'makerworld';
  const there = (file) => {
    if (ids.has(makerWorld ? makerWorldFileId(file) : `file:${file.id}`)) return true;
    const name = fileKey(String(file.name || ''));
    return file.size ? onDisk.sized.has(`${name}|${file.size}`) : onDisk.names.has(name);
  };
  let total = 0;
  let have = 0;
  let printerSkipped = 0;
  const missing = [];
  for (const file of list) {
    const got = there(file);
    if (!got && !makerWorld && isPrinterFile(file)) {
      printerSkipped++;
      continue;
    }
    total++;
    if (got) have++;
    else missing.push({ id: file.id ? String(file.id) : null, name: file.name, folder: file.folder || null, size: file.size || null });
  }
  const result = { folders, files: { total, have, missing, printerSkipped } };
  if (makerWorld) {
    const profiles = Array.isArray(details.profiles) ? details.profiles : [];
    const missingProfiles = profiles
      .filter((p) => !ids.has(String(p.id)))
      .map((p) => ({ id: String(p.id), name: p.nameEnglish || p.name || `Profile ${p.id}` }));
    return { ...result, profiles: { total: profiles.length, have: profiles.length - missingProfiles.length, missing: missingProfiles } };
  }
  return result;
}

/** True when nothing the site lists is missing. */
const isComplete = (check) => !!check && check.files.have === check.files.total && (!check.profiles || check.profiles.have === check.profiles.total);

/** The library model to open for a site model's downloads: the one that is not a part, else the first. */
function mainFileOf(downloads) {
  const row = (filePath) => database.db.prepare('SELECT partOf FROM models WHERE filePath = ?').get(filePath);
  const inLibrary = downloads.filter((d) => row(d.filePath));
  const main = inLibrary.find((d) => !row(d.filePath).partOf) || inLibrary[0] || downloads[0];
  return main ? main.filePath : null;
}

/**
 * Check every model downloaded from a site: its kept details, or the site's list again with
 * `refresh` (slower: one model every few seconds). Answers { checked, complete, models } with
 * `models` the incomplete ones and those that could not be checked:
 * [{ key, site, title, url, mainFile, folder, files, profiles, error }].
 * @param {{ refresh?: boolean, gapMs?: number, onProgress?: ((done: number, total: number, title: string) => void) | null, getDetails?: ((url: string, options: object) => Promise<any>) | null }} [options]
 */
async function checkLibrary({ refresh = false, gapMs = REFRESH_GAP_MS, onProgress = null, getDetails = null } = {}) {
  const siteDetails = require('./site-details');
  const fetchDetails = getDetails || siteDetails.getDetails;
  siteDetails.siteFilesTable();
  const rows = database.db.prepare('SELECT DISTINCT f.key AS key, d.data AS data FROM site_files f JOIN site_details d ON d.key = f.key ORDER BY f.key').all();
  const models = [];
  let checked = 0;
  let complete = 0;
  for (let i = 0; i < rows.length; i++) {
    let kept;
    try {
      kept = JSON.parse(rows[i].data);
    } catch (_) {
      continue;
    }
    const url = kept && kept.url;
    if (!url) continue;
    if (onProgress) onProgress(i, rows.length, kept.title || url);
    // Without `refresh`, the kept details only: nothing is asked of the sites.
    /** @type {any} */
    let result = null;
    /** @type {string | null} */
    let error = null;
    if (refresh) {
      if (i > 0 && gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
      try {
        result = await fetchDetails(url, { refresh: true });
        if (result && result.stale) error = result.error || 'The site could not be reached';
      } catch (failure) {
        error = failure.message;
      }
    }
    const details = (result && result.details) || kept;
    const downloads = (result && result.downloads) || siteDetails.downloadsFor(rows[i].key);
    if (!downloads.length) continue;
    checked++;
    const check = checkModel(details, downloads);
    if (check && isComplete(check) && !error) {
      complete++;
      continue;
    }
    models.push({
      key: rows[i].key,
      site: details.site,
      title: details.titleEnglish || details.title || url,
      url,
      mainFile: mainFileOf(downloads),
      folder: check ? check.folders[0] || null : null,
      files: check ? check.files : null,
      profiles: (check && check.profiles) || null,
      error: error || (check ? null : 'The site lists no files for this model')
    });
  }
  if (onProgress) onProgress(rows.length, rows.length, '');
  return { checked, complete, models };
}

module.exports = { checkLibrary, checkModel, isComplete, isPrinterFile, makerWorldFileId, modelFolderOf };
