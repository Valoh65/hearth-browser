'use strict';
// Connects the vault and the import/export formats to the browser window.
const fs = require('node:fs');
const path = require('node:path');
const { clipboard, dialog, powerMonitor } = require('electron');
const { Vault, originOf, canFill, generatePassword } = require('./vault');
const transfer = require('./transfer');

const IDLE_LOCK_MS = 10 * 60 * 1000;
const CLIPBOARD_MS = 30 * 1000;
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

// Runs inside the web page. It re-checks the origin, so a page that changed in
// the meantime receives nothing.
function fillForm(origin, username, password) {
  if (location.origin !== origin) return false;
  const visible = (node) => node.getClientRects().length > 0 && !node.disabled && !node.readOnly;
  const inputs = [...document.querySelectorAll('input')].filter(visible);
  const secret = inputs.find((node) => node.type === 'password');
  const before = secret ? inputs.slice(0, inputs.indexOf(secret)) : inputs;
  const name = before.reverse().find((node) =>
    ['text', 'email', 'tel'].includes(node.type) && (secret || /user|email|login/i.test(`${node.autocomplete} ${node.name} ${node.id} ${node.type}`)));
  const set = (node, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (name && username) set(name, username);
  if (secret) set(secret, password);
  return Boolean(secret || name);
}

/** host: { window(), store, tab(), show(panel), notify(text) } */
function createPasswords(dataDir, host) {
  const vault = new Vault(path.join(dataDir, 'vault.json'));
  let idleTimer;
  let clipboardTimer;
  let copied = '';

  function lock() {
    clearTimeout(idleTimer);
    vault.lock();
    host.notify('');
  }
  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(lock, IDLE_LOCK_MS);
  }
  function clearClipboard() {
    clearTimeout(clipboardTimer);
    if (copied && clipboard.readText() === copied) clipboard.clear();
    copied = '';
  }

  const pageUrl = () => host.tab()?.view.webContents.getURL() ?? '';

  /** Runs a vault action and turns any error into a message. */
  const guarded = (action) => async (value) => {
    try {
      if (vault.unlocked) touch();
      host.notify((await action(value)) ?? '');
    } catch (error) {
      host.notify(error.message);
    }
  };

  async function pickFile(extensions) {
    const { filePaths } = await dialog.showOpenDialog(host.window(), {
      properties: ['openFile'],
      filters: [{ name: extensions.join(', ').toUpperCase(), extensions }],
    });
    if (!filePaths[0]) return null;
    if (fs.statSync(filePaths[0]).size > MAX_IMPORT_BYTES) throw new Error('That file is too large.');
    return fs.readFileSync(filePaths[0], 'utf8');
  }

  async function saveFile(defaultPath, contents) {
    const { filePath } = await dialog.showSaveDialog(host.window(), { defaultPath });
    if (!filePath) return '';
    fs.writeFileSync(filePath, contents);
    return `Saved ${path.basename(filePath)}.`;
  }

  const actions = {
    vaultCreate: guarded(async ({ password, repeat }) => {
      if (password !== repeat) throw new Error('The two passwords are not the same.');
      await vault.create(String(password));
      touch();
    }),
    vaultUnlock: guarded(async (password) => {
      await vault.unlock(String(password));
      touch();
    }),
    vaultLock: lock,
    vaultAdd: guarded(({ url, username, password }) => {
      if (!originOf(String(url))) throw new Error('Enter a website address.');
      const full = String(url).includes('://') ? String(url) : `https://${url}`;
      const { added } = vault.add([{ url: full, username: String(username), password: String(password) || generatePassword() }]);
      return added ? 'Login saved.' : 'A login for this site and user name is already saved.';
    }),
    vaultRemove: guarded(async (id) => {
      const entry = vault.get(id);
      if (!entry) return;
      const { response } = await dialog.showMessageBox(host.window(), {
        type: 'question',
        message: `Delete the login for ${entry.origin || entry.url}?`,
        buttons: ['Keep', 'Delete'],
        defaultId: 0,
        cancelId: 0,
      });
      if (response === 1) vault.remove(id);
    }),
    vaultCopy: guarded(({ id, field }) => {
      const entry = vault.get(id);
      if (!entry) return;
      clearClipboard();
      copied = field === 'username' ? entry.username : entry.password;
      clipboard.writeText(copied);
      clipboardTimer = setTimeout(clearClipboard, CLIPBOARD_MS);
      return 'Copied. The clipboard is cleared in 30 seconds.';
    }),
    vaultFill: guarded(async (id) => {
      const entry = vault.get(id);
      const url = pageUrl();
      if (!entry || !canFill(url) || originOf(url) !== entry.origin) {
        throw new Error('This login belongs to a different site, or the page is not encrypted.');
      }
      const args = [entry.origin, entry.username, entry.password].map((v) => JSON.stringify(v)).join(', ');
      const filled = await host.tab().view.webContents.executeJavaScript(`(${fillForm})(${args})`, true);
      if (!filled) throw new Error('No login fields were found on this page.');
      host.show(null);
    }),

    importBookmarks: guarded(async () => {
      const text = await pickFile(['html', 'htm']);
      if (text === null) return;
      const known = new Set(host.store.bookmarks.map((b) => b.url));
      const fresh = transfer.bookmarksFromHtml(text).filter((b) => !known.has(b.url) && known.add(b.url));
      host.store.bookmarks.push(...fresh);
      host.store.save('bookmarks');
      return `Imported ${fresh.length} bookmarks.`;
    }),
    exportBookmarks: guarded(() => saveFile('hearth-bookmarks.html', transfer.bookmarksToHtml(host.store.bookmarks))),
    exportHistory: guarded(() => saveFile('hearth-history.csv', transfer.historyToCsv(host.store.history))),
    importPasswords: guarded(async () => {
      if (!vault.unlocked) throw new Error('Unlock the password vault first.');
      const text = await pickFile(['csv']);
      if (text === null) return;
      const { added, skipped } = vault.add(transfer.passwordsFromCsv(text));
      return `Imported ${added} logins, skipped ${skipped}. Now delete the CSV file: it is not encrypted.`;
    }),
    exportPasswords: guarded(async () => {
      if (!vault.unlocked) throw new Error('Unlock the password vault first.');
      const { response } = await dialog.showMessageBox(host.window(), {
        type: 'warning',
        message: 'Export all passwords as readable text?',
        detail: 'Anyone who can open the file can read every password. Delete it once you have imported it elsewhere.',
        buttons: ['Cancel', 'Export'],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return;
      return saveFile('hearth-passwords.csv', transfer.passwordsToCsv(vault.all()));
    }),
  };

  powerMonitor.on('lock-screen', lock);
  powerMonitor.on('suspend', lock);

  return {
    actions,
    quit: clearClipboard,
    /** What the interface may know. Never contains a password. */
    state() {
      const url = pageUrl();
      const origin = canFill(url) ? originOf(url) : '';
      const logins = vault.list().map((l) => ({ ...l, here: Boolean(origin) && l.origin === origin }));
      return { exists: vault.exists, unlocked: vault.unlocked, logins, site: originOf(url) };
    },
  };
}

module.exports = { createPasswords };
