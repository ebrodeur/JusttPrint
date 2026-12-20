'use strict';

/**
 * Files uploaded with Upload (not a model's own Upload to Library) that are a model already in
 * the library as an online model (fork: ebrodeur/JusttPrint). MakerWorld and Printables let only a
 * browser download files, so the files often come in through Upload: they are matched to the
 * site's file list kept for each online model (by name as a browser spells it, and size), or by
 * the model number Printables puts in front of its PDFs ("973855-….pdf"). A zip is matched by the
 * files in it. One clear match: the files go to that model, as Upload to Library does.
 */

const fs = require('fs');
const path = require('path');
const database = require('../core/database');
const { fileKey } = require('../core/file-key');
const { linkKey, parseModelLink, SITES } = require('../core/link-import');

const SITES_WITH_FILES = new Set(['makerworld', 'printables', 'thingiverse']);
const MAX_ZIP_ENTRIES = 5000;

/** The site's details kept for a model, or null. */
function keptDetails(statement, key) {
  try {
    const found = statement.get(key);
    return found ? JSON.parse(found.data) : null;
  } catch (_) {
    return null;
  }
}

/** A file's size, or null when it is gone. */
function sizeOf(file) {
  try {
    return fs.statSync(file).size;
  } catch (_) {
    return null;
  }
}

/** The online models of MakerWorld, Printables and Thingiverse with their kept file lists. */
function onlineModels() {
  const rows = database.db.prepare("SELECT id, source FROM models WHERE filePath LIKE 'url::%' AND source IS NOT NULL AND source != ''").all();
  const kept = require('./site-details').siteFilesTable().prepare('SELECT data FROM site_details WHERE key = ?');
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const link = parseModelLink(row.source);
    if (!link || !SITES_WITH_FILES.has(link.site)) continue;
    const key = linkKey(link);
    if (seen.has(key)) continue;
    seen.add(key);
    const details = keptDetails(kept, key);
    out.push({ link, key, details, files: details && Array.isArray(details.files) ? details.files : [] });
  }
  return out;
}

/** The uploaded files as { name, size }, a zip's files instead of the zip. */
async function uploadedFiles(paths) {
  const out = [];
  for (const file of paths) {
    const size = sizeOf(file);
    if (size === null) continue;
    if (/\.zip$/i.test(file)) {
      const StreamZip = require('node-stream-zip');
      const zip = new StreamZip.async({ file, skipEntryNameValidation: true });
      try {
        const entries = Object.values(await zip.entries()).filter((entry) => !entry.isDirectory);
        for (const entry of entries.slice(0, MAX_ZIP_ENTRIES))
          out.push({ name: path.posix.basename(String(entry.name).replace(/\\/g, '/')), size: Number(entry.size) || 0 });
      } catch (_) {
        out.push({ name: path.basename(file), size });
      } finally {
        await zip.close().catch(() => {});
      }
    } else out.push({ name: path.basename(file), size });
  }
  return out;
}

/** How many of the uploaded files are this online model's: listed files by name and size, Printables' numbered PDFs. */
function score(model, files) {
  let matched = 0;
  for (const file of files) {
    const key = fileKey(file.name);
    const listed = model.files.some((f) => fileKey(String(f.name || '')) === key && (!f.size || !file.size || Number(f.size) === file.size));
    const numbered = model.link.site === 'printables' && file.name.startsWith(`${model.link.id}-`);
    if (listed || numbered) matched++;
  }
  return matched;
}

/**
 * The online model the uploaded files belong to: { url, site, title, matched } or null when none
 * or more than one fits.
 * @param {string[]} paths
 */
async function matchUpload(paths) {
  const models = onlineModels();
  if (!models.length || !paths.length) return null;
  const files = await uploadedFiles(paths);
  const scored = models.map((model) => ({ model, matched: score(model, files) })).filter((m) => m.matched > 0);
  if (!scored.length) return null;
  scored.sort((a, b) => b.matched - a.matched);
  if (scored.length > 1 && scored[1].matched === scored[0].matched) return null;
  const { model, matched } = scored[0];
  return {
    url: model.link.url,
    site: model.link.site,
    label: SITES[model.link.site].label,
    title: (model.details && (model.details.titleEnglish || model.details.title)) || `${SITES[model.link.site].label} model ${model.link.id}`,
    matched
  };
}

/**
 * Give uploaded files to the online model they match, when the upload made their folder: moved
 * into the model's folder from before, or their folder renamed as a download of it would be, then
 * added as Upload to Library adds them (a zip unpacked, the online model folded into the files).
 * Answers { folder, match, finished } or null when they match no online model.
 * @param {string} folder the folder the files were uploaded into
 * @param {string[]} paths
 */
async function addToSiteModel(folder, paths) {
  const modelFolders = require('./model-folders');
  // Only a folder the upload made for these files: never files added to a folder already in use.
  const inFolder = (name) => name.startsWith('.') || paths.some((p) => p === path.join(folder, name) || p.startsWith(path.join(folder, name) + path.sep));
  const known = database.db.prepare('SELECT 1 FROM models WHERE filePath = ? OR filePath LIKE ?').get(folder, `${folder}${path.sep}%`);
  if (known || !modelFolders.isModelFolder(folder) || !fs.readdirSync(folder).every(inFolder)) return null;
  const match = await matchUpload(paths);
  if (!match) return null;
  const siteDetails = require('./site-details');
  const { placeWithoutReplacing } = require('./uploads');
  let target = folder;
  let moved = paths;
  const existing = siteDetails.existingModelFolder(match.url);
  if (existing && existing !== folder) {
    // The model has a folder already (files added before): these join it.
    moved = paths.map((file) => {
      const into = path.join(existing, path.dirname(path.relative(folder, file)));
      fs.mkdirSync(into, { recursive: true });
      return placeWithoutReplacing(file, into, path.basename(file));
    });
    fs.rmSync(folder, { recursive: true, force: true });
    database.db.prepare('DELETE FROM model_folders WHERE path = ?').run(modelFolders.folderKey(folder));
    target = existing;
  } else if (!existing) {
    // Named as a download of it would be ("[Printables] designer [id] Title").
    const name = await siteDetails.modelFolderName(match.url).catch(() => null);
    if (name) {
      target = modelFolders.renameFolder(folder, name);
      moved = paths.map((file) => path.join(target, path.relative(folder, file)));
    }
  }
  const names = moved.filter((p) => path.dirname(p) === target).map((p) => path.basename(p));
  const finished = await siteDetails.finishManualFolder({ url: match.url, folder: target, files: names });
  return { folder: target, match, finished };
}

module.exports = { addToSiteModel, matchUpload, onlineModels, score, uploadedFiles };
