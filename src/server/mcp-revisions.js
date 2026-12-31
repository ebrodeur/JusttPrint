'use strict';

/**
 * The MCP tools for revising a model with Claude (fork; model-revisions.js): read what it needs,
 * download the file, add drafts. Files move through short-lived addresses (revision-links.js),
 * fetched with curl. There is deliberately no tool to publish a revision: people do that, from the
 * model page.
 */

const events = require('./events');
const revisions = require('./model-revisions');
const links = require('./revision-links');

const MODEL_REF = {
  id: { type: 'integer', description: 'Model id' },
  filePath: { type: 'string', description: 'Model file path (instead of id)' }
};

const REVISION_TOOL_DEFINITIONS = [
  {
    name: 'start_revision',
    description:
      'Start revising a model, as its Revise button does. A model in the Originals library is never changed: it gets a copy in the Modified library, linked to it, and the copy is revised. Any other model is revised in place. Its file as it is now becomes Rev 1.0. When revisions have started already, answers that model. Answers the filePath to work on.',
    inputSchema: { type: 'object', properties: { ...MODEL_REF } }
  },
  {
    name: 'get_revision_context',
    description:
      "Everything to review a model before changing it (for an original with a revised copy: the copy): its details, description and notes; its print history and its original's (outcomes, times, grams, and failure notes); the revision log (Rev 1.0, 1.1 … with notes); the drafts; and a download link (15 minutes) for its current file: curl -fL -o <file> '<url>'.",
    inputSchema: { type: 'object', properties: { ...MODEL_REF } }
  },
  {
    name: 'add_draft',
    description:
      "Add a draft: a changed file for the person to review, test print and maybe publish as the next revision. It never replaces the model. Give the file's name (a type the library scans, such as .3mf or .stl), notes on what changed and why (shown to the person and used as the revision notes), and the names of any source files (such as a .scad). Answers one-time upload links (2 hours): curl -fsS -T <local file> '<uploadUrl>' for the file, and the same for each source file. Revisions must have started (start_revision).",
    inputSchema: {
      type: 'object',
      properties: {
        ...MODEL_REF,
        fileName: { type: 'string', description: 'The draft file’s name, such as "Holder (wider clip).3mf"' },
        notes: { type: 'string', description: 'What changed and why, in plain words (at most 8000 characters)' },
        sourceFileNames: { type: 'array', items: { type: 'string' }, description: 'Names of source files to upload with it (at most 10)' }
      },
      required: ['fileName', 'notes']
    }
  },
  {
    name: 'list_drafts',
    description: "A revised model's drafts (newest first), with their notes and files. includeDiscarded also lists published and discarded ones.",
    inputSchema: { type: 'object', properties: { ...MODEL_REF, includeDiscarded: { type: 'boolean' } } }
  },
  {
    name: 'update_draft_notes',
    description: "Replace a draft's notes (before it is published).",
    inputSchema: { type: 'object', properties: { draftId: { type: 'integer' }, notes: { type: 'string' } }, required: ['draftId', 'notes'] }
  },
  {
    name: 'discard_draft',
    description: 'Discard a draft that is not published: its files are deleted. Needs confirm: true.',
    inputSchema: { type: 'object', properties: { draftId: { type: 'integer' }, confirm: { type: 'boolean' } }, required: ['draftId', 'confirm'] }
  },
  {
    name: 'get_download_link',
    description:
      "A download link (15 minutes) for a draft's file (draftId), one of its source files (draftId and sourceIndex), a revision's file (id or filePath and revision, such as \"1.2\"), or a model's current file (id or filePath). Download with curl -fL -o <file> '<url>'.",
    inputSchema: {
      type: 'object',
      properties: {
        ...MODEL_REF,
        draftId: { type: 'integer' },
        sourceIndex: { type: 'integer', description: 'A source file of the draft, by its index in list_drafts' },
        revision: { type: 'string', description: 'A revision such as "1.2"' }
      }
    }
  }
];

const REVISION_TOOL_NAMES = new Set(REVISION_TOOL_DEFINITIONS.map((tool) => tool.name));

/** id or filePath of an MCP call. */
function refOf(args) {
  if (args.filePath) return String(args.filePath);
  if (args.id != null && args.id !== '') return Number(args.id);
  throw new Error('Provide id or filePath');
}

const filePathOf = (modelId) => {
  const row = revisions.table().prepare('SELECT filePath FROM models WHERE id = ?').get(Number(modelId));
  return row ? row.filePath : null;
};

/**
 * Run a revision tool. `baseUrl` is the server's address as the MCP client reached it, so the
 * links work from where Claude runs.
 * @param {string} name
 * @param {Record<string, any>} args
 * @param {string} baseUrl
 */
async function callRevisionTool(name, args, baseUrl) {
  const whole = (link) => ({ ...link, url: links.absolute(link.url, baseUrl) });
  switch (name) {
    case 'start_revision': {
      const result = await revisions.startRevision(refOf(args), { by: 'Claude' });
      if (result.created && result.copied) events.broadcast('refresh-grid');
      events.broadcast('revisions-changed', { filePath: result.filePath });
      return { ...result, revision: revisions.getRevisions(result.filePath).current };
    }
    case 'get_revision_context': {
      const context = revisions.revisionContext(refOf(args));
      return { ...context, download: whole(links.downloadLink(revisions.fileFor({ modelRef: context.model.id }))) };
    }
    case 'add_draft': {
      const { draft, sourceNames, model } = revisions.createDraft(refOf(args), {
        fileName: args.fileName,
        notes: args.notes,
        sourceNames: args.sourceFileNames,
        by: 'Claude'
      });
      return {
        draftId: draft.id,
        model,
        upload: whole(links.uploadLink(draft.id, 'model', draft.file_name)),
        sourceUploads: sourceNames.map((sourceName) => whole(links.uploadLink(draft.id, 'source', sourceName))),
        howTo: "Upload each file with: curl -fsS -T '<local file>' '<url>'. The draft shows on the model page once its file has arrived."
      };
    }
    case 'list_drafts': {
      const info = revisions.getRevisions(revisions.revisedTarget(refOf(args)).id, { includeDiscarded: !!args.includeDiscarded });
      return { model: info.model, current: info.current, drafts: info.drafts };
    }
    case 'update_draft_notes': {
      const draft = revisions.updateDraftNotes(args.draftId, args.notes);
      events.broadcast('revisions-changed', { filePath: filePathOf(revisions.draftRow(args.draftId).model_id) });
      return draft;
    }
    case 'discard_draft': {
      if (args.confirm !== true) throw new Error('discard_draft deletes the draft’s files: pass confirm: true');
      const result = revisions.discardDraft(args.draftId);
      events.broadcast('revisions-changed', { filePath: filePathOf(result.modelId) });
      return result;
    }
    case 'get_download_link': {
      if (args.draftId != null) {
        return whole(links.downloadLink(revisions.fileFor({ draftId: args.draftId, sourceIndex: args.sourceIndex ?? null })));
      }
      return whole(links.downloadLink(revisions.fileFor({ modelRef: refOf(args), revision: args.revision || null })));
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

module.exports = { REVISION_TOOL_DEFINITIONS, REVISION_TOOL_NAMES, callRevisionTool };
