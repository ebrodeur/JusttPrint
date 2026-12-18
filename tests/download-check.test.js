'use strict';

// Complete-download check (src/server/download-check.js): which files a site lists are in a model's folder.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const database = require('../src/core/database');
const check = require('../src/server/download-check');

async function main() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jp-download-check-')));
  database.db = new Database(path.join(tmp, 'test.db'));
  database.db.exec(`CREATE TABLE models (id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, fileName TEXT, partOf INTEGER);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`);
  const siteDetails = require('../src/server/site-details');
  const modelFolders = require('../src/server/model-folders');
  const write = (file, content = 'x') => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };

  // --- Printables: by download id, by name and size for a file added by hand; G-code not counted ---
  const stand = path.join(tmp, 'lib', 'Laptop Stand');
  modelFolders.register(stand);
  const main = write(path.join(stand, 'Main Parts.stl'), 'solid');
  const pdf = write(path.join(stand, 'document', 'guide.pdf'), 'pdf!');
  write(path.join(stand, 'Pins.step'), 'step');
  const printables = {
    site: 'printables',
    url: 'https://www.printables.com/model/1',
    title: 'Laptop Stand',
    files: [
      { id: '1', name: 'Main Parts.stl', size: 5, type: 'stl' },
      { id: '2', name: 'guide.pdf', size: 4, type: 'other' },
      { id: '3', name: 'Pins.step', size: 4, type: 'other' },
      { id: '4', name: 'Feet.stl', size: 100, type: 'stl' },
      { id: '5', name: 'MK4.gcode', size: 900, type: 'gcode' },
      { id: '6', name: 'Pins.step', size: 999, type: 'other' }
    ]
  };
  const downloads = [
    { profileId: 'file:1', filePath: main },
    { profileId: 'file:2', filePath: pdf }
  ];
  const one = check.checkModel(printables, downloads);
  assert.deepStrictEqual(one.folders, [stand], "the model's folder, not its document folder");
  assert.deepStrictEqual(
    { total: one.files.total, have: one.files.have, printerSkipped: one.files.printerSkipped },
    { total: 5, have: 3, printerSkipped: 1 },
    'downloaded, added by hand with the same name and size; the G-code is not counted'
  );
  assert.deepStrictEqual(
    one.files.missing.map((f) => [f.id, f.name]),
    [
      ['4', 'Feet.stl'],
      ['6', 'Pins.step']
    ],
    'a file of the same name but another size is not the same file'
  );
  assert.strictEqual(check.isComplete(one), false);
  assert.strictEqual(one.profiles, undefined);

  // A downloaded G-code file counts.
  const gcode = write(path.join(stand, 'MK4.gcode'), 'G1');
  const withGcode = check.checkModel(printables, [...downloads, { profileId: 'file:5', filePath: gcode }]);
  assert.deepStrictEqual([withGcode.files.total, withGcode.files.have, withGcode.files.printerSkipped], [6, 4, 0]);

  // Thingiverse without a token lists no files: nothing to check.
  assert.strictEqual(check.checkModel({ site: 'thingiverse', files: [], filesNeedToken: true }, downloads), null);
  assert.strictEqual(check.checkModel(null, downloads), null);

  // --- MakerWorld: print profiles by id; model files by mwfile: id, or name and size in subfolders ---
  const riser = path.join(tmp, 'lib', 'Riser');
  modelFolders.register(riser);
  const profileFile = write(path.join(riser, 'Riser.3mf'), '3mf');
  write(path.join(riser, 'X2D', 'Drawer v4.stl'), 'drawer');
  const makerWorld = {
    site: 'makerworld',
    url: 'https://makerworld.com/en/models/19535',
    title: 'Riser',
    profiles: [
      { id: '100', name: 'v4' },
      { id: '200', name: 'old' }
    ],
    files: [
      { name: 'Drawer v4.stl', folder: 'X2D/', size: 6, type: 'stl' },
      { name: 'Drawer v4.stl', folder: 'P2S/', size: 7, type: 'stl' },
      { name: 'Mounts.step', folder: 'CAD/', size: 50, type: 'step' }
    ]
  };
  const riserFiles = [
    { profileId: '100', filePath: profileFile },
    { profileId: 'mwfile:CAD/Mounts.step', filePath: path.join(riser, 'CAD', 'Mounts.step') }
  ];
  const mw = check.checkModel(makerWorld, riserFiles);
  assert.deepStrictEqual([mw.files.total, mw.files.have], [3, 2], 'one by its download record, one by name and size');
  assert.deepStrictEqual(
    mw.files.missing.map((f) => `${f.folder}${f.name}`),
    ['P2S/Drawer v4.stl']
  );
  assert.deepStrictEqual(mw.profiles, { total: 2, have: 1, missing: [{ id: '200', name: 'old' }] });
  assert.strictEqual(check.makerWorldFileId({ folder: 'CAD/', name: 'Mounts.step' }), 'mwfile:CAD/Mounts.step');

  // --- The whole library: kept details only, unless asked to refresh ---
  siteDetails.siteFilesTable();
  const keep = (key, details) =>
    database.db
      .prepare('INSERT OR REPLACE INTO site_details (key, data, fetched_at) VALUES (?, ?, ?)')
      .run(key, JSON.stringify(details), new Date().toISOString());
  const record = (key, profileId, filePath) =>
    database.db.prepare('INSERT OR REPLACE INTO site_files (file_path, key, profile_id) VALUES (?, ?, ?)').run(filePath, key, profileId);
  keep('printables:1', printables);
  for (const d of downloads) record('printables:1', d.profileId, d.filePath);
  database.db.prepare('INSERT INTO models (filePath, fileName) VALUES (?, ?)').run(main, 'Main Parts.stl');
  database.db.prepare('INSERT INTO models (filePath, fileName, partOf) VALUES (?, ?, 1)').run(pdf, 'guide.pdf');
  // A complete model: not listed.
  const bear = path.join(tmp, 'lib', 'Bear');
  modelFolders.register(bear);
  const bearFile = write(path.join(bear, 'bear.stl'), 'bear');
  keep('thingiverse:7', {
    site: 'thingiverse',
    url: 'https://www.thingiverse.com/thing:7',
    title: 'Bear',
    files: [{ id: '11', name: 'bear.stl', size: 4, type: 'stl' }]
  });
  record('thingiverse:7', 'file:11', bearFile);
  // Details kept but nothing downloaded: not checked.
  keep('printables:9', { ...printables, url: 'https://www.printables.com/model/9' });

  let asked = 0;
  const progress = [];
  const kept = await check.checkLibrary({
    onProgress: (done, total) => progress.push(`${done}/${total}`),
    getDetails: async () => {
      asked++;
      return null;
    }
  });
  assert.strictEqual(asked, 0, 'nothing asked of the sites without refresh');
  assert.deepStrictEqual([kept.checked, kept.complete], [2, 1]);
  assert.deepStrictEqual(
    kept.models.map((m) => [m.key, m.title, m.mainFile, m.folder, m.files.have, m.files.total]),
    [['printables:1', 'Laptop Stand', main, stand, 3, 5]],
    'the incomplete model, with the file to open and its folder'
  );
  assert.strictEqual(progress[progress.length - 1], '2/2');

  // With refresh: the sites' lists again; a site that cannot be reached is listed with why.
  const refreshed = await check.checkLibrary({
    refresh: true,
    gapMs: 0,
    getDetails: async (url) => {
      asked++;
      if (url.includes('thingiverse'))
        return { details: null, stale: true, error: 'Thingiverse did not answer', downloads: siteDetails.downloadsFor('thingiverse:7') };
      return { details: { ...printables, files: printables.files.slice(0, 3) }, downloads: siteDetails.downloadsFor('printables:1') };
    }
  });
  assert.strictEqual(asked, 2, 'each downloaded model asked once');
  assert.deepStrictEqual(
    refreshed.models.map((m) => [m.key, m.error, m.files && m.files.have, m.files && m.files.total]),
    [['thingiverse:7', 'Thingiverse did not answer', 1, 1]],
    "the site's new list is complete; the one that could not be reached is listed"
  );

  database.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('download-check tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
