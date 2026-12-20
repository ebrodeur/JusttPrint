'use strict';

// JusttPrint Grab, the browser extension (src/server/grab.js; fork): what JusttPrint knows of a
// model page, and files downloaded there fetched into the model's folder.

const { ipcMain } = require('../runtime');

ipcMain.handle('grab-page', async (event, url) => require('../grab').pageStatus(url));

/** { pageUrl, fileUrl, fileName }: answers the result, or { refused, error } when the site will not give JusttPrint the file. */
ipcMain.handle('grab-file', async (event, request) => {
  try {
    return await require('../activity').track('download', 'Grabbing a download', {}, () => require('../grab').grabFile(request || {}));
  } catch (error) {
    if (error.code === 'FETCH_REFUSED') return { refused: true, error: error.message };
    throw error;
  }
});
