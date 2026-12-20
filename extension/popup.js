'use strict';

/*
 * JusttPrint Grab's settings (the toolbar popup, and its options page): JusttPrint's address and
 * an API key, kept in this browser's extension storage only; whether downloads are sent; the last
 * files sent.
 */

const $ = (id) => document.getElementById(id);

function say(text, kind = '') {
  $('message').textContent = text;
  $('message').className = kind;
}

function send(message) {
  return new Promise((resolve) =>
    chrome.runtime.sendMessage(message, (answer) => resolve(answer || { error: chrome.runtime.lastError?.message || 'No answer' }))
  );
}

/** "192.168.1.10:5000/" → "http://192.168.1.10:5000"; null when it is not an address. */
function cleanServer(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
    return url.origin;
  } catch (_) {
    return null;
  }
}

async function showRecent() {
  const { recent = [] } = await chrome.storage.local.get('recent');
  const list = $('recent');
  list.replaceChildren();
  if (!recent.length) {
    list.append(Object.assign(document.createElement('li'), { textContent: 'Nothing sent yet.' }));
    return;
  }
  for (const entry of recent) {
    const item = document.createElement('li');
    item.textContent = `${new Date(entry.at).toLocaleString()}: ${entry.text}`;
    if (!entry.ok) item.className = 'bad';
    list.append(item);
  }
}

async function showState() {
  const stored = await chrome.storage.local.get(['server', 'apiKey', 'grab', 'user']);
  let server = stored.server || '';
  if (!server) {
    try {
      server = (await (await fetch(chrome.runtime.getURL('config.json'))).json()).server || '';
    } catch (_) {
      server = '';
    }
  }
  $('server').value = server;
  $('key').placeholder = stored.apiKey ? 'Saved (type a new one to replace it)' : 'jpk_…';
  $('grab').checked = stored.grab !== false;
  const connected = !!(stored.server && stored.apiKey);
  $('state').textContent = connected ? `Connected to ${stored.server}${stored.user ? ` as ${stored.user}` : ''}` : 'Not connected';
  $('disconnect').hidden = !connected;
}

$('connect').addEventListener('click', async () => {
  const server = cleanServer($('server').value);
  if (!server) return say('Enter JusttPrint’s address, for example http://192.168.1.10:5000', 'bad');
  const stored = await chrome.storage.local.get('apiKey');
  const apiKey = $('key').value.trim() || stored.apiKey || '';
  if (!/^jpk_[\w-]{8,}$/.test(apiKey)) return say('Paste an API key from JusttPrint (it starts with jpk_).', 'bad');
  // The browser asks once whether Grab may talk to this address.
  const granted = await chrome.permissions.request({ origins: [`${server}/*`] }).catch(() => false);
  if (!granted) return say('Grab needs your permission to talk to JusttPrint at that address.', 'bad');
  await chrome.storage.local.set({ server, apiKey });
  say('Connecting…');
  const answer = await send({ type: 'hello' });
  if (answer.error) {
    await chrome.storage.local.remove(['user']);
    say(answer.error, 'bad');
  } else {
    const role = answer.hello && answer.hello.role;
    await chrome.storage.local.set({ user: answer.hello.username });
    $('key').value = '';
    say(
      role === 'viewer'
        ? `Connected as ${answer.hello.username}, but this key is a Viewer key: make one with the Editor role so Grab can add models and files.`
        : `Connected as ${answer.hello.username}.`,
      role === 'viewer' ? 'bad' : 'ok'
    );
  }
  await showState();
});

$('disconnect').addEventListener('click', async () => {
  await chrome.storage.local.remove(['apiKey', 'user']);
  say('Disconnected. The key is no longer kept in this browser.');
  await showState();
});

$('grab').addEventListener('change', async (event) => {
  await chrome.storage.local.set({ grab: event.target.checked });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.recent) void showRecent();
});

void showState();
void showRecent();
