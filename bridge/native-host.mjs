// SPDX-License-Identifier: Apache-2.0
// Copyright the project contributors. Licensed under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with the License.
// You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
// Thin relay: Chrome native messaging (4-byte LE length + JSON) <-> Unix socket (NDJSON).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_TO_CHROME = 1024 * 1024; // Chrome host->extension limit
export const MAX_FROM_CHROME = 64 * 1024 * 1024; // Chrome extension->host limit

// JSON (string) -> frame. Throws RangeError above 1 MB.
export function encodeFrame(json) {
  const body = Buffer.from(json, 'utf8');
  if (body.length > MAX_TO_CHROME) throw new RangeError(`message ${body.length} bytes > 1 MB`);
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

// Takes chunks of any size, returns complete messages (strings).
export class FrameDecoder {
  buf = Buffer.alloc(0);
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32LE(0);
      if (n > MAX_FROM_CHROME) throw new RangeError(`frame ${n} bytes > 64 MB`);
      if (this.buf.length < 4 + n) break;
      out.push(this.buf.subarray(4, 4 + n).toString('utf8'));
      this.buf = this.buf.subarray(4 + n);
    }
    return out;
  }
}

export class LineDecoder {
  buf = '';
  push(chunk) {
    this.buf += chunk;
    const lines = this.buf.split('\n');
    this.buf = lines.pop();
    if (this.buf.length > MAX_FROM_CHROME) throw new RangeError('line too long');
    return lines.filter((l) => l.trim());
  }
}

// Re-serialize: guarantees valid JSON on one line.
const normalize = (s) => JSON.stringify(JSON.parse(s));
const warn = (msg) => process.stderr.write(`native-host: ${msg}\n`); // Chrome writes it to its own log

export const RETRY_MS = 2000;

// The socket comes and goes with the bridge (a restart, an update); the Chrome port stays open meanwhile and the
// relay connects again, so the extension needs no reload. Messages from Chrome while the bridge is away are dropped.
function main() {
  const base = process.env.CLICKWHISPER_HOME || path.join(os.homedir(), 'clickwhisper');
  const sockPath = path.join(base, 'run', 'bridge.sock');
  const frames = new FrameDecoder();
  let sock = null;
  let chromeGone = false;

  const open = () => {
    if (chromeGone) return;
    const s = net.connect(sockPath);
    sock = s; // writes wait in the socket until it connects
    const lines = new LineDecoder();
    s.setEncoding('utf8');
    s.on('error', (e) => warn(`socket: ${e.code || e.message}`));
    s.on('close', () => {
      if (sock === s) sock = null;
      if (!chromeGone) setTimeout(open, RETRY_MS);
    });
    s.on('data', (chunk) => {
      let got;
      try { got = lines.push(chunk); } catch (e) { warn(e.message); return s.destroy(); }
      for (const l of got) {
        try { process.stdout.write(encodeFrame(normalize(l))); } catch (e) { warn(`dropped message to Chrome: ${e.message}`); }
      }
    });
  };
  open();

  process.stdin.on('data', (chunk) => {
    let got;
    try { got = frames.push(chunk); } catch (e) { warn(e.message); process.exitCode = 1; return process.exit(); }
    for (const f of got) {
      if (!sock) { warn('bridge not running, dropped a message from Chrome'); continue; }
      try { sock.write(normalize(f) + '\n'); } catch { warn('dropped invalid JSON from Chrome'); }
    }
  });
  // Chrome closed the port: nothing to relay any more.
  process.stdin.on('end', () => { chromeGone = true; sock?.end(); process.exit(); });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
