'use strict';

/**
 * Where JusttPrint keeps files that are not library models, when moved off the data folder:
 *
 * - Versions (JUSTTPRINT_VERSIONS_DIR, setting versionsDirectory): the files Upload New Version
 *   replaced (model-versions.js). Default: versions/ next to the database. A folder of its own:
 *   numbered folders of models no longer in the library are cleared from it.
 * - Trash (JUSTTPRINT_TRASH_DIR, setting trashDirectory): models deleted "from the library" with
 *   their files kept (delete-models.js), in a folder per library folder. Default: a
 *   ".JusttPrint Trash" folder at the top of each library folder.
 *
 * A folder a scan would look in (inside STL Home or the Upload folder, with no hidden folder on
 * the way) is not used: the kept files would come back as models. The default is used instead,
 * and the log says why, once.
 */
const path = require('path');
const database = require('../core/database');

const VERSIONS_SETTING = 'versionsDirectory';
const TRASH_SETTING = 'trashDirectory';

const warned = new Set();

/** The folder saved for `key`, when it is a whole path that no scan looks in; else null. */
function configured(key) {
  let value;
  try {
    const row = database.db && database.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    value = row && row.value ? String(row.value).trim() : '';
  } catch (_) {
    return null;
  }
  if (!value) return null;
  const dir = value.replace(/[\\/]+$/, '') || '/';
  if (!path.isAbsolute(dir)) return warnOnce(key, dir, 'it is not a whole path');
  const scanned = scannedRootHolding(dir);
  if (scanned) return warnOnce(key, dir, `it is inside ${scanned}, which is scanned: its files would come back as models`);
  return dir;
}

function warnOnce(key, dir, why) {
  const id = `${key}\n${dir}`;
  if (!warned.has(id)) {
    warned.add(id);
    console.warn(`[Storage] Not using ${dir} for ${key === VERSIONS_SETTING ? 'kept versions' : 'the trash'}: ${why}. Using the default.`);
  }
  return null;
}

/** The STL Home or Upload folder that would scan `dir`, else null. */
function scannedRootHolding(dir) {
  let roots;
  try {
    roots = require('./path-context').networkPathContext().roots;
  } catch (_) {
    return null;
  }
  const upload = (() => {
    try {
      return require('./upload-inbox').uploadFolder();
    } catch (_) {
      return '';
    }
  })();
  for (const root of [...roots, upload].filter(Boolean)) {
    const relative = path.relative(root, dir);
    if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
    // Folders starting with a dot are never scanned (scan-skip.js).
    if (relative.split(path.sep).some((part) => part.length > 1 && part.startsWith('.'))) continue;
    return root;
  }
  return null;
}

/** Where kept versions go: the setting, else versions/ next to the database. */
function versionsRoot() {
  const { getDatabasePath } = require('../core/db-path');
  return configured(VERSIONS_SETTING) || path.join(path.dirname(getDatabasePath()), 'versions');
}

/**
 * The trash folder for a library folder: <trash>/<library folder's name> with the setting, else
 * "<library folder>/.JusttPrint Trash".
 * @param {string} libraryRoot
 * @param {string} defaultName
 */
function trashFor(libraryRoot, defaultName) {
  const dir = configured(TRASH_SETTING);
  return dir ? path.join(dir, path.basename(libraryRoot) || 'Library') : path.join(libraryRoot, defaultName);
}

module.exports = { TRASH_SETTING, VERSIONS_SETTING, trashFor, versionsRoot };
