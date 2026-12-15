// Copies the one browser file the app serves itself (mermaid, for diagram artifacts) next to the compiled main process.
import fs from 'node:fs';
fs.mkdirSync('dist-electron/vendor', { recursive: true });
fs.copyFileSync('node_modules/mermaid/dist/mermaid.min.js', 'dist-electron/vendor/mermaid.min.js');
console.log('vendor ok');
