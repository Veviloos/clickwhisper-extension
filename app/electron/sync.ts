/*
 * The Mac side of sync (see sync-core.ts): what is synced, and how changes from the phone reach data.json and the window.
 * Synced: each chat and project (newest wins), settings, memory, provider addresses and API keys (encrypted end to end).
 */
import { BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs';
import { checkUrl, deriveKeys, fromB64u, newSyncKey, pairingText, SyncClient, toB64u, type Rec, type SyncState } from './sync-core';

type Deps = {
  file(name: string): string;
  readData(): Record<string, any>;
  writeData(patch: Record<string, unknown>): void;
  readKeys(): Record<string, string>;
  writeKeys(keys: Record<string, string>): void;
  encrypt(text: string): Buffer;
  decrypt(b: Buffer): { text: string };
  secretsAvailable(): boolean;
};

type Saved = { url: string } & SyncState;
const LISTS = ['chats', 'projects'] as const;
type List = (typeof LISTS)[number];
const PREFIX: Record<List, string> = { chats: 'chat:', projects: 'project:' };
/** Data.json keys synced as one record each. */
const SINGLES = ['settings', 'memory', 'providerUrls'] as const;

let d: Deps;
let client: SyncClient | null = null;
let saved: Saved | null = null;
let raw: Uint8Array<ArrayBuffer> | null = null;
let status: { ok: boolean; error?: string } = { ok: true };
let timer: NodeJS.Timeout | undefined;
/** Changes from the phone that the window has not saved back yet: kept when its older list arrives (see mergeList). */
const pending: Record<List, Map<string, { t: number; deleted: boolean }>> = { chats: new Map(), projects: new Map() };

const broadcast = (channel: string, payload: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send(channel, payload);
};
const setStatus = (s: { ok: boolean; error?: string }) => { status = s; broadcast('sync:status', publicStatus()); };
const publicStatus = () => ({ on: !!saved, url: saved?.url ?? '', ...status });

function writeState() {
  if (!saved) return;
  const tmp = d.file('sync.json') + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 });
  fs.renameSync(tmp, d.file('sync.json'));
}

/** Everything this Mac syncs, as records. A chat still being answered waits until the answer is done. */
function records(keep: string[] = []): Rec[] {
  const data = d.readData();
  const out: Rec[] = [];
  for (const l of LISTS) for (const x of data[l] ?? []) {
    if (l === 'chats' && x.messages?.some((m: any) => m.streaming)) { keep.push(PREFIX[l] + x.id); continue; }
    if (x?.id) out.push({ k: PREFIX[l] + x.id, v: x, t: Number(x.updatedAt) || 0 });
  }
  for (const s of SINGLES) if (data[s] !== undefined) out.push({ k: s, v: data[s], t: 0 });
  if (d.secretsAvailable()) out.push({ k: 'keys', v: d.readKeys(), t: 0 });
  return out;
}

/** After any save: the changes go to the server a moment later, together. */
export function changed() {
  if (!client) return;
  clearTimeout(timer);
  timer = setTimeout(() => { const keep: string[] = []; client?.push(records(keep), Object.values(PREFIX), keep).catch(() => {}); }, 1500);
}

/** Newer records from the phone: into data.json and the keys, then to the window. */
async function apply(recs: Rec[]) {
  const data = d.readData();
  const patch: Record<string, unknown> = {};
  const win: Record<string, any> = {};
  for (const l of LISTS) {
    const mine = recs.filter((r) => r.k.startsWith(PREFIX[l]));
    if (!mine.length) continue;
    const list: any[] = [...(data[l] ?? [])];
    const put: any[] = [], del: string[] = [];
    for (const r of mine) {
      const id = r.k.slice(PREFIX[l].length);
      const i = list.findIndex((x) => x.id === id);
      if (r.v === null) { if (i >= 0) list.splice(i, 1); del.push(id); pending[l].set(id, { t: r.t, deleted: true }); }
      else { if (i >= 0) list[i] = r.v; else list.unshift(r.v); put.push(r.v); pending[l].set(id, { t: r.t, deleted: false }); }
    }
    patch[l] = list;
    win[l] = { put, del };
  }
  for (const s of SINGLES) {
    const r = recs.find((x) => x.k === s);
    if (r) { patch[s] = r.v ?? undefined; win[s] = r.v; }
  }
  if (Object.keys(patch).length) d.writeData(patch);
  const k = recs.find((x) => x.k === 'keys');
  if (k && k.v && typeof k.v === 'object' && d.secretsAvailable()) { d.writeKeys(k.v as Record<string, string>); win.keys = true; }
  broadcast('sync:changed', win);
}

/**
 * The window saves its whole list of chats (or projects). Changes from the phone that it has not seen yet are kept:
 * a chat added there stays, one deleted there stays deleted, a newer version wins.
 */
export function mergeList(l: List, incoming: any[]): any[] {
  const p = pending[l];
  if (!p.size) return incoming;
  const cur = new Map<string, any>((d.readData()[l] ?? []).map((x: any) => [x.id, x]));
  const out: any[] = [];
  const seen = new Set<string>();
  for (const x of incoming) {
    seen.add(x.id);
    const pr = p.get(x.id);
    if (pr?.deleted && pr.t >= (Number(x.updatedAt) || 0)) continue;
    const c = cur.get(x.id);
    out.push(pr && !pr.deleted && c && (Number(c.updatedAt) || 0) > (Number(x.updatedAt) || 0) ? c : x);
    if (pr && !pr.deleted && (Number(x.updatedAt) || 0) >= pr.t) p.delete(x.id); // the window has it now
  }
  for (const [id, pr] of p) {
    if (pr.deleted) { if (!seen.has(id)) p.delete(id); continue; }
    if (!seen.has(id) && cur.has(id)) out.unshift(cur.get(id));
  }
  return out;
}

async function begin() {
  if (!saved || !raw) return;
  client = new SyncClient({
    url: saved.url, keys: await deriveKeys(raw), state: saved,
    saveState: writeState, apply, onStatus: setStatus,
  });
  client.start();
}

export async function initSync(deps: Deps) {
  d = deps;
  try {
    if (!fs.existsSync(d.file('sync.json')) || !fs.existsSync(d.file('sync.bin'))) return;
    saved = JSON.parse(fs.readFileSync(d.file('sync.json'), 'utf8'));
    raw = fromB64u(d.decrypt(fs.readFileSync(d.file('sync.bin'))).text);
    await begin();
    changed();
  } catch (e: any) {
    saved = null; raw = null;
    setStatus({ ok: false, error: `Sync could not start: ${e?.message ?? e}` });
  }
}

ipcMain.handle('sync:status', () => publicStatus());
ipcMain.handle('sync:connect', async (_e, url: unknown) => {
  if (!d.secretsAvailable()) throw new Error('Secure storage is not available on this Mac.');
  const u = checkUrl(String(url ?? ''));
  // The same key as before if this Mac was connected once: the server belongs to that key.
  const old = fs.existsSync(d.file('sync.bin')) ? fromB64u(d.decrypt(fs.readFileSync(d.file('sync.bin'))).text) : null;
  const key = old?.length === 32 ? old : newSyncKey();
  const c = new SyncClient({ url: u, keys: await deriveKeys(key), state: { seq: 0, known: {} }, saveState: () => {}, apply: () => {} });
  await c.pair(); // throws on a wrong address or a server another device already took
  client?.stop();
  saved = { url: u, seq: 0, known: {} };
  raw = key;
  fs.writeFileSync(d.file('sync.bin'), d.encrypt(toB64u(key)), { mode: 0o600 });
  writeState();
  await begin();
  await client!.pull(); // a server used before: take what is there first
  const keep: string[] = [];
  await client!.push(records(keep), Object.values(PREFIX), keep);
  setStatus({ ok: true });
  return publicStatus();
});
ipcMain.handle('sync:code', () => (saved && raw ? pairingText(saved.url, raw) : null));
/** Stops syncing. The key stays (encrypted), so connecting again reaches the same server and data. */
ipcMain.handle('sync:disconnect', () => {
  client?.stop(); client = null; saved = null;
  fs.rmSync(d.file('sync.json'), { force: true });
  setStatus({ ok: true });
});
