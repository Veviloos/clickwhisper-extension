// Draws the app icon (orange dot on a near-black rounded square) as build/icon.png,
// and on macOS also build/icon.icns for the packaged app. No image libraries needed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const out = path.resolve(import.meta.dirname, '../build');
const S = 1024, C = 512, HALF = 412, R = 185, DOT = 190; // Apple icon grid: 824px tile, 100px margin
const clamp = (v) => Math.max(0, Math.min(1, v));
const row = S * 4 + 1;
const px = Buffer.alloc(row * S);
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const cx = x + 0.5, cy = y + 0.5;
    const qx = Math.abs(cx - C) - (HALF - R), qy = Math.abs(cy - C) - (HALF - R);
    const tile = clamp(0.5 - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R));
    const dot = clamp(0.5 - (Math.hypot(cx - C, cy - C) - DOT));
    const i = y * row + 1 + x * 4;
    px[i] = 0x11 + (0xff - 0x11) * dot;
    px[i + 1] = 0x12 + (0x5a - 0x12) * dot;
    px[i + 2] = 0x14 + (0x1f - 0x14) * dot;
    px[i + 3] = 255 * tile;
  }
}
const chunk = (type, data) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([head, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
fs.mkdirSync(out, { recursive: true });
const png = path.join(out, 'icon.png');
fs.writeFileSync(png, Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0)),
]));

if (process.platform === 'darwin') {
  const set = path.join(out, 'icon.iconset');
  fs.rmSync(set, { recursive: true, force: true });
  fs.mkdirSync(set);
  for (const n of [16, 32, 128, 256, 512]) {
    for (const [scale, suffix] of [[1, ''], [2, '@2x']]) {
      execFileSync('sips', ['-z', String(n * scale), String(n * scale), png, '--out', path.join(set, `icon_${n}x${n}${suffix}.png`)], { stdio: 'ignore' });
    }
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(out, 'icon.icns')]);
  fs.rmSync(set, { recursive: true });
}
console.log('icon ok');
