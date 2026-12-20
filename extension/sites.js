'use strict';

/*
 * JusttPrint Grab: which pages are model pages, and which downloads are a site's files. Loaded by
 * the content script, the service worker (importScripts) and the tests (require).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GrabSites = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SITES = {
    makerworld: { label: 'MakerWorld', page: /^https:\/\/makerworld\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?models\/(\d+)/i },
    printables: { label: 'Printables', page: /^https:\/\/www\.printables\.com\/(?:[a-z]{2}\/)?model\/(\d+)/i },
    thingiverse: { label: 'Thingiverse', page: /^https:\/\/www\.thingiverse\.com\/thing:(\d+)/i }
  };

  /** The sites' pages and file servers: a download from one of them may be a model's file. */
  const FILE_HOSTS = ['makerworld.com', 'bblmw.com', 'bambulab.com', 'amazonaws.com', 'aliyuncs.com', 'cloudfront.net', 'printables.com', 'thingiverse.com'];

  /** A model page: { site, label, id, url } (url without its #fragment and query), else null. */
  function modelPage(href) {
    const text = String(href || '');
    for (const [site, info] of Object.entries(SITES)) {
      const match = info.page.exec(text);
      if (match) return { site, label: info.label, id: match[1], url: text.split('#')[0].split('?')[0] };
    }
    return null;
  }

  function hostOf(href) {
    try {
      return new URL(String(href || '')).hostname.toLowerCase();
    } catch (_) {
      return '';
    }
  }

  /** Whether a download's address is one of the sites' file servers. */
  function isSiteFile(href) {
    const host = hostOf(href);
    return !!host && FILE_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  }

  /** The file name of a download: the last part of the local path the browser saved it to. */
  function fileNameOf(localPath) {
    return String(localPath || '')
      .split(/[\\/]/)
      .pop();
  }

  return { SITES, FILE_HOSTS, modelPage, isSiteFile, fileNameOf };
});
