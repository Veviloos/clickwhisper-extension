/*
 * Clickwhisper for Android: the same window as on the Mac, with this file in place of the Mac's main process.
 * Kept on the phone (IndexedDB, the app's private storage): chats, projects, settings, memory; API keys and the sync key
 * encrypted with a key that cannot be read out of the WebView (a non-extractable WebCrypto key).
 * The model is asked straight from the phone (providers.ts, the same requests as on the Mac). Tools here: memory,
 * artifacts and Anthropic's web search. Chrome, the Mac and Code need the Mac (later, through sync).
 */
import { CapacitorHttp } from '@capacitor/core';
import {
  addCallParts, chatRequest, deltaOf, errorText, RESEARCH_NOTE, RESEARCH_SEARCHES, isProvider, modelsRequest, parseModels, PROVIDERS, splitModel, sseData, toolTurn,
  type Conn, type Model, type ProviderId, type ToolCall, type ToolOut, type Turn,
} from '../../electron/providers';
import {
  checkUrl, deriveKeys, fromB64u, HEARTBEAT, mergeLists, online, pairingText, parsePairing, SyncClient, toB64u, type Device, type Rec, type SyncState,
} from '../../electron/sync-core';
import pkg from '../../package.json';

/* ---------- storage ---------- */
const db = new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('clickwhisper', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
async function get<T>(k: string): Promise<T | undefined> {
  const d = await db;
  return new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
async function put(k: string, v: unknown) {
  const d = await db;
  return new Promise<void>((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
async function del(k: string) {
  const d = await db;
  return new Promise<void>((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

type Data = { chats?: any[]; projects?: any[]; settings?: any; memory?: { on: boolean; items: { id: string; text: string; at: number }[] }; providerUrls?: Record<string, string> };
let cache: Data | null = null;
const readData = async (): Promise<Data> => (cache ??= (await get<Data>('data')) ?? {});
let writing = Promise.resolve();
async function writeData(patch: Partial<Data>) {
  cache = { ...(await readData()), ...patch };
  const snap = cache;
  writing = writing.then(() => put('data', snap));
  await writing;
  syncChanged();
}

/* Secrets: AES-GCM with a key the WebView keeps but never hands out. */
async function boxKey(): Promise<CryptoKey> {
  let k = await get<CryptoKey>('boxKey');
  if (!k) {
    k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await put('boxKey', k);
  }
  return k;
}
async function seal(name: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await boxKey(), new TextEncoder().encode(text)));
  await put(name, { iv, ct });
}
async function unseal(name: string): Promise<string | null> {
  const b = await get<{ iv: Uint8Array<ArrayBuffer>; ct: Uint8Array<ArrayBuffer> }>(name);
  if (!b) return null;
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.iv }, await boxKey(), b.ct));
}
const readKeys = async (): Promise<Partial<Record<ProviderId, string>>> => JSON.parse((await unseal('keys')) ?? '{}');
async function writeKeys(keys: Record<string, string>) { await seal('keys', JSON.stringify(keys)); syncChanged(); }

/* ---------- events to the window ---------- */
const chatListeners = new Set<(reqId: string, ev: any) => void>();
const syncListeners = new Set<(ch: 'sync:changed' | 'sync:status', p: any) => void>();
const emitSync = (ch: 'sync:changed' | 'sync:status', p: unknown) => { for (const f of syncListeners) f(ch, p); };

/* ---------- providers ---------- */
async function conn(id: ProviderId, keys?: Partial<Record<ProviderId, string>>, urls?: Record<string, string>): Promise<Conn | null> {
  keys ??= await readKeys();
  urls ??= (await readData()).providerUrls ?? {};
  const p = PROVIDERS[id];
  const key = keys[id];
  const base = p.needsUrl ? urls[id] : p.base;
  if (!base || (p.needsKey && !key)) return null;
  return { id, base, key };
}
/** Anthropic answers a browser only with this header (the key is the person's own, on their own phone). */
const browserInit = (c: Conn, init: RequestInit): RequestInit => c.id !== 'anthropic' ? init
  : { ...init, headers: { ...(init.headers as Record<string, string>), 'anthropic-dangerous-direct-browser-access': 'true' } };

/* ---------- memory and artifacts (the same tools as on the Mac) ---------- */
type Tool = { name: string; description: string; schema: object; note?: string; quiet?: boolean; /** Runs on this Mac (macCall). */ mac?: Device;
  title(a: any): { t: string; name?: string }; detail?(a: any): string;
  run(a: any, send: (ev: object) => void, step: (s: string) => void): Promise<{ ok: boolean; text: string }> };
const readMemory = async () => { const m = (await readData()).memory; return { on: m?.on !== false, items: Array.isArray(m?.items) ? m!.items : [] }; };
async function memoryPrompt() {
  const m = await readMemory();
  if (!m.on || !m.items.length) return '';
  return 'What you remember about the person from earlier chats (use it only where it changes the answer; never list it unasked):\n'
    + m.items.map((i) => `- [${i.id}] ${i.text}`).join('\n');
}
const ARTIFACT_TYPES = ['html', 'markdown', 'svg', 'code', 'mermaid'];
const TOOLS: Tool[] = [{
  name: 'memory',
  description: 'Save or forget a lasting fact about the person (name, preferences, ongoing projects, how they want answers). '
    + 'Save only what they told you and that will still matter in later chats; forget when they ask or a fact is wrong.',
  schema: { type: 'object', properties: { action: { type: 'string', enum: ['save', 'forget'] }, text: { type: 'string', description: 'save: the fact, one short sentence in the person\'s language.' }, id: { type: 'string', description: 'forget: the id shown in [brackets].' } }, required: ['action'] },
  title: (a) => ({ t: a?.action === 'forget' ? 'Forgot' : 'Saved to memory' }),
  detail: (a) => String(a?.text ?? ''),
  note: 'You have a memory across chats (the memory tool). Save a fact when the person asks you to remember something, '
    + 'or shares something lasting about themselves; do not save passwords, card numbers or health details unless they ask. Do not mention memory unless asked.',
  run: async (a, _send, step) => {
    const m = await readMemory();
    if (a?.action === 'forget') {
      const item = m.items.find((i) => i.id === String(a.id ?? ''));
      if (!item) return { ok: false, text: 'No memory with that id.' };
      await writeData({ memory: { ...m, items: m.items.filter((i) => i !== item) } });
      step(item.text);
      return { ok: true, text: 'Forgotten.' };
    }
    const text = String(a?.text ?? '').trim().slice(0, 500);
    if (!text) return { ok: false, text: 'Nothing to save.' };
    if (m.items.some((i) => i.text === text)) return { ok: true, text: 'Already saved.' };
    const id = Math.random().toString(36).slice(2, 8);
    await writeData({ memory: { ...m, items: [...m.items, { id, text, at: Date.now() }].slice(-200) } });
    return { ok: true, text: `Saved as ${id}.` };
  },
}, {
  name: 'artifact',
  description: 'Show the person a standalone piece of work in a panel beside the chat: a web page or small app (html, one self-contained file, '
    + 'no external scripts), a document (markdown), a picture (svg), a diagram (mermaid) or a code file (code). '
    + 'To change one you made, send the same id with the whole new content.',
  schema: { type: 'object', properties: { id: { type: 'string', description: 'Short id, e.g. "budget-page". Same id = new version.' }, title: { type: 'string' }, type: { type: 'string', enum: ARTIFACT_TYPES }, language: { type: 'string', description: 'code: the language, e.g. "python".' }, content: { type: 'string' } }, required: ['id', 'title', 'type', 'content'] },
  title: (a) => ({ t: 'Artifact', name: String(a?.title ?? '') }),
  note: 'Use the artifact tool for substantial things the person will keep, edit or reuse (a page, a document over ~20 lines, a diagram, '
    + 'a code file). Short answers and small snippets stay in the chat. After making one, say in one sentence what it is.',
  quiet: true,
  run: async (a, send) => {
    const type = ARTIFACT_TYPES.find((t) => t === a?.type);
    const content = typeof a?.content === 'string' ? a.content : '';
    const id = String(a?.id ?? '').replace(/[^\w-]/g, '').slice(0, 60);
    if (!type || !content || !id) return { ok: false, text: 'An artifact needs id, title, type (html, markdown, svg, code or mermaid) and content.' };
    if (content.length > 400_000) return { ok: false, text: 'That artifact is too large (over 400 KB).' };
    send({ artifact: { id, title: String(a.title ?? id).slice(0, 120), type, language: String(a.language ?? '').slice(0, 30), content } });
    return { ok: true, text: `Shown to the person as "${id}".` };
  },
}];

/** An artifact page for the sandboxed frame: no requests to other servers, scripts only inline or from two CDNs. */
function artifactPage(type: string, content: string) {
  const csp = "default-src 'none'; script-src 'unsafe-inline' " + location.origin + ' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; '
    + "style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; img-src data: blob: https:; font-src data: https:; media-src data: blob:";
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
  if (type === 'html') return meta + content;
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const body = type === 'svg' ? content : `<pre class="mermaid">${esc(content)}</pre>`
    + `<script src="${location.origin}/vendor/mermaid.min.js"></script><script>mermaid.initialize({ startOnLoad: true, theme: "neutral" })</script>`;
  return `<!doctype html><meta charset="utf-8">${meta}<style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;height:auto}</style>${body}`;
}

/* ---------- chat ---------- */
const SEARCH_NOTE = '\n\nFor facts that may have changed (weather, news, prices, opening hours), use web_search first.';
const MAX_ROUNDS = 30;
const streams = new Map<string, AbortController>();

/** Where Chrome and the Mac are: on the person's Mac while it is connected (macTools), else nowhere for this chat. */
const PHONE_NOTE = 'This chat runs on the person\'s phone. Right now no Mac is connected, so you cannot open apps, browse in Chrome or use a computer. '
  + 'If they ask for that, say in one sentence that it works while Clickwhisper is open on their Mac and connected (the laptop button at the top shows the devices).';
const macNote = (name: string) => `This chat runs on the person's phone. Chrome and the computer tools work on their Mac "${name}", which is connected now: use them as usual.`;

/* ---------- Chrome and the Mac from the phone: the tools run on the connected Mac (electron/sync.ts: call:, callev:) ---------- */
type MacTool = { name: string; description: string; schema: object; note?: string };
/** The newest connected Mac that offers tools. */
function liveMac(): (Device & { tools: MacTool[] }) | null {
  if (!client || !syncStatus.ok) return null;
  const macs = [...devices.values()].filter((d: any) => d.platform === 'mac' && online(d) && Array.isArray(d.tools)).sort((a, b) => b.seen - a.seen);
  return (macs[0] as any) ?? null;
}
const callWaiters = new Map<string, (v: any) => void>();
/** Asks the Mac to run one tool call; its block, steps and permission cards show here as they happen (the Allow goes back as answer:). */
function macCall(mac: Device, name: string, args: unknown, id: string, send: (ev: object) => void, signal: AbortSignal, o: { mode?: string; request?: string }): Promise<ToolOut> {
  return new Promise((resolve) => {
    let seen = 0, over = false;
    const finish = (out: ToolOut) => {
      if (over) return;
      over = true; callWaiters.delete(id); clearInterval(watch); signal.removeEventListener('abort', onAbort); resolve(out);
    };
    callWaiters.set(id, (v) => {
      const evs: any[] = Array.isArray(v?.evs) ? v.evs : [];
      for (; seen < evs.length; seen++) { const ev = evs[seen]; send(ev?.tool?.start !== undefined ? { tool: { ...ev.tool, where: mac.name } } : ev); }
      if (v?.out) finish({ text: String(v.out.text ?? ''), ...(v.out.image ? { image: v.out.image } : {}) });
    });
    const onAbort = () => { client?.push([{ k: 'stop:' + id, v: { at: Date.now() }, t: Date.now() }], []).catch(() => {}); finish({ text: 'Error: stopped.' }); };
    signal.addEventListener('abort', onAbort);
    // The Mac closing in the middle: the call ends instead of waiting for ever.
    const watch = setInterval(() => { const d = devices.get(mac.id); if (!d || !online(d)) finish({ text: `Error: ${mac.name} is not connected anymore.` }); }, 10_000);
    if (!client) return finish({ text: 'Error: sync is off.' });
    client.push([{ k: 'call:' + id, v: { name, args, mode: o.mode, request: o.request }, t: Date.now() }], []).catch((e) => finish({ text: `Error: ${e?.message ?? e}` }));
  });
}
/** The same loop as converse() in the Mac's main.ts, with the phone's tools (no folders, agents or permission cards). */
async function converse(c: Conn, model: string, baseSystem: string, turns: Turn[], effort: string | undefined, send: (ev: object) => void, signal: AbortSignal, reqId: string,
  o: { search: boolean; memory: boolean; hint?: string; research: boolean; mode?: string }) {
  const request = String([...turns].reverse().find((t) => t.role === 'user')?.content ?? '').slice(0, 4000);
  let search = c.id === 'anthropic' && (o.search || o.research), noTools = false, eff = o.research ? effort ?? 'high' : effort;
  const extra: unknown[] = [];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // An incognito chat, or memory turned off (More → Memory), neither reads nor writes memory, like the Mac.
    const memOn = o.memory && (await readMemory()).on;
    // The Mac's Chrome and computer tools while it is connected, like the Claude app; checked again each round.
    const mac = noTools ? null : liveMac();
    const viaMac: Tool[] = (mac?.tools ?? []).map((m) => ({ ...m, title: () => ({ t: m.name }), mac: mac!, run: async () => ({ ok: false, text: '' }) }));
    const offered = noTools ? [] : [...TOOLS.filter((x) => memOn || x.name !== 'memory'), ...viaMac];
    const system = [baseSystem, mac ? macNote(mac.name) : PHONE_NOTE, memOn ? await memoryPrompt() : '', ...offered.map((t) => t.note ?? ''), search ? SEARCH_NOTE : '', search && o.research ? RESEARCH_NOTE : '', o.hint ?? ''].filter(Boolean).join('\n\n');
    const { url, init } = chatRequest(c, model, system, turns, offered.map((t) => ({ name: t.name, description: t.description, schema: t.schema })), extra, search, eff, search && o.research ? RESEARCH_SEARCHES : 5);
    const res = await fetch(url, { ...browserInit(c, init), signal });
    if (!res.ok) {
      const text = await res.text();
      let msg = `Request failed (${res.status}).`;
      try { msg = errorText(JSON.parse(text)); } catch { /* not JSON */ }
      if (search && res.status === 400 && /web.?search|server.?tool/i.test(msg)) { search = false; round--; continue; }
      if (eff && res.status === 400 && /effort|output_config/i.test(msg)) { eff = undefined; round--; continue; }
      if (offered.length && res.status === 400 && /tool|function/i.test(msg)) { noTools = true; round--; continue; }
      throw new Error(msg);
    }
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '', said = '';
    const calls: (ToolCall & { index: number })[] = [];
    const searches = new Map<number, { id: string; query: string }>();
    let cites: { url: string; title: string }[] = [];
    read: for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const { events, rest } = sseData(buf + dec.decode(value, { stream: true }));
      buf = rest;
      for (const data of events) {
        const ev = deltaOf(c.id, data);
        if (ev.error) throw new Error(ev.error);
        if (ev.text) { said += ev.text; send({ text: ev.text }); }
        if (ev.search) { searches.set(ev.search.index, { id: ev.search.id, query: '' }); send({ tool: { id: `${reqId}:${ev.search.id}`, start: '', kind: 'search' } }); }
        if (ev.calls) { for (const p of ev.calls) { const s = searches.get(p.index); if (s && p.args) s.query += p.args; } addCallParts(calls, ev.calls); }
        if (ev.searched) {
          const s = [...searches.values()].find((x) => x.id === ev.searched!.id);
          let query = '';
          try { query = String(JSON.parse(s?.query || '{}').query ?? ''); } catch { /* partial */ }
          const id = `${reqId}:${ev.searched.id}`;
          if (query) send({ tool: { id, step: query } });
          send({ tool: { id, done: { ok: !ev.searched.error, text: ev.searched.error ?? '', links: ev.searched.results.slice(0, 10) } } });
        }
        if (ev.cite && !cites.some((x) => x.url === ev.cite!.url)) cites.push(ev.cite);
        if (ev.blockEnd && cites.length) { send({ cite: cites }); cites = []; }
        if (ev.done) break read;
      }
    }
    if (!calls.length) return;
    for (const call of calls) if (!call.id) call.id = `call_${round}_${call.index}`;
    const results: ToolOut[] = [];
    for (const call of calls) {
      const def = offered.find((t) => t.name === call.name);
      if (!def) { results.push({ text: `Error: there is no tool named ${call.name}.` }); continue; }
      let args: any = {};
      try { args = JSON.parse(call.args || '{}'); } catch { /* the tool says what is missing */ }
      const id = `${reqId}:${round}:${call.index}`;
      if (def.mac) { results.push(await macCall(def.mac, def.name, args, id, send, signal, { mode: o.mode, request })); continue; }
      if (!def.quiet) send({ tool: { id, title: def.title(args), start: (def.detail?.(args) ?? '').slice(0, 500) } });
      let r: { ok: boolean; text: string };
      try { r = await def.run(args, send, (s) => { if (!def.quiet) send({ tool: { id, step: s.slice(0, 300) } }); }); } catch (e: any) { r = { ok: false, text: String(e?.message ?? e) }; }
      if (!def.quiet) send({ tool: { id, done: { ok: r.ok, text: r.text.slice(0, 2000) } } });
      results.push({ text: (r.ok ? '' : 'Error: ') + r.text });
    }
    if (signal.aborted) throw new Error('stopped');
    extra.push(...toolTurn(c.id, said, calls, results));
  }
  send({ text: '\n\n(Stopped after many tool steps in one reply.)' });
}

/* ---------- sync (the same records as the Mac: electron/sync.ts) ---------- */
type SyncSaved = { url: string; deviceId?: string } & SyncState;
const LISTS = ['chats', 'projects'] as const;
type List = (typeof LISTS)[number];
const PREFIX: Record<List, string> = { chats: 'chat:', projects: 'project:' };
const SINGLES = ['settings', 'memory', 'providerUrls'] as const;
const pending: Record<List, Map<string, { t: number; deleted: boolean }>> = { chats: new Map(), projects: new Map() };
let client: SyncClient | null = null;
let saved: SyncSaved | null = null;
let syncStatus: { ok: boolean; error?: string } = { ok: true };
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let beat = 0, beatTimer: ReturnType<typeof setInterval> | undefined;
const devices = new Map<string, Device>();
/** The phone's own name (Settings → About phone, e.g. "Galaxy S26 Ultra"), else its model, else "Android phone". */
let phone = 'Android phone';
import('@capacitor/device').then(({ Device }) => Device.getInfo()).then((i) => { phone = (i.name || [i.manufacturer, i.model].filter(Boolean).join(' ') || phone).trim(); }, () => {});
const phoneName = () => phone;
const publicStatus = () => ({ on: !!saved, url: saved?.url ?? '', ...syncStatus });
const setStatus = (s: { ok: boolean; error?: string }) => { syncStatus = s; emitSync('sync:status', publicStatus()); };

/** The sync server through Android's own HTTP (no browser CORS rules), shaped like fetch() for sync-core. */
const nativeFetch = (async (url: string, init?: RequestInit) => {
  const r = await CapacitorHttp.request({
    url, method: init?.method ?? 'GET', headers: init?.headers as Record<string, string>,
    data: init?.body ? JSON.parse(String(init.body)) : undefined, readTimeout: 45_000, connectTimeout: 15_000, responseType: 'text',
  });
  const ct = Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? 'application/json';
  return new Response(typeof r.data === 'string' ? r.data : JSON.stringify(r.data), { status: r.status, headers: { 'content-type': ct } });
}) as unknown as typeof fetch;

async function records(keep: string[]): Promise<Rec[]> {
  const data = await readData();
  const out: Rec[] = [];
  for (const l of LISTS) for (const x of data[l] ?? []) {
    if (l === 'chats' && x.messages?.some((m: any) => m.streaming)) { keep.push(PREFIX[l] + x.id); continue; }
    if (x?.id) out.push({ k: PREFIX[l] + x.id, v: x, t: Number(x.updatedAt) || 0 });
  }
  for (const s of SINGLES) if (data[s] !== undefined) out.push({ k: s, v: data[s], t: 0 });
  out.push({ k: 'keys', v: await readKeys(), t: 0 });
  if (saved?.deviceId && beat) {
    const me: Device = { id: saved.deviceId, name: phoneName(), platform: 'android', seen: beat };
    devices.set(me.id, me);
    out.push({ k: 'device:' + me.id, v: me, t: beat });
  }
  return out;
}
function syncChanged() {
  if (!client) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => { const keep: string[] = []; client?.push(await records(keep), Object.values(PREFIX), keep).catch(() => {}); }, 1500);
}
async function applyRecs(recs: Rec[]) {
  const data = await readData();
  const patch: Partial<Data> = {};
  const win: Record<string, any> = {};
  for (const l of LISTS) {
    const mine = recs.filter((r) => r.k.startsWith(PREFIX[l]));
    if (!mine.length) continue;
    const list: any[] = [...(data[l] ?? [])];
    const putL: any[] = [], delL: string[] = [];
    for (const r of mine) {
      const id = r.k.slice(PREFIX[l].length);
      const i = list.findIndex((x) => x.id === id);
      if (r.v === null) { if (i >= 0) list.splice(i, 1); delL.push(id); pending[l].set(id, { t: r.t, deleted: true }); }
      else { if (i >= 0) list[i] = r.v; else list.unshift(r.v); putL.push(r.v); pending[l].set(id, { t: r.t, deleted: false }); }
    }
    patch[l] = list;
    win[l] = { put: putL, del: delL };
  }
  for (const s of SINGLES) { const r = recs.find((x) => x.k === s); if (r) { (patch as any)[s] = r.v ?? undefined; win[s] = r.v; } }
  if (Object.keys(patch).length) await writeData(patch);
  for (const r of recs) if (r.k.startsWith('device:') && r.v && typeof r.v === 'object') { devices.set(r.k.slice(7), r.v as Device); win.devices = [...devices.values()]; }
  for (const r of recs) if (r.k.startsWith('callev:') && r.v) callWaiters.get(r.k.slice(7))?.(r.v);
  const k = recs.find((x) => x.k === 'keys');
  if (k?.v && typeof k.v === 'object') { await writeKeys(k.v as Record<string, string>); win.keys = true; }
  emitSync('sync:changed', win);
}
async function beginSync(raw: Uint8Array<ArrayBuffer>) {
  client?.stop();
  client = new SyncClient({ url: saved!.url, keys: await deriveKeys(raw), state: saved!, fetch: nativeFetch,
    saveState: (s) => { put('sync', { ...s, url: saved!.url, deviceId: saved!.deviceId }); }, apply: applyRecs, onStatus: setStatus });
  client.start();
  clearInterval(beatTimer);
  const tick = () => { beat = Date.now(); syncChanged(); };
  tick();
  beatTimer = setInterval(tick, HEARTBEAT);
}
async function initSync() {
  try {
    saved = (await get<SyncSaved>('sync')) ?? null;
    if (saved) saved.deviceId ??= crypto.randomUUID();
    const raw = await unseal('syncKey');
    if (saved && raw) { await beginSync(fromB64u(raw)); syncChanged(); } else saved = null;
  } catch (e: any) { saved = null; setStatus({ ok: false, error: `Sync could not start: ${e?.message ?? e}` }); }
}
/** Pairing from the Mac's code: check the server, take everything there FIRST (so a new phone never sends its empty keys over the Mac's), then send. */
async function connect(code: string) {
  const { url, raw } = parsePairing(code);
  checkUrl(url);
  const c = new SyncClient({ url, keys: await deriveKeys(raw), state: { seq: 0, known: {} }, fetch: nativeFetch, saveState: () => {}, apply: () => {} });
  await c.pair();
  saved = { url, seq: 0, known: {}, deviceId: crypto.randomUUID() };
  await seal('syncKey', toB64u(raw));
  await put('sync', saved);
  await beginSync(raw);
  await client!.pull();
  const keep: string[] = [];
  await client!.push(await records(keep), Object.values(PREFIX), keep);
  setStatus({ ok: true });
  return publicStatus();
}

/* ---------- window.api ---------- */
const IPC: Record<string, (...a: any[]) => any> = {
  'app:version': () => pkg.version,
  'artifacts:show': (type: string, content: string) => `data:text/html;charset=utf-8,${encodeURIComponent(artifactPage(type, content))}`,
  'memory:get': () => readMemory(),
  'memory:setOn': async (on: boolean) => writeData({ memory: { ...(await readMemory()), on: on === true } }),
  'memory:delete': async (id: string) => { const m = await readMemory(); await writeData({ memory: { ...m, items: m.items.filter((i) => i.id !== id) } }); },
  'memory:clear': async () => writeData({ memory: { ...(await readMemory()), items: [] } }),
  'commands:list': () => [],
  'sync:status': () => publicStatus(),
  'sync:connect': (code: string) => connect(String(code ?? '')),
  'sync:code': async () => { const raw = await unseal('syncKey'); return saved && raw ? pairingText(saved.url, fromB64u(raw)) : null; },
  'sync:devices': () => ({ me: saved?.deviceId ?? null, list: [...devices.values()] }),
  /** Stop for a chat the Mac is answering. */
  'sync:stop': async (chatId: string) => { await client?.push([{ k: 'stop:' + chatId, v: { at: Date.now() }, t: Date.now() }], []); },
  'sync:disconnect': async () => { client?.stop(); client = null; saved = null; clearInterval(beatTimer); beat = 0; await del('sync'); setStatus({ ok: true }); },
};

window.api = {
  platform: 'android',
  load: async () => { const d = await readData(); return { chats: d.chats ?? [], projects: d.projects ?? [], settings: d.settings ?? {}, screenshot: false }; },
  save: async (key, value) => {
    if ((key === 'chats' || key === 'projects') && Array.isArray(value)) {
      const cur = (await readData())[key] ?? [];
      await writeData({ [key]: pending[key].size ? mergeLists(value as any[], cur, pending[key]) : value });
    }
    if (key === 'settings' && value && typeof value === 'object') await writeData({ settings: value });
  },
  providers: async () => {
    const keys = await readKeys(), urls = (await readData()).providerUrls ?? {};
    return Promise.all((Object.keys(PROVIDERS) as ProviderId[]).map(async (id) => ({
      id, ...PROVIDERS[id], url: urls[id] ?? '', hasKey: !!keys[id], configured: !!(await conn(id, keys, urls)),
    }))) as any;
  },
  setProvider: async (id, patch) => {
    if (!isProvider(id)) return;
    if ('url' in patch) {
      const u = { ...((await readData()).providerUrls ?? {}) };
      if (typeof patch.url === 'string' && patch.url.trim()) {
        const parsed = new URL(patch.url.trim());
        if (!/^https?:$/.test(parsed.protocol)) throw new Error('The address must start with http:// or https://');
        u[id] = parsed.href.replace(/\/+$/, '');
      } else delete u[id];
      await writeData({ providerUrls: u });
    }
    if ('key' in patch) {
      const keys = await readKeys();
      if (typeof patch.key === 'string' && patch.key.trim()) keys[id] = patch.key.trim(); else delete keys[id];
      await writeKeys(keys as Record<string, string>);
    }
  },
  models: async () => {
    const models: Model[] = [];
    const errors: Record<string, string> = {};
    const keys = await readKeys(), urls = (await readData()).providerUrls ?? {};
    const conns = (await Promise.all((Object.keys(PROVIDERS) as ProviderId[]).map((id) => conn(id, keys, urls)))).filter((c): c is Conn => !!c);
    await Promise.all(conns.map(async (c) => {
      try {
        const { url, init } = modelsRequest(c);
        const res = await fetch(url, { ...browserInit(c, init), signal: AbortSignal.timeout(10000) });
        const text = await res.text();
        const body = text ? JSON.parse(text) : {};
        if (!res.ok) throw new Error(errorText(body));
        models.push(...parseModels(c.id, body));
      } catch (e: any) { errors[c.id] = String(e?.message ?? e); }
    }));
    return { models: models as any, errors };
  },
  start: async (reqId, req) => {
    const send = (ev: object) => { for (const f of chatListeners) f(reqId, ev); };
    const ac = new AbortController();
    streams.set(reqId, ac);
    try {
      const [provider, model] = splitModel(req.model);
      const c = isProvider(provider) ? await conn(provider) : null;
      if (!c) throw new Error(`${PROVIDERS[provider as ProviderId]?.name ?? 'This provider'} isn’t set up. Open Settings → Providers.`);
      await converse(c, model, req.system, req.turns as Turn[], req.effort, send, ac.signal, reqId,
        { search: req.search !== false, research: req.research === true, memory: req.memory !== false, hint: typeof req.hint === 'string' ? req.hint.slice(0, 500) : undefined, mode: req.mode });
      send({ done: true });
    } catch (e: any) {
      send(ac.signal.aborted ? { done: true, stopped: true } : { done: true, error: String(e?.message ?? e) });
    } finally { streams.delete(reqId); }
  },
  stop: async (reqId) => { streams.get(reqId)?.abort(); },
  // A permission card of a chat the Mac runs: the answer goes to the Mac (electron/sync.ts, ONCE).
  answer: async (tok, a) => { await client?.push([{ k: 'answer:' + tok, v: { a }, t: Date.now() }], []); },
  invoke: async (channel, ...args) => {
    const f = IPC[channel];
    if (!f) throw new Error('Not available on Android.');
    return f(...args);
  },
  confirm: (message) => window.confirm(message),
  onChatEvent: (cb) => { chatListeners.add(cb); return () => { chatListeners.delete(cb); }; },
  onSync: (cb) => { syncListeners.add(cb); return () => { syncListeners.delete(cb); }; },
};

initSync();
