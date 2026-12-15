/*
 * Sync between the Clickwhisper apps (Mac and Android) through the sync server (sync/ in the repo).
 * Shared by both apps, so only web APIs here (crypto.subtle, fetch): no Node or Electron imports.
 *
 * One random 32-byte sync key, made on the Mac and passed to the phone by QR code, gives three keys (HKDF):
 * the bearer token for the server, the AES-256-GCM key for the data, and an HMAC key that turns record names
 * ("chat:123") into item ids the server cannot read. The server sees only random ids and encrypted bytes.
 * Each record carries its own time; the newest wins (per chat, per project, settings, memory, keys).
 */

/** One synced record: k = its name, v = its value (null = deleted), t = when it last changed (ms). */
export type Rec = { k: string; v: unknown; t: number };
export type Known = Record<string, { h: string; t: number }>;
export type SyncState = { seq: number; known: Known };
export type Keys = { token: string; enc: CryptoKey; id: CryptoKey };

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export const toB64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const fromB64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const toB64u = (b: Uint8Array) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64u = (s: string): Uint8Array<ArrayBuffer> => fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));

export const newSyncKey = (): Uint8Array<ArrayBuffer> => globalThis.crypto.getRandomValues(new Uint8Array(32));

export async function deriveKeys(raw: Uint8Array<ArrayBuffer>): Promise<Keys> {
  if (raw.length !== 32) throw new Error('The sync key must be 32 bytes.');
  const base = await subtle().importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode(info) });
  const token = toB64u(new Uint8Array(await subtle().deriveBits(hkdf('clickwhisper sync token'), base, 256)));
  const enc = await subtle().deriveKey(hkdf('clickwhisper sync data'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const id = await subtle().deriveKey(hkdf('clickwhisper sync ids'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  return { token, enc, id };
}

/** The item id of a record name: an HMAC, so the server cannot tell a chat from a setting. */
export async function itemId(keys: Keys, k: string) {
  return toB64u(new Uint8Array(await subtle().sign('HMAC', keys.id, te.encode(k)))).slice(0, 32);
}

export async function seal(keys: Keys, rec: Rec) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, keys.enc, te.encode(JSON.stringify(rec))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return toB64(out);
}

export async function open(keys: Keys, data: string): Promise<Rec> {
  const b = fromB64(data);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, keys.enc, b.subarray(12));
  const rec = JSON.parse(td.decode(plain));
  if (!rec || typeof rec.k !== 'string' || typeof rec.t !== 'number') throw new Error('Bad record.');
  return rec;
}

export async function hashOf(v: unknown) {
  return toB64u(new Uint8Array(await subtle().digest('SHA-256', te.encode(JSON.stringify(v ?? null))))).slice(0, 22);
}

/** What the QR code carries: the server and the sync key. */
export const pairingText = (url: string, raw: Uint8Array<ArrayBuffer>) => `clickwhisper-sync:${JSON.stringify({ u: url, k: toB64u(raw) })}`;
export function parsePairing(text: string): { url: string; raw: Uint8Array<ArrayBuffer> } {
  const m = /^clickwhisper-sync:(.+)$/s.exec(text.trim());
  const j = m ? JSON.parse(m[1]) : null;
  const url = checkUrl(String(j?.u ?? ''));
  const raw = fromB64u(String(j?.k ?? ''));
  if (raw.length !== 32) throw new Error('This is not a Clickwhisper sync code.');
  return { url, raw };
}
/** https only (the data is encrypted anyway, but the token should not travel in the clear); http only for this computer. */
export function checkUrl(u: string) {
  const url = new URL(u.trim());
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('The sync address must start with https://');
  return url.origin;
}

/**
 * The window saves its whole list of chats (or projects) while changes from the other device may have arrived since it
 * last looked. `pending` holds those (id → time, deleted). Kept: a chat added there, one deleted there, a newer version.
 * Entries the window has caught up with are removed from `pending`.
 */
export function mergeLists<T extends { id: string; updatedAt?: number }>(incoming: T[], current: T[], pending: Map<string, { t: number; deleted: boolean }>): T[] {
  const cur = new Map(current.map((x) => [x.id, x]));
  const out: T[] = [];
  const seen = new Set<string>();
  const time = (x?: T) => Number(x?.updatedAt) || 0;
  for (const x of incoming) {
    seen.add(x.id);
    const pr = pending.get(x.id);
    if (pr?.deleted && pr.t >= time(x)) continue;
    const c = cur.get(x.id);
    out.push(pr && !pr.deleted && c && time(c) > time(x) ? c : x);
    if (pr && !pr.deleted && time(x) >= pr.t) pending.delete(x.id); // the window has it now
  }
  for (const [id, pr] of pending) {
    if (pr.deleted) { if (!seen.has(id)) pending.delete(id); continue; }
    if (!seen.has(id) && cur.has(id)) out.unshift(cur.get(id)!);
  }
  return out;
}

/** A device's presence: each device sends its own `device:<id>` record about once a minute while the app is open. */
export type Device = { id: string; name: string; platform: 'mac' | 'android'; seen: number };
export const HEARTBEAT = 60_000;
/** Seen within the last ~2.5 heartbeats: open and syncing right now. */
export const online = (d: Device, now = Date.now()) => now - d.seen < HEARTBEAT * 2.5;

type Opts = {
  url: string;
  keys: Keys;
  state: SyncState;
  saveState(s: SyncState): void;
  /** Records from the other device that are newer than what is here. */
  apply(recs: Rec[]): void | Promise<void>;
  onStatus?(s: { ok: boolean; error?: string }): void;
  fetch?: typeof fetch;
};

export class SyncClient {
  private stopped = true;
  private pushing: Promise<void> = Promise.resolve();
  private poll?: AbortController;
  private o: Opts;
  constructor(o: Opts) { this.o = o; }

  private async call(method: string, path: string, body?: unknown, signal?: AbortSignal) {
    const res = await (this.o.fetch ?? fetch)(this.o.url + path, {
      method, signal,
      headers: { authorization: `Bearer ${this.o.keys.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const html = /text\/html/.test(res.headers.get('content-type') ?? '');
    const j = html ? {} : await res.json().catch(() => ({}));
    // A web page instead of an answer: something in front of the server (e.g. Cloudflare's bot check) stopped the request.
    if (html && (res.status === 403 || res.status === 503 || res.headers.get('cf-mitigated'))) throw new Error('Cloudflare is blocking sync (a browser check such as Bot Fight Mode). Turn it off for the sync address.');
    if (!res.ok) throw new Error(j?.error || `Sync server: HTTP ${res.status}`);
    return j;
  }

  /** Checks the server and the token; the first device to pair takes the server. */
  pair() { return this.call('POST', '/v1/pair'); }

  /**
   * Sends the records that changed since the last time (by time, then by content), and deletes the ones that are gone.
   * `all` is everything this device syncs now; `prefixes` say which names it covers (a name with one of them that is
   * not in `all` or `keep` was deleted here).
   */
  push(all: Rec[], prefixes: string[], keep: string[] = []) {
    this.pushing = this.pushing.then(() => this.doPush(all, prefixes, keep)).catch((e) => this.o.onStatus?.({ ok: false, error: String(e?.message ?? e) }));
    return this.pushing;
  }

  private async doPush(all: Rec[], prefixes: string[], keep: string[]) {
    const known = this.o.state.known;
    const send: Rec[] = [];
    const now = new Set<string>(keep); // `keep`: names still here but not sent now (a chat being answered)
    for (const r of all) {
      now.add(r.k);
      const kn = known[r.k];
      if (kn && kn.t === r.t && r.t !== 0) continue; // same time, same record (chats, projects)
      const h = await hashOf(r.v);
      if (kn && kn.h === h) continue;
      if (kn && kn.t > r.t && r.t !== 0) continue; // older than what came from the other device: it gets replaced there
      send.push({ ...r, t: r.t || Date.now() });
    }
    for (const k of Object.keys(known)) {
      if (!now.has(k) && known[k].h !== 'deleted' && prefixes.some((p) => k.startsWith(p))) send.push({ k, v: null, t: Date.now() });
    }
    if (!send.length) return;
    for (let i = 0; i < send.length; i += 50) {
      const part = send.slice(i, i + 50);
      // A deletion is sent as a record with v = null, so it carries its time and the other device can compare.
      const items = await Promise.all(part.map(async (r) => ({ id: await itemId(this.o.keys, r.k), data: await seal(this.o.keys, r) })));
      await this.call('PUT', '/v1/items', { items });
      for (const r of part) known[r.k] = { h: r.v === null ? 'deleted' : await hashOf(r.v), t: r.t };
      this.o.saveState(this.o.state);
    }
    this.o.onStatus?.({ ok: true });
  }

  /** Fetches what changed since the last time (waiting up to `wait` seconds) and applies the newer records. */
  async pull(wait = 0, signal?: AbortSignal) {
    const j = await this.call('GET', `/v1/items?since=${this.o.state.seq}&wait=${wait}`, undefined, signal);
    const known = this.o.state.known;
    const take: Rec[] = [];
    for (const it of j.items ?? []) {
      if (it.deleted || !it.data) continue;
      let r: Rec;
      try { r = await open(this.o.keys, it.data); } catch { continue; } // not ours or damaged: skipped
      const h = r.v === null ? 'deleted' : await hashOf(r.v);
      const kn = known[r.k];
      if (kn && (kn.h === h || kn.t > r.t)) continue;
      known[r.k] = { h, t: r.t };
      take.push(r);
    }
    if (take.length) await this.o.apply(take);
    this.o.state.seq = Math.max(this.o.state.seq, Number(j.seq) || 0);
    this.o.saveState(this.o.state);
    this.o.onStatus?.({ ok: true });
    return take.length;
  }

  /** Keeps pulling, waiting on the server between changes; retries after errors, slower each time (up to a minute). */
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    (async () => {
      let delay = 1000;
      while (!this.stopped) {
        this.poll = new AbortController();
        try {
          await this.pull(25, this.poll.signal);
          delay = 1000;
        } catch (e: any) {
          if (this.stopped) break;
          this.o.onStatus?.({ ok: false, error: String(e?.message ?? e) });
          await new Promise((r) => setTimeout(r, delay));
          delay = Math.min(60_000, delay * 2);
        }
      }
    })();
  }

  stop() { this.stopped = true; this.poll?.abort(); }
}
