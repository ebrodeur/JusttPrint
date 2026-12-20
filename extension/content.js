'use strict';

/*
 * JusttPrint Grab on MakerWorld, Printables and Thingiverse: a round button at the bottom right of
 * a model page. Its panel says whether the model is in JusttPrint, adds it, opens it there, and
 * shows the files you download on the page going to JusttPrint. Drawn in a shadow root, so the
 * site's styles do not reach it and it changes nothing on the page.
 */

/* global GrabSites */
(function () {
  if (window.__justtprintGrab) return;
  window.__justtprintGrab = true;

  const ICON = chrome.runtime.getURL('icons/icon-48.png');
  let host = null;
  let shadow = null;
  let panelOpen = false;
  let currentUrl = '';
  let lastStatus = null;

  const STYLE = `
    :host { all: initial; }
    .grab { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1e2633; }
    .bubble { width: 52px; height: 52px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; background: #fff; box-shadow: 0 4px 16px rgba(0,0,0,.25); display: grid; place-items: center; position: relative; }
    .bubble img { width: 34px; height: 34px; border-radius: 8px; }
    .bubble:focus-visible { outline: 3px solid #ea6450; outline-offset: 2px; }
    .badge { position: absolute; right: -2px; top: -2px; min-width: 18px; height: 18px; border-radius: 9px; background: #2f9e44; color: #fff; font-size: 12px; font-weight: 700; display: none; align-items: center; justify-content: center; padding: 0 4px; box-shadow: 0 0 0 2px #fff; }
    .badge.on { display: flex; }
    .badge.online { background: #e8a33c; }
    .panel { position: absolute; right: 0; bottom: 64px; width: 300px; background: #fff; border-radius: 14px; box-shadow: 0 8px 32px rgba(0,0,0,.28); padding: 14px; display: none; }
    .panel.open { display: block; }
    .head { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 15px; margin-bottom: 8px; }
    .head img { width: 22px; height: 22px; border-radius: 5px; }
    .head .x { margin-left: auto; border: 0; background: none; font-size: 18px; cursor: pointer; color: #6b7280; }
    .line { margin: 6px 0; }
    .muted { color: #6b7280; font-size: 13px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    button.act, a.act { border: 0; border-radius: 9px; padding: 8px 12px; font: 600 13px system-ui, sans-serif; cursor: pointer; text-decoration: none; display: inline-block; }
    .primary { background: #ea6450; color: #1e2633; }
    .secondary { background: #eef0f3; color: #1e2633; }
    .toast { margin-top: 10px; padding: 8px 10px; border-radius: 9px; background: #eef6ff; font-size: 13px; display: none; }
    .toast.on { display: block; }
    .toast.ok { background: #e7f6ea; }
    .toast.bad { background: #fde8e6; }
  `;

  function send(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (answer) => resolve(answer || { error: chrome.runtime.lastError?.message || 'No answer' }));
      } catch (error) {
        resolve({ error: error.message });
      }
    });
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    for (const child of children) node.append(child);
    return node;
  }

  function build() {
    host = document.createElement('justtprint-grab');
    shadow = host.attachShadow({ mode: 'closed' });
    shadow.append(el('style', {}, STYLE));
    const panel = el('div', { class: 'panel', role: 'dialog', 'aria-label': 'JusttPrint Grab' });
    const bubble = el(
      'button',
      { class: 'bubble', title: 'JusttPrint Grab', 'aria-label': 'JusttPrint Grab', onclick: () => toggle() },
      el('img', { src: ICON, alt: '' }),
      el('span', { class: 'badge', 'aria-hidden': 'true' })
    );
    shadow.append(el('div', { class: 'grab' }, panel, bubble));
    document.documentElement.append(host);
  }

  const $ = (selector) => shadow.querySelector(selector);

  function toggle(open = !panelOpen) {
    panelOpen = open;
    $('.panel').classList.toggle('open', open);
    if (open) void render();
  }

  function setBadge(status) {
    const badge = $('.badge');
    const existing = status && status.existing;
    badge.classList.toggle('on', !!existing);
    badge.classList.toggle('online', !!existing && existing.online);
    badge.textContent = existing ? (existing.online ? '+' : '✓') : '';
  }

  function toast(text, kind = '') {
    const box = $('.toast');
    if (!box) return;
    box.textContent = text;
    box.className = `toast on ${kind}`;
  }

  async function render() {
    const panel = $('.panel');
    const page = GrabSites.modelPage(location.href);
    panel.replaceChildren(
      el(
        'div',
        { class: 'head' },
        el('img', { src: ICON, alt: '' }),
        'JusttPrint',
        el('button', { class: 'x', title: 'Close', 'aria-label': 'Close', onclick: () => toggle(false) }, '×')
      ),
      el('div', { class: 'line muted' }, 'Asking JusttPrint…'),
      el('div', { class: 'toast', role: 'status' })
    );
    if (!page) return;
    const answer = await send({ type: 'page-status', url: page.url });
    const body = [];
    if (answer.error) {
      body.push(el('div', { class: 'line' }, answer.error));
      body.push(el('div', { class: 'row' }, el('button', { class: 'act secondary', onclick: () => send({ type: 'open-settings' }) }, 'Grab settings')));
    } else if (!answer.connected) {
      body.push(el('div', { class: 'line' }, 'Grab is not connected to JusttPrint yet.'));
      body.push(el('div', { class: 'row' }, el('button', { class: 'act primary', onclick: () => send({ type: 'open-settings' }) }, 'Set up Grab')));
    } else {
      lastStatus = answer.status;
      setBadge(lastStatus);
      const existing = lastStatus.existing;
      const open = existing
        ? el('a', { class: 'act secondary', href: answer.server + existing.appUrl, target: '_blank', rel: 'noopener' }, 'Open in JusttPrint')
        : null;
      if (!existing) {
        body.push(el('div', { class: 'line' }, `This ${page.label} model is not in JusttPrint yet.`));
        body.push(
          el(
            'div',
            { class: 'row' },
            el(
              'button',
              {
                class: 'act primary',
                onclick: async (event) => {
                  event.target.disabled = true;
                  toast('Adding it to JusttPrint…');
                  const added = await send({ type: 'add-model', url: page.url });
                  if (added.error) toast(added.error, 'bad');
                  else {
                    lastStatus = added.status;
                    setBadge(lastStatus);
                    await render();
                    toast('Added to JusttPrint.', 'ok');
                  }
                }
              },
              'Add to JusttPrint'
            )
          )
        );
      } else if (existing.online) {
        body.push(el('div', { class: 'line' }, 'In JusttPrint, without its files yet.'));
        body.push(el('div', { class: 'row' }, open));
      } else {
        body.push(el('div', { class: 'line' }, 'In JusttPrint.'));
        body.push(el('div', { class: 'row' }, open));
      }
      body.push(
        el(
          'div',
          { class: 'line muted' },
          answer.grab
            ? 'Download files on this page as usual: Grab sends each one to this model in JusttPrint (your download stays in your Downloads folder too).'
            : 'Sending downloads to JusttPrint is off (Grab settings).'
        )
      );
    }
    panel.replaceChildren(panel.firstChild, ...body, el('div', { class: 'toast', role: 'status' }));
  }

  /** Show the button on model pages only; the sites change pages without reloading. */
  async function onPage() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;
    const page = GrabSites.modelPage(location.href);
    if (!page) {
      if (host) host.remove();
      host = null;
      panelOpen = false;
      return;
    }
    if (!host || !host.isConnected) build();
    send({ type: 'page-seen', url: page.url });
    const answer = await send({ type: 'page-status', url: page.url });
    if (answer && answer.connected && answer.status) {
      lastStatus = answer.status;
      setBadge(lastStatus);
    }
    if (panelOpen) await render();
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !shadow) return;
    if (message.type === 'grab-progress' || message.type === 'grab-done' || message.type === 'grab-failed') {
      if (!panelOpen) toggle(true);
      const kind = message.type === 'grab-done' ? 'ok' : message.type === 'grab-failed' ? 'bad' : '';
      // The panel draws itself again after a file arrives (the model now has files).
      if (message.type === 'grab-done') void render().then(() => toast(message.text, kind));
      else toast(message.text, kind);
    }
  });

  window.addEventListener('focus', () => {
    const page = GrabSites.modelPage(location.href);
    if (page) send({ type: 'page-seen', url: page.url });
  });
  setInterval(onPage, 1000);
  void onPage();
})();
