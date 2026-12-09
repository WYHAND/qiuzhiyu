// Isolated GUI review; sets userData before Theia acquires its single-instance lock.
const { app } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
app.setPath('userData', path.resolve(__dirname, '../artifacts/teaching-review/app-data'));
app.setAppPath(path.resolve(__dirname, '../apps/desktop'));
process.argv = [process.execPath, path.resolve(__dirname, '../apps/desktop'), '--plugins=local-dir:../../plugins'];
import(pathToFileURL(path.resolve(__dirname, '../apps/desktop/lib/backend/electron-main.js')).href);
