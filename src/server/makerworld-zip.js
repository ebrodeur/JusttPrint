'use strict';

/**
 * MakerWorld's model files, added by hand (Add Downloaded Files in Download from MakerWorld).
 * MakerWorld lets only a browser download a model's separate files (a CAPTCHA, which JusttPrint
 * does not try to get around), as single files or one zip. A zip added there is unpacked into the
 * model's folder, keeping its folders (MakerWorld's own: "for X2D/", "CAD/"…), and removed. Each
 * file is matched to MakerWorld's file list (by folder and name, else name and size) and kept in
 * site_files as `mwfile:<folder><name>`, so a check of the download can count it.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { fileKey } = require('../core/file-key');

/** At most this many files from one zip, and this much unpacked (a zip bomb stops here). */
const MAX_ENTRIES = 5000;
const MAX_UNPACKED_BYTES = 20 * 1024 * 1024 * 1024;
const MAX_SEGMENT = 200;

/** The id a MakerWorld model file is kept under in site_files (the download check reads it). */
const makerWorldFileId = (file) => `mwfile:${file.folder || ''}${file.name}`;

/** The id a listed file is kept under: MakerWorld's by folder and name, Printables' and Thingiverse's by their file id. */
const siteFileId = (site, file) => (site === 'makerworld' ? makerWorldFileId(file) : `file:${file.id}`);

/**
 * Where a file of a Printables or Thingiverse zip goes: their zips keep the model files in a
 * files/ folder and the pictures in images/, with a license and readme beside them. The model
 * files go in the model's folder; pictures, videos and documents in its image/, video/ and
 * document/ folders, as a download puts them.
 * @param {string} rel
 */
function siteZipPath(rel) {
  const parts = rel.split('/');
  if (parts.length > 1 && /^(files|images|documents?)$/i.test(parts[0])) parts.shift();
  const name = parts[parts.length - 1];
  const modelFolders = require('./model-folders');
  const kind = modelFolders.kindOf(name);
  return kind ? `${modelFolders.KINDS[kind].dir}/${name}` : parts.join('/');
}

/**
 * A zip entry's path as safe relative folders and a name, or null to skip it: folders, hidden
 * files and macOS's __MACOSX copies are skipped, and nothing may climb out of the model's folder.
 * @param {string} name
 */
function safeEntryPath(name) {
  const parts = String(name || '')
    .normalize('NFC')
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part !== '' && part !== '.');
  if (!parts.length) return null;
  for (const part of parts) {
    if (part === '..' || part.startsWith('.') || part === '__MACOSX') return null;
    if (/[\x00-\x1f\x7f]/.test(part) || part.length > MAX_SEGMENT) return null;
  }
  return parts.join('/');
}

/**
 * Drop one folder that holds everything (a zip named after the model often has one), unless it is
 * one of MakerWorld's own folders: the files then sit in the model's folder as on MakerWorld.
 * @param {string[]} paths
 * @param {Set<string>} siteFolders MakerWorld's first-level folder names
 */
function withoutWrapper(paths, siteFolders) {
  const first = paths.map((p) => p.split('/')[0]);
  const top = first[0];
  if (!top || paths.some((p) => !p.includes('/')) || first.some((f) => f !== top) || siteFolders.has(top)) return paths;
  return paths.map((p) => p.slice(top.length + 1));
}

/**
 * Unpack the zip at `zipPath` into `target` and remove it. Files already there with the same size
 * are kept as they are; another file of a taken name becomes "Name (2).stl". Answers the files'
 * paths relative to `target` ("for X2D/Drawer.stl").
 * @param {string} target
 * @param {string} zipPath
 * @param {{ details?: any, site?: string }} [options] `site`: printables and thingiverse zips are laid out as a download (siteZipPath)
 */
async function unpackZip(target, zipPath, { details = null, site = 'makerworld' } = {}) {
  const StreamZip = require('node-stream-zip');
  const { placeWithoutReplacing } = require('./uploads');
  const siteFolders = new Set((details && Array.isArray(details.files) ? details.files : []).map((f) => String(f.folder || '').split('/')[0]).filter(Boolean));
  // Entry names are checked here (safeEntryPath): one bad name skips that file, not the whole zip.
  const zip = new StreamZip.async({ file: zipPath, skipEntryNameValidation: true });
  const placed = [];
  try {
    const entries = Object.values(await zip.entries()).filter((entry) => !entry.isDirectory);
    const wanted = entries.map((entry) => ({ entry, rel: safeEntryPath(entry.name) })).filter((item) => item.rel);
    if (wanted.length > MAX_ENTRIES) throw new Error(`The zip has more than ${MAX_ENTRIES} files`);
    const unpacked = wanted.reduce((sum, item) => sum + (Number(item.entry.size) || 0), 0);
    if (unpacked > MAX_UNPACKED_BYTES) throw new Error('The zip unpacks to more than 20 GB');
    const bare = withoutWrapper(
      wanted.map((item) => String(item.rel)),
      siteFolders
    );
    const rels = site === 'makerworld' ? bare : bare.map(siteZipPath);
    for (let i = 0; i < wanted.length; i++) {
      const rel = rels[i];
      const into = path.join(target, path.dirname(rel));
      const name = path.basename(rel);
      if (!path.resolve(into).startsWith(path.resolve(target))) continue;
      fs.mkdirSync(into, { recursive: true });
      const existing = path.join(into, name);
      if (fs.existsSync(existing) && fs.statSync(existing).size === Number(wanted[i].entry.size)) {
        placed.push(path.relative(target, existing));
        continue;
      }
      const tempPath = path.join(into, `.justtprint-${crypto.randomBytes(6).toString('hex')}.part`);
      try {
        await zip.extract(wanted[i].entry.name, tempPath);
        placed.push(path.relative(target, placeWithoutReplacing(tempPath, into, name)));
      } finally {
        fs.rmSync(tempPath, { force: true });
      }
    }
  } finally {
    await zip.close();
  }
  fs.rmSync(zipPath, { force: true });
  return placed;
}

/**
 * Which of MakerWorld's listed files each added file is: by folder and name, else by name and
 * size (a file added on its own, or a zip with other folders). Answers [{ rel, id }] with
 * `id` "mwfile:<folder><name>".
 * @param {string} target
 * @param {string[]} rels paths relative to `target`
 * @param {any} details the site's details (files: [{ id, name, folder, size }])
 * @param {string} [site] makerworld (ids "mwfile:…"), else printables or thingiverse (ids "file:<id>")
 */
function matchSiteFiles(target, rels, details, site = 'makerworld') {
  const list = details && Array.isArray(details.files) ? details.files : [];
  const taken = new Set();
  // Names as a browser may spell them too (Printables: "heavy-duty-clip.stl"; core/file-key.js).
  const key = (folder, name) =>
    `${String(folder || '')
      .normalize('NFC')
      .toLowerCase()}${fileKey(name)}`;
  const byPath = new Map(list.map((f) => [key(f.folder, f.name), f]));
  const matches = [];
  for (const rel of rels) {
    const dir = path.dirname(rel) === '.' ? '' : `${path.dirname(rel).split(path.sep).join('/')}/`;
    // "Mounts (2).step": a file of that name was there already (unpackZip), so it is MakerWorld's Mounts.step.
    const name = path.basename(rel).replace(/ \(\d+\)(\.[^.]+)$/, '$1');
    let size = 0;
    try {
      size = fs.statSync(path.join(target, rel)).size;
    } catch (_) {
      continue;
    }
    let file = byPath.get(key(dir, name));
    if (file && file.size && file.size !== size) file = undefined;
    if (!file || taken.has(file)) {
      file = list.find((f) => !taken.has(f) && key('', f.name) === key('', name) && (!f.size || f.size === size));
    }
    if (!file) continue;
    taken.add(file);
    matches.push({ rel, id: siteFileId(site, file) });
  }
  return matches;
}

module.exports = { makerWorldFileId, matchSiteFiles, safeEntryPath, siteFileId, siteZipPath, unpackZip, withoutWrapper };
