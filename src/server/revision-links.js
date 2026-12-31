'use strict';

/**
 * Short-lived addresses for the files of revisions (model-revisions.js; fork: ebrodeur/JusttPrint).
 * Claude, working through MCP, downloads and uploads files with curl, so it never needs the API
 * token; the model page uses the same addresses.
 *
 *   GET      /api/revision-file/<token>/<name>   a model's current file, a revision's, a draft's
 *                                                or a draft's source file (15 minutes)
 *   PUT|POST /api/revision-upload/<token>        a draft's file or source file as the request body
 *                                                (once, within 2 hours)
 *
 * A token is 128 random bits, made only for a signed-in editor or the MCP API token, and is for
 * one file. Mounted before requireAuth (a curl has no session).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DOWNLOAD_TTL_MS = 15 * 60 * 1000;
const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;

const links = new Map(); // token -> { kind: 'download', path, name, expires } | { kind: 'upload', draftId, role, name, expires }

function sweep(at = Date.now()) {
  for (const [token, entry] of links) if (entry.expires <= at) links.delete(token);
}

const token = () => crypto.randomBytes(16).toString('base64url');
/** The name in a download address: the file's own name, plainly (curl -O saves under it). */
const addressName = (name) =>
  encodeURIComponent(
    String(name || 'file')
      .replace(/[/\\]/g, '_')
      .slice(-150)
  );

/** An address to download a file (path on disk, name to save it under), relative to the server. */
function downloadLink({ path: filePath, name }, at = Date.now()) {
  sweep(at);
  const key = token();
  links.set(key, { kind: 'download', path: filePath, name, expires: at + DOWNLOAD_TTL_MS });
  return { url: `/api/revision-file/${key}/${addressName(name)}`, expiresInMinutes: DOWNLOAD_TTL_MS / 60000 };
}

/** An address to upload a draft's file ('model') or a source file named `name` ('source'), once. */
function uploadLink(draftId, role, name, at = Date.now()) {
  sweep(at);
  const key = token();
  links.set(key, { kind: 'upload', draftId: Number(draftId), role, name, expires: at + UPLOAD_TTL_MS });
  return { url: `/api/revision-upload/${key}`, fileName: name, expiresInMinutes: UPLOAD_TTL_MS / 60000 };
}

/** An address the way a client outside the browser needs it: whole (MCP), from the request it asked in. */
function absolute(url, baseUrl) {
  return baseUrl ? `${String(baseUrl).replace(/\/+$/, '')}${url}` : url;
}

/** The server's address as the request reached it ("http://tron:5000"). */
function baseUrlOf(req) {
  const host = req && typeof req.get === 'function' ? req.get('host') : req && req.headers && req.headers.host;
  return host ? `${(req && req.protocol) || 'http'}://${host}` : '';
}

function registerRevisionFileRoutes(expressApp) {
  expressApp.get('/api/revision-file/:token/:name', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const entry = links.get(String(req.params.token || ''));
    if (!entry || entry.kind !== 'download' || entry.expires <= Date.now()) {
      res.status(404).type('text/plain').send('This download link has expired. Ask JusttPrint for a new one.');
      return;
    }
    if (!fs.existsSync(entry.path)) {
      res.status(404).type('text/plain').send('The file is no longer there');
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(fs.statSync(entry.path).size));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(entry.name)}`);
    const stream = fs.createReadStream(entry.path);
    stream.on('error', () => (res.headersSent ? res.end() : res.status(500).end()));
    stream.pipe(res);
  });

  const upload = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const key = String(req.params.token || '');
    const entry = links.get(key);
    if (!entry || entry.kind !== 'upload' || entry.expires <= Date.now()) {
      res.status(404).json({ error: 'This upload link has expired or was used. Ask JusttPrint for a new one (add_draft).' });
      return;
    }
    links.delete(key); // once
    const revisions = require('./model-revisions');
    const { maxUploadBytes, writeBody } = require('./uploads');
    /** @type {string | null} */
    let temp = null;
    try {
      const draft = revisions.draftRow(entry.draftId);
      const folder = path.join(require('./storage-folders').versionsRoot(), 'drafts', String(draft.model_id));
      fs.mkdirSync(folder, { recursive: true });
      temp = path.join(folder, `.upload-${crypto.randomBytes(6).toString('hex')}.part`);
      await writeBody(req, temp, maxUploadBytes());
      const result = revisions.receiveDraftFile(entry.draftId, entry.role, entry.name, temp);
      temp = null;
      const model = revisions.table().prepare('SELECT filePath FROM models WHERE id = ?').get(draft.model_id);
      require('./events').broadcast('revisions-changed', { filePath: model ? model.filePath : null });
      console.log(`[Revisions] Draft ${entry.draftId}: received ${entry.role === 'source' ? 'source file ' : ''}${entry.name}`);
      res.json({ ok: true, draft: result });
    } catch (error) {
      // The link is used up only by a file that arrived: after a failure it works again.
      if (entry.expires > Date.now()) links.set(key, entry);
      res.status(error.status || 400).json({ error: error.message });
    } finally {
      if (temp) fs.rmSync(temp, { force: true });
    }
  };
  expressApp.put('/api/revision-upload/:token', upload);
  expressApp.post('/api/revision-upload/:token', upload);
}

module.exports = { DOWNLOAD_TTL_MS, UPLOAD_TTL_MS, absolute, baseUrlOf, downloadLink, registerRevisionFileRoutes, uploadLink, _links: links };
