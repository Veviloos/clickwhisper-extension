// SPDX-License-Identifier: Apache-2.0
// Copyright the project contributors. Licensed under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with the License.
// You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { encodeFrame, FrameDecoder, LineDecoder, MAX_TO_CHROME, RETRY_MS } from '../native-host.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('frames: partial chunks (byte by byte) and joined messages', () => {
  const a = encodeFrame(JSON.stringify({ type: 'step', text: 'non-ASCII ✓ ü' }));
  const b = encodeFrame(JSON.stringify({ type: 'pong' }));
  const all = Buffer.concat([a, b]);
  const d = new FrameDecoder();
  const out = [];
  for (const byte of all) out.push(...d.push(Buffer.from([byte])));
  assert.deepEqual(out.map((s) => JSON.parse(s)), [{ type: 'step', text: 'non-ASCII ✓ ü' }, { type: 'pong' }]);
  const d2 = new FrameDecoder();
  assert.equal(d2.push(Buffer.concat([all, a.subarray(0, 3)])).length, 2);
  assert.equal(d2.push(a.subarray(3)).length, 1);
});

test('1 MB limit towards Chrome: RangeError, no crash', () => {
  const ok = JSON.stringify({ s: 'x'.repeat(MAX_TO_CHROME - 8) });
  assert.equal(Buffer.byteLength(ok), MAX_TO_CHROME);
  assert.equal(encodeFrame(ok).length, MAX_TO_CHROME + 4);
  assert.throws(() => encodeFrame(JSON.stringify({ s: 'x'.repeat(MAX_TO_CHROME) })), RangeError);
});

test('frame over 64 MB from Chrome gives RangeError', () => {
  const h = Buffer.alloc(4);
  h.writeUInt32LE(64 * 1024 * 1024 + 1);
  assert.throws(() => new FrameDecoder().push(h), RangeError);
});

test('LineDecoder: split and joined lines', () => {
  const d = new LineDecoder();
  assert.deepEqual(d.push('{"a":1}\n{"b"'), ['{"a":1}']);
  assert.deepEqual(d.push(':2}\n\n{"c":3}\n'), ['{"b":2}', '{"c":3}']);
});

test('native-host.mjs end-to-end: stdin frames ↔ Unix socket, a huge message does not bring it down', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-nh-'));
  fs.mkdirSync(path.join(base, 'run'), { mode: 0o700 });
  const sockPath = path.join(base, 'run', 'bridge.sock');
  const fromHost = [];
  let conn;
  const server = net.createServer((s) => { conn = s; s.setEncoding('utf8'); const ld = new LineDecoder(); s.on('data', (c) => fromHost.push(...ld.push(c))); });
  await new Promise((r) => server.listen(sockPath, r));

  const child = spawn(process.execPath, [new URL('../native-host.mjs', import.meta.url).pathname, 'chrome-extension://abc/'], { env: { ...process.env, CLICKWHISPER_HOME: base } });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const toChrome = new FrameDecoder();
  const chromeGot = [];
  child.stdout.on('data', (c) => chromeGot.push(...toChrome.push(c)));

  try {
    // Chrome -> host: two frames, split at random points
    const bytes = Buffer.concat([encodeFrame('{"type":"hello","version":"1"}'), encodeFrame('{"type":"step","id":"t","text":"line\\ntwo"}')]);
    child.stdin.write(bytes.subarray(0, 2));
    await wait(20);
    child.stdin.write(bytes.subarray(2, 40));
    await wait(20);
    child.stdin.write(bytes.subarray(40));
    await wait(100);
    assert.deepEqual(fromHost.map((l) => JSON.parse(l)), [{ type: 'hello', version: '1' }, { type: 'step', id: 't', text: 'line\ntwo' }]);

    // host -> Chrome: an oversized message is dropped, the next one gets through
    conn.write(JSON.stringify({ type: 'task', text: 'x'.repeat(MAX_TO_CHROME + 10) }) + '\n');
    conn.write('{"type":"ping"}\n');
    await wait(200);
    assert.deepEqual(chromeGot.map((s) => JSON.parse(s)), [{ type: 'ping' }]);
    assert.match(stderr, /dropped message to Chrome/);
    assert.equal(child.exitCode, null, 'the host is still alive');

    // Chrome closes the port -> the host exits
    const exited = new Promise((r) => child.once('exit', r));
    child.stdin.end();
    assert.equal(await exited, 0);
  } finally {
    child.kill();
    server.close();
  }
});

test('native-host without a bridge: stays up, connects once the bridge starts, exits when Chrome closes', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-nh-'));
  fs.mkdirSync(path.join(base, 'run'), { mode: 0o700 });
  const child = spawn(process.execPath, [new URL('../native-host.mjs', import.meta.url).pathname], { env: { ...process.env, CLICKWHISPER_HOME: base } });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const fromHost = [];
  const server = net.createServer((s) => { s.setEncoding('utf8'); const ld = new LineDecoder(); s.on('data', (c) => fromHost.push(...ld.push(c))); });
  try {
    await wait(300);
    assert.match(stderr, /socket: ENOENT/);
    assert.equal(child.exitCode, null, 'the host waits for the bridge');
    await new Promise((r) => server.listen(path.join(base, 'run', 'bridge.sock'), r));
    await wait(RETRY_MS + 500);
    child.stdin.write(encodeFrame('{"type":"pong"}'));
    await wait(150);
    assert.deepEqual(fromHost.map((l) => JSON.parse(l)), [{ type: 'pong' }]);
    const exited = new Promise((r) => child.once('exit', r));
    child.stdin.end();
    assert.equal(await exited, 0);
  } finally {
    child.kill();
    server.close();
  }
});
