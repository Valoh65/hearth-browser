'use strict';
// Saved logins, encrypted on this computer with a key derived from the master password.
// The master password is never stored: if it is forgotten, the vault cannot be opened.
const crypto = require('node:crypto');
const fs = require('node:fs');

const KDF = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const MIN_MASTER_LENGTH = 8;

const deriveKey = (password, salt) =>
  new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize('NFKC'), salt, 32, KDF, (error, key) => (error ? reject(error) : resolve(key)));
  });

/** The origin a login belongs to, or '' if the address is not a website. */
function originOf(url) {
  try {
    const parsed = new URL(url.includes('://') ? url : `https://${url}`);
    return /^https?:$/.test(parsed.protocol) ? parsed.origin : '';
  } catch {
    return '';
  }
}

/** Filling is only allowed on encrypted pages, or on this computer. */
function canFill(pageUrl) {
  try {
    const { protocol, hostname } = new URL(pageUrl);
    return protocol === 'https:' || (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
  } catch {
    return false;
  }
}

function generatePassword(length = 20) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#$%&*+-=?@';
  return Array.from({ length }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
}

class Vault {
  #key = null;
  #salt = null;
  #entries = [];

  constructor(file) {
    this.file = file;
  }

  get exists() { return fs.existsSync(this.file); }
  get unlocked() { return this.#key !== null; }

  async create(password) {
    if (this.exists) throw new Error('A vault already exists.');
    if (password.length < MIN_MASTER_LENGTH) {
      throw new Error(`Use at least ${MIN_MASTER_LENGTH} characters.`);
    }
    this.#salt = crypto.randomBytes(16);
    this.#key = await deriveKey(password, this.#salt);
    this.#entries = [];
    this.#save();
  }

  async unlock(password) {
    const stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    const salt = Buffer.from(stored.salt, 'base64');
    const key = await deriveKey(password, salt);
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(stored.iv, 'base64'), { authTagLength: 16 });
      decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
      const plain = Buffer.concat([decipher.update(Buffer.from(stored.data, 'base64')), decipher.final()]);
      this.#entries = JSON.parse(plain.toString('utf8'));
    } catch {
      throw new Error('Wrong master password, or the vault file is damaged.');
    }
    this.#salt = salt;
    this.#key = key;
  }

  lock() {
    this.#key?.fill(0);
    this.#key = null;
    this.#entries = [];
  }

  #save() {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.#key, iv, { authTagLength: 16 });
    const data = Buffer.concat([cipher.update(JSON.stringify(this.#entries), 'utf8'), cipher.final()]);
    const stored = {
      version: 1,
      salt: this.#salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(stored));
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  #requireUnlocked() {
    if (!this.unlocked) throw new Error('The vault is locked.');
  }

  /** Without passwords: safe to show in the interface. */
  list() {
    return this.#entries.map(({ id, url, origin, username }) => ({ id, url, origin, username }));
  }

  get(id) {
    this.#requireUnlocked();
    return this.#entries.find((entry) => entry.id === id);
  }

  all() {
    this.#requireUnlocked();
    return this.#entries.map((entry) => ({ ...entry }));
  }

  /** Adds logins; ones already saved for the same site and user name are left alone. */
  add(logins) {
    this.#requireUnlocked();
    let added = 0;
    let skipped = 0;
    for (const { url, username = '', password } of logins) {
      const origin = originOf(url ?? '');
      const same = (entry) => (origin ? entry.origin === origin : entry.url === url) && entry.username === username;
      if (!url || !password || this.#entries.some(same)) {
        skipped++;
        continue;
      }
      this.#entries.push({ id: crypto.randomUUID(), url, origin, username, password });
      added++;
    }
    if (added) this.#save();
    return { added, skipped };
  }

  remove(id) {
    this.#requireUnlocked();
    this.#entries = this.#entries.filter((entry) => entry.id !== id);
    this.#save();
  }
}

module.exports = { Vault, originOf, canFill, generatePassword, MIN_MASTER_LENGTH };
