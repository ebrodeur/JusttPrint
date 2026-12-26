#!/usr/bin/env node
'use strict';

// Bambuddy's prints in the print history (fork): logged on the model of the same name, merged with
// the ones JusttPrint logged itself, waiting when no model has the name, a model chosen or the
// name ignored; and the server's run against Bambuddy's API.

const assert = require('assert');
const Database = require('better-sqlite3');
const prints = require('../src/core/bambuddy-prints');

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
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE models (id INTEGER PRIMARY KEY AUTOINCREMENT, filePath TEXT, fileName TEXT, title TEXT, print_status TEXT DEFAULT 'unprinted',
      print_count INTEGER DEFAULT 0, last_printed_at TEXT, printed INTEGER DEFAULT 0, dateAdded TEXT);
  `);
  const log = console.log;
  console.log = () => {};
  try {
    require('../src/core/printer-manager').ensurePrinterSchema(db);
    require('../src/core/print-events').ensurePrintLifecycleSchema(db);
    require('../src/core/filament-schema').ensureFilamentSchema(db);
  } finally {
    console.log = log;
  }
  const add = db.prepare('INSERT INTO models (filePath, fileName, title) VALUES (?, ?, ?)');
  add.run('/lib/Rack/Filament_Storage_rack.3mf', 'Filament_Storage_rack.3mf', 'Filament Storage Rack');
  add.run('/lib/Clip/clip.stl', 'clip.stl', 'T5 Clip');
  db.prepare(
    "INSERT INTO printers (nickname, manufacturer, model, printer_type, created_at, updated_at) VALUES ('X2D', 'Bambu Lab', 'X2D', 'FDM', 'now', 'now')"
  ).run();
  return db;
};

/** As the server matches: by file name or title, words only. */
const keyOf = (name) =>
  String(name || '')
    .toLowerCase()
    .replace(/(\.gcode)?\.3mf$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const matcher = (db) => (names) => {
  for (const name of names) {
    const key = keyOf(name);
    const row = db
      .prepare('SELECT id, fileName, title FROM models')
      .all()
      .find((m) => keyOf(m.fileName) === key || keyOf(m.title) === key);
    if (row) return row.id;
  }
  return null;
};

/** Prints as Bambuddy's /api/v1/archives/prints lists them. */
const RUNS = [
  // Logged here already by the live printer (ended 4 s apart): merged.
  {
    id: 35,
    archive_id: 36,
    print_name: 'Filament Storage Rack',
    plate_id: 1,
    printer_name: 'X2D',
    status: 'completed',
    started_at: '2026-12-25T01:50:40.0',
    completed_at: '2026-12-25T06:44:07.35',
    duration_seconds: 17607,
    filament_used_grams: 121.2
  },
  // Not logged here: added on the model of the same name.
  {
    id: 34,
    archive_id: 34,
    print_name: 'T5 Clip',
    plate_id: null,
    printer_name: 'X2D',
    status: 'failed',
    started_at: '2026-12-21T03:16:44',
    completed_at: '2026-12-21T03:19:20',
    duration_seconds: 156,
    failure_reason: 'Spaghetti'
  },
  {
    id: 33,
    archive_id: 33,
    print_name: 'Base_Plate 1',
    printer_name: 'X2D',
    status: 'completed',
    completed_at: '2026-12-13T08:15:59',
    duration_seconds: 9618,
    filament_used_grams: 80
  },
  {
    id: 32,
    archive_id: 32,
    print_name: 'Base_Plate 1',
    printer_name: 'X2D',
    status: 'completed',
    completed_at: '2026-12-14T19:10:01',
    duration_seconds: 9621,
    filament_used_grams: 100
  },
  // Still printing: left for later.
  { id: 40, archive_id: 40, print_name: 'T5 Clip', printer_name: 'X2D', status: 'printing', completed_at: null }
];
const ARCHIVES = new Map([
  [36, { filename: 'Filament_Storage_rack.gcode.3mf', print_name: 'Filament Storage Rack' }],
  [33, { filename: '/data/Metadata/plate_1.gcode' }]
]);

test('Bambuddy times are UTC; the endings that count', () => {
  assert.strictEqual(prints.utc('2026-12-25T06:44:07.35096'), '2026-12-25T06:44:07.350Z');
  assert.strictEqual(prints.utc('2026-12-25T06:44:07+01:00'), '2026-12-25T05:44:07.000Z');
  assert.strictEqual(prints.utc(null), null);
  assert.strictEqual(prints.OUTCOMES.completed, 'printed');
  assert.strictEqual(prints.OUTCOMES.printing, undefined);
});

test('prints are logged on their model, merged with the ones logged here, or wait for a model', () => {
  const db = fresh();
  // The live printer logged the rack itself, 4 seconds before Bambuddy's end.
  db.prepare(
    "INSERT INTO print_events (model_id, printed_at, outcome, quantity, notes, created_at, printer_id) VALUES (1, '2026-12-25T06:44:04.313Z', 'printed', 1, 'Logged by itself from X2D.', 'now', 1)"
  ).run();
  assert.strictEqual(prints.storeRuns(db, RUNS, ARCHIVES, keyOf), 4, 'the print still going is not kept');
  const done = prints.logWaiting(db, matcher(db));
  assert.deepStrictEqual(done, { added: 1, merged: 1, unmatched: 2, ignored: 0 });

  const merged = db.prepare('SELECT * FROM print_events WHERE id = 1').get();
  assert.strictEqual(merged.source_ref, 'bambuddy:print:35');
  assert.strictEqual(merged.duration_seconds, 17607);
  assert.strictEqual(merged.filament_used_g, 121.2);
  assert.strictEqual(merged.plate_index, 1);
  assert.strictEqual(merged.file_name, 'Filament_Storage_rack.gcode.3mf');
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM print_events WHERE model_id = 1').get().n, 1, 'not counted twice');

  const failed = db.prepare("SELECT * FROM print_events WHERE source_ref = 'bambuddy:print:34'").get();
  assert.strictEqual(failed.model_id, 2);
  assert.strictEqual(failed.outcome, 'failed');
  assert.strictEqual(failed.printed_at, '2026-12-21T03:19:20.000Z');
  assert.strictEqual(failed.printer_id, 1);
  assert.match(failed.notes, /Imported from Bambuddy\. It says: Spaghetti\./);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM print_event_spools').get().n, 0, 'no spool changes');

  assert.deepStrictEqual(
    prints.unmatched(db).map((row) => [row.key, row.name, row.count]),
    [['base plate 1', 'Base_Plate 1', 2]]
  );
  // A second run takes nothing twice.
  prints.storeRuns(db, RUNS, ARCHIVES, keyOf);
  assert.deepStrictEqual(prints.logWaiting(db, matcher(db)), { added: 0, merged: 0, unmatched: 2, ignored: 0 });
  assert.deepStrictEqual(prints.counts(db), { logged: 1, merged: 1, unmatched: 2, ignored: 0 });
});

test('a model chosen for a name takes its prints and the next ones; an ignored name can come back', () => {
  const db = fresh();
  prints.storeRuns(db, RUNS, ARCHIVES, keyOf);
  prints.logWaiting(db, matcher(db));
  assert.throws(() => prints.choose(db, 'nothing', 2, matcher(db)), /No Bambuddy print has that name/);
  assert.throws(() => prints.choose(db, 'base plate 1', 99, matcher(db)), /not in the library/);

  prints.choose(db, 'base plate 1', null, matcher(db));
  assert.deepStrictEqual(prints.unmatched(db), []);
  assert.deepStrictEqual(
    prints.ignoredNames(db).map((row) => [row.name, row.count]),
    [['Base_Plate 1', 2]]
  );
  // A new print of an ignored name is ignored too.
  prints.storeRuns(
    db,
    [{ id: 50, print_name: 'Base_Plate 1', printer_name: 'X2D', status: 'completed', completed_at: '2026-12-20T10:00:00' }],
    new Map(),
    keyOf
  );
  assert.strictEqual(prints.logWaiting(db, matcher(db)).ignored, 1);

  prints.unignore(db, 'base plate 1', matcher(db));
  assert.strictEqual(prints.unmatched(db)[0].count, 3);
  const done = prints.choose(db, 'base plate 1', 1, matcher(db));
  assert.strictEqual(done.added, 3);
  const rack = db.prepare('SELECT print_status, print_count, last_printed_at FROM models WHERE id = 1').get();
  assert.deepStrictEqual(rack, { print_status: 'printed', print_count: 4, last_printed_at: '2026-12-25T06:44:07.350Z' }, 'its own print and the three');
  prints.storeRuns(
    db,
    [{ id: 51, print_name: 'Base_Plate 1', printer_name: 'X2D', status: 'completed', completed_at: '2026-12-22T10:00:00' }],
    new Map(),
    keyOf
  );
  assert.strictEqual(prints.logWaiting(db, matcher(db)).added, 1, 'the next print of that name follows the choice');
});

test('a print logged by hand hours after it ended is merged, not counted twice', () => {
  const db = fresh();
  const hand = (modelId, at, notes = null) =>
    db
      .prepare("INSERT INTO print_events (model_id, printed_at, outcome, quantity, notes, created_at, printer_id) VALUES (?, ?, 'printed', 1, ?, 'now', NULL)")
      .run(modelId, at, notes).lastInsertRowid;
  // The clip's failed print (ended 03:19) logged by hand at 09:00; another model's print near then is not it.
  const clip = Number(hand(2, '2026-12-21T09:00:00.000Z', 'It fell over'));
  const other = Number(hand(1, '2026-12-21T03:30:00.000Z'));
  // A live log of the clip hours later is another print, not this one.
  hand(2, '2026-12-21T08:00:00.000Z', 'Logged by itself from X2D.');
  const runs = [
    { id: 34, print_name: 'T5 Clip', printer_name: 'X2D', status: 'failed', completed_at: '2026-12-21T03:19:20', duration_seconds: 156, filament_used_grams: 3 }
  ];
  prints.storeRuns(db, runs, new Map(), keyOf);
  assert.deepStrictEqual(prints.logWaiting(db, matcher(db)), { added: 0, merged: 1, unmatched: 0, ignored: 0 });
  const merged = db.prepare('SELECT * FROM print_events WHERE id = ?').get(clip);
  assert.strictEqual(merged.source_ref, 'bambuddy:print:34');
  assert.strictEqual(merged.notes, 'It fell over', 'what was logged by hand stays');
  assert.strictEqual(merged.printed_at, '2026-12-21T09:00:00.000Z');
  assert.strictEqual(merged.duration_seconds, 156);
  assert.strictEqual(merged.filament_used_g, 3);
  assert.strictEqual(merged.printer_id, 1);
  assert.strictEqual(db.prepare('SELECT source_ref FROM print_events WHERE id = ?').get(other).source_ref, null);
  // Logged by hand more than 12 hours later, it is taken as another print.
  prints.storeRuns(db, [{ id: 60, print_name: 'T5 Clip', printer_name: 'X2D', status: 'completed', completed_at: '2026-12-22T01:00:00' }], new Map(), keyOf);
  hand(2, '2026-12-22T14:00:00.000Z');
  assert.strictEqual(prints.logWaiting(db, matcher(db)).added, 1);
});

test('the server reads every page of Bambuddy prints, the archives of new ones, and keeps where it got to', async () => {
  const db = fresh();
  const database = require('../src/core/database');
  database.db = db;
  const bambuddy = require('../src/server/bambuddy');
  db.prepare("INSERT INTO settings (key, value) VALUES ('bambuddy', ?)").run(JSON.stringify({ url: 'http://bambuddy.test:8000', apiKey: 'k'.repeat(32) }));
  const calls = [];
  const fetchImpl = async (url) => {
    const { pathname, searchParams } = new URL(url);
    calls.push(`${pathname}?${searchParams.toString()}`);
    let body;
    if (pathname === '/api/v1/archives/prints') body = { items: RUNS, total: RUNS.length, deleted_archive_ids: [] };
    else if (pathname.startsWith('/api/v1/archives/')) body = ARCHIVES.get(Number(pathname.split('/').pop())) || { filename: 'x.gcode.3mf' };
    else return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const now = Date.parse('2026-12-25T12:00:00Z');
  const first = await bambuddy.syncPrints({ fetchImpl, now });
  assert.strictEqual(first.added, 2, 'the rack and the clip');
  assert.strictEqual(first.unmatched, 2);
  assert.match(calls[0], /date_from=2000-01-01&date_to=2026-12-26&tz=UTC/);
  assert.strictEqual(calls.filter((c) => c.startsWith('/api/v1/archives/3')).length, 4, 'one call per new archive');

  calls.length = 0;
  const later = await bambuddy.syncPrints({ fetchImpl, now: now + 3600 * 1000 });
  assert.strictEqual(later.added, 0);
  assert.match(calls[0], /date_from=2026-12-23/, 'from two days before the last look');
  assert.strictEqual(calls.length, 1, 'no archives fetched again');

  const status = bambuddy.printsStatus();
  assert.strictEqual(status.on, true);
  assert.deepStrictEqual(status.counts, { logged: 2, merged: 0, unmatched: 2, ignored: 0 });
  assert.strictEqual(status.unmatched[0].name, 'Base_Plate 1');
  assert.strictEqual(bambuddy.status().importPrints, true);

  const failing = async () => ({ ok: false, status: 401, text: async () => '' });
  await assert.rejects(bambuddy.syncPrints({ fetchImpl: failing, now }), /refused the API key/);
  assert.match(bambuddy.printsStatus().last.error, /refused the API key/);
  bambuddy.save({ importPrints: false });
  assert.strictEqual(bambuddy.printsStatus().on, false);
  bambuddy.stopPrints();
});

pending.then(() => {
  if (process.exitCode) console.error('bambuddy-prints tests failed');
});
