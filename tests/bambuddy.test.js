#!/usr/bin/env node
'use strict';

// Import from Bambuddy (fork): its inventory's spools, from the API's JSON or its CSV export,
// and the connection (address, API key) the server keeps.

const assert = require('assert');
const Database = require('better-sqlite3');
const { ensureFilamentSchema } = require('../src/core/filament-schema');
const { importBambuddy, bambuddyRecords, hex, extraColors, filamentName, when } = require('../src/core/bambuddy-import');

let pending = Promise.resolve();
function test(name, fn) {
  pending = pending.then(async () => {
    try {
      await fn();
      console.log(`ok ${name}`);
    } catch (err) {
      console.error(`FAIL ${name}:`, err.stack || err.message);
      process.exitCode = 1;
    }
  });
}

const fresh = () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(
    'CREATE TABLE models (id INTEGER PRIMARY KEY AUTOINCREMENT, print_status TEXT, dateAdded TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)'
  );
  const log = console.log;
  console.log = () => {};
  try {
    ensureFilamentSchema(db);
  } finally {
    console.log = log;
  }
  return db;
};

/** Two spools as Bambuddy's /api/v1/inventory/spools gives them. */
const API_SPOOLS = [
  {
    id: 3,
    material: 'PETG',
    subtype: 'HF',
    color_name: 'Jade White',
    rgba: 'F5F5F0FF',
    extra_colors: null,
    brand: 'Bambu Lab',
    label_weight: 1000,
    core_weight: 250,
    weight_used: 120.5,
    nozzle_temp_min: 230,
    nozzle_temp_max: 260,
    note: 'From the sale',
    tray_uuid: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
    cost_per_kg: 20,
    storage_location: null,
    location_id: 2,
    last_used: '2026-12-10T08:00:00',
    archived_at: null,
    created_at: '2026-11-01T10:00:00'
  },
  {
    id: 4,
    material: 'PETG',
    subtype: 'HF',
    color_name: 'Jade White',
    rgba: 'F5F5F0FF',
    brand: 'Bambu Lab',
    label_weight: 1000,
    core_weight: 250,
    weight_used: 0,
    tray_uuid: '00000000000000000000000000000000',
    storage_location: 'Shelf B',
    location_id: null,
    archived_at: null,
    created_at: '2026-11-02T10:00:00'
  }
];

test('colors: RGBA and hex, extra colors', () => {
  assert.strictEqual(hex('FF8800FF'), '#ff8800');
  assert.strictEqual(hex('#00ff00'), '#00ff00');
  assert.strictEqual(hex(''), null);
  assert.deepStrictEqual(extraColors('FF0000,00FF00FF'), ['#ff0000', '#00ff00']);
  assert.deepStrictEqual(extraColors(null), []);
});

test('names and dates', () => {
  assert.strictEqual(filamentName('PETG', 'HF'), 'PETG HF');
  assert.strictEqual(filamentName('PLA', 'PLA Matte'), 'PLA Matte');
  assert.strictEqual(filamentName('PLA', null), 'PLA');
  assert.strictEqual(when('2026-12-10T08:00:00'), '2026-12-10T08:00:00.000Z');
  assert.strictEqual(when('2026-12-10T08:00:00+02:00'), '2026-12-10T06:00:00.000Z');
  assert.strictEqual(when(''), null);
});

test('the API spools come in: brand, one filament for the same color, places, RFID, price', () => {
  const db = fresh();
  const result = importBambuddy(db, API_SPOOLS, { locations: new Map([[2, 'Dry box']]) });
  assert.strictEqual(result.imported, 2);
  assert.strictEqual(result.brands, 1);
  assert.strictEqual(result.profiles, 1);
  assert.strictEqual(result.locations, 2);
  const rows = db
    .prepare(
      `SELECT s.*, l.name AS place, p.name AS filament, p.color_name, p.source FROM spools s
       LEFT JOIN storage_locations l ON l.id = s.location_id LEFT JOIN filament_profiles p ON p.id = s.profile_id ORDER BY s.source_ref`
    )
    .all();
  assert.deepStrictEqual(
    rows.map((r) => [r.source_ref, r.place, r.filament, r.color_name, r.color_hex, r.used_weight, r.spool_weight, r.source]),
    [
      ['bambuddy:3', 'Dry box', 'PETG HF', 'Jade White', '#f5f5f0', 120.5, 250, 'bambuddy'],
      ['bambuddy:4', 'Shelf B', 'PETG HF', 'Jade White', '#f5f5f0', 0, 250, 'bambuddy']
    ]
  );
  assert.strictEqual(rows[0].bambu_tray_uuid, 'A1B2C3D4E5F60718293A4B5C6D7E8F90');
  assert.strictEqual(rows[1].bambu_tray_uuid, null, 'an empty RFID is not kept');
  assert.strictEqual(rows[0].purchase_price, 20);
  assert.strictEqual(rows[0].material_type, 'HF');
  assert.strictEqual(rows[0].notes, 'From the sale');
  assert.strictEqual(rows[0].last_used_at, '2026-12-10T08:00:00.000Z');
  assert.strictEqual(rows[0].registered_at, '2026-11-01T10:00:00.000Z');
});

test('importing again adds nothing; with update, grams used and archived follow Bambuddy', () => {
  const db = fresh();
  importBambuddy(db, API_SPOOLS);
  const again = importBambuddy(db, API_SPOOLS);
  assert.deepStrictEqual([again.imported, again.updated, again.alreadyHere], [0, 0, 2]);
  const later = [
    { ...API_SPOOLS[0], weight_used: 300 },
    { ...API_SPOOLS[1], archived_at: '2026-12-15T00:00:00' }
  ];
  const kept = importBambuddy(db, later, { update: false });
  assert.deepStrictEqual([kept.imported, kept.updated, kept.alreadyHere], [0, 0, 2]);
  const updated = importBambuddy(db, later);
  assert.deepStrictEqual([updated.imported, updated.updated], [0, 2]);
  const rows = db.prepare('SELECT source_ref, used_weight, status FROM spools ORDER BY source_ref').all();
  assert.deepStrictEqual(
    rows.map((r) => [r.source_ref, r.used_weight, r.status]),
    [
      ['bambuddy:3', 300, 'storage'],
      ['bambuddy:4', 0, 'archived']
    ]
  );
  // Back from the archive in Bambuddy: back in storage here.
  importBambuddy(db, API_SPOOLS);
  assert.strictEqual(db.prepare("SELECT status FROM spools WHERE source_ref = 'bambuddy:4'").get().status, 'storage');
});

test('the CSV export comes in the same way', () => {
  const db = fresh();
  const csv = [
    'id,material,brand,subtype,color_name,rgba,extra_colors,effect_type,label_weight,weight_used,remaining,cost_per_kg,nozzle_temp_min,nozzle_temp_max,last_used,note,storage_location',
    '7,PLA,Polymaker,Matte,"Muted Red, dark",C0392BFF,,,750,50.5,699.5,,190,220,,,Drawer 1',
    '8,PLA,,,,,,,1000,,,,,,,,'
  ].join('\n');
  const result = importBambuddy(db, csv);
  assert.strictEqual(result.imported, 2, JSON.stringify(result));
  const first = db
    .prepare("SELECT s.*, p.name AS filament, p.color_name FROM spools s JOIN filament_profiles p ON p.id = s.profile_id WHERE s.source_ref = 'bambuddy:7'")
    .get();
  assert.strictEqual(first.filament, 'PLA Matte');
  assert.strictEqual(first.color_name, 'Muted Red, dark');
  assert.strictEqual(first.initial_weight, 750);
  assert.strictEqual(first.used_weight, 50.5);
  assert.throws(() => bambuddyRecords('name,weight\nx,1'), /not a Bambuddy inventory export/);
  assert.throws(() => bambuddyRecords({ nope: true }), /not Bambuddy/);
});

test('a spool that cannot be read is reported, the others still come in', () => {
  const db = fresh();
  const result = importBambuddy(db, [{ id: 9, material: 'PLA', label_weight: -5 }, API_SPOOLS[1]]);
  assert.strictEqual(result.imported, 1);
  assert.strictEqual(result.skipped, 1);
  assert.match(result.problems[0], /^Spool 9:/);
});

test('the connection: the key stays on the server, the import asks Bambuddy with it', async () => {
  const db = fresh();
  const database = require('../src/core/database');
  database.db = db;
  const bambuddy = require('../src/server/bambuddy');
  assert.throws(() => bambuddy.save({ url: 'ftp://x' }), /starts with http/);
  assert.throws(() => bambuddy.save({ apiKey: 'short' }), /does not look like/);
  const saved = bambuddy.save({ url: 'tron:8000/', apiKey: 'bb_0123456789abcdefghij' });
  assert.deepStrictEqual(saved, {
    url: 'http://tron:8000',
    openUrl: '',
    keySet: true,
    lastImport: null,
    importPrints: true,
    lastPrintSync: null,
    syncSpools: false,
    lastSpoolSync: null
  });
  bambuddy.stopPrints();
  assert.ok(!JSON.stringify(bambuddy.status()).includes('bb_0123'), 'status never carries the key');
  const asked = [];
  const fetchImpl = async (url, options) => {
    asked.push([url, options.headers['x-api-key']]);
    const body = url.includes('/locations') ? [{ id: 2, name: 'Dry box' }] : API_SPOOLS;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const tested = await bambuddy.test({ fetchImpl });
  assert.deepStrictEqual(tested, { ok: true, message: 'Connected: Bambuddy has 2 spools.' });
  const result = await bambuddy.importSpools({}, { fetchImpl });
  assert.strictEqual(result.imported, 2);
  assert.ok(asked.every(([, key]) => key === 'bb_0123456789abcdefghij'));
  assert.strictEqual(asked[0][0], 'http://tron:8000/api/v1/inventory/spools?include_archived=true');
  assert.strictEqual(
    db.prepare("SELECT l.name FROM spools s JOIN storage_locations l ON l.id = s.location_id WHERE s.source_ref = 'bambuddy:3'").get().name,
    'Dry box'
  );
  assert.strictEqual(bambuddy.status().lastImport.imported, 2);
  // Imported once, the spools are kept up to date every 10 minutes: Bambuddy's grams used win.
  assert.strictEqual(bambuddy.status().syncSpools, true);
  const usedMore = API_SPOOLS.map((s) => (s.id === 3 ? { ...s, weight_used: 400 } : s));
  const later = async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify(url.includes('/locations') ? [] : usedMore) });
  const synced = await bambuddy.syncSpools({ fetchImpl: later, now: Date.parse('2026-12-28T10:00:00Z') });
  assert.strictEqual(synced.updated, 1);
  assert.strictEqual(db.prepare("SELECT used_weight FROM spools WHERE source_ref = 'bambuddy:3'").get().used_weight, 400);
  assert.deepStrictEqual(bambuddy.status().lastSpoolSync, { at: '2026-12-28T10:00:00.000Z', imported: 0, updated: 1, error: null });
  await assert.rejects(bambuddy.syncSpools({ fetchImpl: async () => ({ ok: false, status: 401, text: async () => '' }) }), /refused the API key/);
  assert.match(bambuddy.status().lastSpoolSync.error, /refused the API key/);
  assert.strictEqual(bambuddy.save({ syncSpools: false }).syncSpools, false, 'an admin can turn it off');
  bambuddy.save({ syncSpools: true });
  bambuddy.stopPrints();
  const refused = await bambuddy.test({ fetchImpl: async () => ({ ok: false, status: 401, text: async () => '' }) });
  assert.strictEqual(refused.ok, false);
  assert.match(refused.message, /refused the API key/);
});

test('a refused connection says to use Bambuddy’s own address', async () => {
  const bambuddy = require('../src/server/bambuddy');
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  const tested = await bambuddy.test({
    fetchImpl: async () => {
      throw refused;
    }
  });
  assert.strictEqual(tested.ok, false);
  assert.match(tested.message, /Nothing answers at http:\/\/tron:8000: use the address Bambuddy itself runs at/);
});

test('Send to Bambuddy: into its JusttPrint folder (made once), a file already there is not sent again', async () => {
  const bambuddy = require('../src/server/bambuddy');
  bambuddy.save({ openUrl: 'http://tron.example.ts.net:8000' });
  bambuddy.stopPrints();
  const calls = [];
  let folders = [{ id: 4, name: 'Other', parent_id: null, is_external: false }];
  const uploaded = [{ id: 70, filename: 'clip.stl', file_size: 5 }];
  const fetchImpl = async (url, options = {}) => {
    const method = options.method || 'GET';
    calls.push(`${method} ${url.replace('http://tron:8000', '')}`);
    const json = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
    if (url.endsWith('/library/folders') && method === 'GET') return json(folders);
    if (url.endsWith('/library/folders') && method === 'POST') {
      assert.deepStrictEqual(JSON.parse(options.body), { name: 'JusttPrint' });
      assert.strictEqual(options.headers['content-type'], 'application/json');
      folders = [...folders, { id: 9, name: 'JusttPrint', parent_id: null, is_external: false }];
      return json({ id: 9 });
    }
    if (url.includes('/library/files?folder_id=9&include_root=false')) return json(uploaded);
    if (url.includes('/library/files?folder_id=9&generate_stl_thumbnails=true') && method === 'POST') {
      const file = options.body.get('file');
      assert.strictEqual(file.name, 'bracket.3mf');
      assert.strictEqual(await file.text(), 'three');
      return json({ id: 71, filename: file.name });
    }
    return { ok: false, status: 500, text: async () => '{"detail":"unexpected"}' };
  };
  const read = async (filePath) => ({ name: filePath.split('/').pop(), blob: new Blob([filePath.endsWith('.stl') ? 'stl!!' : 'three']) });
  const one = await bambuddy.sendModels(['/lib/Clip/bracket.3mf'], { fetchImpl, read });
  assert.deepStrictEqual(one.files, [{ name: 'bracket.3mf', id: 71, already: false }]);
  assert.strictEqual(one.url, 'http://tron.example.ts.net:8000/files?highlight=71');
  const two = await bambuddy.sendModels(['/lib/Clip/clip.stl', '/lib/Clip/bracket.3mf'], { fetchImpl, read });
  assert.deepStrictEqual(
    two.files.map((f) => [f.name, f.already]),
    [
      ['clip.stl', true],
      ['bracket.3mf', false]
    ]
  );
  assert.strictEqual(two.url, 'http://tron.example.ts.net:8000/files?folder=9');
  assert.strictEqual(calls.filter((c) => c === 'POST /api/v1/library/folders').length, 1, 'the folder is made once');
  const forbidden = bambuddy.sendModels(['/lib/a.stl'], { fetchImpl: async () => ({ ok: false, status: 403, text: async () => '' }), read });
  await assert.rejects(forbidden, /give it the Manage Library permission/);
  await assert.rejects(bambuddy.sendModels([], { fetchImpl, read }), /No model files/);
});
