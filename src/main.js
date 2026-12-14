'use strict';
const path = require('node:path');
const { app, BrowserWindow, WebContentsView, Menu, session, dialog, ipcMain, clipboard, nativeTheme } = require('electron');
const { SEARCH_ENGINES, toUrl, Store } = require('./lib');
const { createAdBlock } = require('./adblock');
const { createPasswords } = require('./passwords');

const TOP = 88; // height of tab strip + toolbar, must match ui.css

// Window buttons drawn over the tab strip, in the colours of ui.css.
const titleBarColors = () => ({
  color: nativeTheme.shouldUseDarkColors ? '#171514' : '#ebe6df',
  symbolColor: nativeTheme.shouldUseDarkColors ? '#eee9e2' : '#25211d',
  height: 39,
});

app.enableSandbox();
app.commandLine.appendSwitch('no-pings'); // no <a ping> click tracking
// Look like plain Chrome: fewer broken sites and a less unique fingerprint.
app.userAgentFallback = app.userAgentFallback
  .replace(/ (Electron|Hearth|hearth-browser)\/\S+/gi, '')
  .replace(/Chrome\/(\d+)\.\S+/, 'Chrome/$1.0.0.0');

let win;
let store;
let adblock;
let passwords;
let webSession;
let privateSession;
let tabs = [];
let active = null;
let panel = null; // 'settings' | 'history' | 'bookmarks' | null
let notice = '';
let found = ''; // find-in-page match count
let pageFullscreen = false;
let nextId = 1;

const current = () => tabs.find((t) => t.id === active);
const isBlank = (url) => !url || url === 'about:blank';

function layout() {
  if (!win) return;
  const [width, height] = win.getContentSize();
  const top = pageFullscreen ? 0 : TOP;
  for (const tab of tabs) {
    const shown = tab.id === active && !panel && !tab.error && !isBlank(tab.url);
    tab.view.setVisible(shown);
    if (shown) tab.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  }
}

function update() {
  if (!win || win.isDestroyed()) return;
  layout();
  win.webContents.send('state', {
    active,
    panel,
    notice,
    found,
    vault: passwords.state(),
    settings: store.settings,
    engines: Object.entries(SEARCH_ENGINES).map(([id, e]) => ({ id, name: e.name })),
    bookmarks: store.bookmarks,
    history: panel === 'history' ? store.history.slice(0, 500) : [],
    tabs: tabs.map((t) => ({
      id: t.id,
      url: isBlank(t.url) ? '' : t.url,
      title: t.title,
      loading: t.loading,
      private: t.private,
      error: t.error,
      canBack: t.view.webContents.navigationHistory.canGoBack(),
      canForward: t.view.webContents.navigationHistory.canGoForward(),
      bookmarked: store.bookmarks.some((b) => b.url === t.url),
    })),
  });
}

function select(id) {
  active = id;
  panel = null;
  found = '';
  pageFullscreen = false;
  update();
}

function createTab({ url, isPrivate = false, options, background = false } = {}) {
  const view = new WebContentsView(
    options ?? {
      webPreferences: { session: isPrivate ? privateSession : webSession, spellcheck: false },
    },
  );
  const wc = view.webContents;
  const tab = { id: nextId++, view, private: isPrivate, url: url ?? '', title: '', loading: false, error: '' };
  tabs.push(tab);
  win.contentView.addChildView(view);
  wc.setWebRTCIPHandlingPolicy('default_public_interface_only');

  wc.on('did-start-loading', () => { tab.loading = true; update(); });
  wc.on('did-stop-loading', () => { tab.loading = false; update(); });
  wc.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) { tab.error = ''; update(); }
  });
  const navigated = (next) => {
    tab.url = next;
    tab.title = wc.getTitle();
    if (!tab.private) store.addHistory(next, tab.title);
    update();
  };
  wc.on('did-navigate', (_e, next) => navigated(next));
  wc.on('did-navigate-in-page', (_e, next, isMainFrame) => { if (isMainFrame) navigated(next); });
  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    const entry = store.history[0];
    if (!tab.private && entry?.url === tab.url) { entry.title = title; store.save('history'); }
    update();
  });
  wc.on('did-fail-load', (_e, code, description, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: navigation was cancelled
    tab.url = failedUrl;
    tab.error = description || `Error ${code}`;
    update();
  });
  wc.on('render-process-gone', () => { tab.error = 'This page crashed. Reload to try again.'; update(); });
  wc.on('enter-html-full-screen', () => { pageFullscreen = true; layout(); });
  wc.on('leave-html-full-screen', () => { pageFullscreen = false; layout(); });
  wc.on('found-in-page', (_e, result) => {
    found = `${result.activeMatchOrdinal}/${result.matches}`;
    update();
  });
  wc.on('context-menu', (_e, params) => contextMenu(tab, params));
  wc.setWindowOpenHandler(({ url: target, disposition }) => {
    if (!/^(https?:|about:blank)/i.test(target)) return { action: 'deny' };
    return {
      action: 'allow',
      // Keeps window.opener working, which many sign-in pop-ups need.
      createWindow: (childOptions) =>
        createTab({
          url: target,
          isPrivate: tab.private,
          options: childOptions,
          background: disposition === 'background-tab',
        }).view.webContents,
    };
  });
  wc.on('destroyed', () => removeTab(tab.id)); // window.close() from a page

  if (url && !options) load(tab, url);
  if (!background) select(tab.id);
  else update();
  return tab;
}

function load(tab, url) {
  tab.url = url;
  tab.error = '';
  tab.view.webContents.loadURL(url).catch(() => {}); // did-fail-load reports it
  update();
}

function removeTab(id) {
  const index = tabs.findIndex((t) => t.id === id);
  if (index < 0 || !win || win.isDestroyed()) return;
  const [tab] = tabs.splice(index, 1);
  win.contentView.removeChildView(tab.view);
  const wc = tab.view.webContents;
  if (wc && !wc.isDestroyed()) wc.close();
  if (tab.private && !tabs.some((t) => t.private)) {
    privateSession.clearStorageData();
    privateSession.clearCache();
    privateSession.clearAuthCache();
  }
  if (!tabs.length) createTab();
  else if (active === id) select(tabs[Math.min(index, tabs.length - 1)].id);
  else update();
}

function contextMenu(tab, params) {
  const wc = tab.view.webContents;
  const items = [];
  if (/^https?:/i.test(params.linkURL)) {
    items.push(
      { label: 'Open link in new tab', click: () => createTab({ url: params.linkURL, isPrivate: tab.private, background: true }) },
      { label: 'Copy link', click: () => clipboard.writeText(params.linkURL) },
    );
  }
  if (params.mediaType === 'image') items.push({ label: 'Save image…', click: () => wc.downloadURL(params.srcURL) });
  if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
  else if (params.selectionText) items.push({ role: 'copy' });
  if (!items.length) {
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Reload', click: () => wc.reload() },
    );
  }
  Menu.buildFromTemplate(items).popup({ window: win });
}

/** Deny by default, ask for the few things that are useful, remember until quit. */
function protectSession(ses) {
  const always = new Set(['fullscreen', 'clipboard-sanitized-write']);
  const askable = {
    media: 'use your camera or microphone',
    geolocation: 'know your location',
    notifications: 'send you notifications',
    'clipboard-read': 'read your clipboard',
    pointerLock: 'capture your mouse pointer',
  };
  const answers = new Map();
  const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };

  ses.setSpellCheckerEnabled(false); // would download dictionaries from Google
  ses.setUserAgent(app.userAgentFallback);
  ses.setPermissionCheckHandler((_wc, permission, origin) =>
    always.has(permission) || answers.get(`${originOf(origin)} ${permission}`) === true);
  ses.setPermissionRequestHandler(async (_wc, permission, callback, details) => {
    if (always.has(permission)) return callback(true);
    const origin = originOf(details.requestingUrl);
    let question = askable[permission];
    if (permission === 'openExternal') question = `open another app with this link:\n${details.externalURL?.slice(0, 200)}`;
    if (!question || !origin) return callback(false);
    const key = `${origin} ${permission}`;
    if (answers.has(key)) return callback(answers.get(key));
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      message: `${origin} wants to ${question}`,
      buttons: ['Block', 'Allow'],
      defaultId: 0,
      cancelId: 0,
    });
    if (permission !== 'openExternal') answers.set(key, response === 1);
    callback(response === 1);
  });
  // Tell sites not to sell or share data (Global Privacy Control).
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'Sec-GPC': '1' } });
  });
}

async function setAdBlock(on, refresh = false) {
  notice = on ? 'Loading filter lists…' : '';
  update();
  try {
    if (on) await adblock.enable({ refresh });
    else adblock.disable();
    store.settings.adBlock = on;
    store.save('settings');
    notice = on ? 'Ad blocking is on. Reload open pages to apply it.' : 'Ad blocking is off.';
  } catch (error) {
    notice = `Could not get the filter lists: ${error.message}`;
  }
  update();
}

async function clearBrowsingData() {
  await Promise.all([webSession.clearStorageData(), webSession.clearCache(), webSession.clearAuthCache()]);
  store.clearHistory();
}

const actions = {
  ready: () => update(),
  go(input) {
    const result = toUrl(input, store.settings.searchEngine);
    if (!result) return;
    if (result.needsEngine) {
      panel = 'settings';
      notice = 'Choose a search engine first, or type a full web address.';
      return update();
    }
    const tab = current();
    panel = null;
    notice = '';
    load(tab, result.url);
    tab.view.webContents.focus();
  },
  newTab: () => { createTab(); win.webContents.focus(); win.webContents.send('focus', 'address'); },
  newPrivateTab: () => { createTab({ isPrivate: true }); win.webContents.focus(); win.webContents.send('focus', 'address'); },
  select: (id) => select(id),
  close: (id) => removeTab(id),
  back: () => current().view.webContents.navigationHistory.goBack(),
  forward: () => current().view.webContents.navigationHistory.goForward(),
  reload() {
    const tab = current();
    if (tab.loading) tab.view.webContents.stop();
    else if (tab.error) load(tab, tab.url);
    else tab.view.webContents.reload();
  },
  bookmark() {
    const tab = current();
    if (!isBlank(tab.url)) store.toggleBookmark(tab.url, tab.title);
    update();
  },
  removeBookmark: (url) => { if (store.bookmarks.some((b) => b.url === url)) store.toggleBookmark(url); update(); },
  panel(name) {
    panel = panel === name ? null : name;
    notice = '';
    update();
  },
  find(text) {
    const wc = current().view.webContents;
    if (text) wc.findInPage(text);
    else { wc.stopFindInPage('clearSelection'); found = ''; update(); }
  },
  setting({ key, value }) {
    if (key === 'adBlock') return setAdBlock(Boolean(value));
    if (key === 'searchEngine' && Object.hasOwn(SEARCH_ENGINES, value)) store.settings.searchEngine = value;
    else if (key === 'keepHistory' || key === 'clearOnExit') store.settings[key] = Boolean(value);
    else return;
    store.save('settings');
    notice = '';
    update();
  },
  updateFilters: () => setAdBlock(true, true),
  async clearData() {
    await clearBrowsingData();
    notice = 'History, cookies, site data and cache cleared. Bookmarks kept.';
    update();
  },
};

function buildMenu() {
  const zoom = (step) => () => {
    const wc = current().view.webContents;
    wc.setZoomLevel(step === 0 ? 0 : wc.getZoomLevel() + step);
  };
  const focus = (target) => () => { win.webContents.focus(); win.webContents.send('focus', target); };
  const cycle = (step) => () => {
    const index = tabs.findIndex((t) => t.id === active);
    select(tabs[(index + step + tabs.length) % tabs.length].id);
  };
  const item = (label, accelerator, click) => ({ label, accelerator, click });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      item('New tab', 'CmdOrCtrl+T', actions.newTab),
      item('New private tab', 'CmdOrCtrl+Shift+N', actions.newPrivateTab),
      item('Close tab', 'CmdOrCtrl+W', () => removeTab(active)),
      { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      item('Address bar', 'CmdOrCtrl+L', focus('address')),
      item('Find in page', 'CmdOrCtrl+F', focus('find')),
      item('Reload', 'CmdOrCtrl+R', () => actions.reload()),
      item('Reload (F5)', 'F5', () => actions.reload()),
      item('Back', 'Alt+Left', () => actions.back()),
      item('Forward', 'Alt+Right', () => actions.forward()),
      item('Next tab', 'Ctrl+Tab', cycle(1)),
      item('Previous tab', 'Ctrl+Shift+Tab', cycle(-1)),
      item('Zoom in', 'CmdOrCtrl+Plus', zoom(0.5)),
      item('Zoom out', 'CmdOrCtrl+-', zoom(-0.5)),
      item('Actual size', 'CmdOrCtrl+0', zoom(0)),
      item('Bookmark page', 'CmdOrCtrl+D', () => actions.bookmark()),
      item('Passwords', 'CmdOrCtrl+Shift+P', () => actions.panel('passwords')),
      item('History', 'CmdOrCtrl+H', () => actions.panel('history')),
      item('Settings', 'CmdOrCtrl+,', () => actions.panel('settings')),
      item('Developer tools', 'F12', () => current().view.webContents.toggleDevTools()),
    ] },
  ]));
}

async function start() {
  const dataDir = path.join(app.getPath('userData'), 'hearth-data');
  store = new Store(dataDir);
  webSession = session.fromPartition('persist:web');
  privateSession = session.fromPartition('private'); // memory only
  protectSession(webSession);
  protectSession(privateSession);
  adblock = createAdBlock(dataDir, [webSession, privateSession]);
  passwords = createPasswords(dataDir, {
    window: () => win,
    store,
    tab: current,
    show: (name) => { panel = name; update(); },
    notify: (text) => { notice = text; update(); },
  });
  Object.assign(actions, passwords.actions);

  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 500,
    minHeight: 300,
    title: 'Hearth',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: titleBarColors() }),
    backgroundColor: titleBarColors().color,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), partition: 'ui', spellcheck: false },
  });
  win.webContents.session.setSpellCheckerEnabled(false);
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.once('ready-to-show', () => win.show());
  nativeTheme.on('updated', () => {
    if (win && process.platform !== 'darwin') win.setTitleBarOverlay(titleBarColors());
  });
  win.on('resize', layout);
  win.on('closed', () => { win = null; app.quit(); });

  ipcMain.handle('ui', (event, action, value) => {
    if (event.senderFrame !== win?.webContents.mainFrame || !Object.hasOwn(actions, action)) return;
    return actions[action](value);
  });
  buildMenu();
  await win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (store.settings.adBlock) await setAdBlock(true);
  createTab();
}

let quitting = false;
app.on('before-quit', (event) => {
  if (quitting || !store?.settings.clearOnExit) return;
  event.preventDefault();
  quitting = true;
  clearBrowsingData().finally(() => app.quit());
});
app.on('will-quit', () => passwords?.quit());
app.on('window-all-closed', () => app.quit());

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
  app.whenReady().then(start);
}
