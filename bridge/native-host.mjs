// SPDX-License-Identifier: Apache-2.0
// Copyright the project contributors. Licensed under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with the License.
// You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
// Λεπτός relay: Chrome native messaging (4-byte LE μήκος + JSON) <-> Unix socket (NDJSON).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_TO_CHROME = 1024 * 1024; // όριο Chrome host->extension
export const MAX_FROM_CHROME = 64 * 1024 * 1024; // όριο Chrome extension->host

// JSON (string) -> frame. Πετάει RangeError αν ξεπερνά το 1 MB.
export function encodeFrame(json) {
  const body = Buffer.from(json, 'utf8');
  if (body.length > MAX_TO_CHROME) throw new RangeError(`message ${body.length} bytes > 1 MB`);
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

// Δέχεται κομμάτια οποιουδήποτε μεγέθους, επιστρέφει πλήρη μηνύματα (strings).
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

// Ξανα-σειριοποίηση: εγγυάται έγκυρο JSON σε μία γραμμή.
const normalize = (s) => JSON.stringify(JSON.parse(s));
const warn = (msg) => process.stderr.write(`native-host: ${msg}\n`); // το Chrome το γράφει στο δικό του log

function main() {
  const base = process.env.CLICKWHISPER_HOME || path.join(os.homedir(), 'clickwhisper');
  const sock = net.connect(path.join(base, 'run', 'bridge.sock'));
  const frames = new FrameDecoder();
  const lines = new LineDecoder();
  sock.setEncoding('utf8');

  sock.on('error', (e) => { warn(`socket: ${e.code || e.message}`); process.exitCode = 1; process.stdin.destroy(); });
  sock.on('close', () => process.stdin.destroy());

  sock.on('data', (chunk) => {
    let got;
    try { got = lines.push(chunk); } catch (e) { warn(e.message); return sock.destroy(); }
    for (const l of got) {
      try { process.stdout.write(encodeFrame(normalize(l))); } catch (e) { warn(`dropped message to Chrome: ${e.message}`); }
    }
  });

  process.stdin.on('data', (chunk) => {
    let got;
    try { got = frames.push(chunk); } catch (e) { warn(e.message); return sock.destroy(); }
    for (const f of got) {
      try { sock.write(normalize(f) + '\n'); } catch { warn('dropped invalid JSON from Chrome'); }
    }
  });
  process.stdin.on('end', () => sock.end()); // το Chrome έκλεισε τη θύρα
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
