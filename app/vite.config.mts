import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';

/*
 * `vite build` makes the Mac window; `vite build --mode android` the Android one (scripts/android.sh).
 * Android: the window itself asks the model providers (any https address, plus http for a local server like Ollama),
 * shows artifacts in data: frames, and serves mermaid for diagrams from /vendor.
 */
const ANDROID_CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; "
  + "connect-src 'self' https: http:; frame-src data:";

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), mode === 'android' && {
    name: 'clickwhisper-android',
    transformIndexHtml: (html: string) => html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*" \/>/, `<meta http-equiv="Content-Security-Policy" content="${ANDROID_CSP}" />`),
    closeBundle() {
      fs.mkdirSync('dist/vendor', { recursive: true });
      fs.copyFileSync('node_modules/mermaid/dist/mermaid.min.js', 'dist/vendor/mermaid.min.js');
    },
  }],
  build: { outDir: 'dist', emptyOutDir: true },
}));
