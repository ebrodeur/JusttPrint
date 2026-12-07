#!/usr/bin/env node
'use strict';

// Fork-only: JUSTTPRINT_ORIGINALS_DIR and JUSTTPRINT_MODIFIED_DIR (src/core/library-roles.js).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jp-roles-')));
const database = require('../src/core/database');
database.db = new Database(':memory:');
database.db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE models (id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, fileName TEXT)');
const roles = require('../src/core/library-roles');
const get = (key) => database.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;

let failed = false;
function test(name, fn) {
  try {
    fn();
    console.log('ok ' + name);
  } catch (err) {
    failed = true;
    console.error('FAIL ' + name + ':', err.message);
  }
}

const originals = path.join(tmp, '3dmodels', 'Originals');
const modified = path.join(tmp, '3dmodels', 'Modified');

test('unset: nothing changes', () => {
  assert.deepStrictEqual(roles.rolesFromEnv({}), { originals: '', modified: '', errors: [] });
  roles.applyLibraryRoles({});
  assert.strictEqual(get('uploadFolder'), undefined);
});

test('paths are checked: whole paths, neither inside the other', () => {
  assert.match(roles.rolesFromEnv({ JUSTTPRINT_ORIGINALS_DIR: 'Originals' }).errors[0], /absolute/);
  const nested = roles.rolesFromEnv({ JUSTTPRINT_ORIGINALS_DIR: originals, JUSTTPRINT_MODIFIED_DIR: path.join(originals, 'mine') });
  assert.deepStrictEqual([nested.originals, nested.modified], ['', '']);
  assert.match(nested.errors[0], /separate folders/);
  assert.strictEqual(roles.rolesFromEnv({ JUSTTPRINT_ORIGINALS_DIR: `${originals}/` }).originals, originals, 'no trailing slash');
});

test('Originals becomes the Upload folder; Modified joins STL Home and is where Organize puts models', () => {
  database.db.prepare("INSERT INTO settings (key, value) VALUES ('stlHomeDirectories', ?)").run(JSON.stringify(['/mnt/other']));
  const env = { JUSTTPRINT_ORIGINALS_DIR: originals, JUSTTPRINT_MODIFIED_DIR: modified, JUSTTPRINT_UPLOAD_FOLDER: '/mnt/upload' };
  roles.applyLibraryRoles(env);
  assert.ok(fs.statSync(originals).isDirectory() && fs.statSync(modified).isDirectory(), 'both are made');
  assert.strictEqual(get('uploadFolder'), originals, 'over JUSTTPRINT_UPLOAD_FOLDER');
  assert.deepStrictEqual(JSON.parse(get('stlHomeDirectories')), ['/mnt/other', modified]);
  assert.strictEqual(get('organizeDestination'), modified);
  roles.applyLibraryRoles(env);
  assert.deepStrictEqual(JSON.parse(get('stlHomeDirectories')), ['/mnt/other', modified], 'added once');
  roles.applyLibraryRoles({ ...env, JUSTTPRINT_ORGANIZE_DESTINATION: '/mnt/sorted' });
  assert.strictEqual(get('organizeDestination'), modified, 'JUSTTPRINT_ORGANIZE_DESTINATION is left to env-settings');
});

test('Organize Uploads leaves Originals alone', () => {
  process.env.JUSTTPRINT_ORIGINALS_DIR = originals;
  const inbox = require('../src/server/upload-inbox');
  const file = path.join(originals, '[Printables] jdoe [3161] Benchy', 'benchy.stl');
  database.db.prepare('INSERT INTO models (filePath, fileName) VALUES (?, ?)').run(file, 'benchy.stl');
  assert.strictEqual(inbox.uploadFolder(), originals);
  assert.strictEqual(roles.isOriginals(`${originals}/`), true);
  assert.strictEqual(inbox.info().waiting, 0, 'nothing shows as Not organized');
  assert.strictEqual(inbox.info().fromEnv.uploadFolder, true, 'not changed in Settings');
  assert.strictEqual(inbox.isWaiting(file), false);
  assert.throws(() => inbox.start({}), /Originals folder/);
  delete process.env.JUSTTPRINT_ORIGINALS_DIR;
  assert.strictEqual(inbox.info().waiting, 1, 'without the variable, the Upload folder works as before');
});

database.db.close();
fs.rmSync(tmp, { recursive: true, force: true });
if (failed) process.exitCode = 1;
