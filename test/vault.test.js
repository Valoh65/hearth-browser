'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Vault, canFill, originOf, generatePassword } = require('../src/vault');
const t = require('../src/transfer');

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-')), 'vault.json');
const secret = () => crypto.randomBytes(12).toString('base64');

test('the vault is encrypted and only opens with the master password', async () => {
  const location = file();
  const master = secret();
  const password = secret();
  const vault = new Vault(location);
  await vault.create(master);
  assert.deepEqual(vault.add([{ url: 'https://example.com/login', username: 'sam', password }]), { added: 1, skipped: 0 });
  assert.deepEqual(vault.add([{ url: 'https://example.com/x', username: 'sam', password: secret() }]), { added: 0, skipped: 1 });
  const onDisk = fs.readFileSync(location, 'utf8');
  for (const text of [master, password, 'sam', 'example.com']) assert.ok(!onDisk.includes(text), 'readable on disk');
  assert.ok(!JSON.stringify(vault.list()).includes(password));

  vault.lock();
  assert.deepEqual(vault.list(), []);
  assert.throws(() => vault.all(), /locked/);
  await assert.rejects(vault.unlock(`${master}x`), /Wrong master password/);
  assert.equal(vault.unlocked, false);
  await vault.unlock(master);
  assert.equal(vault.all()[0].password, password);
});

test('a short master password is refused', async () => {
  await assert.rejects(new Vault(file()).create('short'), /at least/);
});

test('logins only fill on encrypted or local pages', () => {
  assert.ok(canFill('https://example.com/'));
  assert.ok(canFill('http://localhost:3000/'));
  assert.ok(!canFill('http://example.com/'));
  assert.ok(!canFill('http://localhost.evil.example/'));
  assert.notEqual(originOf('https://example.com'), originOf('https://example.com.evil.example'));
  assert.equal(originOf('android://abc@com.app'), '');
  assert.equal(generatePassword().length, 20);
});

test('password CSV from several browsers, and back again', () => {
  const chrome = 'name,url,username,password,note\r\na,https://a.example/,sam,"p,""w\nx",\r\n';
  assert.deepEqual(t.passwordsFromCsv(chrome), [{ url: 'https://a.example/', username: 'sam', password: 'p,"w\nx' }]);
  const firefox = '"url","username","password","httpRealm"\n"https://b.example","kim","=1+1",""\n';
  assert.equal(t.passwordsFromCsv(firefox)[0].password, '=1+1');
  const safari = '﻿Title,URL,Username,Password,Notes,OTPAuth\nc,https://c.example/,lee,pw,,\n';
  assert.equal(t.passwordsFromCsv(safari)[0].username, 'lee');
  const logins = [{ url: 'https://a.example/', origin: 'https://a.example', username: 'a,b', password: ' "=x" ' }];
  assert.equal(t.passwordsFromCsv(t.passwordsToCsv(logins))[0].password, ' "=x" ');
  assert.throws(() => t.passwordsFromCsv('a,b\n1,2\n'), /columns/);
});

test('bookmark HTML round trip, without script links', () => {
  const list = [{ url: 'https://a.example/?q=1&b=2', title: 'A <b> & "c"' }];
  assert.deepEqual(t.bookmarksFromHtml(t.bookmarksToHtml(list)), list);
  const other = '<DL><DT><H3>Folder</H3><DL><DT><A HREF="javascript:alert(1)">x</A><DT><A ADD_DATE="1" HREF="https://z.example/">Z &#39;s</A></DL></DL>';
  assert.deepEqual(t.bookmarksFromHtml(other), [{ url: 'https://z.example/', title: "Z 's" }]);
});

test('exported history cannot run as a spreadsheet formula', () => {
  const csv = t.historyToCsv([{ at: 0, title: '=HYPERLINK("x")', url: 'https://a.example/' }]);
  assert.equal(t.parseCsv(csv)[1][1], `'=HYPERLINK("x")`);
});
