'use strict';

// LEGO sets from BrickForge (src/server/brickforge.js): Add LEGO Set.
const events = require('../events');
const { ipcMain } = require('../runtime');

/** A set number or set page → the set, what the Parts Library has of it, and whether it is in the library. */
ipcMain.handle('brickforge-look-up', async (event, ref) => {
  try {
    return await require('../brickforge').lookUp(ref);
  } catch (error) {
    if (error.notFound) return { error: error.message, notFound: true };
    throw error;
  }
});

/**
 * Download a set into the Upload folder: { set, source: 'converter' | 'parts', format: 'bambu' |
 * 'orca' | 'none' }; or make a custom model from its parts list: { moc: { fileName, data (base64),
 * name? }, source, format }. Progress goes to the browser that asked ('brickforge-progress': { set,
 * moc, text, received, total }) and to the sidebar's background activity. Stop answers { stopped: true }.
 */
ipcMain.handle('brickforge-import', async (event, request) => {
  const { set, moc, source, format } = request || {};
  const folder = require('../upload-inbox').requireUploadFolder();
  const bf = require('../brickforge');
  const which = moc && typeof moc === 'object' ? { moc: require('../../core/brickforge').mocName(moc.name || moc.fileName) } : { set: String(set || '') };
  const tell = (changes) => events.toCaller(event, 'brickforge-progress', { ...which, ...changes });
  const options = {
    onStatus: (text) => tell({ text, received: null, total: null }),
    onProgress: (received, total) => tell({ text: 'Downloading the files', received, total })
  };
  const label = which.moc ? `Making ${which.moc} with BrickForge` : `Downloading LEGO set ${which.set} from BrickForge`;
  try {
    const result = await require('../activity').track('download', label, { unit: 'bytes' }, (progressed) => {
      const tracked = {
        onStatus: (text) => {
          progressed({ detail: text });
          options.onStatus(text);
        },
        onProgress: (received, total) => {
          progressed({ detail: 'Downloading the files', done: received, total: total || null });
          options.onProgress(received, total);
        }
      };
      return which.moc
        ? bf.importMoc(
            {
              fileName: String(moc.fileName || ''),
              data: String(moc.data || ''),
              name: moc.name ? String(moc.name) : null,
              source: String(source || 'converter'),
              format: String(format || 'bambu'),
              folder
            },
            tracked
          )
        : bf.importSet({ set: String(which.set || ''), source: String(source || 'converter'), format: String(format || 'bambu'), folder }, tracked);
    });
    events.broadcast('refresh-grid');
    return result;
  } catch (error) {
    // Stop is not a failure.
    if (error.code === 'STOPPED') return { stopped: true };
    throw error;
  }
});

/** Stop a download: { set } or { moc } (the custom model's name), and its source. */
ipcMain.handle('brickforge-stop', async (event, request) => {
  const { set, moc, source } = request || {};
  return { stopped: require('../brickforge').stop({ set: set ? String(set) : null, moc: moc ? String(moc) : null, source: String(source || 'converter') }) };
});
