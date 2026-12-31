'use strict';

/**
 * Revisions of a model (fork: ebrodeur/JusttPrint, docs/FORK.md): improving a model with Claude
 * (through MCP) or by hand, and keeping each version you settle on as Rev 1.1, 1.2 …
 *
 * - Revise: a model in Originals is copied into Modified (into a folder of the same name), with its
 *   details, and linked to its original, which is never changed. A model anywhere else is revised
 *   in place. The file it starts from is Rev 1.0.
 * - Drafts: candidate files with notes, and source files (such as a .scad) if any, kept in
 *   <Versions>/drafts/<model id>/. A draft never replaces the model. Claude adds drafts through
 *   one-time upload links (revision-links.js); people from the model page, the same way.
 * - Publish (people only, from the model page): the draft's file takes the model's place as the
 *   next revision (.1 more, or the next whole number for a major change), with notes. The file of
 *   every revision is kept in <Versions>/revisions/<model id>/ for good (the limit on kept versions
 *   does not touch them), and the revision log is written next to the model as
 *   "<name>.revisions.md", so it travels with the folder.
 *
 * Revisions are by model id, with the model's path kept too: a model removed by a scan and found
 * again (a new id) gets its revisions back.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const database = require('../core/database');

const MAX_NOTES = 8000;
const UPLOAD_WAIT_MS = 2 * 60 * 60 * 1000;
/** Source files a draft may carry (the model's own file must be a type the library scans). */
const SOURCE_EXTENSIONS = [
  '.scad',
  '.py',
  '.step',
  '.stp',
  '.f3d',
  '.fcstd',
  '.json',
  '.txt',
  '.md',
  '.stl',
  '.3mf',
  '.obj',
  '.zip',
  '.csv',
  '.yaml',
  '.yml',
  '.js',
  '.ts',
  '.svg',
  '.dxf',
  '.png',
  '.jpg',
  '.jpeg'
];

let readyFor = null;
function table() {
  const db = database.db;
  if (readyFor !== db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS revised_models (
        model_id INTEGER PRIMARY KEY,
        file_path TEXT NOT NULL,
        original_id INTEGER,
        original_path TEXT,
        original_title TEXT,
        original_source TEXT,
        started_at TEXT NOT NULL,
        started_by TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_revised_models_path ON revised_models(file_path);
      CREATE INDEX IF NOT EXISTS idx_revised_models_original ON revised_models(original_id);
      CREATE TABLE IF NOT EXISTS model_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_id INTEGER NOT NULL,
        major INTEGER NOT NULL,
        minor INTEGER NOT NULL,
        notes TEXT,
        stored_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        size INTEGER,
        sha256 TEXT,
        draft_id INTEGER,
        created_at TEXT NOT NULL,
        created_by TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_model_revisions_model ON model_revisions(model_id);
      CREATE TABLE IF NOT EXISTS revision_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_id INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'uploading',
        file_name TEXT NOT NULL,
        stored_path TEXT,
        size INTEGER,
        notes TEXT,
        sources TEXT,
        revision_id INTEGER,
        created_at TEXT NOT NULL,
        created_by TEXT,
        updated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_revision_drafts_model ON revision_drafts(model_id);
    `);
    readyFor = db;
  }
  return db;
}

// ---- Places and small helpers ----

const versionsRoot = () => require('./storage-folders').versionsRoot();
const revisionsDir = (modelId) => path.join(versionsRoot(), 'revisions', String(Number(modelId)));
const draftsDir = (modelId) => path.join(versionsRoot(), 'drafts', String(Number(modelId)));
const now = () => new Date().toISOString();
const inside = (child, parent) => {
  const relative = path.relative(parent, child);
  return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
};
const label = (row) => (row ? `${row.major}.${row.minor}` : null);
const cleanNotes = (notes) =>
  String(notes == null ? '' : notes)
    .trim()
    .slice(0, MAX_NOTES);

/** A name safe to keep a file under (letters, digits, spaces, dots, dashes, brackets). */
function safeName(name) {
  const base = path.basename(String(name || 'file'));
  return base.replace(/[^\w .()[\]-]+/g, '_').slice(-150) || 'file';
}

/** Copy a file, then rename it into place: a half-written copy never has the final name. */
function copyInto(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const temp = path.join(path.dirname(to), `.justtprint-${process.pid}-${crypto.randomBytes(4).toString('hex')}.part`);
  try {
    fs.copyFileSync(from, temp);
    fs.renameSync(temp, to);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

/** Move a file (copy and delete across drives). */
function moveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    copyInto(from, to);
    fs.rmSync(from, { force: true });
  }
}

/** A free file name in `folder`: "name.ext", else "name (2).ext", … */
function freeName(folder, name) {
  const { candidateName } = require('./uploads');
  for (let n = 1; n < 1000; n++) {
    const target = path.join(folder, candidateName(name, n));
    if (!fs.existsSync(target) && !table().prepare('SELECT 1 FROM models WHERE filePath = ?').get(target)) return target;
  }
  throw new Error(`Too many files named like ${name}`);
}

function sha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

// ---- Finding models and their revisions ----

/** A library model by path or id: { id, filePath, fileName, title, source }, or throws. */
function modelRow(ref) {
  const db = table();
  const row =
    typeof ref === 'number' || /^\d+$/.test(String(ref))
      ? db.prepare('SELECT id, filePath, fileName, title, source FROM models WHERE id = ?').get(Number(ref))
      : db.prepare('SELECT id, filePath, fileName, title, source FROM models WHERE filePath = ?').get(String(ref || ''));
  if (!row) throw new Error('This model is not in the library');
  return row;
}

function checkRevisable(model) {
  if (model.filePath.startsWith('url::')) throw new Error('An online model has no file to revise');
  if (model.filePath.includes('::')) throw new Error('A file inside a zip file cannot be revised: unpack it first');
}

/** The revised_models row of a model, found again by its path after a rescan gave it a new id. */
function revisedRow(model) {
  const db = table();
  const row = db.prepare('SELECT * FROM revised_models WHERE model_id = ?').get(model.id);
  if (row) {
    if (row.file_path !== model.filePath) db.prepare('UPDATE revised_models SET file_path = ? WHERE model_id = ?').run(model.filePath, model.id);
    return { ...row, file_path: model.filePath };
  }
  const lost = db.prepare('SELECT * FROM revised_models WHERE file_path = ? AND model_id NOT IN (SELECT id FROM models)').get(model.filePath);
  if (!lost) return null;
  db.transaction(() => {
    db.prepare('UPDATE revised_models SET model_id = ? WHERE model_id = ?').run(model.id, lost.model_id);
    db.prepare('UPDATE model_revisions SET model_id = ? WHERE model_id = ?').run(model.id, lost.model_id);
    db.prepare('UPDATE revision_drafts SET model_id = ? WHERE model_id = ?').run(model.id, lost.model_id);
  })();
  return { ...lost, model_id: model.id };
}

/** The original a revised copy came from: { id, filePath, title, source, inLibrary }. */
function originalOf(revised) {
  if (!revised || (revised.original_id == null && !revised.original_path)) return null;
  const db = table();
  let found = revised.original_id != null ? db.prepare('SELECT id, filePath, title, source FROM models WHERE id = ?').get(revised.original_id) : null;
  if (!found && revised.original_path) {
    found = db.prepare('SELECT id, filePath, title, source FROM models WHERE filePath = ?').get(revised.original_path) || null;
    if (found) db.prepare('UPDATE revised_models SET original_id = ? WHERE model_id = ?').run(found.id, revised.model_id);
  }
  if (found && found.filePath !== revised.original_path) {
    db.prepare('UPDATE revised_models SET original_path = ? WHERE model_id = ?').run(found.filePath, revised.model_id);
  }
  return found
    ? { id: found.id, filePath: found.filePath, title: found.title || revised.original_title, source: found.source || revised.original_source, inLibrary: true }
    : { id: null, filePath: revised.original_path, title: revised.original_title, source: revised.original_source, inLibrary: false };
}

/** The revised copies of an original that are in the library. */
function copiesOf(model) {
  const db = table();
  return db
    .prepare(
      `SELECT r.model_id AS id, m.filePath FROM revised_models r JOIN models m ON m.id = r.model_id
      WHERE r.original_id = ? OR r.original_path = ? ORDER BY r.started_at`
    )
    .all(model.id, model.filePath)
    .filter((row) => row.id !== model.id);
}

function latestRevision(modelId) {
  return table().prepare('SELECT * FROM model_revisions WHERE model_id = ? ORDER BY major DESC, minor DESC, id DESC LIMIT 1').get(modelId) || null;
}

const presentRevision = (row, currentId) => ({
  id: row.id,
  revision: label(row),
  notes: row.notes || '',
  fileName: row.file_name,
  size: row.size,
  createdAt: row.created_at,
  createdBy: row.created_by,
  draftId: row.draft_id,
  current: row.id === currentId
});

function presentDraft(row) {
  /** @type {{ name: string, size: number }[]} */
  let sources;
  try {
    sources = JSON.parse(row.sources || '[]');
  } catch (_) {
    sources = [];
  }
  return {
    id: row.id,
    state: row.state,
    fileName: row.file_name,
    size: row.size,
    notes: row.notes || '',
    sources: sources.map((source, index) => ({ index, fileName: source.name, size: source.size })),
    revisionId: row.revision_id,
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at
  };
}

/** Uploads that never came (their link has run out) are forgotten. */
function sweepUploads() {
  table()
    .prepare("DELETE FROM revision_drafts WHERE state = 'uploading' AND created_at < ?")
    .run(new Date(Date.now() - UPLOAD_WAIT_MS).toISOString());
}

/**
 * Everything the model page shows: { model, revised, original, copies, current, revisions,
 * drafts }. `revised` is false for a model whose revisions have not started (then `copies` lists
 * its revised copies, if any).
 * @param {string | number} ref
 * @param {{ includeDiscarded?: boolean }} [options]
 */
function getRevisions(ref, { includeDiscarded = false } = {}) {
  const model = modelRow(ref);
  const revised = revisedRow(model);
  const copies = copiesOf(model).map((copy) => ({ ...copy, revision: label(latestRevision(copy.id)) }));
  if (!revised) {
    return { model: { id: model.id, filePath: model.filePath }, revised: false, original: null, copies, current: null, revisions: [], drafts: [] };
  }
  sweepUploads();
  const db = table();
  const latest = latestRevision(model.id);
  const revisions = db
    .prepare('SELECT * FROM model_revisions WHERE model_id = ? ORDER BY major DESC, minor DESC, id DESC')
    .all(model.id)
    .map((row) => presentRevision(row, latest && latest.id));
  const drafts = db
    .prepare(`SELECT * FROM revision_drafts WHERE model_id = ? AND state ${includeDiscarded ? "!= 'uploading'" : "= 'draft'"} ORDER BY id DESC`)
    .all(model.id)
    .map(presentDraft);
  return {
    model: { id: model.id, filePath: model.filePath },
    revised: true,
    original: originalOf(revised),
    copies,
    current: label(latest),
    startedAt: revised.started_at,
    revisions,
    drafts
  };
}

/** Every revised model in the library and its current revision: { [filePath]: '1.2' } (the grid's chips). */
function revisedModels() {
  const db = table();
  const rows = db
    .prepare(
      `SELECT m.filePath, r.major, r.minor FROM model_revisions r JOIN models m ON m.id = r.model_id
      WHERE r.id = (SELECT r2.id FROM model_revisions r2 WHERE r2.model_id = r.model_id ORDER BY r2.major DESC, r2.minor DESC, r2.id DESC LIMIT 1)`
    )
    .all();
  return Object.fromEntries(rows.map((row) => [row.filePath, `${row.major}.${row.minor}`]));
}

/** The model a revision works on: a revised model itself, or the revised copy of an original. */
function revisedTarget(ref) {
  const model = modelRow(ref);
  if (revisedRow(model)) return model;
  const copy = copiesOf(model)[0];
  if (copy) return modelRow(copy.id);
  throw new Error('Revisions have not started on this model: use Revise (start_revision) first');
}

/** The revised model to work on: the model, or the revised copy of an original; else the model itself. */
function revisedOrSelf(ref) {
  const model = modelRow(ref);
  if (revisedRow(model)) return model;
  const copy = copiesOf(model)[0];
  return copy ? modelRow(copy.id) : model;
}

// ---- Revise ----

/** Copy the model's details (not its print history) to its new copy. */
function copyDetails(db, from, toPath) {
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(models)')
      .all()
      .map((column) => column.name)
  );
  const copied = ['designer', 'source', 'notes', 'description', 'title', 'license', 'thumbnail', 'rating', 'size', 'hash'].filter((name) => columns.has(name));
  const stat = fs.statSync(toPath);
  const extra = [
    ['filePath', toPath],
    ['fileName', path.basename(toPath)],
    ['dateAdded', now()],
    ['modifiedDate', stat.mtime.toISOString()]
  ].filter(([name]) => columns.has(name));
  if (columns.has('isNew')) extra.push(['isNew', 0]);
  const names = [...copied, ...extra.map(([name]) => name)];
  const values = [...copied.map((name) => from[name]), ...extra.map(([, value]) => value)];
  const id = Number(db.prepare(`INSERT INTO models (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...values).lastInsertRowid);
  try {
    db.prepare('INSERT OR IGNORE INTO model_tags (model_id, tag_id) SELECT ?, tag_id FROM model_tags WHERE model_id = ?').run(id, from.id);
  } catch (_) {
    /* no tags table */
  }
  try {
    db.prepare(
      'INSERT OR IGNORE INTO model_categories (model_id, category_id, source) SELECT ?, category_id, source FROM model_categories WHERE model_id = ?'
    ).run(id, from.id);
  } catch (_) {
    /* no categories yet */
  }
  return id;
}

/**
 * Revise: start revisions on a model. A model in Originals gets a copy in Modified, linked to it;
 * any other model is revised in place. When revisions have started already (on the model or a
 * copy of it), that model is answered. Answers { filePath, created, copied }.
 * @param {string | number} ref
 * @param {{ by?: string | null, env?: Record<string, string | undefined> }} [options]
 */
async function startRevision(ref, { by = null, env = process.env } = {}) {
  const db = table();
  const model = modelRow(ref);
  checkRevisable(model);
  if (revisedRow(model)) return { filePath: model.filePath, created: false, copied: false };
  const copy = copiesOf(model)[0];
  if (copy) return { filePath: copy.filePath, created: false, copied: true };
  if (!fs.existsSync(model.filePath)) throw new Error('The model’s file is not in its folder any more');

  const { rolesFromEnv } = require('../core/library-roles');
  const { originals, modified } = rolesFromEnv(env);
  const full = db.prepare('SELECT * FROM models WHERE id = ?').get(model.id);
  let target = model;
  let copied = false;
  if (originals && inside(model.filePath, originals)) {
    if (!modified) {
      throw new Error('This model is in Originals, which is never changed: set JUSTTPRINT_MODIFIED_DIR so its revised copy can go into the Modified library');
    }
    const folder = path.join(modified, path.dirname(path.relative(originals, model.filePath)));
    fs.mkdirSync(folder, { recursive: true });
    const copyPath = freeName(folder, path.basename(model.filePath));
    copyInto(model.filePath, copyPath);
    try {
      const id = copyDetails(db, full, copyPath);
      target = modelRow(id);
    } catch (error) {
      fs.rmSync(copyPath, { force: true });
      throw error;
    }
    copied = true;
  }
  db.prepare(
    `INSERT INTO revised_models (model_id, file_path, original_id, original_path, original_title, original_source, started_at, started_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    target.id,
    target.filePath,
    copied ? model.id : null,
    copied ? model.filePath : null,
    copied ? full.title || null : null,
    copied ? full.source || null : null,
    now(),
    by
  );
  const notes = copied ? `Copied from the original in Originals (${path.basename(model.filePath)}).` : 'The file revisions started from.';
  await addRevision(target, { major: 1, minor: 0, from: target.filePath, move: false, notes, by, draftId: null });
  writeLog(target);
  return { filePath: target.filePath, created: true, copied };
}

/**
 * Keep a file as a revision of the model (in revisions/), and add it to the log.
 * @param {{ id: number, filePath: string }} model
 * @param {{ major: number, minor: number, from: string, move: boolean, notes: string, by: string | null, draftId: number | null, fileName?: string | null }} details
 */
async function addRevision(model, { major, minor, from, move, notes, by, draftId, fileName = null }) {
  const name = fileName || path.basename(model.filePath);
  const stored = path.join(revisionsDir(model.id), `${major}.${minor}-${crypto.randomBytes(3).toString('hex')}-${safeName(name)}`);
  if (move) moveFile(from, stored);
  else copyInto(from, stored);
  const size = fs.statSync(stored).size;
  const hash = await sha256(stored);
  const id = Number(
    table()
      .prepare(
        `INSERT INTO model_revisions (model_id, major, minor, notes, stored_path, file_name, size, sha256, draft_id, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(model.id, major, minor, cleanNotes(notes), stored, name, size, hash, draftId, now(), by).lastInsertRowid
  );
  return table().prepare('SELECT * FROM model_revisions WHERE id = ?').get(id);
}

// ---- Drafts ----

function draftRow(draftId) {
  const row = table().prepare('SELECT * FROM revision_drafts WHERE id = ?').get(Number(draftId));
  if (!row) throw new Error('This draft is gone');
  return row;
}

/** The model file's name a draft may have: a type the library scans. */
function checkDraftName(fileName) {
  const { checkUploadName, allowedUploadExtensions } = require('./uploads');
  return checkUploadName(fileName, allowedUploadExtensions());
}

function checkSourceName(fileName) {
  const { checkUploadName } = require('./uploads');
  return checkUploadName(fileName, SOURCE_EXTENSIONS);
}

/**
 * A new draft waiting for its file (and source files, if named): the file arrives through an
 * upload link (revision-links.js). Answers { draft, sourceNames, model }.
 * @param {string | number} ref the revised model, or an original with a revised copy
 * @param {{ fileName: string, notes?: string, sourceNames?: string[], by?: string | null }} details
 */
function createDraft(ref, { fileName, notes = '', sourceNames = [], by = null }) {
  const model = revisedTarget(ref);
  const name = checkDraftName(fileName);
  const sources = (Array.isArray(sourceNames) ? sourceNames : []).slice(0, 10).map(checkSourceName);
  sweepUploads();
  const id = Number(
    table()
      .prepare('INSERT INTO revision_drafts (model_id, state, file_name, notes, sources, created_at, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(model.id, 'uploading', name, cleanNotes(notes), '[]', now(), by, now()).lastInsertRowid
  );
  return { draft: draftRow(id), sourceNames: sources, model: { id: model.id, filePath: model.filePath } };
}

/**
 * A draft's file came (upload link): `role` 'model' is the draft's file, 'source' a source file
 * named `name`. The temp file is moved into drafts/. Answers the draft.
 * @param {number} draftId
 * @param {'model' | 'source'} role
 * @param {string} name
 * @param {string} tempPath
 */
function receiveDraftFile(draftId, role, name, tempPath) {
  const draft = draftRow(draftId);
  if (draft.state !== 'uploading' && draft.state !== 'draft') throw new Error('This draft was published or discarded');
  const size = fs.statSync(tempPath).size;
  if (!size) throw new Error('The file is empty');
  const stored = path.join(
    draftsDir(draft.model_id),
    `${draft.id}-${role === 'source' ? 'source-' : ''}${crypto.randomBytes(3).toString('hex')}-${safeName(name)}`
  );
  moveFile(tempPath, stored);
  const db = table();
  if (role === 'source') {
    // A source file sent again under the same name replaces the earlier one.
    const sources = JSON.parse(draft.sources || '[]').filter((source) => {
      if (source.name !== name) return true;
      fs.rmSync(source.path, { force: true });
      return false;
    });
    sources.push({ name, path: stored, size });
    db.prepare('UPDATE revision_drafts SET sources = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(sources), now(), draft.id);
  } else {
    if (draft.stored_path) fs.rmSync(draft.stored_path, { force: true });
    db.prepare("UPDATE revision_drafts SET state = 'draft', stored_path = ?, size = ?, updated_at = ? WHERE id = ?").run(stored, size, now(), draft.id);
  }
  return presentDraft(draftRow(draft.id));
}

function updateDraftNotes(draftId, notes) {
  const draft = draftRow(draftId);
  if (draft.state !== 'draft' && draft.state !== 'uploading') throw new Error('Only a draft that is not published or discarded can be changed');
  table().prepare('UPDATE revision_drafts SET notes = ?, updated_at = ? WHERE id = ?').run(cleanNotes(notes), now(), draft.id);
  return presentDraft(draftRow(draft.id));
}

/** Discard a draft: its files are deleted. */
function discardDraft(draftId) {
  const draft = draftRow(draftId);
  if (draft.state === 'published') throw new Error('This draft is published: it is a revision now');
  if (draft.stored_path) fs.rmSync(draft.stored_path, { force: true });
  for (const source of JSON.parse(draft.sources || '[]')) fs.rmSync(source.path, { force: true });
  table().prepare("UPDATE revision_drafts SET state = 'discarded', stored_path = NULL, sources = '[]', updated_at = ? WHERE id = ?").run(now(), draft.id);
  return { discarded: true, modelId: draft.model_id };
}

/**
 * A file to download: the current file of a revised model, a revision's, a draft's, or a draft's
 * source file. Answers { path, name }.
 * @param {{ modelRef?: string | number | null, revision?: string | null, revisionId?: number | null, draftId?: number | null, sourceIndex?: number | null }} what
 */
function fileFor({ modelRef = null, revision = null, revisionId = null, draftId = null, sourceIndex = null }) {
  const db = table();
  /** @type {any} */
  let row = null;
  if (draftId != null) {
    const draft = draftRow(draftId);
    if (sourceIndex != null) {
      const source = JSON.parse(draft.sources || '[]')[Number(sourceIndex)];
      if (!source || !fs.existsSync(source.path)) throw new Error('That source file is not there');
      return { path: source.path, name: source.name };
    }
    if (draft.state === 'published' && draft.revision_id) return fileFor({ revisionId: draft.revision_id });
    if (!draft.stored_path || !fs.existsSync(draft.stored_path)) throw new Error('This draft has no file (not uploaded yet, or discarded)');
    return { path: draft.stored_path, name: draft.file_name };
  }
  if (revisionId != null) row = db.prepare('SELECT * FROM model_revisions WHERE id = ?').get(Number(revisionId));
  else if (modelRef != null && revision) {
    const model = revisedOrSelf(modelRef);
    const [major, minor] = String(revision)
      .replace(/^rev\s*/i, '')
      .split('.')
      .map(Number);
    row = db.prepare('SELECT * FROM model_revisions WHERE model_id = ? AND major = ? AND minor = ? ORDER BY id DESC').get(model.id, major, minor || 0);
  } else if (modelRef != null) {
    const model = revisedOrSelf(modelRef);
    checkRevisable(model);
    if (!fs.existsSync(model.filePath)) throw new Error('The model’s file is not in its folder any more');
    return { path: model.filePath, name: path.basename(model.filePath) };
  }
  if (!row) throw new Error('No such revision');
  if (!fs.existsSync(row.stored_path)) throw new Error('The kept file of this revision is missing');
  const ext = path.extname(row.file_name);
  return { path: row.stored_path, name: `${path.basename(row.file_name, ext)} (Rev ${row.major}.${row.minor})${ext}` };
}

// ---- Publish ----

/**
 * Put a file in the model's place as its next revision. When the model's file was changed outside
 * revisions (it is not the current revision's), it is kept as an earlier version first.
 */
async function putInPlace(model, { from, move, fileName, notes, major, by, draftId }) {
  const versions = require('./model-versions');
  const db = table();
  const latest = latestRevision(model.id);
  if (!latest) throw new Error('Revisions have not started on this model');
  const next = major ? { major: latest.major + 1, minor: 0 } : { major: latest.major, minor: latest.minor + 1 };
  if (fs.existsSync(model.filePath) && latest.sha256 && (await sha256(model.filePath)) !== latest.sha256) {
    versions.keepCurrent(model, by, `Changed outside Revisions; kept before Rev ${next.major}.${next.minor}`);
  }
  const extension = path.extname(fileName).toLowerCase();
  let target = model.filePath;
  if (extension !== path.extname(model.filePath).toLowerCase()) {
    const stem = path.basename(model.filePath, path.extname(model.filePath));
    target = freeName(path.dirname(model.filePath), `${stem}${extension}`);
  }
  const revision = await addRevision(model, { ...next, from, move, notes, by, draftId, fileName: path.basename(target) });
  copyInto(revision.stored_path, target);
  if (target !== model.filePath) {
    require('./relink-moved').moveModel(db, model.id, model.filePath, target);
    // The file it replaces is a revision already (or was just kept as a version).
    fs.rmSync(model.filePath, { force: true });
    db.prepare('UPDATE revised_models SET file_path = ? WHERE model_id = ?').run(target, model.id);
  }
  const placed = { ...model, filePath: target, fileName: path.basename(target) };
  versions.fileChanged(placed);
  writeLog(placed);
  return { revision, filePath: target };
}

/**
 * Publish a draft as the model's next revision (people only: no MCP tool calls this).
 * Answers { revision: '1.2', filePath }.
 * @param {number} draftId
 * @param {{ notes?: string, major?: boolean, by?: string | null }} [options]
 */
async function publishDraft(draftId, { notes, major = false, by = null } = {}) {
  const draft = draftRow(draftId);
  if (draft.state !== 'draft')
    throw new Error(draft.state === 'uploading' ? 'This draft’s file has not arrived yet' : 'This draft was published or discarded already');
  const text = cleanNotes(notes == null ? draft.notes : notes);
  if (!text) throw new Error('Say what changed in this revision (its notes)');
  if (!draft.stored_path || !fs.existsSync(draft.stored_path)) throw new Error('The draft’s file is missing');
  const model = modelRow(draft.model_id);
  if (!revisedRow(model)) throw new Error('Revisions have not started on this model');
  const { revision, filePath } = await putInPlace(model, {
    from: draft.stored_path,
    move: true,
    fileName: draft.file_name,
    notes: text,
    major: !!major,
    by,
    draftId: draft.id
  });
  table()
    .prepare("UPDATE revision_drafts SET state = 'published', stored_path = NULL, notes = ?, revision_id = ?, updated_at = ? WHERE id = ?")
    .run(text, revision.id, now(), draft.id);
  return { revision: label(revision), filePath };
}

/**
 * Make an earlier revision current again: it is published as the next revision ("1.4: back to 1.2").
 * @param {number} revisionId
 * @param {{ notes?: string, by?: string | null }} [options]
 */
async function makeCurrent(revisionId, { notes = '', by = null } = {}) {
  const row = table().prepare('SELECT * FROM model_revisions WHERE id = ?').get(Number(revisionId));
  if (!row) throw new Error('No such revision');
  if (!fs.existsSync(row.stored_path)) throw new Error('The kept file of this revision is missing');
  const latest = latestRevision(row.model_id);
  if (latest && latest.id === row.id) throw new Error('This is the current revision');
  const model = modelRow(row.model_id);
  const extra = cleanNotes(notes);
  const { revision, filePath } = await putInPlace(model, {
    from: row.stored_path,
    move: false,
    fileName: row.file_name,
    notes: `Back to Rev ${label(row)}.${extra ? `\n\n${extra}` : ''}`,
    major: false,
    by,
    draftId: null
  });
  return { revision: label(revision), filePath };
}

// ---- The log next to the model ----

/** "<name>.revisions.md" next to the model: its revisions, newest first, and what it is based on. */
function logPath(filePath) {
  return path.join(path.dirname(filePath), `${path.basename(filePath, path.extname(filePath))}.revisions.md`);
}

function writeLog(model) {
  try {
    const info = getRevisions(model.id);
    const row = table().prepare('SELECT title, fileName FROM models WHERE id = ?').get(model.id) || {};
    const name = row.title || path.basename(model.filePath, path.extname(model.filePath));
    const lines = [`# ${name}: revisions`, '', `Current: Rev ${info.current} (${path.basename(model.filePath)})`];
    if (info.original) {
      const where = info.original.source && /^https?:\/\//i.test(info.original.source) ? info.original.source : info.original.filePath;
      lines.push(`Based on: ${info.original.title || path.basename(String(info.original.filePath || ''))} (${where})`);
    }
    lines.push('', 'Written by JusttPrint. The files of earlier revisions are kept in its Versions folder.');
    for (const revision of info.revisions) {
      lines.push('', `## Rev ${revision.revision}: ${revision.createdAt.slice(0, 10)}${revision.createdBy ? ` (${revision.createdBy})` : ''}`, '');
      lines.push(revision.notes || '(no notes)');
    }
    fs.writeFileSync(logPath(model.filePath), `${lines.join('\n')}\n`);
  } catch (error) {
    console.warn(`[Revisions] Could not write the revision log next to ${model.filePath}: ${error.message}`);
  }
}

// ---- What Claude reads ----

/**
 * What Claude needs to review a model (MCP get_revision_context): its details and notes, the print
 * history of it and of its original (with failures), the revision log and the drafts.
 * @param {string | number} ref
 */
function revisionContext(ref) {
  const db = table();
  const model = revisedOrSelf(ref);
  const info = getRevisions(model.id);
  const details = db.prepare('SELECT * FROM models WHERE id = ?').get(model.id);
  const fields = {
    printed_at: 'printedAt',
    outcome: 'outcome',
    quantity: 'quantity',
    duration_seconds: 'durationSeconds',
    filament_used_g: 'filamentUsedGrams',
    plate: 'plate',
    notes: 'notes'
  };
  const prints = (id) => {
    try {
      return db
        .prepare('SELECT * FROM print_events WHERE model_id = ? ORDER BY printed_at DESC, id DESC LIMIT 100')
        .all(id)
        .map((event) =>
          Object.fromEntries(
            Object.entries(fields)
              .filter(([column]) => event[column] != null && event[column] !== '')
              .map(([column, key]) => [key, event[column]])
          )
        );
    } catch (_) {
      return [];
    }
  };
  const text = (value, max) => (value == null ? '' : String(value).slice(0, max));
  return {
    model: {
      id: model.id,
      filePath: model.filePath,
      fileName: path.basename(model.filePath),
      title: details.title || '',
      designer: details.designer || '',
      source: details.source || '',
      license: details.license || '',
      description: text(details.description, 6000),
      notes: text(details.notes, 6000),
      printStatus: details.print_status || null
    },
    revised: info.revised,
    current: info.current,
    original: info.original,
    copies: info.copies,
    revisions: info.revisions,
    drafts: info.drafts,
    prints: prints(model.id),
    originalPrints: info.original && info.original.id ? prints(info.original.id) : []
  };
}

module.exports = {
  MAX_NOTES,
  SOURCE_EXTENSIONS,
  checkDraftName,
  checkSourceName,
  createDraft,
  discardDraft,
  draftRow,
  fileFor,
  getRevisions,
  logPath,
  makeCurrent,
  publishDraft,
  receiveDraftFile,
  revisedModels,
  revisedOrSelf,
  revisedTarget,
  revisionContext,
  startRevision,
  table,
  updateDraftNotes
};
