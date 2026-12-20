'use strict';

/*
 * JusttPrint Grab's service worker: it talks to your JusttPrint (its address and an API key, in
 * this browser's extension storage), answers the model pages' button, and sends the files you
 * download on MakerWorld, Printables and Thingiverse to the model in JusttPrint. JusttPrint fetches
 * the file itself from the address you downloaded (src/server/grab.js); when the site refuses it,
 * this browser fetches it and uploads it. Your browser's own download is left as it is.
 */

/* global GrabSites */
importScripts('sites.js');

const RECENT_MAX = 15;
/** A download within this long of seeing a model page belongs to it (when the download names no page). */
const PAGE_MEMORY_MS = 10 * 60 * 1000;

// ---- Settings -------------------------------------------------------------------------------

async function settings() {
  const stored = await chrome.storage.local.get(['server', 'apiKey', 'grab']);
  let server = stored.server || '';
  if (!server) {
    // A copy downloaded from JusttPrint knows its address (config.json, src/server/grab-extension.js).
    try {
      const config = await (await fetch(chrome.runtime.getURL('config.json'))).json();
      server = config.server || '';
    } catch (_) {
      server = '';
    }
  }
  return { server: server.replace(/\/+$/, ''), apiKey: stored.apiKey || '', grab: stored.grab !== false };
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** JusttPrint's JSON answer; an error for anything else (a proxy's error page). */
function parseAnswer(text, server, status) {
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch (_) {
    throw new ApiError(`JusttPrint at ${server} answered something unexpected (HTTP ${status}).`, status);
  }
}

async function request(path, init = {}) {
  const { server, apiKey } = await settings();
  if (!server || !apiKey) throw new ApiError('Grab is not connected to JusttPrint yet: open its settings from the toolbar icon.', 0);
  let response;
  try {
    response = await fetch(server + path, {
      ...init,
      credentials: 'omit',
      headers: { authorization: `Bearer ${apiKey}`, ...(init.headers || {}) }
    });
  } catch (error) {
    throw new ApiError(`Could not reach JusttPrint at ${server} (${error.message}).`, 0);
  }
  const data = parseAnswer(await response.text(), server, response.status);
  if (response.status === 401)
    throw new ApiError('JusttPrint did not accept the API key: make a new one in JusttPrint (Settings → Authentication → API keys).', 401);
  if (!response.ok || data.error !== undefined) throw new ApiError(data.error || `HTTP ${response.status}`, response.status);
  return data;
}

/** One of JusttPrint's actions (POST /api/actions/<name>). */
async function action(name, ...args) {
  const data = await request(`/api/actions/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ args })
  });
  return data.result;
}

// ---- Recent grabs ---------------------------------------------------------------------------

async function remember(entry) {
  const { recent = [] } = await chrome.storage.local.get('recent');
  const next = [{ at: Date.now(), ...entry }, ...recent.filter((r) => r.id !== entry.id)].slice(0, RECENT_MAX);
  await chrome.storage.local.set({ recent: next });
}

/** Tell the pages of this model (their button shows it). */
async function tellPages(pageUrl, message) {
  const page = GrabSites.modelPage(pageUrl);
  const tabs = await chrome.tabs.query({}).catch(() => []);
  for (const tab of tabs) {
    const there = GrabSites.modelPage(tab.url || '');
    if (page && there && there.site === page.site && there.id === page.id) chrome.tabs.sendMessage(tab.id, message).catch(() => {});
  }
}

// ---- Sending a download to JusttPrint -------------------------------------------------------

/** The browser fetches the file (with your sign-in on the site) and uploads it to the model's folder. */
async function uploadFromBrowser(pageUrl, fileUrl, fileName) {
  const response = await fetch(fileUrl, { credentials: 'include' });
  if (!response.ok) throw new ApiError(`The site would not give the file again (HTTP ${response.status}).`, response.status);
  const blob = await response.blob();
  const { folder } = await action('makerworld-prepare-folder', { url: pageUrl, folder: '' });
  const session = await request('/api/upload/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ folder, name: fileName, size: blob.size })
  });
  const piece = Math.max(256 * 1024, Number(session.chunkBytes) || 16 * 1024 * 1024);
  let received = Number(session.received) || 0;
  while (received < blob.size) {
    const part = blob.slice(received, Math.min(blob.size, received + piece));
    const answer = await request(`/api/upload/sessions/${encodeURIComponent(session.id)}?offset=${received}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: part
    });
    received = Number(answer.received);
  }
  const done = await request(`/api/upload/sessions/${encodeURIComponent(session.id)}/finish`, { method: 'POST' });
  const added = await action('makerworld-add-files', { url: pageUrl, folder, files: [done.filePath] });
  return { ...added, fileName: done.fileName || fileName };
}

const grabbing = new Set();

async function grab({ id, pageUrl, fileUrl, fileName }) {
  if (grabbing.has(id)) return;
  grabbing.add(id);
  const page = GrabSites.modelPage(pageUrl);
  const where = page ? `${page.label} model ${page.id}` : pageUrl;
  await tellPages(pageUrl, { type: 'grab-progress', text: `Sending ${fileName} to JusttPrint…` });
  try {
    let result = await action('grab-file', { pageUrl, fileUrl, fileName });
    let how = 'JusttPrint fetched it';
    if (result && result.refused) {
      result = await uploadFromBrowser(pageUrl, fileUrl, fileName);
      how = 'uploaded from this browser';
    }
    const unpacked = result && result.unpacked ? ` (${result.unpacked} files from the zip)` : '';
    const text = `${fileName} is in JusttPrint${unpacked}.`;
    await remember({ id, ok: true, fileName, pageUrl, where, text, how });
    await tellPages(pageUrl, { type: 'grab-done', text });
  } catch (error) {
    const text = `${fileName} did not reach JusttPrint: ${error.message}`;
    await remember({ id, ok: false, fileName, pageUrl, where, text });
    await tellPages(pageUrl, { type: 'grab-failed', text });
  } finally {
    grabbing.delete(id);
  }
}

/** The model page a download belongs to: the page it came from, else the model page seen last. */
async function pageFor(item) {
  const fromReferrer = GrabSites.modelPage(item.referrer || '');
  if (fromReferrer) return fromReferrer.url;
  const { lastPage } = await chrome.storage.session.get('lastPage');
  if (lastPage && Date.now() - lastPage.at < PAGE_MEMORY_MS) return lastPage.url;
  return null;
}

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || delta.state.current !== 'complete') return;
  const { grab: on, server, apiKey } = await settings();
  if (!on || !server || !apiKey) return;
  const [item] = await chrome.downloads.search({ id: delta.id });
  if (!item) return;
  const fileUrl = item.finalUrl || item.url;
  if (!/^https:/i.test(fileUrl)) return; // blob: and data: downloads exist only in their page
  const fromSite = GrabSites.isSiteFile(fileUrl) || GrabSites.isSiteFile(item.referrer || '');
  if (!fromSite) return;
  const pageUrl = await pageFor(item);
  if (!pageUrl) return;
  await grab({ id: `download-${item.id}`, pageUrl, fileUrl, fileName: GrabSites.fileNameOf(item.filename) || 'download' });
});

// ---- The model pages' button ----------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  (async () => {
    switch (message && message.type) {
      case 'page-seen': {
        const page = GrabSites.modelPage(message.url);
        if (page) await chrome.storage.session.set({ lastPage: { url: page.url, at: Date.now() } });
        return { ok: true };
      }
      case 'page-status': {
        const { server, apiKey, grab: on } = await settings();
        if (!server || !apiKey) return { connected: false };
        const status = await action('grab-page', message.url);
        return { connected: true, grab: on, server, status };
      }
      case 'add-model': {
        const result = await action('import-model-link', message.url, {});
        const status = await action('grab-page', message.url);
        return { result, status };
      }
      case 'open-settings':
        await chrome.runtime.openOptionsPage();
        return { ok: true };
      case 'hello': {
        const { server } = await settings();
        const hello = await request('/api/orca/hello');
        return { server, hello };
      }
      default:
        return { error: 'Unknown message' };
    }
  })().then(reply, (error) => reply({ error: error.message, status: error.status || 0 }));
  return true;
});
