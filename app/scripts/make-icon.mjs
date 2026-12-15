// Copies the app icon (the Clickwhisper mark on Apple's 1024px icon grid, scripts/icon.png) to build/icon.png,
// and on macOS also makes build/icon.icns for the packaged app.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const out = path.resolve(import.meta.dirname, '../build');
fs.mkdirSync(out, { recursive: true });
const png = path.join(out, 'icon.png');
fs.copyFileSync(path.resolve(import.meta.dirname, 'icon.png'), png);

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
