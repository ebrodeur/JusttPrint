'use strict';

// Revisions of a model (src/server/model-revisions.js, revision-links.js, mcp-revisions.js; fork):
// Revise, drafts through upload links, Publish as rev, and the MCP tools.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

async function main() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jp-revisions-')));
  process.env.JUSTTPRINT_DB_PATH = path.join(tmp, 'data', 'test.db');
  fs.mkdirSync(path.join(tmp, 'data'));
  const database = require('../src/core/database');
  database.db = new Database(process.env.JUSTTPRINT_DB_PATH);
  database.db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE models (id INTEGER PRIMARY KEY, filePath TEXT UNIQUE, fileName TEXT, designer TEXT, source TEXT, parentModel TEXT, title TEXT, license TEXT,
      notes TEXT, description TEXT, thumbnail TEXT, rating INTEGER DEFAULT 0, favorite INTEGER DEFAULT 0, size INTEGER, modifiedDate TEXT, hash TEXT,
      dateAdded TEXT, isNew INTEGER DEFAULT 1, print_status TEXT DEFAULT 'unprinted');
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE model_tags (model_id INTEGER, tag_id INTEGER, PRIMARY KEY (model_id, tag_id));
    CREATE TABLE model_categories (model_id INTEGER, category_id INTEGER, source TEXT DEFAULT 'manual', PRIMARY KEY (model_id, category_id));
    CREATE TABLE print_events (id INTEGER PRIMARY KEY, model_id INTEGER, printed_at TEXT, outcome TEXT, quantity INTEGER, notes TEXT, duration_seconds INTEGER);
  `);
  const revisions = require('../src/server/model-revisions');
  const links = require('../src/server/revision-links');
  const { callRevisionTool, REVISION_TOOL_DEFINITIONS } = require('../src/server/mcp-revisions');

  const originals = path.join(tmp, 'Originals');
  const modified = path.join(tmp, 'Modified');
  const env = { JUSTTPRINT_ORIGINALS_DIR: originals, JUSTTPRINT_MODIFIED_DIR: modified };
  fs.mkdirSync(path.join(originals, '[MakerWorld] Ann [1] Holder'), { recursive: true });
  const original = path.join(originals, '[MakerWorld] Ann [1] Holder', 'Holder.3mf');
  fs.writeFileSync(original, 'original holder');
  const originalId = Number(
    database.db
      .prepare(
        "INSERT INTO models (filePath, fileName, designer, source, title, notes, thumbnail, rating, size) VALUES (?, 'Holder.3mf', 'Ann', 'https://makerworld.com/en/models/1', 'Holder', 'mine', 'data:image/png;base64,AA', 4, 15)"
      )
      .run(original).lastInsertRowid
  );
  database.db.exec(`INSERT INTO tags (id, name) VALUES (1, 'storage'); INSERT INTO model_tags VALUES (${originalId}, 1);
    INSERT INTO model_categories (model_id, category_id) VALUES (${originalId}, 7);
    INSERT INTO print_events (model_id, printed_at, outcome, quantity, notes) VALUES (${originalId}, '2026-12-01', 'failed', 1, 'clip snapped')`);

  // --- Revise: a model in Originals gets a linked copy in Modified; the original is untouched ---
  const started = await revisions.startRevision(original, { by: 'eric', env });
  const copyPath = path.join(modified, '[MakerWorld] Ann [1] Holder', 'Holder.3mf');
  assert.deepStrictEqual(started, { filePath: copyPath, created: true, copied: true });
  assert.strictEqual(fs.readFileSync(copyPath, 'utf8'), 'original holder');
  assert.strictEqual(fs.readFileSync(original, 'utf8'), 'original holder');
  const copy = database.db.prepare('SELECT * FROM models WHERE filePath = ?').get(copyPath);
  assert.deepStrictEqual(
    [copy.title, copy.designer, copy.source, copy.notes, copy.thumbnail, copy.rating, copy.isNew],
    ['Holder', 'Ann', 'https://makerworld.com/en/models/1', 'mine', 'data:image/png;base64,AA', 4, 0]
  );
  assert.strictEqual(database.db.prepare('SELECT COUNT(*) AS n FROM model_tags WHERE model_id = ?').get(copy.id).n, 1, 'tags are copied');
  assert.strictEqual(database.db.prepare('SELECT COUNT(*) AS n FROM model_categories WHERE model_id = ?').get(copy.id).n, 1, 'categories are copied');
  assert.deepStrictEqual(await revisions.startRevision(original, { env }), { filePath: copyPath, created: false, copied: true }, 'Revise again: the copy');
  assert.deepStrictEqual(await revisions.startRevision(copyPath, { env }), { filePath: copyPath, created: false, copied: false });

  let info = revisions.getRevisions(copyPath);
  assert.strictEqual(info.current, '1.0');
  assert.strictEqual(info.original.filePath, original);
  assert.strictEqual(info.original.title, 'Holder');
  assert.deepStrictEqual(revisions.getRevisions(original).copies, [{ id: copy.id, filePath: copyPath, revision: '1.0' }], 'the original shows its copy');
  assert.deepStrictEqual(revisions.revisedModels(), { [copyPath]: '1.0' });
  const log = revisions.logPath(copyPath);
  assert.match(fs.readFileSync(log, 'utf8'), /Current: Rev 1\.0[\s\S]*Based on: Holder \(https:\/\/makerworld\.com\/en\/models\/1\)/);

  // Without a Modified library, a model in Originals is not revised.
  const other = path.join(originals, 'Other.stl');
  fs.writeFileSync(other, 'x');
  database.db.prepare("INSERT INTO models (filePath, fileName) VALUES (?, 'Other.stl')").run(other);
  await assert.rejects(revisions.startRevision(other, { env: { JUSTTPRINT_ORIGINALS_DIR: originals } }), /JUSTTPRINT_MODIFIED_DIR/);

  // A model elsewhere is revised in place.
  fs.mkdirSync(path.join(tmp, 'Mine'));
  const mine = path.join(tmp, 'Mine', 'Clip.stl');
  fs.writeFileSync(mine, 'clip v1');
  database.db.prepare("INSERT INTO models (filePath, fileName) VALUES (?, 'Clip.stl')").run(mine);
  assert.deepStrictEqual(await revisions.startRevision(mine, { env }), { filePath: mine, created: true, copied: false });
  assert.strictEqual(revisions.getRevisions(mine).original, null);
  await assert.rejects(revisions.startRevision('url::https://x', { env }), /not in the library/);

  // --- MCP: context, a draft uploaded through its link ---
  const express = require('express');
  const app = express();
  links.registerRevisionFileRoutes(app);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.ok(
      REVISION_TOOL_DEFINITIONS.every((tool) => tool.name !== 'publish_revision'),
      'no tool publishes'
    );
    const context = await callRevisionTool('get_revision_context', { filePath: original }, base);
    assert.strictEqual(context.model.id, copy.id, 'an original with a revised copy: the copy');
    assert.strictEqual(context.current, '1.0');
    assert.deepStrictEqual(
      context.originalPrints.map((p) => p.notes),
      ['clip snapped'],
      'the original’s prints come too'
    );
    assert.ok(context.download.url.startsWith(`${base}/api/revision-file/`));
    let response = await fetch(context.download.url);
    assert.strictEqual(await response.text(), 'original holder');
    assert.match(response.headers.get('content-disposition'), /Holder\.3mf/);
    const plain = await callRevisionTool('get_revision_context', { filePath: other }, base);
    assert.deepStrictEqual([plain.revised, plain.current, plain.model.filePath], [false, null, other], 'a model not revised: itself');

    await assert.rejects(callRevisionTool('add_draft', { filePath: other, fileName: 'x.stl', notes: 'n' }, base), /start_revision/);
    await assert.rejects(callRevisionTool('add_draft', { filePath: copyPath, fileName: 'x.exe', notes: 'n' }, base), /does not scan/);
    const added = await callRevisionTool(
      'add_draft',
      { filePath: original, fileName: 'Holder (wider clip).3mf', notes: 'Clip 0.2 mm wider', sourceFileNames: ['holder.scad'] },
      base
    );
    assert.strictEqual(added.model.filePath, copyPath, 'a draft for the original goes to its revised copy');
    assert.strictEqual(revisions.getRevisions(copyPath).drafts.length, 0, 'not shown until its file arrives');
    response = await fetch(added.upload.url, { method: 'PUT', body: 'wider clip holder' });
    assert.strictEqual(response.status, 200, await response.clone().text());
    response = await fetch(added.upload.url, { method: 'PUT', body: 'again' });
    assert.strictEqual(response.status, 404, 'an upload link works once');
    response = await fetch(added.sourceUploads[0].url, { method: 'PUT', body: 'cube();' });
    assert.strictEqual(response.status, 200);
    info = revisions.getRevisions(copyPath);
    assert.strictEqual(info.drafts.length, 1);
    const draft = info.drafts[0];
    assert.deepStrictEqual(
      [draft.fileName, draft.notes, draft.createdBy, draft.size, draft.sources.map((s) => s.fileName)],
      ['Holder (wider clip).3mf', 'Clip 0.2 mm wider', 'Claude', 17, ['holder.scad']]
    );
    const sourceLink = await callRevisionTool('get_download_link', { draftId: draft.id, sourceIndex: 0 }, base);
    assert.strictEqual(await (await fetch(sourceLink.url)).text(), 'cube();');
    await callRevisionTool('update_draft_notes', { draftId: draft.id, notes: 'Clip 0.2 mm wider; walls 1.6 mm' }, base);
    await assert.rejects(callRevisionTool('discard_draft', { draftId: draft.id }, base), /confirm/);

    // --- Publish as rev (people): the draft takes the copy's place; the original stays ---
    await assert.rejects(revisions.publishDraft(draft.id, { notes: '  ' }), /notes/);
    let published = await revisions.publishDraft(draft.id, { by: 'eric' });
    assert.deepStrictEqual(published, { revision: '1.1', filePath: copyPath });
    assert.strictEqual(fs.readFileSync(copyPath, 'utf8'), 'wider clip holder');
    assert.strictEqual(fs.readFileSync(original, 'utf8'), 'original holder');
    assert.strictEqual(database.db.prepare('SELECT hash FROM models WHERE id = ?').get(copy.id).hash, null, 'the hash is worked out again');
    info = revisions.getRevisions(copyPath);
    assert.deepStrictEqual(
      info.revisions.map((r) => [r.revision, r.notes, r.current]),
      [
        ['1.1', 'Clip 0.2 mm wider; walls 1.6 mm', true],
        ['1.0', 'Copied from the original in Originals (Holder.3mf).', false]
      ]
    );
    assert.strictEqual(info.drafts.length, 0, 'a published draft leaves the list');
    assert.match(fs.readFileSync(log, 'utf8'), /Current: Rev 1\.1[\s\S]*## Rev 1\.1: \d{4}-\d\d-\d\d \(eric\)\n\nClip 0\.2 mm wider/);
    const rev10 = info.revisions.find((r) => r.revision === '1.0');
    const oldLink = links.downloadLink(revisions.fileFor({ revisionId: rev10.id }));
    assert.strictEqual(await (await fetch(`${base}${oldLink.url}`)).text(), 'original holder', 'every revision’s file is kept');
    assert.match(decodeURIComponent(oldLink.url), /Holder \(Rev 1\.0\)\.3mf$/);

    // Changed outside revisions: that file is kept as an earlier version before the next one.
    fs.writeFileSync(copyPath, 'saved over from the slicer');
    const next = await callRevisionTool('add_draft', { id: copy.id, fileName: 'Holder.3mf', notes: 'Stronger base' }, base);
    await fetch(next.upload.url, { method: 'POST', body: 'stronger base holder' });
    published = await revisions.publishDraft(next.draftId, { major: true, notes: 'Stronger base', by: 'eric' });
    assert.strictEqual(published.revision, '2.0', 'a major change');
    const kept = require('../src/server/model-versions').listVersions(copyPath).versions;
    assert.strictEqual(kept.length, 1);
    assert.match(kept[0].note, /Changed outside Revisions; kept before Rev 2\.0/);

    // Make an earlier revision current: published again as the next number.
    const current = await revisions.makeCurrent(rev10.id, { by: 'eric' });
    assert.strictEqual(current.revision, '2.1');
    assert.strictEqual(fs.readFileSync(copyPath, 'utf8'), 'original holder');
    assert.match(revisions.getRevisions(copyPath).revisions[0].notes, /^Back to Rev 1\.0\./);

    // A draft of another type: the model's file becomes that type (same name), the old file goes.
    const stl = await callRevisionTool('add_draft', { filePath: mine, fileName: 'Clip v2.3mf', notes: 'Now a 3MF with print settings' }, base);
    await fetch(stl.upload.url, { method: 'PUT', body: 'clip as 3mf' });
    published = await revisions.publishDraft(stl.draftId, { by: 'eric' });
    const mine3mf = path.join(tmp, 'Mine', 'Clip.3mf');
    assert.deepStrictEqual(published, { revision: '1.1', filePath: mine3mf });
    assert.ok(!fs.existsSync(mine));
    assert.strictEqual(database.db.prepare('SELECT fileName FROM models WHERE filePath = ?').get(mine3mf).fileName, 'Clip.3mf');

    // Discard: the files go.
    const gone = await callRevisionTool('add_draft', { filePath: mine3mf, fileName: 'Clip.3mf', notes: 'try' }, base);
    await fetch(gone.upload.url, { method: 'PUT', body: 'try' });
    const stored = revisions.draftRow(gone.draftId).stored_path;
    assert.ok(fs.existsSync(stored));
    await callRevisionTool('discard_draft', { draftId: gone.draftId, confirm: true }, base);
    assert.ok(!fs.existsSync(stored));
    await assert.rejects(revisions.publishDraft(gone.draftId, { notes: 'x' }), /published or discarded/);

    // A model removed by a scan and found again (a new id) gets its revisions back.
    database.db.prepare('DELETE FROM models WHERE id = ?').run(copy.id);
    database.db.prepare("INSERT INTO models (filePath, fileName) VALUES (?, 'Holder.3mf')").run(copyPath);
    info = revisions.getRevisions(copyPath);
    assert.strictEqual(info.current, '2.1');
    assert.strictEqual(info.revisions.length, 4);

    // Expired links.
    const expired = links.downloadLink({ path: copyPath, name: 'x' }, Date.now() - links.DOWNLOAD_TTL_MS - 1);
    assert.strictEqual((await fetch(`${base}${expired.url}`)).status, 404);
  } finally {
    server.close();
  }
  console.log('model revisions tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
