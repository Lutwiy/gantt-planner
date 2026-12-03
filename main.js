'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const M = require('./src/core/model');
const { buildReport } = require('./src/core/report');
const { fetchProductGo, pushProductGo, readBacklog, applyRankMoves, DEFAULTS: JIRA_DEFAULTS } = require('./src/core/jira');

let win = null;
let dirty = false;
let forceClose = false;
const launchDir = path.resolve(process.env.INIT_CWD || process.cwd());
let initialFile = argFile(process.argv, launchDir);

function argFile(argv, dir) {
  const f = argv.slice(1).find(a => /\.(html?|json)$/i.test(a) && fs.existsSync(path.resolve(dir, a)));
  return f ? path.resolve(dir, f) : null;
}

function readPlanFile(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const raw = /\.html?$/i.test(file) ? M.extractPlan(text) : JSON.parse(text);
    return { path: file, plan: M.normalize(raw) };
  } catch (e) {
    return { error: `Cannot open ${file}: ${e.message}` };
  }
}

function slug(s) {
  return String(s || 'plan').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 80) || 'plan';
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 880,
    minWidth: 900,
    minHeight: 520,
    title: 'Gantt Planner',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'src', 'app', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (/^https?:\/\//i.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });
  win.on('close', e => {
    if (!dirty || forceClose) return;
    e.preventDefault();
    const r = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Save', "Don't save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: 'Save changes to the plan before closing?',
    });
    if (r === 0) win.webContents.send('menu', 'save-and-close');
    else if (r === 1) { forceClose = true; win.close(); }
  });
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const send = cmd => () => win && win.webContents.send('menu', cmd);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'New', accelerator: 'CmdOrCtrl+N', click: send('new') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: send('open') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('save-as') },
        { label: 'Open Report in Browser', accelerator: 'CmdOrCtrl+B', click: send('preview') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Y', click: send('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Add Goal', accelerator: 'CmdOrCtrl+G', click: send('add-goal') },
        { label: 'Add Epic', accelerator: 'CmdOrCtrl+E', click: send('add-epic') },
        { label: 'Sprint Setup…', click: send('sprints') },
        { label: 'Special Dates…', click: send('special-dates') },
        { label: 'Add Special Date (Line)', click: send('add-line') },
        { label: 'Add Special Period', click: send('add-period') },
        { label: 'Align Items to Sprints', click: send('align') },
        { label: 'Order by Dates', click: send('sort-by-dates') },
        { label: 'Move to the Right…', accelerator: 'CmdOrCtrl+Shift+Right', click: send('push-below') },
        { type: 'separator' },
        { label: 'Sync with Jira', accelerator: 'CmdOrCtrl+J', click: send('jira-sync') },
        { label: 'Sync in ProductGo…', click: send('jira-push') },
        { label: 'Sync Order in Backlog…', click: send('order-backlog') },
        { label: 'Jira Settings…', click: send('jira-settings') },
        { label: 'Forget Saved Jira Token', click: () => { forgetToken(); dialog.showMessageBox(win, { message: 'The saved Jira token was removed.' }); } },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: send('zoom-in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: send('zoom-out') },
        { label: 'Fit to Window', accelerator: 'CmdOrCtrl+0', click: send('fit') },
        { label: 'Larger Text', accelerator: 'CmdOrCtrl+Alt+=', click: send('font-larger') },
        { label: 'Smaller Text', accelerator: 'CmdOrCtrl+Alt+-', click: send('font-smaller') },
        { label: 'Only Goals', accelerator: 'CmdOrCtrl+1', click: send('level-goals') },
        { label: 'Show Epics', accelerator: 'CmdOrCtrl+2', click: send('level-epics') },
        { label: 'Show Tasks', accelerator: 'CmdOrCtrl+3', click: send('level-tasks') },
        { type: 'separator' },
        { label: 'Show or Hide Side Panel', accelerator: 'CmdOrCtrl+\\', click: send('toggle-panel') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
  ]));
}

const stateFile = () => path.join(app.getPath('userData'), 'state.json');
function lastSaved() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')).lastFile || null; } catch (_) { return null; }
}
function rememberSaved(file) {
  try { fs.writeFileSync(stateFile(), JSON.stringify({ lastFile: file })); } catch (_) { /* not critical */ }
}

ipcMain.handle('initial-file', () => {
  if (initialFile) return readPlanFile(initialFile);
  const last = lastSaved();
  if (!last || !fs.existsSync(last)) return null;
  const r = readPlanFile(last);
  return r.error ? null : r;
});

ipcMain.handle('open-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    defaultPath: launchDir,
    properties: ['openFile'],
    filters: [{ name: 'Gantt reports and plans', extensions: ['html', 'htm', 'json'] }],
  });
  return r.canceled ? null : readPlanFile(r.filePaths[0]);
});

ipcMain.handle('save-file', async (_e, { plan, path: current }) => {
  let target = current && /\.html?$/i.test(current) ? current : null;
  if (!target) {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(launchDir, `${slug(plan.title)}.html`),
      filters: [{ name: 'HTML report', extensions: ['html'] }],
    });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  try {
    fs.writeFileSync(target, buildReport(plan), 'utf8');
    rememberSaved(target);
    return { path: target };
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('open-external', (_e, file) => shell.openPath(file));

const tokenFile = () => path.join(app.getPath('userData'), 'jira-token.bin');
function savedToken() {
  try { return safeStorage.decryptString(fs.readFileSync(tokenFile())); } catch (_) { return ''; }
}
function saveToken(token) {
  if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(tokenFile(), safeStorage.encryptString(token));
}
function forgetToken() {
  try { fs.unlinkSync(tokenFile()); } catch (_) { /* nothing saved */ }
}

ipcMain.handle('jira-defaults', () => ({ ...JIRA_DEFAULTS, hasEnvToken: !!process.env.JIRA_PAT }));

async function withJiraToken(e, { token, remember }, work) {
  const source = token ? 'typed' : process.env.JIRA_PAT ? 'env' : 'saved';
  const pat = token || process.env.JIRA_PAT || savedToken();
  if (!pat) return { needToken: true };
  try {
    const result = await work(pat, msg => { if (!e.sender.isDestroyed()) e.sender.send('jira-progress', msg); });
    if (source === 'typed' && remember) saveToken(pat);
    return result;
  } catch (err) {
    if (err.auth) {
      if (source === 'saved') forgetToken();
      return { needToken: true, error: source === 'env' ? `The JIRA_PAT environment variable was rejected: ${err.message}` : err.message };
    }
    return { error: err.message };
  }
}
ipcMain.handle('jira-sync', (e, args) => withJiraToken(e, args, async (token, onProgress) =>
  ({ data: await fetchProductGo({ baseUrl: args.baseUrl, projectKey: args.projectKey, token, onProgress }) })));
ipcMain.handle('jira-backlog', (e, args) => withJiraToken(e, args, async (token, onProgress) =>
  ({ data: await readBacklog({ baseUrl: args.baseUrl, boardId: args.boardId, token, epicKeys: args.epicKeys, onProgress }) })));
ipcMain.handle('jira-rank', (e, args) => withJiraToken(e, args, async (token, onProgress) =>
  ({ result: await applyRankMoves({ baseUrl: args.baseUrl, token, moves: args.moves, onProgress }) })));
ipcMain.handle('jira-push', (e, args) => withJiraToken(e, args, async (token, onProgress) =>
  ({ result: await pushProductGo({ baseUrl: args.baseUrl, projectKey: args.projectKey, token, ops: args.ops, taskType: args.taskType, onProgress }) })));
ipcMain.on('set-dirty', (_e, value) => { dirty = !!value; });
ipcMain.on('close-window', () => { forceClose = true; if (win) win.close(); });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, workingDirectory) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const file = argFile(argv, workingDirectory || launchDir);
    if (file) win.webContents.send('open-file-data', readPlanFile(file));
  });
  app.whenReady().then(() => {
    buildMenu();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
