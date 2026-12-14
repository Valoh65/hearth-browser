'use strict';
// Only the browser's own interface gets this bridge. Web pages never do.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hearth', {
  send: (action, value) => ipcRenderer.invoke('ui', action, value),
  onState: (callback) => ipcRenderer.on('state', (_event, state) => callback(state)),
  onFocus: (callback) => ipcRenderer.on('focus', (_event, target) => callback(target)),
});
