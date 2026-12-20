'use strict';

/**
 * JusttPrint Grab, the browser extension (extension/; fork: ebrodeur/JusttPrint). MakerWorld and
 * Printables let only a browser download a model's files: you download them on the site, solving
 * any check yourself, and Grab hands JusttPrint the address of what you downloaded. JusttPrint then
 * fetches that file itself, as a copy of the link (no sign-in or cookie is sent), into the model's
 * folder, as Upload to Library does. When the site refuses JusttPrint the file, Grab fetches it in
 * the browser and uploads it instead (makerworld-prepare-folder, upload sessions, makerworld-add-files).
 *
 * Only the sites' own file servers are fetched from (GRAB_HOSTS): never an address of anyone's choosing.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const database = require('../core/database');
const { linkKey, parseModelLink, SITES } = require('../core/link-import');

/** The file servers of MakerWorld, Printables and Thingiverse. */
const GRAB_HOSTS = [
  'bblmw.com',
  'bambulab.com',
  'makerworld.com',
  'amazonaws.com',
  'aliyuncs.com',
  'cloudfront.net',
  'printables.com',
  'thingiverse.com',
  'thingiverse-production-new.s3.amazonaws.com'
];
const GRAB_SITES = new Set(['makerworld', 'printables', 'thingiverse']);

/** A model page Grab works on: its parsed link, or an error. */
function modelLink(url) {
  const link = parseModelLink(String(url || ''));
  if (!link || !GRAB_SITES.has(link.site)) throw new Error('Not a MakerWorld, Printables or Thingiverse model page');
  return link;
}

/** Whether JusttPrint may fetch this address: https, on one of the sites' file servers. */
function grabbable(raw) {
  try {
    const url = new URL(String(raw || ''));
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password && GRAB_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch (_) {
    return false;
  }
}

/** The file name to save: the one the browser gave the download, else the address's last part. */
/** The last part of an address, decoded ('' when it is not one). */
function lastPart(fileUrl) {
  try {
    return decodeURIComponent(new URL(fileUrl).pathname.split('/').pop() || '');
  } catch (_) {
    return '';
  }
}

function grabName(fileName, fileUrl) {
  const { plainName } = require('./site-files');
  return plainName(path.basename(String(fileName || '').replace(/\\/g, '/')) || lastPart(fileUrl), 'download');
}

/**
 * What JusttPrint knows of a model page: { site, siteLabel, id, url, existing } with `existing`
 * { filePath, fileName, online, appUrl } when it is in the library.
 * @param {string} url
 */
function pageStatus(url) {
  const link = modelLink(url);
  const known = require('./link-import').checkLinks(database.db, link.url).links[0] || null;
  const existing = known && known.existing;
  return {
    site: link.site,
    siteLabel: SITES[link.site].label,
    id: String(link.id),
    url: link.url,
    key: linkKey(link),
    existing: existing
      ? {
          filePath: existing.filePath,
          fileName: existing.fileName,
          online: String(existing.filePath).startsWith('url::'),
          appUrl: `/#/model/${encodeURIComponent(existing.filePath)}`
        }
      : null
  };
}

/**
 * Fetch a file downloaded on a model's page into the model's folder, as Upload to Library adds it.
 * Throws `code: 'FETCH_REFUSED'` when the site will not give JusttPrint the file (the browser then
 * uploads it).
 * @param {{ pageUrl: string, fileUrl: string, fileName?: string }} request
 * @param {{ fetchImpl?: any }} [options]
 */
async function grabFile({ pageUrl, fileUrl, fileName }, { fetchImpl = require('./link-import').httpsFetch } = {}) {
  const link = modelLink(pageUrl);
  if (!grabbable(fileUrl)) {
    throw Object.assign(new Error(`JusttPrint fetches only from ${SITES[link.site].label}'s file servers`), { code: 'FETCH_REFUSED' });
  }
  const siteDetails = require('./site-details');
  const { maxUploadBytes, placeWithoutReplacing } = require('./uploads');
  const folder = require('./upload-inbox').requireUploadFolder();
  const { folder: target } = await siteDetails.prepareManualFolder({ url: link.url, folder });
  const tempPath = path.join(target, `.justtprint-${crypto.randomBytes(6).toString('hex')}.part`);
  try {
    await siteDetails.saveTo(fileUrl, tempPath, {
      fetchImpl: (url, init) =>
        fetchImpl(url, init).then((response) => {
          if ([401, 403, 404, 410].includes(response.status)) {
            response.body?.cancel?.();
            throw Object.assign(new Error(`${SITES[link.site].label} would not give JusttPrint the file (${response.status})`), { code: 'FETCH_REFUSED' });
          }
          return response;
        }),
      maxBytes: maxUploadBytes(),
      onProgress: null
    });
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    // A folder made for this file alone is not left empty.
    if (fs.existsSync(target) && !fs.readdirSync(target).length) fs.rmSync(target, { recursive: true, force: true });
    throw error;
  }
  const placed = placeWithoutReplacing(tempPath, target, grabName(fileName, fileUrl));
  const finished = await siteDetails.finishManualFolder({ url: link.url, folder: target, files: [path.basename(placed)] });
  console.log(`[Grab] ${path.basename(placed)} from ${SITES[link.site].label} into ${target}`);
  return { ...finished, fileName: path.basename(placed), page: pageStatus(link.url) };
}

module.exports = { GRAB_HOSTS, grabbable, grabFile, grabName, modelLink, pageStatus };
