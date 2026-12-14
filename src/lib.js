'use strict';
// Pure logic with no Electron imports, so it can be tested with plain Node.
const fs = require('node:fs');
const path = require('node:path');

// Alphabetical on purpose: nothing is preselected or promoted.
const SEARCH_ENGINES = {
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?query=' },
};

const DEFAULT_SETTINGS = {
  searchEngine: null, // the user picks; until then searches are not sent anywhere
  adBlock: false, // opt-in, because it downloads filter lists
  keepHistory: true,
  clearOnExit: false,
};

const HISTORY_LIMIT = 5000;

/** Turns address bar text into { url }, { needsEngine: true } or null. */
function toUrl(input, engine) {
  const text = String(input).trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return { url: text };
  if (!/\s/.test(text)) {
    if (/^(localhost|127(\.\d+){3}|\[::1\])(:\d+)?([/?#]|$)/i.test(text)) return { url: `http://${text}` };
    // host.tld[:port][/path]; the last label must be letters, or the host a full IPv4 address
    const host = text.split(/[/?#]/)[0];
    const isDomain = /^([\p{L}\p{N}-]+\.)+(\p{L}{2,}|xn--[a-z0-9-]+)(:\d+)?$/iu.test(host);
    const isIp = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host);
    if (isDomain || isIp) return { url: `https://${text}` };
  }
  // Anything else, including javascript:, data: and file:, is treated as a search.
  if (!Object.hasOwn(SEARCH_ENGINES, engine)) return { needsEngine: true };
  return { url: SEARCH_ENGINES[engine].url + encodeURIComponent(text) };
}

/** Settings, bookmarks and history as readable JSON files in one folder. */
class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.settings = { ...DEFAULT_SETTINGS, ...this.#read('settings.json', {}) };
    this.bookmarks = this.#read('bookmarks.json', []);
    this.history = this.#read('history.json', []);
  }

  #read(name, fallback) {
    const file = path.join(this.dir, name);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      // Keep a damaged file for the user instead of silently overwriting it.
      if (error.code !== 'ENOENT') fs.renameSync(file, `${file}.damaged`);
      return fallback;
    }
  }

  save(key) {
    const file = path.join(this.dir, `${key}.json`);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(this[key], null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  addHistory(url, title) {
    if (!this.settings.keepHistory || !/^https?:/i.test(url)) return;
    if (this.history[0]?.url === url) this.history.shift();
    this.history.unshift({ url, title: title || url, at: Date.now() });
    this.history.length = Math.min(this.history.length, HISTORY_LIMIT);
    this.save('history');
  }

  toggleBookmark(url, title) {
    const index = this.bookmarks.findIndex((b) => b.url === url);
    if (index >= 0) this.bookmarks.splice(index, 1);
    else this.bookmarks.push({ url, title: title || url });
    this.save('bookmarks');
  }

  clearHistory() {
    this.history = [];
    this.save('history');
  }
}

module.exports = { SEARCH_ENGINES, DEFAULT_SETTINGS, HISTORY_LIMIT, toUrl, Store };
