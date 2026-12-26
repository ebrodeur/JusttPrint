'use strict';

/**
 * Bambuddy's prints in the print history (fork: ebrodeur/JusttPrint). server/bambuddy.js fetches
 * the prints Bambuddy logged (its /api/v1/archives/prints, one row per print, reprints too) and
 * hands them here. Each one is kept in bambuddy_prints by its Bambuddy id, so it is taken once:
 *
 * - logged: a print of a library model (matched by name, or the model someone chose for that
 *   name), added to the print history with its time, grams and plate. The grams stay on the print:
 *   no spool changes (Bambuddy does not say which spool it was).
 * - merged: JusttPrint logged the same print itself: by its live printer (the same printer, ending
 *   within 15 minutes) or by hand with Log a Print (the same model, logged from 15 minutes before
 *   to 12 hours after it ended). Bambuddy's print time, grams and start are added to it.
 * - unmatched: no model has its name. It waits for someone to choose the model or ignore the name,
 *   and is tried again on each run, so a model added later with that name takes it.
 * - ignored: its name was ignored.
 *
 * A choice is kept per name (bambuddy_print_names), so the next print of the same name follows it.
 */

const MERGE_SECONDS = 15 * 60;
/** How long after a print ended someone may log it by hand. */
const HAND_LOG_SECONDS = 12 * 3600;
const REF = (id) => `bambuddy:print:${id}`;

/** Bambuddy's endings, as JusttPrint's outcomes; anything else (printing, paused) is not over. */
const OUTCOMES = {
  completed: 'printed',
  finished: 'printed',
  success: 'printed',
  failed: 'failed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  aborted: 'cancelled',
  stopped: 'cancelled'
};

function ensureSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bambuddy_prints (
      run_id INTEGER PRIMARY KEY,
      archive_id INTEGER,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      file_name TEXT,
      printer_name TEXT,
      outcome TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT NOT NULL,
      duration_seconds INTEGER,
      grams REAL,
      plate INTEGER,
      failure_reason TEXT,
      state TEXT NOT NULL DEFAULT 'new',
      event_id INTEGER,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bambuddy_prints_state ON bambuddy_prints(state, name_key);
    CREATE TABLE IF NOT EXISTS bambuddy_print_names (
      name_key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      model_id INTEGER,
      ignored INTEGER NOT NULL DEFAULT 0
    );
  `);
}

/** "2026-12-25T06:44:07.35096" (Bambuddy's, in UTC without saying so) → an ISO time; null when none. */
function utc(value) {
  if (!value) return null;
  const text = String(value).trim();
  const time = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

const num = (value) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const text = (value, max) => (value === null || value === undefined ? null : String(value).trim().slice(0, max) || null);

/** A file name Bambuddy kept for the print, not the G-code path inside it ("/data/Metadata/plate_1.gcode"). */
const realFileName = (name) => (name && !/^\/|^metadata\//i.test(String(name)) ? String(name) : null);

/**
 * Keep the prints Bambuddy gave that have ended: new ones as 'new', the others left as they are.
 * `archives` maps an archive id to its { filename, print_name }.
 * @param {any} db
 * @param {any[]} runs Bambuddy's print log rows
 * @param {Map<number, { filename?: string, print_name?: string }>} archives
 * @param {(name: string) => string} keyOf the words of a name, for grouping ("Base_Plate 1" → "base plate 1")
 */
function storeRuns(db, runs, archives, keyOf) {
  ensureSchema(db);
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO bambuddy_prints (run_id, archive_id, name, name_key, file_name, printer_name, outcome, started_at, completed_at,
       duration_seconds, grams, plate, failure_reason, state, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`
  );
  let stored = 0;
  db.transaction(() => {
    for (const run of Array.isArray(runs) ? runs : []) {
      const id = num(run && run.id);
      const outcome = OUTCOMES[String((run && run.status) || '').toLowerCase()];
      const completed = utc(run && run.completed_at);
      if (!id || !outcome || !completed) continue;
      const archive = (run.archive_id && archives.get(Number(run.archive_id))) || {};
      const fileName = realFileName(archive.filename);
      const name = text(run.print_name, 300) || text(archive.print_name, 300) || (fileName ? fileName.replace(/(\.gcode)?\.3mf$/i, '') : null) || `Print ${id}`;
      const grams = num(run.filament_used_grams);
      const seconds = num(run.duration_seconds);
      const plate = num(run.plate_id);
      stored += insert.run(
        id,
        num(run.archive_id),
        name,
        keyOf(name) || name.toLowerCase(),
        fileName,
        text(run.printer_name, 100),
        outcome,
        utc(run.started_at),
        completed,
        seconds !== null && seconds > 0 ? Math.round(seconds) : null,
        grams !== null && grams > 0 ? grams : null,
        plate !== null && plate > 0 ? Math.round(plate) : null,
        text(run.failure_reason, 500),
        now
      ).changes;
    }
  })();
  return stored;
}

/** JusttPrint's printer for Bambuddy's printer name (its nickname, any case); with one printer, that one. */
function printerFor(db, name) {
  const rows = db.prepare('SELECT id, nickname FROM printers').all();
  const found = name ? rows.find((row) => String(row.nickname || '').toLowerCase() === String(name).toLowerCase()) : null;
  return found ? found.id : rows.length === 1 ? rows[0].id : null;
}

/**
 * A print JusttPrint logged near this time on this printer (not one from Bambuddy), whatever its
 * model. Prints logged without a printer are left to handLogged, which wants the same model.
 */
function sameEvent(db, printerId, at) {
  if (!printerId) return null;
  return db
    .prepare(
      `SELECT id, duration_seconds, started_at, filament_used_g, plate_index, file_name FROM print_events
       WHERE (source_ref IS NULL OR source_ref NOT LIKE 'bambuddy:%')
         AND printer_id = ?
         AND ABS(julianday(printed_at) - julianday(?)) * 86400 <= ?
       ORDER BY ABS(julianday(printed_at) - julianday(?)) LIMIT 1`
    )
    .get(printerId, at, MERGE_SECONDS, at);
}

/**
 * The same print logged by hand (Log a Print: no source, not the live printer's "Logged by itself")
 * on this model, from 15 minutes before it ended to 12 hours after; the nearest.
 */
function handLogged(db, modelId, at) {
  return db
    .prepare(
      `SELECT id FROM print_events
       WHERE model_id = ? AND source_ref IS NULL AND (notes IS NULL OR notes NOT LIKE 'Logged by itself%')
         AND (julianday(printed_at) - julianday(?)) * 86400 BETWEEN ? AND ?
       ORDER BY ABS(julianday(printed_at) - julianday(?)) LIMIT 1`
    )
    .get(modelId, at, -MERGE_SECONDS, HAND_LOG_SECONDS, at);
}

/**
 * Log or merge the prints waiting ('new', and 'unmatched' again). `match` gives the model id a
 * print's names point to, or null.
 * @param {any} db
 * @param {(names: string[]) => number | null} match
 * @returns {{ added: number, merged: number, unmatched: number, ignored: number }}
 */
function logWaiting(db, match) {
  ensureSchema(db);
  const done = { added: 0, merged: 0, unmatched: 0, ignored: 0 };
  const rows = db.prepare("SELECT * FROM bambuddy_prints WHERE state IN ('new', 'unmatched') ORDER BY completed_at, run_id").all();
  if (!rows.length) return done;
  const printEvents = require('./print-events');
  const touched = new Set();
  const now = new Date().toISOString();
  const setState = db.prepare('UPDATE bambuddy_prints SET state = ?, event_id = ?, updated_at = ? WHERE run_id = ?');
  /** Add what Bambuddy knows to a print logged here (what it already has stays). */
  const merge = (eventId, row) => {
    db.prepare(
      `UPDATE print_events SET source_ref = ?, duration_seconds = COALESCE(duration_seconds, ?), started_at = COALESCE(started_at, ?),
         filament_used_g = COALESCE(filament_used_g, ?), plate_index = COALESCE(plate_index, ?), file_name = COALESCE(file_name, ?),
         printer_id = COALESCE(printer_id, ?) WHERE id = ?`
    ).run(REF(row.run_id), row.duration_seconds, row.started_at, row.grams, row.plate, row.file_name, printerFor(db, row.printer_name), eventId);
    setState.run('merged', eventId, now, row.run_id);
    done.merged++;
  };
  db.transaction(() => {
    for (const row of rows) {
      const printerId = printerFor(db, row.printer_name);
      // JusttPrint caught it itself: add what Bambuddy knows, whatever model either matched.
      const same = sameEvent(db, printerId, row.completed_at);
      if (same) {
        merge(same.id, row);
        continue;
      }
      const choice = db.prepare('SELECT model_id, ignored FROM bambuddy_print_names WHERE name_key = ?').get(row.name_key);
      if (choice && choice.ignored) {
        setState.run('ignored', null, now, row.run_id);
        done.ignored++;
        continue;
      }
      let modelId = choice && choice.model_id && db.prepare('SELECT id FROM models WHERE id = ?').get(choice.model_id) ? choice.model_id : null;
      if (!modelId) modelId = match([row.file_name, row.name].filter(Boolean));
      if (!modelId) {
        if (row.state !== 'unmatched') setState.run('unmatched', null, now, row.run_id);
        done.unmatched++;
        continue;
      }
      // Someone logged it by hand, later than it ended.
      const byHand = handLogged(db, modelId, row.completed_at);
      if (byHand) {
        merge(byHand.id, row);
        continue;
      }
      const notes = ['Imported from Bambuddy.', row.failure_reason ? `It says: ${row.failure_reason}.` : ''].filter(Boolean).join(' ');
      const event = Number(
        db
          .prepare(
            `INSERT INTO print_events (model_id, printed_at, outcome, quantity, notes, created_at, printer_id, plate_index, file_name, duration_seconds, started_at, filament_used_g, source_ref)
             VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            modelId,
            row.completed_at,
            row.outcome,
            notes,
            now,
            printerId,
            row.plate,
            row.file_name || row.name,
            row.duration_seconds,
            row.started_at,
            row.grams,
            REF(row.run_id)
          ).lastInsertRowid
      );
      setState.run('logged', event, now, row.run_id);
      if (row.outcome === 'printed') touched.add(modelId);
      else printEvents.refreshPrintDerivedFields(db, modelId);
      done.added++;
    }
    // Printed, with the print count and last printed, as an import of past prints keeps them (the queue is left alone).
    for (const modelId of touched) {
      const status = db.prepare('SELECT print_status FROM models WHERE id = ?').get(modelId)?.print_status;
      if (!status || status === 'unprinted' || status === 'want' || status === 'failed')
        db.prepare("UPDATE models SET print_status = 'printed' WHERE id = ?").run(modelId);
      printEvents.refreshPrintDerivedFields(db, modelId);
    }
  })();
  return done;
}

/** The names no model matched, with how many prints wait under each, the last first. */
function unmatched(db) {
  ensureSchema(db);
  return db
    .prepare(
      `SELECT name_key AS key, MAX(name) AS name, MAX(file_name) AS fileName, COUNT(*) AS count, MAX(completed_at) AS lastAt
       FROM bambuddy_prints WHERE state = 'unmatched' GROUP BY name_key ORDER BY lastAt DESC`
    )
    .all();
}

/** The names ignored, to bring back. */
function ignoredNames(db) {
  ensureSchema(db);
  return db
    .prepare(
      `SELECT n.name_key AS key, n.name, COUNT(p.run_id) AS count FROM bambuddy_print_names n
       LEFT JOIN bambuddy_prints p ON p.name_key = n.name_key AND p.state = 'ignored'
       WHERE n.ignored = 1 GROUP BY n.name_key ORDER BY n.name`
    )
    .all();
}

/**
 * Choose the model for a name (its prints are logged on it now, and the next ones too), or ignore
 * the name (modelId null). Then log what waits.
 * @param {any} db
 * @param {string} key
 * @param {number | null} modelId
 * @param {(names: string[]) => number | null} match
 */
function choose(db, key, modelId, match) {
  ensureSchema(db);
  const row = db.prepare('SELECT name FROM bambuddy_prints WHERE name_key = ? LIMIT 1').get(key);
  if (!row) throw new Error('No Bambuddy print has that name');
  if (modelId !== null && !db.prepare('SELECT id FROM models WHERE id = ?').get(modelId)) throw new Error('That model is not in the library');
  db.prepare('INSERT OR REPLACE INTO bambuddy_print_names (name_key, name, model_id, ignored) VALUES (?, ?, ?, ?)').run(
    key,
    row.name,
    modelId,
    modelId === null ? 1 : 0
  );
  return logWaiting(db, match);
}

/** Stop ignoring a name: its prints wait for a model again (or match one by name). */
function unignore(db, key, match) {
  ensureSchema(db);
  db.prepare('DELETE FROM bambuddy_print_names WHERE name_key = ? AND ignored = 1').run(key);
  db.prepare("UPDATE bambuddy_prints SET state = 'new' WHERE name_key = ? AND state = 'ignored'").run(key);
  return logWaiting(db, match);
}

/** How many prints are in each state. */
function counts(db) {
  ensureSchema(db);
  const out = { logged: 0, merged: 0, unmatched: 0, ignored: 0 };
  for (const row of db.prepare('SELECT state, COUNT(*) AS n FROM bambuddy_prints GROUP BY state').all()) if (row.state in out) out[row.state] = row.n;
  return out;
}

module.exports = { MERGE_SECONDS, HAND_LOG_SECONDS, OUTCOMES, ensureSchema, utc, storeRuns, logWaiting, unmatched, ignoredNames, choose, unignore, counts };
