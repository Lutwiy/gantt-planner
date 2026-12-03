'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  initialFile: () => ipcRenderer.invoke('initial-file'),
  openFile: () => ipcRenderer.invoke('open-file'),
  saveFile: args => ipcRenderer.invoke('save-file', args),
  openExternal: file => ipcRenderer.invoke('open-external', file),
  setDirty: value => ipcRenderer.send('set-dirty', value),
  closeWindow: () => ipcRenderer.send('close-window'),
  onMenu: cb => ipcRenderer.on('menu', (_e, cmd) => cb(cmd)),
  jiraDefaults: () => ipcRenderer.invoke('jira-defaults'),
  jiraSync: args => ipcRenderer.invoke('jira-sync', args),
  jiraPush: args => ipcRenderer.invoke('jira-push', args),
  jiraBacklog: args => ipcRenderer.invoke('jira-backlog', args),
  jiraRank: args => ipcRenderer.invoke('jira-rank', args),
  onJiraProgress: cb => ipcRenderer.on('jira-progress', (_e, msg) => cb(msg)),
  onOpenFile: cb => ipcRenderer.on('open-file-data', (_e, r) => cb(r)),
});
