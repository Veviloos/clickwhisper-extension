// Self-check: node --no-warnings electron/tools/mac-lib.test.mts
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { appScript, findAppScript, systemTypeScript, windowScript, runningScript, clickScript, describe, keyScript, parseArgs, parseCombo, parseSize, scrollScript, toPoints, typeScript } from './mac-lib.ts';

/** Runs a JXA script in Node against a fake $ that records the CoreGraphics calls. */
function runJxa(src: string, extra: Record<string, unknown> = {}) {
  const calls: any[][] = [];
  const $ = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : (...a: any[]) => { calls.push([k, ...a]); return { ev: calls.length }; }),
  });
  Object.assign($, extra);
  const ObjC = { import() {}, deepUnwrap: (x: any) => x, castRefToObject: (x: any) => x, unwrap: (x: any) => x };
  const value = vm.runInNewContext(src, { $, ObjC, delay() {}, JSON });
  return { calls, value };
}

// Text cannot break out of its literal: it is typed back exactly (key down and up both carry it), and nothing else is called.
const evil = 'a"); $.Evil(); ("\\\' `${x}`  </script>\nb\tc é 😀';
const typed = runJxa(typeScript(evil));
assert.equal(typed.calls.filter((c) => c[0] === 'Evil').length, 0);
assert.equal(typed.calls.filter((c) => c[0] === 'CGEventKeyboardSetUnicodeString').filter((_, i) => i % 2 === 0).map((c) => c[3]).join(''), evil.replace(/[\n\t]/g, ''));
const codes = typed.calls.filter((c) => c[0] === 'CGEventCreateKeyboardEvent').map((c) => c[2]);
assert.ok(codes.includes(36) && codes.includes(48), 'newline → return, tab → tab');
assert.equal(typed.value, 'ok');

// Keys
assert.deepEqual(parseCombo('cmd+c'), { code: 8, flags: 0x100000 });
assert.deepEqual(parseCombo('Cmd + Shift + Z'), { code: 6, flags: 0x120000 });
assert.deepEqual(parseCombo('return'), { code: 36, flags: 0 });
assert.equal(typeof parseCombo('hyper+c'), 'string');
assert.equal(typeof parseCombo('cmd+nope'), 'string');
const key = runJxa(keyScript(8, 0x100000)).calls;
assert.deepEqual(key.filter((c) => c[0] === 'CGEventSetFlags').map((c) => c[2]), [0x100000, 0x100000]);

// Arguments
assert.equal(typeof parseArgs({ action: 'click' }), 'string');
assert.equal(typeof parseArgs({ action: 'click', x: '1; $.Evil()', y: 2 }), 'string');
assert.equal(typeof parseArgs({ action: 'open_app', name: '-a' }), 'string');
assert.equal(typeof parseArgs({ action: 'open_app', name: '../x' }), 'string');
assert.equal(typeof parseArgs({ action: 'rm' }), 'string');
assert.deepEqual(parseArgs({ action: 'scroll', x: 1, y: 2, amount: 99 }), { action: 'scroll', x: 1, y: 2, direction: 'down', amount: 20 });
assert.deepEqual(parseArgs({ action: 'type', text: 'a\r\nb' }), { action: 'type', text: 'a\nb' });
assert.equal(describe(parseArgs({ action: 'click', x: 412, y: 300 }) as any, 'Finder'), 'Click at 412, 300 in Finder');

// Pixels → points
const shot = { w: 1280, h: 828, scale: 1728 / 1280 };
assert.deepEqual(toPoints(640, 414, shot), { x: 864, y: 559 });
assert.equal(toPoints(1280, 10, shot), null);
assert.deepEqual(parseSize('/tmp/a.jpg\n  pixelWidth: 3456\n  pixelHeight: 2234\n'), { w: 3456, h: 2234 });
assert.throws(() => parseSize('nothing'));

// Click: move, then down/up pairs with click counts
const dbl = runJxa(clickScript({ x: 10, y: 20 }, 'double')).calls.filter((c) => c[0] === 'CGEventCreateMouseEvent').map((c) => c[2]);
assert.deepEqual(dbl, [5, 1, 2, 1, 2]);
const right = runJxa(clickScript({ x: 10, y: 20 }, 'right')).calls.filter((c) => c[0] === 'CGEventCreateMouseEvent').map((c) => c[2]);
assert.deepEqual(right, [5, 3, 4]);

// Scroll up 3 lines → axis 1 = +3
const sc = runJxa(scrollScript({ x: 1, y: 1 }, 'up', 3)).calls.filter((c) => c[0] === 'CGEventSetIntegerValueField').map((c) => [c[2], c[3]]);
assert.deepEqual(sc, [[11, 3], [12, 0]]);

// App under the point (skipping our own window, pid 7), else nothing; with no point, the frontmost app unless it is us.
const run = (wins: any[], frontPid: number, p?: { x: number; y: number }) => {
  const apps: Record<number, any> = {
    7: { name: 'Clickwhisper', bundle: 'app.clickwhisper.desktop' }, 11: { name: 'Notes', bundle: 'com.apple.Notes' },
    12: { name: 'Calculator', bundle: 'com.apple.calculator' }, 13: { name: 'Finder', bundle: 'com.apple.finder' },
  };
  const ns = (pid: number) => ({ isNil: () => false, localizedName: apps[pid].name, bundleIdentifier: apps[pid].bundle, processIdentifier: pid });
  const env = {
    NSWorkspace: { sharedWorkspace: { frontmostApplication: ns(frontPid) } },
    NSRunningApplication: { runningApplicationWithProcessIdentifier: (pid: number) => ns(pid) },
    CGWindowListCopyWindowInfo: () => wins,
  };
  return JSON.parse(runJxa(appScript(p, 7), env).value);
};
const box = (pid: number, name: string, X: number, Y: number, W: number, H: number, layer: any = 0) =>
  ({ kCGWindowOwnerPID: pid, kCGWindowOwnerName: name, kCGWindowLayer: layer, kCGWindowAlpha: 1, kCGWindowBounds: { X, Y, Width: W, Height: H } });
const wins = [
  box(0, 'Window Server', 0, 0, 2000, 30, 25),
  box(99, 'Dock', 0, 0, 2000, 2000, '20'),
  box(7, 'Clickwhisper', 300, 300, 800, 600),   // our window on top, over part of the calculator
  box(12, 'Calculator', 50, 500, 300, 400),
  box(11, 'Notes', 100, 100, 150, 150),
];
assert.equal(run(wins, 7, { x: 120, y: 120 }).app.name, 'Notes');
let r = run(wins, 7, { x: 320, y: 700 });                       // under our window: the calculator, and we are on top
assert.deepEqual([r.app.name, r.app.bundle, r.overSelf, r.front], ['Calculator', 'com.apple.calculator', true, null]);
r = run(wins, 12, { x: 60, y: 600 });
assert.deepEqual([r.app.pid, r.overSelf, r.front.name], [12, false, 'Calculator']);
r = run(wins, 7, { x: 900, y: 800 });                           // only our window there
assert.deepEqual([r.app, r.overSelf], [null, true]);
assert.equal(run(wins, 13, { x: 1900, y: 1900 }).app, null);     // empty desktop
assert.equal(run(wins, 13).app.name, 'Finder');
assert.equal(run(wins, 7).app, null);                            // no point and we are in front: nothing

// Installed app by name → bundle id and the name macOS shows; unknown → null. The name cannot become code.
const fs = (path: any) => ({
  NSWorkspace: { sharedWorkspace: { fullPathForApplication: () => path } },
  NSBundle: { bundleWithPath: () => ({ isNil: () => false, bundleIdentifier: 'com.apple.calculator' }) },
  NSFileManager: { defaultManager: { displayNameAtPath: () => 'Αριθμομηχανή.app' } },
});
assert.deepEqual(JSON.parse(runJxa(findAppScript('Calculator'), fs({ isNil: () => false })).value), { name: 'Αριθμομηχανή', bundle: 'com.apple.calculator' });
assert.equal(JSON.parse(runJxa(findAppScript('Nope'), fs({ isNil: () => true })).value), null);
assert.equal(runJxa(findAppScript('x"); $.Evil(); ("'), fs({ isNil: () => true })).calls.filter((c) => c[0] === 'Evil').length, 0);

// System Events typing: text stays a literal, newlines and tabs become Return and Tab.
{
  const log: any[] = [];
  const se = { keystroke: (t: string) => log.push(['k', t]), keyCode: (c: number) => log.push(['c', c]) };
  const v = vm.runInNewContext(systemTypeScript('10+392=\nx"); $.Evil(); ("\tz'), { Application: () => se, delay() {}, $: {} });
  assert.equal(v, 'ok');
  assert.deepEqual(log, [['k', '10+392='], ['c', 36], ['k', 'x"); $.Evil(); ("'], ['c', 48], ['k', 'z']]);
}

// Background: with a pid, every event goes to that app (CGEventPostToPid) and the pointer is not moved.
{
  const names = (c: any[][]) => c.map((x) => x[0]);
  const click = runJxa(clickScript({ x: 10, y: 20 }, 'left', 321)).calls;
  assert.ok(!names(click).includes('CGEventPost'));
  assert.deepEqual(click.filter((c) => c[0] === 'CGEventPostToPid').map((c) => c[1]), [321, 321]);   // down, up; no move
  assert.deepEqual(click.filter((c) => c[0] === 'CGEventCreateMouseEvent').map((c) => c[2]), [1, 2]);
  for (const src of [typeScript('ab', 321), keyScript(8, 0x100000, 321), scrollScript({ x: 1, y: 1 }, 'down', 2, 321)]) {
    const c = runJxa(src).calls;
    assert.ok(!names(c).includes('CGEventPost') && names(c).includes('CGEventPostToPid'));
  }
  // Without a pid, as before: to the whole session.
  assert.ok(!names(runJxa(typeScript('ab')).calls).includes('CGEventPostToPid'));
}

// The app's main window: its largest normal window; nothing when it has none.
{
  const wins = [
    box(12, 'Calculator', 50, 500, 300, 400), box(12, 'Calculator', 0, 0, 20, 20), box(12, 'Calculator', 0, 0, 2000, 30, 25),
    { ...box(11, 'Notes', 0, 0, 900, 900), kCGWindowNumber: 5 },
  ].map((w, i) => ({ kCGWindowNumber: 100 + i, ...w }));
  const win = (pid: number) => JSON.parse(runJxa(windowScript(pid), { CGWindowListCopyWindowInfo: () => wins }).value);
  assert.deepEqual(win(12), { id: 100, x: 50, y: 500, w: 300, h: 400 });
  assert.equal(win(99), null);
  const run2 = (list: any) => JSON.parse(runJxa(runningScript('com.apple.calculator'), { NSRunningApplication: { runningApplicationsWithBundleIdentifier: () => list } }).value);
  assert.deepEqual(run2({ count: 1, objectAtIndex: () => ({ localizedName: 'Αριθμομηχανή', processIdentifier: 12 }) }), { name: 'Αριθμομηχανή', bundle: 'com.apple.calculator', pid: 12 });
  assert.equal(run2({ count: 0 }), null);
}
assert.deepEqual(parseArgs({ action: 'screenshot', screen: true }), { action: 'screenshot', screen: true });

console.log('mac-lib: all checks passed');
