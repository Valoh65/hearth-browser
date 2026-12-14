'use strict';
// Page titles and addresses are untrusted: only ever set them with textContent.
const $ = (id) => document.getElementById(id);
const send = (action, value) => window.hearth.send(action, value);
let state = null;
let shownTab = null;
let shownUrl = null;
let shownContent = '';

const ICONS = {
  back: 'M19 12H5M11 6l-6 6 6 6',
  forward: 'M5 12h14M13 6l6 6-6 6',
  reload: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5',
  stop: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  private: 'M3 9h18M6 9l2-5h8l2 5M7.5 13a2.5 2.5 0 1 0 .01 0M16.5 13a2.5 2.5 0 1 0 .01 0M10 15.500q2-1.500 4 0',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.500 9.700l5.900-.9z',
  bookmarks: 'M6 4h12v17l-6-4-6 4z',
  history: 'M12 7v5l3 2M4 12a8 8 0 1 0 2.4-5.700M4 4v4h4',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
  search: 'M11 4a7 7 0 1 0 .01 0M16 16l4.500 4.500',
  warning: 'M12 4l9 16H3zM12 10v4M12 17v.01',
  key: 'M8 11a4 4 0 1 0 .01 0M12 15h9M18 15v4M21 15v3',
};

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}
function icon(name) {
  const node = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  node.append(svg('path', { d: ICONS[name] }));
  return node;
}
function setIcon(node, name) {
  if (node.dataset.shown === name) return;
  node.replaceChildren(icon(name));
  node.dataset.shown = name;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, onclick, props) => el('button', { type: 'button', textContent: text, onclick, ...props });
function iconButton(name, label, onclick) {
  const node = el('button', { type: 'button', className: 'icon', title: label, onclick }, icon(name));
  node.setAttribute('aria-label', label);
  return node;
}
const current = () => state.tabs.find((t) => t.id === state.active);
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
// A letter instead of the site's icon: fetching icons would mean extra requests.
const badge = (text) => el('span', { className: 'badge', textContent: [...text][0] ?? '•' });

function renderTabs() {
  $('tabs').replaceChildren(
    ...state.tabs.map((tab) => {
      const title = tab.title || hostOf(tab.url) || (tab.private ? 'Private tab' : 'New tab');
      const mark = tab.loading ? el('span', { className: 'spinner' })
        : tab.private ? el('span', { className: 'badge' }, icon('private'))
        : tab.url ? badge(hostOf(tab.url) || title)
        : el('span', { className: 'badge' }, icon('search'));
      const main = el('button', { type: 'button', className: 'title', title, onclick: () => send('select', tab.id) },
        mark, el('span', { className: 'label', textContent: title }));
      const close = iconButton('stop', 'Close tab', () => send('close', tab.id));
      close.classList.add('small');
      return el('div', { className: `tab${tab.id === state.active ? ' active' : ''}${tab.private ? ' private' : ''}` }, main, close);
    }),
    iconButton('plus', 'New tab (Ctrl+T)', () => send('newTab')),
    iconButton('private', 'New private tab (Ctrl+Shift+N)', () => send('newPrivateTab')),
  );
}

function row(title, description, control, tag = 'div') {
  return el(tag, { className: 'row' },
    el('span', { className: 'text' }, title, ...(description ? [el('small', { textContent: description })] : [])),
    control);
}

function toggle(key, title, description) {
  const input = el('input', { type: 'checkbox', checked: state.settings[key] });
  input.onchange = () => send('setting', { key, value: input.checked });
  return row(title, description, input, 'label');
}

function linkList(items, empty, extra) {
  if (!items.length) return el('p', { className: 'muted', textContent: empty });
  return el('div', { className: 'card list' }, ...items.map((item) =>
    el('div', { className: 'row' },
      el('button', { type: 'button', className: 'open', title: item.url, onclick: () => send('go', item.url) },
        badge(hostOf(item.url) || item.title),
        el('span', { className: 'name', textContent: item.title }),
        el('span', { className: 'host', textContent: hostOf(item.url) })),
      ...(extra ? [extra(item)] : []))));
}

function settingsPage() {
  const engines = el('div', { className: 'chips' }, ...state.engines.map((engine) => {
    const input = el('input', { type: 'radio', name: 'engine', value: engine.id, checked: state.settings.searchEngine === engine.id });
    input.onchange = () => send('setting', { key: 'searchEngine', value: engine.id });
    return el('label', {}, input, el('span', { textContent: engine.name }));
  }));
  return [
    el('h1', { textContent: 'Settings' }),
    el('h2', { textContent: 'Search engine' }),
    el('div', { className: 'card' }, engines),
    el('h2', { textContent: 'Privacy' }),
    el('div', { className: 'card' },
      toggle('adBlock', 'Block ads and trackers', 'Downloads EasyList and EasyPrivacy from easylist.to'),
      ...(state.settings.adBlock ? [row('Filter lists', '', button('Update now', () => send('updateFilters'), { className: 'action' }))] : []),
      toggle('keepHistory', 'Keep browsing history', 'Stored only on this computer'),
      toggle('clearOnExit', 'Clear on quit', 'History, cookies and cache'),
      row('Browsing data', 'Bookmarks are kept', button('Clear now', () => send('clearData'), { className: 'action' }))),
    el('h2', { textContent: 'Import and export' }),
    el('div', { className: 'card' },
      ...[['Bookmarks', 'HTML file, as used by all major browsers', 'importBookmarks', 'exportBookmarks'],
        ['Passwords', 'CSV file. Unlock the vault first', 'importPasswords', 'exportPasswords'],
        ['History', 'CSV file, export only', null, 'exportHistory']].map(([title, text, from, to]) =>
        row(title, text, el('span', { className: 'buttons' },
          ...(from ? [button('Import', () => send(from), { className: 'action' })] : []),
          button('Export', () => send(to), { className: 'action' }))))),
    el('p', { className: 'muted footnote', textContent: 'Everything is stored on this computer. Hearth has no account, no telemetry and no automatic updates.' }),
  ];
}

function logo() {
  const node = svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true', class: 'logo' });
  node.append(
    svg('rect', { x: 0, y: 0, width: 64, height: 64, rx: 16, fill: '#2a2320', stroke: 'none' }),
    svg('path', { d: 'M14 52V30a18 18 0 0 1 36 0v22', fill: 'none', stroke: '#f3e6d8', 'stroke-width': 5 }),
    svg('path', { d: 'M32 27c6 7 9 11 9 16a9 9 0 0 1-18 0c0-3 1.5-5.500 4-8 .5 3 2 4 3 4-1-5 0-8 2-12z', fill: '#f08a4b', stroke: 'none' }),
  );
  return node;
}

function homePage(tab) {
  const search = el('input', { className: 'search', placeholder: 'Search or enter address', spellcheck: false, autocomplete: 'off' });
  search.setAttribute('aria-label', 'Search or enter address');
  search.onkeydown = (event) => { if (event.key === 'Enter') send('go', search.value); };
  return el('div', { className: 'home' },
    logo(),
    el('h1', { textContent: tab.private ? 'Private tab' : 'Hearth' }),
    el('p', { className: 'muted', textContent: tab.private
      ? 'No history is saved. Cookies are dropped when you close all private tabs. Sites and your network can still see you.'
      : 'Nothing is sent anywhere until you visit a page.' }),
    search,
    ...(state.settings.searchEngine ? [] : [button('Choose a search engine', () => send('panel', 'settings'), { className: 'action primary' })]),
    el('div', { className: 'tiles' }, ...state.bookmarks.slice(0, 12).map((item) =>
      el('button', { type: 'button', title: item.url, onclick: () => send('go', item.url) },
        badge(hostOf(item.url) || item.title),
        el('span', { className: 'name', textContent: item.title })))));
}

function form(fields, submit, onsubmit) {
  const inputs = fields.map(([name, type, placeholder, value = '']) => {
    const input = el('input', { name, type, placeholder, value, autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', placeholder);
    return input;
  });
  const node = el('form', { className: 'card fields' }, ...inputs,
    el('button', { type: 'submit', className: 'action primary', textContent: submit }));
  node.onsubmit = (event) => {
    event.preventDefault();
    onsubmit(Object.fromEntries(inputs.map((input) => [input.name, input.value])));
  };
  return node;
}

function passwordsPage() {
  const { exists, unlocked, logins, site } = state.vault;
  const title = el('h1', { textContent: 'Passwords' });
  if (!exists) {
    return [title,
      el('p', { textContent: 'Choose a master password. It encrypts your logins on this computer.' }),
      el('p', { className: 'muted', textContent: 'Nobody can reset it. If you forget it, the saved logins are lost.' }),
      form([['password', 'password', 'Master password (8 characters or more)'], ['repeat', 'password', 'Type it again']],
        'Create vault', (values) => send('vaultCreate', values))];
  }
  if (!unlocked) {
    return [title, form([['password', 'password', 'Master password']], 'Unlock', (values) => send('vaultUnlock', values.password))];
  }
  const sorted = [...logins].sort((a, b) => b.here - a.here || a.url.localeCompare(b.url));
  const act = (text, run) => button(text, run, { className: 'action' });
  return [title,
    ...(sorted.length ? [el('div', { className: 'card' }, ...sorted.map((login) =>
      row(hostOf(login.url) || login.url, login.username || 'No user name', el('span', { className: 'buttons' },
        ...(login.here ? [button('Fill', () => send('vaultFill', login.id), { className: 'action primary' })] : []),
        act('Copy name', () => send('vaultCopy', { id: login.id, field: 'username' })),
        act('Copy password', () => send('vaultCopy', { id: login.id, field: 'password' })),
        iconButton('stop', 'Delete login', () => send('vaultRemove', login.id))))))]
      : [el('p', { className: 'muted', textContent: 'No logins saved yet.' })]),
    el('h2', { textContent: 'Add a login' }),
    form([['url', 'text', 'Website', site], ['username', 'text', 'User name or email'], ['password', 'password', 'Password (empty: make a strong one)']],
      'Save', (values) => send('vaultAdd', values)),
    el('p', {}), act('Lock now', () => send('vaultLock'))];
}

function contentNodes() {
  const tab = current();
  if (state.panel === 'settings') return settingsPage();
  if (state.panel === 'passwords') return passwordsPage();
  if (state.panel === 'history') {
    return [el('h1', { textContent: 'History' }), linkList(state.history, 'No history.')];
  }
  if (state.panel === 'bookmarks') {
    return [el('h1', { textContent: 'Bookmarks' }),
      linkList(state.bookmarks, 'No bookmarks yet. Use the star in the address bar.',
        (item) => iconButton('stop', 'Remove bookmark', () => send('removeBookmark', item.url)))];
  }
  if (tab.error) {
    return [el('h1', { textContent: 'This page could not be loaded' }),
      el('p', { textContent: tab.url }),
      el('p', { className: 'muted', textContent: tab.error }),
      button('Try again', () => send('reload'), { className: 'action primary' })];
  }
  return tab.url ? [] : [homePage(tab)];
}

window.hearth.onState((next) => {
  state = next;
  const tab = current();
  if (!tab) return;
  renderTabs();
  // Do not overwrite what the user is typing unless the tab or its address changed.
  if (tab.id !== shownTab || tab.url !== shownUrl) {
    if (tab.id !== shownTab) { $('findbox').hidden = true; $('find').value = ''; }
    $('address').value = tab.url;
    shownTab = tab.id;
    shownUrl = tab.url;
  }
  $('back').disabled = !tab.canBack;
  $('forward').disabled = !tab.canForward;
  setIcon($('reload'), tab.loading ? 'stop' : 'reload');
  setIcon($('site'), tab.error ? 'warning' : tab.url.startsWith('https:') ? 'lock' : tab.url ? 'warning' : 'search');
  $('site').title = tab.url.startsWith('http:') ? 'Not encrypted' : '';
  $('bookmark').setAttribute('aria-pressed', tab.bookmarked);
  $('progress').classList.toggle('on', tab.loading);
  $('found').textContent = state.found;
  for (const b of document.querySelectorAll('[data-panel]')) b.setAttribute('aria-pressed', b.dataset.panel === state.panel);
  // Rebuild the page area only when what it shows changed, so focus is not lost.
  const key = JSON.stringify([state.panel, state.vault, state.settings, state.bookmarks, state.history, tab.id, tab.url, tab.error, tab.private]);
  if (key !== shownContent) {
    $('content').replaceChildren(...contentNodes());
    shownContent = key;
  }
  $('notice').textContent = state.notice;
});

window.hearth.onFocus((target) => {
  if (target === 'find') $('findbox').hidden = false;
  $(target).focus();
  $(target).select();
});

$('toolbar').onsubmit = (event) => event.preventDefault();
$('address').onkeydown = (event) => {
  if (event.key === 'Enter') { event.preventDefault(); send('go', $('address').value); }
  if (event.key === 'Escape') $('address').value = current().url;
};
$('address').onfocus = () => $('address').select();
$('find').onkeydown = (event) => {
  if (event.key === 'Enter') { event.preventDefault(); send('find', $('find').value); }
  if (event.key === 'Escape') { $('findbox').hidden = true; send('find', ''); }
};
for (const node of document.querySelectorAll('[data-icon]')) node.append(icon(node.dataset.icon));
$('bookmark').append(icon('star'));
for (const id of ['back', 'forward', 'reload', 'bookmark']) $(id).onclick = () => send(id);
for (const b of document.querySelectorAll('[data-panel]')) b.onclick = () => send('panel', b.dataset.panel);
send('ready');
