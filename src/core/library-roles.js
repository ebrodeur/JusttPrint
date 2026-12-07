'use strict';

/**
 * Fork-only (ebrodeur/JusttPrint, docs/FORK.md): the two libraries of a "pristine downloads +
 * my edits" setup, each a Docker variable:
 *
 * - JUSTTPRINT_ORIGINALS_DIR: where every download from a model link (and every upload) lands,
 *   kept as the site gave it. It becomes the Upload folder (over JUSTTPRINT_UPLOAD_FOLDER), and
 *   Organize Uploads never moves anything out of it (upload-inbox.js), so its models are not
 *   "Not organized" either.
 * - JUSTTPRINT_MODIFIED_DIR: your own changed models. It is added to STL Home, and is where
 *   Organize puts models unless JUSTTPRINT_ORGANIZE_DESTINATION says otherwise.
 *
 * Both are made when missing. Neither may hold the other. Unset, nothing changes.
 */
const fs = require('fs');
const path = require('path');
const database = require('./database');

const ORIGINALS_ENV = 'JUSTTPRINT_ORIGINALS_DIR';
const MODIFIED_ENV = 'JUSTTPRINT_MODIFIED_DIR';

const clean = (value) =>
  String(value || '')
    .trim()
    .replace(/[\\/]+$/, '');
const same = (a, b) => !!a && !!b && path.resolve(a) === path.resolve(b);
const inside = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

/**
 * The two folders from the environment, checked: { originals, modified, errors }; a folder with
 * an error is ''.
 * @param {Record<string, string | undefined>} [env]
 */
function rolesFromEnv(env = process.env) {
  let originals = clean(env[ORIGINALS_ENV]);
  let modified = clean(env[MODIFIED_ENV]);
  const errors = [];
  for (const [name, dir] of [
    [ORIGINALS_ENV, originals],
    [MODIFIED_ENV, modified]
  ]) {
    if (dir && !path.isAbsolute(dir)) {
      errors.push(`${name}: expected an absolute container path, got "${dir}"`);
      if (name === ORIGINALS_ENV) originals = '';
      else modified = '';
    }
  }
  if (originals && modified && (inside(modified, originals) || inside(originals, modified))) {
    errors.push(`${ORIGINALS_ENV} and ${MODIFIED_ENV} must be separate folders, neither inside the other`);
    originals = '';
    modified = '';
  }
  return { originals, modified, errors };
}

/** The Originals folder ('' when not set): Organize Uploads leaves it alone. */
function originalsFolder() {
  return rolesFromEnv().originals;
}

/** Whether `dir` is the Originals folder. */
function isOriginals(dir) {
  return same(clean(dir), originalsFolder());
}

/** At startup, after the other environment settings (app.js applyEnvironment). */
function applyLibraryRoles(env = process.env) {
  if (!database.db) return;
  const { originals, modified, errors } = rolesFromEnv(env);
  for (const error of errors) console.error(`Ignored environment variable ${error}`);
  if (!originals && !modified) return;
  const save = database.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  const make = (dir) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      return true;
    } catch (error) {
      console.error(`[Libraries] Could not make ${dir}: ${error.message}`);
      return false;
    }
  };
  if (originals && make(originals)) {
    const upload = clean(env.JUSTTPRINT_UPLOAD_FOLDER);
    if (upload && !same(upload, originals)) console.warn(`[Libraries] ${ORIGINALS_ENV} is the Upload folder; JUSTTPRINT_UPLOAD_FOLDER (${upload}) is not used`);
    save.run('uploadFolder', originals);
    console.log(`[Libraries] Originals: ${originals} (downloads land here; Organize Uploads leaves it alone)`);
  }
  if (modified && make(modified)) {
    const { readStlHomeDirectories } = require('./library-paths');
    const homes = readStlHomeDirectories();
    if (!homes.some((home) => same(home, modified))) {
      const next = [...homes, modified];
      save.run('stlHomeDirectories', JSON.stringify(next));
      save.run('stlHome', next[0]);
    }
    if (!clean(env.JUSTTPRINT_ORGANIZE_DESTINATION)) save.run('organizeDestination', modified);
    console.log(`[Libraries] Modified: ${modified} (in STL Home${clean(env.JUSTTPRINT_ORGANIZE_DESTINATION) ? '' : '; Organize puts models here'})`);
  }
}

module.exports = { MODIFIED_ENV, ORIGINALS_ENV, applyLibraryRoles, isOriginals, originalsFolder, rolesFromEnv };
