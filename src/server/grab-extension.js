'use strict';

/**
 * The JusttPrint Grab extension as a zip, from Settings → Integrations (fork: ebrodeur/JusttPrint):
 * the extension/ folder, with a config.json naming this JusttPrint's address, so the extension
 * starts out knowing where to connect. Unzip it and load it in Chrome (Developer mode → Load
 * unpacked).
 */

const fs = require('fs');
const path = require('path');
const { zipSync, strToU8 } = require('fflate');

const FOLDER = 'JusttPrint Grab';

/** Every file of the extension folder, as zip entries under "JusttPrint Grab/". */
function extensionFiles(dir) {
  const out = {};
  const walk = (at, rel) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'config.json' || /\.test\.js$/.test(entry.name)) continue;
      const full = path.join(at, entry.name);
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, name);
      else if (entry.isFile()) out[`${FOLDER}/${name}`] = new Uint8Array(fs.readFileSync(full));
    }
  };
  walk(dir, '');
  return out;
}

/**
 * @param {string} extensionDir
 * @param {string} origin this JusttPrint's address, as the browser asked for the zip
 */
function buildExtensionZip(extensionDir, origin) {
  const files = extensionFiles(extensionDir);
  if (!files[`${FOLDER}/manifest.json`]) throw new Error('The extension is missing from this JusttPrint');
  files[`${FOLDER}/config.json`] = strToU8(JSON.stringify({ server: origin }, null, 2));
  return Buffer.from(zipSync(files, { level: 6 }));
}

function registerGrabExtensionRoute(expressApp, appDir) {
  expressApp.get('/api/grab/extension.zip', (req, res) => {
    try {
      const { originFromRequest } = require('../../helper/install-bundle');
      const body = buildExtensionZip(path.join(appDir, 'extension'), originFromRequest(req));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="JusttPrint-Grab.zip"');
      res.send(body);
    } catch (error) {
      res.status(500).type('text/plain').send(error.message);
    }
  });
}

module.exports = { buildExtensionZip, extensionFiles, registerGrabExtensionRoute };
