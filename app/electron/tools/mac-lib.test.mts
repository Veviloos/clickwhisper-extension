// Self-check: node --no-warnings electron/tools/mac-lib.test.mts
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { appScript, clickScript, describe, keyScript, parseArgs, parseCombo, parseSize, scrollScript, toPoints, typeScript } from './mac-lib.ts';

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

// App under the point, else frontmost
const front = { frontmostApplication: { isNil: () => false, localizedName: { js: 'Finder' } } };
const wins = [
  { kCGWindowOwnerName: 'Window Server', kCGWindowLayer: 25, kCGWindowAlpha: 1, kCGWindowBounds: { X: 0, Y: 0, Width: 2000, Height: 30 } },
  { kCGWindowOwnerName: 'Dock', kCGWindowLayer: '20', kCGWindowAlpha: 1, kCGWindowBounds: { X: 0, Y: 0, Width: 2000, Height: 2000 } },
  { kCGWindowOwnerName: 'Notes', kCGWindowLayer: 0, kCGWindowAlpha: 1, kCGWindowBounds: { X: 100, Y: 100, Width: 500, Height: 400 } },
];
const ws = { NSWorkspace: { sharedWorkspace: front }, CGWindowListCopyWindowInfo: () => wins };
assert.equal(runJxa(appScript({ x: 200, y: 200 }), ws).value, 'Notes');
assert.equal(runJxa(appScript({ x: 10, y: 10 }), ws).value, 'Finder');
assert.equal(runJxa(appScript({ x: 900, y: 900 }), ws).value, 'Finder');
assert.equal(runJxa(appScript(), ws).value, 'Finder');

console.log('mac-lib: all checks passed');
