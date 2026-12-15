#!/usr/bin/env node
// Clickwhisper sync server: keeps the encrypted items of the Mac app and the Android app in step.
// It never sees what is inside: every item is encrypted on the devices with a key the server does not have.
// No dependencies; Node 18 or newer. Data: CW_SYNC_DATA (default ./data). Listens on CW_SYNC_HOST:CW_SYNC_PORT
// (default 127.0.0.1:8787); put HTTPS in front of it (see README.md).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MB = 1024 * 1024;
export const LIMITS = {
  item: Number(process.env.CW_SYNC_MAX_ITEM_MB || 8) * MB, // one item, encrypted
  account: Number(process.env.CW_SYNC_MAX_ACCOUNT_MB || 2048) * MB, // all items of one account
  accounts: Number(process.env.CW_SYNC_MAX_ACCOUNTS || 1), // the first devices to pair take the server
  request: 32 * MB,
  wait: 30, // seconds a long poll may wait
};
const ID = /^[A-Za-z0-9_-]{16,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{43,128}$/;

/** One account: its items on disk, its sequence number, and the polls waiting for a change. */
class Account {
  constructor(dir) {
    this.dir = dir;
    this.items = new Map(); // id -> { seq, size, deleted }
    this.seq = 0;
    this.bytes = 0;
    this.waiting = new Set();
    fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
    for (const f of fs.readdirSync(path.join(dir, 'items'))) {
      if (!f.endsWith('.json')) continue;
      try {
        const it = JSON.parse(fs.readFileSync(path.join(dir, 'items', f), 'utf8'));
        const size = it.data ? it.data.length : 0;
        this.items.set(f.slice(0, -5), { seq: it.seq, size, deleted: !!it.deleted });
        this.seq = Math.max(this.seq, it.seq);
        this.bytes += size;
      } catch { /* a half-written file from a crash: skipped, the devices send it again */ }
    }
  }
  read(id) {
    return JSON.parse(fs.readFileSync(path.join(this.dir, 'items', `${id}.json`), 'utf8'));
  }
  since(seq) {
    const out = [];
    for (const [id, m] of this.items) if (m.seq > seq) out.push({ id, ...this.read(id) });
    return out.sort((a, b) => a.seq - b.seq);
  }
  /** Writes all items or none (checks every limit first); returns the new sequence number. */
  put(list) {
    let bytes = this.bytes;
    for (const it of list) {
      const size = it.deleted ? 0 : it.data.length;
      if (size > LIMITS.item) throw new HttpError(413, `Item too big (over ${LIMITS.item / MB} MB).`);
      bytes += size - (this.items.get(it.id)?.size ?? 0);
    }
    if (bytes > LIMITS.account) throw new HttpError(507, 'The account is full.');
    for (const it of list) {
      const rec = { seq: ++this.seq, deleted: !!it.deleted, data: it.deleted ? '' : it.data };
      const file = path.join(this.dir, 'items', `${it.id}.json`);
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(rec));
      fs.renameSync(`${file}.tmp`, file); // a crash leaves the old item, never half of a new one
      this.items.set(it.id, { seq: rec.seq, size: rec.data.length, deleted: rec.deleted });
    }
    this.bytes = bytes;
    for (const wake of this.waiting) wake();
    return this.seq;
  }
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createServer(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const accounts = new Map();
  for (const d of fs.readdirSync(dataDir)) if (/^[0-9a-f]{64}$/.test(d)) accounts.set(d, new Account(path.join(dataDir, d)));
  const failures = new Map(); // ip -> { n, until }

  /** The account of the bearer token; a new account only while the server has room for one. */
  function account(req, create) {
    // Behind the HTTPS proxy or Cloudflare tunnel every request comes from 127.0.0.1: the proxy names the device
    // (CF-Connecting-IP from Cloudflare, else the last X-Forwarded-For entry, the one the proxy itself added).
    const local = /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');
    const fwd = local ? String(req.headers['cf-connecting-ip'] ?? '').trim() || String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '';
    const ip = fwd || req.socket.remoteAddress || '';
    const f = failures.get(ip);
    if (f && f.until > Date.now()) throw new HttpError(429, 'Too many wrong tokens. Try again later.');
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    const key = m && TOKEN.test(m[1]) ? crypto.createHash('sha256').update(m[1]).digest('hex') : null;
    let acc = key ? accounts.get(key) : undefined;
    if (!acc && key && create && accounts.size < LIMITS.accounts) {
      acc = new Account(path.join(dataDir, key));
      accounts.set(key, acc);
    }
    if (!acc) {
      const n = (f?.n ?? 0) + 1;
      failures.set(ip, { n, until: n >= 10 ? Date.now() + 15 * 60_000 : 0 });
      throw new HttpError(401, 'Unknown token.');
    }
    failures.delete(ip);
    return acc;
  }

  async function body(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > LIMITS.request) throw new HttpError(413, 'Request too big.');
      chunks.push(c);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Bad JSON.'); }
  }

  const send = (res, status, obj) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      if (req.method === 'GET' && url.pathname === '/v1/health') return send(res, 200, { ok: true });
      if (req.method === 'POST' && url.pathname === '/v1/pair') {
        const acc = account(req, true);
        return send(res, 200, { seq: acc.seq });
      }
      if (req.method === 'GET' && url.pathname === '/v1/items') {
        const acc = account(req, false);
        const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
        const wait = Math.min(LIMITS.wait, Math.max(0, Number(url.searchParams.get('wait')) || 0));
        if (acc.seq <= since && wait > 0) {
          await new Promise((resolve) => {
            const done = () => { clearTimeout(t); acc.waiting.delete(done); resolve(); };
            const t = setTimeout(done, wait * 1000);
            acc.waiting.add(done);
            req.on('close', done);
          });
        }
        if (res.destroyed) return;
        return send(res, 200, { seq: acc.seq, items: acc.since(since) });
      }
      if (req.method === 'PUT' && url.pathname === '/v1/items') {
        const acc = account(req, false);
        const b = await body(req);
        const list = Array.isArray(b?.items) ? b.items : null;
        if (!list || list.length > 500) throw new HttpError(400, 'Send 1 to 500 items.');
        for (const it of list) {
          if (!it || typeof it.id !== 'string' || !ID.test(it.id)) throw new HttpError(400, 'Bad item id.');
          if (!it.deleted && (typeof it.data !== 'string' || !/^[A-Za-z0-9+/=]*$/.test(it.data))) throw new HttpError(400, 'Item data must be base64.');
        }
        return send(res, 200, { seq: acc.put(list) });
      }
      send(res, 404, { error: 'Not found.' });
    } catch (e) {
      if (!res.headersSent) send(res, e instanceof HttpError ? e.status : 500, { error: e instanceof HttpError ? e.message : 'Server error.' });
      if (!(e instanceof HttpError)) console.error(e);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const host = process.env.CW_SYNC_HOST || '127.0.0.1';
  const port = Number(process.env.CW_SYNC_PORT || 8787);
  createServer(path.resolve(process.env.CW_SYNC_DATA || 'data')).listen(port, host, () => console.log(`Clickwhisper sync on ${host}:${port}`));
}
