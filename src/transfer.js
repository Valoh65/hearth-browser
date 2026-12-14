'use strict';
// The file formats other browsers can read and write:
// bookmarks as HTML, passwords as CSV.

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^﻿/, '');
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((value) => value !== ''));
}

const csvField = (value) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
const toCsv = (rows) => rows.map((row) => row.map((v) => csvField(String(v ?? ''))).join(',')).join('\r\n') + '\r\n';

/** Reads password CSVs from Chrome, Edge, Brave, Opera, Vivaldi, Firefox and Safari. */
function passwordsFromCsv(text) {
  const [header, ...rows] = parseCsv(text);
  const columns = (header ?? []).map((name) => name.trim().toLowerCase());
  const at = (...names) => columns.findIndex((name) => names.includes(name));
  const url = at('url', 'login_uri', 'website');
  const username = at('username', 'login_username');
  const password = at('password', 'login_password');
  if (url < 0 || password < 0) throw new Error('This file has no "url" and "password" columns.');
  return rows.map((row) => ({ url: row[url] ?? '', username: row[username] ?? '', password: row[password] ?? '' }));
}

/** Same columns as Chrome. Values are written unchanged so passwords stay exact. */
const passwordsToCsv = (logins) =>
  toCsv([['name', 'url', 'username', 'password'],
    ...logins.map((l) => [l.origin ? new URL(l.origin).hostname : l.url, l.url, l.username, l.password])]);

// A leading =, +, - or @ would be run as a formula by spreadsheet programs.
const plainText = (value) => (/^[=+\-@\t]/.test(value) ? `'${value}` : value);
const historyToCsv = (history) =>
  toCsv([['date', 'title', 'url'],
    ...history.map((h) => [new Date(h.at).toISOString(), plainText(h.title), h.url])]);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) =>
  text.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (match, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()];
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
const encode = (text) => text.replace(/[&<>"]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`);

/** Reads the bookmark HTML every major browser exports. Folders are flattened. */
function bookmarksFromHtml(html) {
  const found = [];
  const links = /<a\s[^>]*?href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const [, href, label] of html.matchAll(links)) {
    const url = decode(href);
    if (!/^https?:\/\//i.test(url)) continue; // skips javascript: bookmarklets and browser pages
    found.push({ url, title: decode(label.replace(/<[^>]*>/g, '')).trim() || url });
  }
  return found;
}

const bookmarksToHtml = (bookmarks) =>
  [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    ...bookmarks.map((b) => `    <DT><A HREF="${encode(b.url)}">${encode(b.title)}</A>`),
    '</DL><p>',
    '',
  ].join('\n');

module.exports = { parseCsv, toCsv, passwordsFromCsv, passwordsToCsv, historyToCsv, bookmarksFromHtml, bookmarksToHtml };
