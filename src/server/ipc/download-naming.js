'use strict';

// Settings → Organize → Downloads from model links: the folder name format and keeping the site's
// file names (src/core/name-format.js, src/server/site-details.js makeModelFolder).
const { ipcMain } = require('../runtime');
const database = require('../../core/database');
const nameFormat = require('../../core/name-format');
const { FOLDER_FORMAT_SETTING, KEEP_SITE_NAMES_SETTING } = require('../site-details');

const setting = (key) => {
  const row = database.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? String(row.value) : '';
};
const fromEnv = (name) => !!String(process.env[name] || '').trim();

/** What the format makes for a made-up model, or why it cannot be used. */
function preview(format) {
  try {
    const clean = nameFormat.cleanFormat(format);
    return { path: nameFormat.folderParts(clean, nameFormat.SAMPLE_DETAILS).join('/'), error: null };
  } catch (error) {
    return { path: null, error: error.message };
  }
}

function naming() {
  const format = setting(FOLDER_FORMAT_SETTING);
  return {
    format,
    defaultFormat: nameFormat.DEFAULT_FOLDER_FORMAT,
    keepSiteNames: setting(KEEP_SITE_NAMES_SETTING) === '1',
    // Set by Docker: applied on every start, over the settings.
    fromEnv: { format: fromEnv('JUSTTPRINT_FOLDER_FORMAT'), keepSiteNames: fromEnv('JUSTTPRINT_KEEP_SITE_FILE_NAMES') },
    tokens: nameFormat.tokenList(),
    preview: preview(format)
  };
}

/** Saves both ('' format: "{Title}"); throws when the format has an unknown token. */
function save(format, keepSiteNames) {
  const clean = nameFormat.cleanFormat(format);
  const put = database.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  put.run(FOLDER_FORMAT_SETTING, clean);
  put.run(KEEP_SITE_NAMES_SETTING, keepSiteNames ? '1' : '0');
  return naming();
}

ipcMain.handle('get-download-naming', async () => naming());
ipcMain.handle('preview-folder-format', async (event, format) => preview(format));
ipcMain.handle('save-download-naming', async (event, format, keepSiteNames) => save(format, !!keepSiteNames));

module.exports = { naming, preview, save };
