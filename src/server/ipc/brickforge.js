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
 * 'orca' | 'none' }. Progress goes to the browser that asked ('brickforge-progress': { set, text,
 * received, total }) and to Library Storage's background activity.
 */
ipcMain.handle('brickforge-import', async (event, request) => {
  const { set, source, format } = request || {};
  const folder = require('../upload-inbox').requireUploadFolder();
  const tell = (changes) => events.toCaller(event, 'brickforge-progress', { set, ...changes });
  const result = await require('../activity').track('download', `Downloading LEGO set ${set} from BrickForge`, { unit: 'bytes' }, (progressed) =>
    require('../brickforge').importSet(
      { set: String(set || ''), source: String(source || 'converter'), format: String(format || 'bambu'), folder },
      {
        onStatus: (text) => {
          progressed({ detail: text });
          tell({ text, received: null, total: null });
        },
        onProgress: (received, total) => {
          progressed({ detail: 'Downloading the set', done: received, total: total || null });
          tell({ text: 'Downloading the set', received, total });
        }
      }
    )
  );
  events.broadcast('refresh-grid');
  return result;
});

/** Stop a set's download: { set, source }. */
ipcMain.handle('brickforge-stop', async (event, request) => {
  const { set, source } = request || {};
  return { stopped: require('../brickforge').stop(String(set || ''), String(source || 'converter')) };
});
