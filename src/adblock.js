'use strict';
// Optional ad and tracker blocking. Nothing is downloaded until the user turns it on.
const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, net } = require('electron');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const LISTS = [
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
];

async function fetchList(url) {
  const response = await net.fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

function createAdBlock(dataDir, sessions) {
  const cache = path.join(dataDir, 'filters.bin');
  let blocker = null;

  async function load(refresh) {
    if (!refresh) {
      try {
        return ElectronBlocker.deserialize(fs.readFileSync(cache));
      } catch {
        // missing or from an older library version: download again
      }
    }
    const fresh = await ElectronBlocker.fromLists(fetchList, LISTS);
    fs.writeFileSync(cache, fresh.serialize());
    return fresh;
  }

  function disable() {
    if (!blocker) return;
    for (const ses of sessions) {
      if (blocker.isBlockingEnabled(ses)) blocker.disableBlockingInSession(ses);
    }
    blocker = null;
  }

  async function enable({ refresh = false } = {}) {
    const next = await load(refresh); // if this throws, the current blocker stays
    disable();
    blocker = next;
    for (const ses of sessions) {
      // The library registers the same global IPC handlers once per session.
      ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters');
      ipcMain.removeHandler('@ghostery/adblocker/is-mutation-observer-enabled');
      blocker.enableBlockingInSession(ses);
    }
  }

  return { enable, disable };
}

module.exports = { createAdBlock };
