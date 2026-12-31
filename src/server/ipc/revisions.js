'use strict';

// Revisions of a model (fork; src/server/model-revisions.js): Revise, drafts, Publish as rev.
const events = require('../events');
const { ipcMain } = require('../runtime');
const revisions = require('../model-revisions');
const links = require('../revision-links');

const who = (event) => (event && event.user ? event.user.username : null);
const changed = (filePath, { grid = false } = {}) => {
  if (grid) events.broadcast('refresh-grid');
  events.broadcast('revisions-changed', { filePath: filePath || null });
};
const modelPathOf = (modelId) => {
  const row = revisions.table().prepare('SELECT filePath FROM models WHERE id = ?').get(Number(modelId));
  return row ? row.filePath : null;
};

/** The model page: { revised, original, copies, current, revisions, drafts }. */
ipcMain.handle('get-revisions', async (event, filePath) => revisions.getRevisions(filePath));

/** The grid's "Rev 1.2" chips: { [filePath]: '1.2' }. */
ipcMain.handle('get-revised-models', async () => revisions.revisedModels());

/** Revise: a copy in Modified for a model in Originals, else revisions on the model itself. */
ipcMain.handle('start-revision', async (event, filePath) => {
  const result = await revisions.startRevision(filePath, { by: who(event) });
  changed(result.filePath, { grid: result.copied && result.created });
  return result;
});

/** Add draft (the model page): a draft waiting for its file, and the address the browser uploads it to. */
ipcMain.handle('revision-upload-link', async (event, filePath, fileName, notes) => {
  const { draft } = revisions.createDraft(filePath, { fileName, notes: notes || '', by: who(event) });
  return { draftId: draft.id, ...links.uploadLink(draft.id, 'model', draft.file_name) };
});

ipcMain.handle('update-revision-draft', async (event, draftId, notes) => {
  const result = revisions.updateDraftNotes(draftId, notes || '');
  changed(modelPathOf(revisions.draftRow(draftId).model_id));
  return result;
});

ipcMain.handle('discard-revision-draft', async (event, draftId) => {
  const result = revisions.discardDraft(draftId);
  changed(modelPathOf(result.modelId));
  return result;
});

/** Publish as rev: people only (no MCP tool publishes). */
ipcMain.handle('publish-revision-draft', async (event, draftId, options) => {
  const { notes, major } = options || {};
  const result = await revisions.publishDraft(draftId, { notes: typeof notes === 'string' ? notes : undefined, major: !!major, by: who(event) });
  changed(result.filePath, { grid: true });
  events.broadcast('model-history-changed', { filePath: result.filePath });
  return result;
});

ipcMain.handle('make-revision-current', async (event, revisionId, notes) => {
  const result = await revisions.makeCurrent(revisionId, { notes: notes || '', by: who(event) });
  changed(result.filePath, { grid: true });
  events.broadcast('model-history-changed', { filePath: result.filePath });
  return result;
});

/** A download address for a revision's, a draft's or a source file: { draftId, sourceIndex } or { revisionId }. */
ipcMain.handle('revision-download-link', async (event, what) => {
  const { draftId = null, revisionId = null, sourceIndex = null } = what || {};
  return links.downloadLink(revisions.fileFor({ draftId, revisionId, sourceIndex }));
});
