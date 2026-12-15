/** Pure parts of the "Use the Mac" tool: argument checks, key codes and the JXA scripts. No electron here, so it can be tested. */

/** Screenshots are scaled down to at most this width (pixels) before the model sees them. */
export const MAX_W = 1280;

export type Act =
  | { action: 'screenshot'; screen?: boolean }
  | { action: 'list_apps' }
  | { action: 'click'; x: number; y: number; button: 'left' | 'right' | 'double' }
  | { action: 'type'; text: string }
  | { action: 'key'; combo: string; code: number; flags: number }
  | { action: 'scroll'; x: number; y: number; direction: 'up' | 'down' | 'left' | 'right'; amount: number }
  | { action: 'open_app'; name: string };

// macOS virtual key codes (ANSI layout positions).
const KEYS: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26, '-': 27, '8': 28, '0': 29,
  ']': 30, o: 31, u: 32, '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44,
  n: 45, m: 46, '.': 47, '`': 50,
  return: 36, enter: 36, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53, forwarddelete: 117,
  home: 115, end: 119, pageup: 116, pagedown: 121, left: 123, right: 124, down: 125, up: 126,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};
const MODS: Record<string, number> = {
  cmd: 0x100000, command: 0x100000, meta: 0x100000, shift: 0x20000, ctrl: 0x40000, control: 0x40000,
  alt: 0x80000, option: 0x80000, opt: 0x80000, fn: 0x800000,
};

/** "cmd+shift+z" → key code and CGEventFlags, or an error text. */
export function parseCombo(combo: string): { code: number; flags: number } | string {
  const parts = combo.toLowerCase().split('+').map((p) => p.trim());
  const key = parts.pop() ?? '';
  let flags = 0;
  for (const m of parts) {
    if (!(m in MODS)) return `Unknown modifier "${m}". Use cmd, shift, ctrl, alt or fn.`;
    flags |= MODS[m];
  }
  return key in KEYS ? { code: KEYS[key], flags } : `Unknown key "${key}". Use a letter, digit, return, tab, space, delete, escape, arrows, home, end, pageup, pagedown or f1-f12.`;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

/** Checks the model's arguments; returns the action or an error text. */
export function parseArgs(a: any): Act | string {
  const action = a?.action;
  if (action === 'screenshot') return a.screen === true ? { action, screen: true } : { action };
  if (action === 'list_apps') return { action };
  if (action === 'click' || action === 'scroll') {
    const x = num(a.x), y = num(a.y);
    if (!(x >= 0 && y >= 0)) return `${action} needs x and y: pixels in the latest screenshot.`;
    if (action === 'click') {
      const button = a.button ?? 'left';
      return ['left', 'right', 'double'].includes(button) ? { action, x, y, button } : 'button must be left, right or double.';
    }
    const direction = a.direction ?? 'down';
    if (!['up', 'down', 'left', 'right'].includes(direction)) return 'direction must be up, down, left or right.';
    const amount = Math.min(20, Math.max(1, Math.round(num(a.amount ?? 3)) || 3));
    return { action, x, y, direction, amount };
  }
  if (action === 'type') {
    const text = typeof a.text === 'string' ? a.text.replace(/\r\n?/g, '\n') : '';
    if (!text) return 'type needs text.';
    return text.length > 2000 ? 'Type at most 2000 characters at once.' : { action, text };
  }
  if (action === 'key') {
    const combo = typeof a.combo === 'string' ? a.combo.trim() : '';
    if (!combo) return 'key needs a combo, e.g. "cmd+c" or "return".';
    const k = parseCombo(combo);
    return typeof k === 'string' ? k : { action, combo, ...k };
  }
  if (action === 'open_app') {
    const name = typeof a.name === 'string' ? a.name.trim() : '';
    if (!name || name.length > 100 || name.startsWith('-') || name.includes('/')) return 'open_app needs the app name, e.g. "Finder".';
    return { action, name };
  }
  return 'action must be one of screenshot, click, type, key, scroll, open_app, list_apps.';
}

/** One line for the chat, e.g. "Click at 412, 300 in Finder". */
export function describe(act: Act, app?: string): string {
  const inApp = app ? ` in ${app}` : '';
  switch (act.action) {
    case 'screenshot': return 'Take a screenshot';
    case 'list_apps': return 'List the open apps';
    case 'click': return `${act.button === 'left' ? 'Click' : act.button === 'right' ? 'Right-click' : 'Double-click'} at ${Math.round(act.x)}, ${Math.round(act.y)}${inApp}`;
    case 'type': return `Type "${act.text.length > 60 ? act.text.slice(0, 60) + '…' : act.text}"${inApp}`;
    case 'key': return `Press ${act.combo}${inApp}`;
    case 'scroll': return `Scroll ${act.direction} at ${Math.round(act.x)}, ${Math.round(act.y)}${inApp}`;
    case 'open_app': return `Open ${act.name}`;
  }
}

/** "  pixelWidth: 3456\n  pixelHeight: 2234" (sips -g) → size. */
export function parseSize(out: string): { w: number; h: number } {
  const w = Number(/pixelWidth:\s*(\d+)/.exec(out)?.[1]), h = Number(/pixelHeight:\s*(\d+)/.exec(out)?.[1]);
  if (!(w > 0 && h > 0)) throw new Error('Could not read the screenshot size.');
  return { w, h };
}

/** Screenshot pixels → screen points; null when outside the picture. */
export function toPoints(x: number, y: number, shot: { w: number; h: number; scale: number }): { x: number; y: number } | null {
  if (x < 0 || y < 0 || x >= shot.w || y >= shot.h) return null;
  return { x: Math.round(x * shot.scale), y: Math.round(y * shot.scale) };
}

/* JXA scripts for osascript -l JavaScript. Every value goes in as a JSON literal, so text cannot become code. */
const lit = (v: string | number | boolean | null) => JSON.stringify(v);

export type AppInfo = { name: string; bundle: string; pid: number };
/** What appScript reports: the app to act on (`app`, null if none), the frontmost app, and whether our own window is on top at the point. */
export type Target = { app: AppInfo | null; front: AppInfo | null; overSelf: boolean };

/**
 * The app whose window is topmost at a point (screen points), skipping Clickwhisper's own windows (pid `self`);
 * with no point, the frontmost app unless it is Clickwhisper. Returns JSON (Target).
 */
export function appScript(p: { x: number; y: number } | undefined, self: number): string {
  return `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
const X = ${lit(p?.x ?? null)}, Y = ${lit(p?.y ?? null)}, SELF = ${lit(self)};
const info = (a) => (!a || a.isNil()) ? null : { name: String(ObjC.unwrap(a.localizedName) || ''), bundle: String(ObjC.unwrap(a.bundleIdentifier) || ''), pid: Number(a.processIdentifier) };
const f = info($.NSWorkspace.sharedWorkspace.frontmostApplication);
const front = f && f.pid !== SELF ? f : null;
let app = null, overSelf = false;
if (X !== null) {
  try {
    const ws = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))) || [];
    // Only normal app windows (layer 0): the Dock and the menu bar lie over the whole screen on higher layers.
    const hits = ws.filter((w) => { const b = w.kCGWindowBounds; return b && Number(w.kCGWindowLayer) === 0 && Number(w.kCGWindowAlpha) > 0 && X >= b.X && X < b.X + b.Width && Y >= b.Y && Y < b.Y + b.Height; });
    overSelf = hits.length > 0 && Number(hits[0].kCGWindowOwnerPID) === SELF;
    const w = hits.find((w) => Number(w.kCGWindowOwnerPID) !== SELF && w.kCGWindowOwnerName !== 'Window Server');
    if (w) app = info($.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(w.kCGWindowOwnerPID))) || { name: String(w.kCGWindowOwnerName || ''), bundle: '', pid: Number(w.kCGWindowOwnerPID) };
  } catch (e) {}
} else app = front;
JSON.stringify({ app, front, overSelf })`;
}

/** An installed app by name ("Calculator") → its bundle id and the name macOS shows (e.g. "Αριθμομηχανή"), as JSON; null when not found. */
export function findAppScript(name: string): string {
  return `ObjC.import('AppKit');
const path = $.NSWorkspace.sharedWorkspace.fullPathForApplication(${lit(name)});
let out = null;
if (path && !path.isNil()) {
  const b = $.NSBundle.bundleWithPath(path);
  const bundle = b && !b.isNil() ? String(ObjC.unwrap(b.bundleIdentifier) || '') : '';
  const shown = String(ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(path)) || '').replace(/\\.app$/, '');
  if (bundle) out = { name: shown || ${lit(name)}, bundle };
}
JSON.stringify(out)`;
}

/** The app's main window (largest normal window on screen) in screen points, as JSON; null when it has none. */
export function windowScript(pid: number): string {
  return `ObjC.import('CoreGraphics');
const ws = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))) || [];
let best = null;
for (const w of ws) {
  const b = w.kCGWindowBounds;
  if (Number(w.kCGWindowOwnerPID) !== ${lit(pid)} || Number(w.kCGWindowLayer) !== 0 || !b || b.Width < 50 || b.Height < 50) continue;
  if (!best || b.Width * b.Height > best.w * best.h) best = { id: Number(w.kCGWindowNumber), x: b.X, y: b.Y, w: b.Width, h: b.Height };
}
JSON.stringify(best)`;
}

/** A running app by bundle id → AppInfo as JSON, or null. */
export function runningScript(bundle: string): string {
  return `ObjC.import('AppKit');
const list = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(${lit(bundle)});
const a = list && list.count > 0 ? list.objectAtIndex(0) : null;
JSON.stringify(a ? { name: String(ObjC.unwrap(a.localizedName) || ''), bundle: ${lit(bundle)}, pid: Number(a.processIdentifier) } : null)`;
}

export const listAppsScript = `ObjC.import('AppKit');
// JXA hands activationPolicy back as a string ("0"), so it is compared as a number (checked on a real Mac).
const list = $.NSWorkspace.sharedWorkspace.runningApplications, names = [];
for (let i = 0; i < list.count; i++) { const a = list.objectAtIndex(i); if (Number(a.activationPolicy) === 0) names.push(ObjC.unwrap(a.localizedName)); }
JSON.stringify(names)`;

export const requestScreenScript = `ObjC.import('CoreGraphics'); try { $.CGRequestScreenCaptureAccess(); } catch (e) {} 'ok'`;

/*
 * With pid, events go straight to that app (CGEventPostToPid), like the Claude app's background tools: the app is not
 * brought forward and the person's own pointer and window stay as they are. Without pid, they go to the whole session.
 */
const SEND = 'const send = (e) => (PID ? $.CGEventPostToPid(PID, e) : $.CGEventPost(0, e));';
const sender = (pid?: number) => `const PID = ${lit(pid ?? null)};\n${SEND}`;

export function clickScript(p: { x: number; y: number }, button: 'left' | 'right' | 'double', pid?: number): string {
  return `ObjC.import('CoreGraphics');
${sender(pid)}
const p = $.CGPointMake(${lit(p.x)}, ${lit(p.y)}), right = ${lit(button === 'right')}, count = ${lit(button === 'double' ? 2 : 1)};
const post = (type, n) => { const e = $.CGEventCreateMouseEvent(null, type, p, right ? 1 : 0); $.CGEventSetIntegerValueField(e, 1, n); send(e); };
if (!PID) { post(5, 0); delay(0.05); }
// Held ~50 ms like a real click: some apps (Calculator) miss a down/up pair sent at the same instant.
for (let n = 1; n <= count; n++) { post(right ? 3 : 1, n); delay(0.05); post(right ? 4 : 2, n); delay(0.05); }
'ok'`;
}

/**
 * Types through System Events, which maps each character to the right key of the person's own layout
 * (a German keyboard has "+" and "=" elsewhere than US; raw unicode key events were dropped or misread by Calculator).
 * Newlines and tabs are real Return and Tab presses.
 */
export function systemTypeScript(text: string): string {
  return `const se = Application('System Events');
for (const part of ${lit(text)}.split(/(\\n|\\t)/)) {
  if (part === '\\n') se.keyCode(36); else if (part === '\\t') se.keyCode(48); else if (part) se.keystroke(part);
  delay(0.05);
}
'ok'`;
}

/** Raw unicode key events: to one app in the background (pid), or the fallback when System Events may not be used. */
export function typeScript(text: string, pid?: number): string {
  return `ObjC.import('CoreGraphics');
${sender(pid)}
for (const ch of ${lit(text)}) {
  const k = ch === '\\n' ? 36 : ch === '\\t' ? 48 : -1;
  for (const down of [true, false]) {
    const e = $.CGEventCreateKeyboardEvent(null, k < 0 ? 0 : k, down);
    $.CGEventSetFlags(e, 0);
    if (k < 0) $.CGEventKeyboardSetUnicodeString(e, ch.length, ch);
    send(e);
    delay(0.03);
  }
  // Same key twice in a row ("33") was merged at 10 ms: real typing speed keeps every character.
  delay(0.03);
}
'ok'`;
}

// shortcut: plain key codes follow US key positions, so on a QWERTZ layout cmd+z may act as cmd+y; set the unicode string too if that shows up.
export function keyScript(code: number, flags: number, pid?: number): string {
  return `ObjC.import('CoreGraphics');
${sender(pid)}
for (const down of [true, false]) { const e = $.CGEventCreateKeyboardEvent(null, ${lit(code)}, down); $.CGEventSetFlags(e, ${lit(flags)}); send(e); delay(0.03); }
'ok'`;
}

export function scrollScript(p: { x: number; y: number }, direction: 'up' | 'down' | 'left' | 'right', amount: number, pid?: number): string {
  const dy = direction === 'up' ? amount : direction === 'down' ? -amount : 0;
  const dx = direction === 'left' ? amount : direction === 'right' ? -amount : 0;
  // CGEventCreateScrollWheelEvent is variadic, which JXA cannot call: build a scroll event (type 22) by its fields instead.
  return `ObjC.import('CoreGraphics');
${sender(pid)}
const p = $.CGPointMake(${lit(p.x)}, ${lit(p.y)});
if (!PID) { $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, p, 0)); delay(0.05); }
const e = $.CGEventCreate(null);
$.CGEventSetType(e, 22); $.CGEventSetLocation(e, p);
$.CGEventSetIntegerValueField(e, 11, ${lit(dy)}); $.CGEventSetIntegerValueField(e, 12, ${lit(dx)});
send(e);
'ok'`;
}
