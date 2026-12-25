'use strict';

// Spools (src/core/spools.js) and the Spoolman import, for the Filament page.

const database = require('../../core/database');
const { ipcMain } = require('../runtime');
const spools = require('../../core/spools');
const { importSpoolman } = require('../../core/spoolman-import');

const userId = (event) => (event && event.user && event.user.id) || null;
/**
 * Spools changed: check for low stock soon (low-stock-alerts.js), and tell the other browsers
 * their Ready to print badges may have changed (the caller's page refreshes itself).
 */
const changed = (result, event = null) => {
  require('../low-stock-alerts').soon();
  require('../personal-alerts').soon();
  require('../home-assistant').pushSoon();
  require('../events').broadcastToOthers(event, 'filament-check-changed');
  return result;
};

ipcMain.handle('get-spools', (event, options) => spools.listSpools(database.db, { includeArchived: !(options && options.includeArchived === false) }));
ipcMain.handle('get-spool', (event, id) => spools.getSpool(database.db, Number(id)));
ipcMain.handle('get-filament-summary', () => spools.filamentSummary(database.db));
ipcMain.handle('save-spool', (event, spool) => changed(spools.saveSpool(database.db, spool, { userId: userId(event) }), event));
ipcMain.handle('weigh-spool', (event, id, weighing) => changed(spools.weighSpool(database.db, Number(id), weighing || {}), event));
ipcMain.handle('move-spool', (event, id, locationId) => spools.moveSpool(database.db, Number(id), locationId));
ipcMain.handle('archive-spool', (event, id, archived) => changed(spools.archiveSpool(database.db, Number(id), archived !== false), event));
ipcMain.handle('delete-spool', (event, id) => {
  const deleted = changed(spools.deleteSpool(database.db, Number(id)), event);
  require('../photos').sweepSoon();
  return deleted;
});
// Spools out and in (docs/plan-10.1.md, Phase 10): CSV or JSON out, a CSV in with its columns matched.
ipcMain.handle('export-spools', (event, options) => require('../../core/spool-transfer').exportSpools(database.db, options || {}));
ipcMain.handle('preview-spool-csv', (event, input) => require('../../core/spool-transfer').previewImport(database.db, input || {}));
ipcMain.handle('import-spool-csv', (event, input) =>
  changed(require('../../core/spool-transfer').importCsv(database.db, input || {}, { userId: userId(event) }), event)
);
ipcMain.handle('get-label-links', (event, input) => require('../label-pages').labelLinks(database.db, input || {}));
ipcMain.handle('set-spool-photo', (event, id, photo) => {
  require('../photos').setPhoto(database.db, 'spool', Number(id), photo || null);
  return spools.getSpool(database.db, Number(id));
});
ipcMain.handle('import-spoolman', (event, data) => changed(importSpoolman(database.db, data, { userId: userId(event) }), event));

// Bambuddy's inventory (fork; src/server/bambuddy.js): its address and API key, and the import.
ipcMain.handle('get-bambuddy', () => require('../bambuddy').status());
ipcMain.handle('save-bambuddy', (event, input) => require('../bambuddy').save(input || {}));
ipcMain.handle('test-bambuddy', () => require('../bambuddy').test());
ipcMain.handle('import-bambuddy', async (event, input) => changed(await require('../bambuddy').importSpools(input || {}, { userId: userId(event) }), event));
// Bambuddy's prints in the print history (fork): the last run, the names waiting, run now, choose a model.
ipcMain.handle('get-bambuddy-prints', () => require('../bambuddy').printsStatus());
ipcMain.handle('sync-bambuddy-prints', () => require('../bambuddy').syncPrints());
ipcMain.handle('choose-bambuddy-print', (event, key, filePath) => require('../bambuddy').choosePrintModel(key, filePath || null));
ipcMain.handle('unignore-bambuddy-print', (event, key) => require('../bambuddy').unignorePrints(key));
// Send to Bambuddy (fork): library files into its File Manager, to slice and print there.
ipcMain.handle('send-to-bambuddy', (event, filePaths) => {
  const { parseZipPath } = require('../../core/library-paths');
  const { libraryPathAllowed } = require('../path-context');
  for (const filePath of Array.isArray(filePaths) ? filePaths : []) {
    const info = parseZipPath(String(filePath));
    if (!libraryPathAllowed(info.isZipEntry ? info.zipPath : String(filePath))) throw new Error(`Path is outside the library folders: ${filePath}`);
  }
  return require('../bambuddy').sendModels(filePaths);
});
