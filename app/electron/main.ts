import { app, BrowserWindow, ipcMain, nativeTheme, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  chatRequest, deltaOf, errorText, isProvider, modelsRequest, parseModels, PROVIDERS, splitModel, sseData,
  type Conn, type Model, type ProviderId, type Turn,
} from './providers';

const shotIdx = process.argv.indexOf('--screenshot');
const shotFile = shotIdx > -1 ? path.resolve(process.argv[shotIdx + 1] ?? 'screenshot.png') : null;

app.setName('Clickwhisper');
// Screenshot runs never touch the person's real chats, settings or keys.
if (shotFile) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'clickwhisper-shot-')));

const file = (name: string) => path.join(app.getPath('userData'), name);
const dataFile = () => file('data.json');

function readData(): Record<string, any> {
  if (!fs.existsSync(dataFile())) return {};
  try {
    return JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
  } catch {
    // Keep a broken file aside instead of overwriting it on the next save.
    fs.renameSync(dataFile(), dataFile().replace(/\.json$/, `.broken-${Date.now()}.json`));
    return {};
  }
}

function writeData(patch: Record<string, unknown>) {
  if (shotFile) return;
  const tmp = dataFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ ...readData(), ...patch }));
  fs.renameSync(tmp, dataFile());
}

/* API keys: one encrypted JSON map per provider, kept in safeStorage (the macOS keychain). */
function readKeys(): Partial<Record<ProviderId, string>> {
  try {
    if (!safeStorage.isEncryptionAvailable()) return {};
    if (fs.existsSync(file('keys.bin'))) return JSON.parse(safeStorage.decryptString(fs.readFileSync(file('keys.bin'))));
    // Version 0.1 kept a single Anthropic key.
    if (fs.existsSync(file('key.bin'))) return { anthropic: safeStorage.decryptString(fs.readFileSync(file('key.bin'))) };
  } catch { /* unreadable keys behave as "not set up" */ }
  return {};
}
function writeKeys(keys: Partial<Record<ProviderId, string>>) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this Mac.');
  fs.writeFileSync(file('keys.bin'), safeStorage.encryptString(JSON.stringify(keys)));
  fs.rmSync(file('key.bin'), { force: true });
}

const urls = (): Partial<Record<ProviderId, string>> => readData().providerUrls ?? {};
function conn(id: ProviderId, keys = readKeys(), u = urls()): Conn | null {
  const p = PROVIDERS[id];
  const key = keys[id];
  const base = p.needsUrl ? u[id] : p.base;
  if (!base || (p.needsKey && !key)) return null;
  return { id, base, key };
}
const configured = () => {
  const keys = readKeys(), u = urls();
  return (Object.keys(PROVIDERS) as ProviderId[]).map((id) => conn(id, keys, u)).filter((c): c is Conn => !!c);
};

ipcMain.handle('providers:get', () => {
  const keys = readKeys(), u = urls();
  return (Object.keys(PROVIDERS) as ProviderId[]).map((id) => ({
    id, ...PROVIDERS[id], url: u[id] ?? '', hasKey: !!keys[id], configured: !!conn(id, keys, u),
  }));
});

ipcMain.handle('providers:set', (_e, id: unknown, patch: { key?: unknown; url?: unknown }) => {
  if (!isProvider(id) || shotFile) return;
  if ('url' in patch) {
    const u = { ...urls() };
    if (typeof patch.url === 'string' && patch.url.trim()) {
      const parsed = new URL(patch.url.trim());
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('The address must start with http:// or https://');
      u[id] = parsed.href.replace(/\/+$/, '');
    } else delete u[id];
    writeData({ providerUrls: u });
  }
  if ('key' in patch) {
    const keys = readKeys();
    if (typeof patch.key === 'string' && patch.key.trim()) keys[id] = patch.key.trim();
    else delete keys[id];
    writeKeys(keys);
  }
});

const errMsg = (e: unknown) => {
  const err = e as Error & { cause?: { code?: string } };
  return err.cause?.code ? `${err.message} (${err.cause.code})` : err.message;
};

ipcMain.handle('models:list', async () => {
  const models: Model[] = [];
  const errors: Record<string, string> = {};
  const conns = configured();
  const lists = await Promise.all(conns.map(async (c) => {
    try {
      const { url, init } = modelsRequest(c);
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
      const text = await res.text();
      const body = text ? JSON.parse(text) : {};
      if (!res.ok) throw new Error(errorText(body));
      return parseModels(c.id, body);
    } catch (e) {
      errors[c.id] = errMsg(e);
      return [];
    }
  }));
  lists.forEach((l) => models.push(...l));
  return { models, errors };
});

/* Streaming chat: replies arrive as 'chat:event' messages; 'chat:stop' cancels. */
const streams = new Map<string, AbortController>();
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const validTurn = (t: any): t is Turn =>
  (t?.role === 'user' || t?.role === 'assistant') && typeof t.content === 'string'
  && (t.attachments === undefined || (Array.isArray(t.attachments) && t.attachments.every((a: any) =>
    typeof a?.name === 'string' && typeof a.data === 'string'
    && (a.kind === 'text' || (a.kind === 'image' && IMAGE_TYPES.has(a.mime))))));

function sampleReply(last: Turn) {
  const files = last.attachments?.length ? `\n- You attached **${last.attachments.map((a) => a.name).join(', ')}**.` : '';
  return `This is a **sample reply**, so you can try Clickwhisper without an account.\n\n- You wrote: “${last.content.slice(0, 200)}”${files}\n- To get real answers, open **Settings → Providers** and add a key.`;
}

ipcMain.handle('chat:start', async (e, reqId: unknown, req: { model?: unknown; system?: unknown; turns?: unknown }) => {
  if (typeof reqId !== 'string' || streams.has(reqId)) return;
  const send = (ev: object) => { if (!e.sender.isDestroyed()) e.sender.send('chat:event', reqId, ev); };
  const turns = Array.isArray(req?.turns) ? req.turns : [];
  if (typeof req?.model !== 'string' || typeof req.system !== 'string' || !turns.length || !turns.every(validTurn)) {
    return send({ done: true, error: 'That message could not be sent.' });
  }
  const ac = new AbortController();
  streams.set(reqId, ac);
  const [provider, model] = splitModel(req.model);
  try {
    if (provider === 'demo') {
      for (const word of sampleReply(turns[turns.length - 1]).split(/(?<=\s)/)) {
        if (ac.signal.aborted) throw new Error('stopped');
        send({ text: word });
        await new Promise((r) => setTimeout(r, 35));
      }
    } else {
      const c = isProvider(provider) ? conn(provider) : null;
      if (!c) throw new Error(`${PROVIDERS[provider as ProviderId]?.name ?? 'This provider'} isn’t set up. Open Settings → Providers.`);
      const { url, init } = chatRequest(c, model, req.system, turns);
      const res = await fetch(url, { ...init, signal: ac.signal });
      if (!res.ok) {
        const text = await res.text();
        let msg = `Request failed (${res.status}).`;
        try { msg = errorText(JSON.parse(text)); } catch { /* not JSON */ }
        throw new Error(msg);
      }
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      read: for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const { events, rest } = sseData(buf + dec.decode(value, { stream: true }));
        buf = rest;
        for (const data of events) {
          const ev = deltaOf(c.id, data);
          if (ev.error) throw new Error(ev.error);
          if (ev.text) send({ text: ev.text });
          if (ev.done) break read;
        }
      }
    }
    send({ done: true });
  } catch (err) {
    send(ac.signal.aborted ? { done: true, stopped: true } : { done: true, error: errMsg(err) });
  } finally {
    streams.delete(reqId);
  }
});
ipcMain.handle('chat:stop', (_e, reqId: unknown) => { streams.get(String(reqId))?.abort(); });

/* Local data */
const DAY = 864e5;
function sample() {
  const now = Date.now();
  const chat = (id: string, title: string, ago: number, messages: object[] = [], projectId?: string) => ({
    id, title, model: 'demo:sample', createdAt: now - ago, updatedAt: now - ago, projectId,
    messages: messages.map((m, i) => ({ ...m, at: now - ago + i })),
  });
  const plan = 'Here’s an easygoing plan built around **food and walking**:\n\n'
    + '1. **Day 1 — Alfama and the river.** Wander the lanes, lunch on grilled sardines, sunset at a viewpoint.\n'
    + '2. **Day 2 — Belém and pastries.** Tram out, visit the cloisters, custard tarts while they’re warm.\n\n'
    + '| Time | Day 1 | Day 2 |\n|---|---|---|\n| Morning | Alfama lanes | Belém cloisters |\n| Lunch | Family tasca | Market hall |\n| Evening | Bairro Alto | Riverside walk |\n\n'
    + 'A packing checklist you can paste into notes:\n\n```markdown\n- Comfortable shoes\n- Light rain jacket\n- Reusable water bottle\n```';
  return {
    projects: [{ id: 'p1', name: 'Travel plans', instructions: 'Keep suggestions relaxed and budget-friendly.', files: [{ name: 'preferences.txt', text: 'Vegetarian-friendly. Prefers walking to taxis.' }], createdAt: now - 9 * DAY, updatedAt: now - 60e3 }],
    chats: [
      chat('s1', 'Weekend trip to Lisbon', 60e3, [
        { role: 'user', text: 'Plan a relaxed two-day weekend in Lisbon for someone who likes food and walking.', attachments: [{ name: 'dates.txt', kind: 'text', mime: 'text/plain', data: 'Fri 12 – Sun 14' }] },
        { role: 'assistant', text: plan },
      ], 'p1'),
      chat('s2', 'Rewrite my cover letter intro', 3 * 3600e3),
      chat('s3', 'Explain compound interest simply', DAY + 3600e3),
      chat('s4', 'Ideas for a garden on a balcony', 3 * DAY),
      chat('s5', 'Sourdough starter schedule', 5 * DAY),
      chat('s6', 'Summarise meeting notes', 12 * DAY),
      chat('s7', 'Birthday message for my sister', 40 * DAY),
    ],
  };
}

ipcMain.handle('store:load', () => {
  if (shotFile) return { ...sample(), settings: { name: 'Sam' }, screenshot: true };
  const d = readData();
  return { chats: d.chats ?? [], projects: d.projects ?? [], settings: d.settings ?? {}, screenshot: false };
});
ipcMain.handle('store:save', (_e, key: unknown, value: unknown) => {
  if ((key === 'chats' || key === 'projects') && Array.isArray(value)) writeData({ [key]: value });
  if (key === 'settings' && value && typeof value === 'object') writeData({ settings: value });
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 760, minHeight: 520,
    show: false,
    title: 'Clickwhisper',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#EDEAE3',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // A dropped file or clicked link must never replace the app's page.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '../dist/index.html'));

  if (shotFile) {
    win.showInactive();
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const img = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(shotFile), { recursive: true });
      fs.writeFileSync(shotFile, img.toPNG());
      app.exit(0);
    }, 2000));
  } else {
    win.once('ready-to-show', () => win.show());
  }
}

app.whenReady().then(() => {
  const icon = path.join(__dirname, '../build/icon.png');
  if (process.platform === 'darwin' && !app.isPackaged && !shotFile && fs.existsSync(icon)) app.dock?.setIcon(icon);
  createWindow();
});
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || shotFile) app.quit(); });
