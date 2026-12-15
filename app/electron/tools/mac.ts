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
  requestScreenScript, scrollScript, findAppScript, systemTypeScript, toPoints, typeScript, type AppInfo, type Target,
} from './mac-lib';

const execP = promisify(execFile);
const exec = async (file: string, args: string[], ctx: Ctx) =>
  (await execP(file, args, { timeout: 10_000, signal: ctx.signal, maxBuffer: 4 << 20 })).stdout.trim();
const jxa = (src: string, ctx: Ctx) => exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', src], ctx);

/* Per chat, in memory: what the person allowed "for this chat", and the latest screenshot's size and scale. */
const allowed = new Map<string, Set<string>>();
const shots = new Map<string, { w: number; h: number; scale: number }>();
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

async function screenshot(ctx: Ctx): Promise<ToolResult> {
  const base = path.join(os.tmpdir(), `clickwhisper-${randomUUID()}`);
  const raw = `${base}.jpg`, small = `${base}-small.jpg`;
  const sizeOf = async (f: string) => parseSize(await exec('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', f], ctx));
  try {
    await exec('/usr/sbin/screencapture', ['-x', '-m', '-t', 'jpg', raw], ctx);
    let file = raw, size = await sizeOf(raw);
    if (size.w > MAX_W) {
      await exec('/usr/bin/sips', ['--resampleWidth', String(MAX_W), '-s', 'formatOptions', '70', raw, '--out', small], ctx);
      file = small;
      size = await sizeOf(small);
    }
    const scale = screen.getPrimaryDisplay().size.width / size.w;
    shots.set(ctx.chatId, { ...size, scale });
    return {
      ok: true,
      text: `Screenshot of the main display, ${size.w}x${size.h} pixels (1 pixel = ${scale.toFixed(2)} screen points). Give x and y in this picture's pixels.`,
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
    // The app in use comes forward first: the person's click on Allow, or on Clickwhisper, may have covered it.
    const used = lastApp.get(ctx.chatId);
    if (used) await bringForward(used, ctx).catch(() => {});
    return screenshot(ctx);
  }

  let point: { x: number; y: number } | undefined;
  if (act.action === 'click' || act.action === 'scroll') {
    const shot = shots.get(ctx.chatId);
    if (!shot) return fail('Take a screenshot first: x and y are pixels in the latest screenshot.');
    const p = toPoints(act.x, act.y, shot);
    if (!p) return fail(`x and y must be inside the latest screenshot (${shot.w}x${shot.h} pixels).`);
    point = p;
  }
  // Clicks and scrolls go to the app under the pointer (never our own window); typing and keys to the app used last.
  let app: AppInfo | null = null;
  if (act.action !== 'open_app') {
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
  if (act.action === 'open_app') {
    await exec('/usr/bin/open', ['-b', found!.bundle], ctx);
    await sleep(500);
    const t = await target(ctx);
    if (t.app) lastApp.set(ctx.chatId, t.app);
  } else {
    await bringForward(app!, ctx);
    lastApp.set(ctx.chatId, app!);
    if (act.action === 'click') await jxa(clickScript(point!, act.button), ctx);
    else if (act.action === 'scroll') await jxa(scrollScript(point!, act.direction, act.amount), ctx);
    else if (act.action === 'type') {
      // System Events follows the keyboard layout; if macOS does not let us use it, fall back to raw key events.
      try { await jxa(systemTypeScript(act.text), ctx); } catch { await jxa(typeScript(act.text), ctx); }
    }
    else await jxa(keyScript(act.code, act.flags), ctx);
  }
  return ok(`Done: ${desc}. Take a screenshot to see the result.`);
}

export const macTools: ToolDef[] = [{
  name: 'computer',
  description: 'See and control the person\'s Mac (main display): take a screenshot, click, type, press keys, scroll, open an app or list the open apps. '
    + 'x and y are pixels in the latest screenshot. The app is brought to the front before each action. Clicks and scrolls go to the app under the pointer '
    + '(never Clickwhisper itself); typing and keys go to the app used last.',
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
    },
    required: ['action'],
  },
  title: () => ({ t: 'Use the Mac' }),
  detail: (a) => { const act = parseArgs(a); return typeof act === 'string' ? String(a?.action ?? '') : describe(act); },
  note: 'You can see and control the person\'s Mac with the computer tool. Take a screenshot first, then act one small step at a time '
    + '(click, type, key, scroll, open_app) and take a new screenshot to check each result. The person approves each app before you use it. '
    + 'Prefer the keyboard when the app takes it: e.g. in Calculator type "10+332=" in one step instead of clicking each button. '
    + 'Never type passwords, make payments or change security or privacy settings: leave those to the person and tell them what to do.',
  available: () => process.platform === 'darwin' && !store.shot,
  run,
}];
