import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { screen, systemPreferences } from 'electron';
import { store } from './setup';
import { fail, ok, type Ctx, type Label, type ToolDef, type ToolResult } from './types';
import {
  MAX_W, appScript, clickScript, describe, keyScript, listAppsScript, parseArgs, parseSize,
  requestScreenScript, scrollScript, findAppScript, systemTypeScript, windowScript, runningScript, toPoints, typeScript, type AppInfo, type Target,
} from './mac-lib';

const execP = promisify(execFile);
const exec = async (file: string, args: string[], ctx: Ctx) =>
  (await execP(file, args, { timeout: 10_000, signal: ctx.signal, maxBuffer: 4 << 20 })).stdout.trim();
const jxa = (src: string, ctx: Ctx) => exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', src], ctx);

/* Per chat, in memory: what the person allowed "for this chat", and the latest screenshot's size and scale. */
const allowed = new Map<string, Set<string>>();
type Shot = { w: number; h: number; scale: number; ox: number; oy: number; app?: AppInfo };
const shots = new Map<string, Shot>();
type Win = { id: number; x: number; y: number; w: number; h: number };
/* Per chat: the app the last action went to, so typing and keys go there and not into Clickwhisper's own message box. */
const lastApp = new Map<string, AppInfo>();

const target = async (ctx: Ctx, p?: { x: number; y: number }): Promise<Target> => JSON.parse(await jxa(appScript(p, process.pid), ctx));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Brings the app forward before acting, like the Claude app does: its windows then lie over Clickwhisper's,
 * and its first click is not spent on making it active (that is how digits went missing in Calculator).
 */
async function bringForward(app: AppInfo, ctx: Ctx) {
  // Always, even if it looked frontmost: the person's click on Allow brings Clickwhisper forward in between.
  if (!app.bundle) return;
  await exec('/usr/bin/open', ['-b', app.bundle], ctx);
  await sleep(300);
}

async function allow(ctx: Ctx, key: string, title: Label, text: string): Promise<boolean> {
  const set = allowed.get(ctx.chatId);
  if (set?.has(key)) return true;
  // Like the Claude app: one answer per app for the whole chat, not one per click.
  const a = await ctx.ask({ title, text });
  if (a === 'deny') return false;
  allowed.set(ctx.chatId, (set ?? new Set()).add(key));
  return true;
}

// Electron checks the app itself, which is what macOS lists in Settings (osascript runs on its behalf).
async function missing(kind: 'screen' | 'input', ctx: Ctx): Promise<string> {
  if (kind === 'screen') {
    if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return '';
    await jxa(requestScreenScript, ctx).catch(() => {});
    return 'Clickwhisper may not record the screen yet. Ask the person to turn on Clickwhisper in System Settings → Privacy & Security → '
      + 'Screen & System Audio Recording, then quit and reopen Clickwhisper, and try again.';
  }
  if (systemPreferences.isTrustedAccessibilityClient(false)) return '';
  systemPreferences.isTrustedAccessibilityClient(true); // shows macOS's own prompt
  return 'Clickwhisper may not control the mouse and keyboard yet. Ask the person to turn on Clickwhisper in System Settings → Privacy & Security → '
    + 'Accessibility, then quit and reopen Clickwhisper, and try again.';
}

/** The whole main display, or (win) only one app's window, even when other windows lie over it. */
async function screenshot(ctx: Ctx, win?: Win, app?: AppInfo): Promise<ToolResult> {
  const base = path.join(os.tmpdir(), `clickwhisper-${randomUUID()}`);
  const raw = `${base}.jpg`, small = `${base}-small.jpg`;
  const sizeOf = async (f: string) => parseSize(await exec('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', f], ctx));
  try {
    await exec('/usr/sbin/screencapture', win ? ['-x', '-o', '-l', String(win.id), '-t', 'jpg', raw] : ['-x', '-m', '-t', 'jpg', raw], ctx);
    let file = raw, size = await sizeOf(raw);
    if (size.w > MAX_W) {
      await exec('/usr/bin/sips', ['--resampleWidth', String(MAX_W), '-s', 'formatOptions', '70', raw, '--out', small], ctx);
      file = small;
      size = await sizeOf(small);
    }
    const scale = (win ? win.w : screen.getPrimaryDisplay().size.width) / size.w;
    shots.set(ctx.chatId, { ...size, scale, ox: win?.x ?? 0, oy: win?.y ?? 0, app: win ? app : undefined });
    const what = win ? `${app!.name}'s window (only it, even if other windows cover it)` : 'the main display';
    return {
      ok: true,
      text: `Screenshot of ${what}, ${size.w}x${size.h} pixels (1 pixel = ${scale.toFixed(2)} screen points). Give x and y in this picture's pixels.`,
      image: { mime: 'image/jpeg', data: (await fs.readFile(file)).toString('base64') },
    };
  } finally {
    await Promise.all([raw, small].map((f) => fs.rm(f, { force: true })));
  }
}

async function run(args: any, ctx: Ctx): Promise<ToolResult> {
  const act = parseArgs(args);
  if (typeof act === 'string') return fail(act);

  if (act.action === 'list_apps') {
    ctx.step(describe(act));
    return ok(`Open apps: ${(JSON.parse(await jxa(listAppsScript, ctx)) as string[]).join(', ')}`);
  }
  if (act.action === 'screenshot') {
    // Like the Claude app: the person is asked first; macOS's own permission is checked after.
    if (!await allow(ctx, 'screen', { t: 'Allow Clickwhisper to see your screen?' }, 'Take screenshots of the main display to see what is on it.')) {
      return fail('The person did not allow seeing the screen. Do not try again unless they ask.');
    }
    const no = await missing('screen', ctx);
    if (no) return fail(no);
    ctx.step(describe(act));
    // Like the Claude app: once an app is in use, look at its window only, where it is, without bringing it forward.
    const used = lastApp.get(ctx.chatId);
    const win: Win | null = used && !act.screen ? JSON.parse(await jxa(windowScript(used.pid), ctx)) : null;
    return win ? screenshot(ctx, win, used) : screenshot(ctx);
  }

  let point: { x: number; y: number } | undefined;
  if (act.action === 'click' || act.action === 'scroll') {
    const shot = shots.get(ctx.chatId);
    if (!shot) return fail('Take a screenshot first: x and y are pixels in the latest screenshot.');
    const p = toPoints(act.x, act.y, shot);
    if (!p) return fail(`x and y must be inside the latest screenshot (${shot.w}x${shot.h} pixels).`);
    point = { x: p.x + shot.ox, y: p.y + shot.oy };
  }
  // Clicks and scrolls go to the app in the window screenshot, else the app under the point (never our own window);
  // typing and keys to the app used last.
  let app: AppInfo | null = null;
  const shotApp = point ? shots.get(ctx.chatId)?.app : undefined;
  if (act.action !== 'open_app' && shotApp) app = shotApp;
  else if (act.action !== 'open_app') {
    const t = await target(ctx, point);
    app = point ? t.app : lastApp.get(ctx.chatId) ?? t.app;
    if (!app) {
      return fail(point && t.overSelf
        ? 'That point is on Clickwhisper\'s own window and no other app is under it. Open or click the app you want first.'
        : point ? 'No app window at that point.' : 'No app to type into yet: open the app (open_app) or click in it first, so the keys do not go into Clickwhisper.');
    }
  }
  // One answer per app, keyed by bundle id: "Calculator" (open_app) and "Αριθμομηχανή" (its window) are the same app.
  const found: { name: string; bundle: string } | null = act.action === 'open_app' ? JSON.parse(await jxa(findAppScript(act.name), ctx)) : app;
  if (act.action === 'open_app' && !found) return fail(`No app called "${act.name}" is installed. Use list_apps or try its exact name.`);
  const name = found!.name;
  const desc = describe(act, name);
  if (!await allow(ctx, `app:${found!.bundle || name}`, { t: 'Allow Clickwhisper to use {name}?', name }, desc)) {
    return fail(`The person did not allow using ${name}. Do not try again unless they ask.`);
  }
  if (act.action !== 'open_app') {
    const no = await missing('input', ctx);
    if (no) return fail(no);
  }
  ctx.step(desc);
  const front = args?.foreground === true;
  if (act.action === 'open_app') {
    // -g: started (or found) without coming forward, like the Claude app's background tools.
    await exec('/usr/bin/open', front ? ['-b', found!.bundle] : ['-g', '-b', found!.bundle], ctx);
    for (let i = 0; i < 10; i++) {
      const a: AppInfo | null = JSON.parse(await jxa(runningScript(found!.bundle), ctx));
      if (a) { lastApp.set(ctx.chatId, a); break; }
      await sleep(300);
    }
  } else if (front) {
    // Fallback for apps that ignore events in the background: bring it forward and act like a person at the keyboard.
    await bringForward(app!, ctx);
    lastApp.set(ctx.chatId, app!);
    if (act.action === 'click') await jxa(clickScript(point!, act.button), ctx);
    else if (act.action === 'scroll') await jxa(scrollScript(point!, act.direction, act.amount), ctx);
    else if (act.action === 'type') {
      // System Events follows the keyboard layout; if macOS does not let us use it, fall back to raw key events.
      try { await jxa(systemTypeScript(act.text), ctx); } catch { await jxa(typeScript(act.text), ctx); }
    }
    else await jxa(keyScript(act.code, act.flags), ctx);
  } else {
    // Straight to the app's process: it stays where it is, and the person's own windows, pointer and typing are untouched.
    lastApp.set(ctx.chatId, app!);
    const pid = app!.pid;
    if (act.action === 'click') await jxa(clickScript(point!, act.button, pid), ctx);
    else if (act.action === 'scroll') await jxa(scrollScript(point!, act.direction, act.amount, pid), ctx);
    else if (act.action === 'type') await jxa(typeScript(act.text, pid), ctx);
    else await jxa(keyScript(act.code, act.flags, pid), ctx);
  }
  return ok(`Done: ${desc}. Take a screenshot to see the result.`);
}

export const macTools: ToolDef[] = [{
  name: 'computer',
  description: 'See and control apps on the person\'s Mac: take a screenshot, click, type, press keys, scroll, open an app or list the open apps. '
    + 'Like the Claude app it works in the background: after open_app or a first action, a screenshot shows only that app\'s window (even behind '
    + 'other windows), and clicks, typing and keys go straight to that app without bringing it forward. x and y are pixels in the latest screenshot.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['screenshot', 'click', 'type', 'key', 'scroll', 'open_app', 'list_apps'] },
      x: { type: 'number', description: 'click/scroll: pixels from the left of the latest screenshot.' },
      y: { type: 'number', description: 'click/scroll: pixels from the top of the latest screenshot.' },
      button: { type: 'string', enum: ['left', 'right', 'double'], description: 'click: default left.' },
      text: { type: 'string', description: 'type: the text to type.' },
      combo: { type: 'string', description: 'key: e.g. "cmd+c", "cmd+shift+t", "return", "escape", "down".' },
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'], description: 'scroll: default down.' },
      amount: { type: 'integer', description: 'scroll: lines, 1-20, default 3.' },
      name: { type: 'string', description: 'open_app: the app name, e.g. "Finder" or "Notes".' },
      screen: { type: 'boolean', description: 'screenshot: true for the whole main display instead of the window of the app in use.' },
      foreground: { type: 'boolean', description: 'click/type/key/scroll/open_app: true brings the app forward first. Only when the same action did nothing in the background.' },
    },
    required: ['action'],
  },
  title: () => ({ t: 'Use the Mac' }),
  detail: (a) => { const act = parseArgs(a); return typeof act === 'string' ? String(a?.action ?? '') : describe(act); },
  note: 'You can see and control the person\'s Mac with the computer tool. Take a screenshot first, then act one small step at a time '
    + '(click, type, key, scroll, open_app) and take a new screenshot to check each result. The person approves each app before you use it. '
    + 'Prefer the keyboard when the app takes it: e.g. in Calculator type "10+332=" in one step instead of clicking each button. '
    + 'If a screenshot shows an action did nothing, do it once more with foreground: true. '
    + 'Never type passwords, make payments or change security or privacy settings: leave those to the person and tell them what to do.',
  available: () => process.platform === 'darwin' && !store.shot,
  run,
}];
