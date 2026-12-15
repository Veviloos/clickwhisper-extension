import { app, BrowserWindow, ipcMain, nativeTheme, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const shotIdx = process.argv.indexOf('--screenshot');
const shotFile = shotIdx > -1 ? path.resolve(process.argv[shotIdx + 1] ?? 'screenshot.png') : null;

app.setName('Clickwhisper');
// Screenshot runs never touch the person's real chats or settings.
if (shotFile) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'clickwhisper-shot-')));

const MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
const dataFile = () => path.join(app.getPath('userData'), 'data.json');
const keyFile = () => path.join(app.getPath('userData'), 'key.bin');

function readData(): Record<string, unknown> {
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

function readKey(): string | null {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(fs.readFileSync(keyFile()));
  } catch {
    return null;
  }
}

const DAY = 864e5;
function sampleChats() {
  const now = Date.now();
  const chat = (id: string, title: string, ago: number, messages: { role: string; text: string }[] = []) => ({
    id, title, model: 'claude-sonnet-5-5', createdAt: now - ago, updatedAt: now - ago,
    messages: messages.map((m, i) => ({ ...m, at: now - ago + i })),
  });
  return [
    chat('s1', 'Weekend trip to Lisbon', 60e3, [
      { role: 'user', text: 'Plan a relaxed two-day weekend in Lisbon for someone who likes food and walking.' },
      { role: 'assistant', text: 'Here is an easygoing plan:\n\nDay 1 — Alfama and the river\n• Morning: wander the lanes of Alfama and stop at a viewpoint for the city view.\n• Lunch: grilled sardines at a small family tasca.\n• Afternoon: walk along the waterfront to Praça do Comércio.\n• Evening: dinner in Bairro Alto, then a quiet drink.\n\nDay 2 — Belém and pastries\n• Morning: tram out to Belém and the monastery cloisters.\n• Snack: custard tarts, still warm.\n• Afternoon: the riverside gardens and a slow walk back.\n\nWant me to add a rainy-day backup or restaurant picks?' },
      { role: 'user', text: 'Yes, add a rainy-day backup please.' },
    ]),
    chat('s2', 'Rewrite my cover letter intro', 3 * 3600e3),
    chat('s3', 'Explain compound interest simply', DAY + 3600e3),
    chat('s4', 'Ideas for a garden on a balcony', 3 * DAY),
    chat('s5', 'Sourdough starter schedule', 5 * DAY),
    chat('s6', 'Summarise meeting notes', 12 * DAY),
    chat('s7', 'Birthday message for my sister', 40 * DAY),
  ];
}

ipcMain.handle('store:load', () => {
  const d = readData();
  return shotFile
    ? { chats: sampleChats(), settings: { name: 'Sam' }, hasKey: false, screenshot: true }
    : { chats: d.chats ?? [], settings: d.settings ?? {}, hasKey: !!readKey(), screenshot: false };
});
ipcMain.handle('store:saveChats', (_e, chats: unknown) => { if (Array.isArray(chats)) writeData({ chats }); });
ipcMain.handle('store:saveSettings', (_e, settings: unknown) => {
  if (settings && typeof settings === 'object') writeData({ settings });
});

ipcMain.handle('key:set', (_e, key: unknown) => {
  if (typeof key !== 'string' || !key.trim()) {
    fs.rmSync(keyFile(), { force: true });
    return false;
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this Mac.');
  fs.writeFileSync(keyFile(), safeStorage.encryptString(key.trim()));
  return true;
});

type Turn = { role: 'user' | 'assistant'; content: string };
ipcMain.handle('chat:reply', async (_e, req: { model?: unknown; messages?: unknown }) => {
  const messages = Array.isArray(req?.messages) ? (req.messages as Turn[]) : [];
  if (!MODELS.has(String(req?.model)) || !messages.length
    || !messages.every((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')) {
    return { error: 'That message could not be sent.' };
  }
  const key = readKey();
  if (!key) {
    await new Promise((r) => setTimeout(r, 700));
    const last = messages[messages.length - 1].content.slice(0, 200);
    return {
      demo: true,
      text: `This is a sample reply, so you can try the app without an account.\n\nYou wrote: “${last}”\n\nAdd your API key in Settings → Models to get real answers.`,
    };
  }
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: req.model, max_tokens: 4096, messages }),
    });
    const body = await res.json();
    if (!res.ok) return { error: body?.error?.message ?? `Request failed (${res.status}).` };
    return { text: (body.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('') };
  } catch (e) {
    return { error: `Could not reach the service: ${(e as Error).message}` };
  }
});

function createWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  const win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 720, minHeight: 500,
    show: false,
    title: 'Clickwhisper',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    backgroundColor: dark ? '#111214' : '#EDEAE3',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) shell.openExternal(url);
    return { action: 'deny' };
  });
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

app.whenReady().then(createWindow);
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || shotFile) app.quit(); });
