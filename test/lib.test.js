'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { toUrl, Store, HISTORY_LIMIT } = require('../src/lib');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-'));

test('addresses become URLs', () => {
  const cases = {
    'example.com': 'https://example.com',
    'example.com:8080/a?b=1': 'https://example.com:8080/a?b=1',
    'http://example.com': 'http://example.com',
    'localhost:3000': 'http://localhost:3000',
    '192.168.0.1': 'https://192.168.0.1',
    'bücher.de': 'https://bücher.de',
  };
  for (const [input, url] of Object.entries(cases)) assert.deepEqual(toUrl(input, null), { url }, input);
});

test('nothing is searched until the user picks an engine', () => {
  for (const input of ['hello world', 'weather', '3.14', 'javascript:alert(1)', 'file:///etc/passwd']) {
    assert.deepEqual(toUrl(input, null), { needsEngine: true }, input);
  }
  assert.deepEqual(toUrl('a & b', 'duckduckgo'), { url: 'https://duckduckgo.com/?q=a%20%26%20b' });
  assert.equal(toUrl('   ', 'google'), null);
  assert.deepEqual(toUrl('x', 'constructor'), { needsEngine: true });
});

test('store persists, limits history and respects the history switch', () => {
  const dir = tmp();
  const store = new Store(dir);
  store.addHistory('https://a.example/', 'A');
  store.addHistory('https://a.example/', 'A again');
  store.addHistory('about:blank', 'blank');
  store.toggleBookmark('https://a.example/', 'A');
  const reloaded = new Store(dir);
  assert.equal(reloaded.history.length, 1);
  assert.equal(reloaded.bookmarks.length, 1);

  reloaded.settings.keepHistory = false;
  reloaded.addHistory('https://b.example/', 'B');
  assert.equal(reloaded.history.length, 1);

  reloaded.settings.keepHistory = true;
  reloaded.history = Array.from({ length: HISTORY_LIMIT }, (_, i) => ({ url: `https://x/${i}` }));
  reloaded.addHistory('https://c.example/', 'C');
  assert.equal(reloaded.history.length, HISTORY_LIMIT);
});

test('a damaged file is kept aside, not lost', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), '{not json');
  assert.deepEqual(new Store(dir).bookmarks, []);
  assert.equal(fs.readFileSync(path.join(dir, 'bookmarks.json.damaged'), 'utf8'), '{not json');
});
