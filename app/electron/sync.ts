/*
 * The Mac side of sync (see sync-core.ts): what is synced, and how changes from the phone reach data.json and the window.
 * Synced: each chat and project (newest wins), settings, memory, provider addresses and API keys (encrypted end to end).
 */
import { BrowserWindow, ipcMain } from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { checkUrl, deriveKeys, fromB64u, HEARTBEAT, mergeLists, newSyncKey, pairingText, SyncClient, toB64u, type Device, type Rec, type SyncState } from './sync-core';

type Deps = {
  file(name: string): string;
  readData(): Record<string, any>;
  writeData(patch: Record<string, unknown>): void;
  readKeys(): Record<string, string>;
  writeKeys(keys: Record<string, string>): void;
  encrypt(text: string): Buffer;
  decrypt(b: Buffer): { text: string };
  secretsAvailable(): boolean;
  /** An Allow / Deny tapped on the phone, for a permission card of a chat this Mac runs. */
  answer(tok: string, a: 'once' | 'always' | 'deny'): void;
  /** Chrome and the Mac, offered to the phone's chats (with each tool's note for the system prompt). */
  remoteTools(): { name: string; description: string; schema: object; note?: string }[];
  /** Runs a tool call the phone asked for; report() is called with its events and finally its result. */
  runCall(id: string, v: any, report: (s: { evs: object[]; out?: object }, now?: boolean) => void): void;
  stopCall(id: string): void;
};

type Saved = { url: string; deviceId?: string } & SyncState;
const LISTS = ['chats', 'projects'] as const;
type List = (typeof LISTS)[number];
const PREFIX: Record<List, string> = { chats: 'chat:', projects: 'project:' };
/** Short-lived requests from the phone (answers to permission cards, Stop): done once, then deleted by the next push. */
const ONCE = ['answer:', 'stop:', 'call:'];
/** Tool calls run for the phone: their events and result, sent as callev:<id> while they run and a while after. */
const callev = new Map<string, { v: { evs: object[]; out?: object }; t: number; until?: number }>();
/** Data.json keys synced as one record each. */
const SINGLES = ['settings', 'memory', 'providerUrls'] as const;

let d: Deps;
let client: SyncClient | null = null;
let saved: Saved | null = null;
let raw: Uint8Array<ArrayBuffer> | null = null;
let status: { ok: boolean; error?: string } = { ok: true };
let timer: NodeJS.Timeout | undefined;
let beat = 0, beatTimer: NodeJS.Timeout | undefined;
/** The other devices (and this one) as last heard of. */
const devices = new Map<string, Device>();
/** The Mac's own name, like "MacBook Pro – Sam" (System Settings → General → About). */
const macName = () => { try { return execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim(); } catch { return os.hostname(); } };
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

/** Everything this Mac syncs, as records. A chat still being answered waits until the answer is done, unless the phone asked for it (remote): then it goes as it is written, so the phone sees it live. */
function records(keep: string[] = []): Rec[] {
  const data = d.readData();
  const out: Rec[] = [];
  for (const l of LISTS) for (const x of data[l] ?? []) {
    if (l === 'chats' && !x.remote && x.messages?.some((m: any) => m.streaming)) { keep.push(PREFIX[l] + x.id); continue; }
    if (x?.id) out.push({ k: PREFIX[l] + x.id, v: x, t: Number(x.updatedAt) || 0 });
  }
  for (const s of SINGLES) if (data[s] !== undefined) out.push({ k: s, v: data[s], t: 0 });
  if (d.secretsAvailable()) out.push({ k: 'keys', v: d.readKeys(), t: 0 });
  if (saved?.deviceId && beat) {
    const me: Device & { tools?: unknown[] } = { id: saved.deviceId, name: macName(), platform: 'mac', seen: beat, tools: d.remoteTools() };
    devices.set(me.id, me);
    out.push({ k: 'device:' + me.id, v: me, t: beat });
  }
  for (const [id, c] of callev) {
    if (c.until && c.until < Date.now()) callev.delete(id); // gone from the server with the next push
    else out.push({ k: 'callev:' + id, v: c.v, t: c.t });
  }
  return out;
}

/** After any save: the changes go to the server a moment later, together. */
export function changed(ms = 1500) {
  if (!client) return;
  clearTimeout(timer);
  timer = setTimeout(() => { const keep: string[] = []; client?.push(records(keep), [...Object.values(PREFIX), ...ONCE, 'callev:'], keep).catch(() => {}); }, ms);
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
  for (const r of recs) if (r.k.startsWith('device:') && r.v && typeof r.v === 'object') { devices.set(r.k.slice(7), r.v as Device); win.devices = [...devices.values()]; }
  const k = recs.find((x) => x.k === 'keys');
  if (k && k.v && typeof k.v === 'object' && d.secretsAvailable()) { d.writeKeys(k.v as Record<string, string>); win.keys = true; }
  for (const r of recs) {
    const v = r.v as any;
    if (!v) continue;
    if (r.k.startsWith('answer:') && (v.a === 'once' || v.a === 'always' || v.a === 'deny')) d.answer(r.k.slice(7), v.a);
    if (r.k.startsWith('stop:')) { (win.stop ??= []).push(r.k.slice(5)); d.stopCall(r.k.slice(5)); }
    if (r.k.startsWith('call:')) {
      const id = r.k.slice(5);
      d.runCall(id, v, (s, now) => {
        // A permission card or the result goes at once; steps a moment later, together. Kept 2 minutes after the end.
        callev.set(id, { v: { evs: [...s.evs], ...(s.out ? { out: s.out } : {}) }, t: Date.now(), ...(s.out ? { until: Date.now() + 120_000 } : {}) });
        changed(now || s.out ? 200 : 1000);
      });
    }
  }
  broadcast('sync:changed', win);
  if (recs.some((r) => ONCE.some((p) => r.k.startsWith(p)))) changed(); // deletes them on the server
}

/** The window saves its whole list of chats (or projects); changes from the phone it has not seen yet are kept (see sync-core). */
export function mergeList(l: List, incoming: any[]): any[] {
  if (!pending[l].size) return incoming;
  return mergeLists(incoming, d.readData()[l] ?? [], pending[l]);
}

async function begin() {
  if (!saved || !raw) return;
  client = new SyncClient({
    url: saved.url, keys: await deriveKeys(raw), state: saved,
    saveState: writeState, apply, onStatus: setStatus,
  });
  client.start();
  // Presence: "I'm here" about once a minute, so the phone can show the Mac as connected.
  clearInterval(beatTimer);
  const tick = () => { beat = Date.now(); changed(); };
  tick();
  beatTimer = setInterval(tick, HEARTBEAT);
}

export async function initSync(deps: Deps) {
  d = deps;
  try {
    if (!fs.existsSync(d.file('sync.json')) || !fs.existsSync(d.file('sync.bin'))) return;
    saved = JSON.parse(fs.readFileSync(d.file('sync.json'), 'utf8'));
    saved!.deviceId ??= crypto.randomUUID();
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
  saved = { url: u, seq: 0, known: {}, deviceId: crypto.randomUUID() };
  raw = key;
  fs.writeFileSync(d.file('sync.bin'), d.encrypt(toB64u(key)), { mode: 0o600 });
  writeState();
  await begin();
  await client!.pull(); // a server used before: take what is there first
  const keep: string[] = [];
  await client!.push(records(keep), [...Object.values(PREFIX), ...ONCE, 'callev:'], keep);
  setStatus({ ok: true });
  return publicStatus();
});
ipcMain.handle('sync:devices', () => ({ me: saved?.deviceId ?? null, list: [...devices.values()] }));
ipcMain.handle('sync:code', () => (saved && raw ? pairingText(saved.url, raw) : null));
/** Stops syncing. The key stays (encrypted), so connecting again reaches the same server and data. */
ipcMain.handle('sync:disconnect', () => {
  client?.stop(); client = null; saved = null; clearInterval(beatTimer); beat = 0;
  fs.rmSync(d.file('sync.json'), { force: true });
  setStatus({ ok: true });
});
