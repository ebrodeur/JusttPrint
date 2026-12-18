'use strict';

/**
 * Bambu Studio and OrcaSlicer keep helper images in every sliced 3MF: Metadata/pick_N.png (each
 * object filled with one flat color that encodes its id, for clicking objects), top_N.png (a plate
 * seen from above) and plate_no_light_N.png (an unlit copy of the plate picture). They are not
 * pictures of the model: a 3MF's pictures leave them out, and removeHelperPictures takes out the
 * copies earlier versions stored (only pictures byte-for-byte equal to such a file in the model's
 * own 3MF; site photos and covers are never touched).
 */

const crypto = require('crypto');
const fs = require('fs');
const database = require('./database');
const { parseThumbnails } = require('./thumbnails');
const { openZip } = require('./zip-entries');

const HELPER_IMAGE = /(^|\/)metadata\/(pick|top|plate_no_light)_\d+\.png$/i;

/** True for a 3MF entry that is one of the slicer's helper images. */
const isHelperImage = (entryPath) => HELPER_IMAGE.test(String(entryPath || '').replace(/\\/g, '/'));

const hashOf = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex');

/** A data URL's bytes, hashed; null when it is not a data URL. */
function dataUrlHash(dataUrl) {
  const text = String(dataUrl || '');
  const comma = text.indexOf(',');
  if (!text.startsWith('data:') || comma < 0) return null;
  return hashOf(Buffer.from(text.slice(comma + 1), 'base64'));
}

/** The hashes of a 3MF's helper images (an empty set when it cannot be read). */
function helperImageHashes(archive) {
  const hashes = new Set();
  let zip;
  try {
    zip = openZip(archive);
  } catch (_) {
    return hashes;
  }
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || !isHelperImage(name)) continue;
    try {
      hashes.add(hashOf(entry.read()));
    } catch (_) {
      /* a damaged entry: nothing to match */
    }
  }
  return hashes;
}

/** The pictures without those equal to a helper image (their order kept). */
function withoutHelperPictures(pictures, hashes) {
  if (!hashes.size) return pictures;
  return pictures.filter((picture) => !hashes.has(dataUrlHash(picture)));
}

const DONE_KEY = 'threeMfHelperPicturesRemoved';

/**
 * Once: take the helper images out of every 3MF model's stored pictures. A model keeps at least
 * one picture (when all were helper images, the first stays). Returns how many models changed.
 */
async function removeHelperPictures({ force = false, readFile = (file) => fs.promises.readFile(file) } = {}) {
  const db = database.db;
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(DONE_KEY);
  if (!force && done && done.value === '1') return { checked: 0, changed: 0, removed: 0 };
  const models = db.prepare("SELECT id, filePath FROM models WHERE lower(filePath) LIKE '%.3mf' AND multi_thumb = 1 AND instr(filePath, '::') = 0").all();
  const read = db.prepare('SELECT thumbnail FROM models WHERE id = ?');
  const save = db.prepare('UPDATE models SET thumbnail = ? WHERE id = ?');
  let changed = 0;
  let removed = 0;
  for (const model of models) {
    let archive;
    try {
      archive = await readFile(model.filePath);
    } catch (_) {
      continue;
    }
    const hashes = helperImageHashes(archive);
    if (!hashes.size) continue;
    const row = read.get(model.id);
    const pictures = parseThumbnails((row && row.thumbnail) || '');
    let kept = withoutHelperPictures(pictures, hashes);
    if (kept.length === pictures.length) continue;
    if (!kept.length) kept = pictures.slice(0, 1);
    save.run(kept.join('::'), model.id);
    changed += 1;
    removed += pictures.length - kept.length;
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(DONE_KEY, '1');
  if (changed) console.log(`[Thumbnails] Removed ${removed} slicer helper images (3MF pick/top maps) from ${changed} model(s).`);
  return { checked: models.length, changed, removed };
}

module.exports = { isHelperImage, helperImageHashes, withoutHelperPictures, dataUrlHash, removeHelperPictures };
