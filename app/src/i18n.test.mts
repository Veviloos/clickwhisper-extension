import assert from 'node:assert/strict';
import fs from 'node:fs';
import { count, LANG_KEYS, setLang, t } from './i18n.ts';

// Every English text the app passes to t() or count() has a Greek version.
const keys = new Set(LANG_KEYS);
const dir = new URL('.', import.meta.url);
const missing: string[] = [];
for (const f of fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && f !== 'i18n.ts')) {
  const src = fs.readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(/\b(?:t|tr)\((['"])((?:\\.|(?!\1).)+)\1/g)) if (!keys.has(m[2].replace(/\\\\/g, '\\'))) missing.push(`${f}: ${m[2]}`);
  for (const m of src.matchAll(/count\([^,]+, '([^']+)', '([^']+)'\)/g)) for (const k of [m[1], m[2]]) if (!keys.has(k)) missing.push(`${f}: ${k}`);
}
// Texts the main process sends as labels ({ t: '…' }) in electron/tools/.
const tools = new URL('../electron/tools/', import.meta.url);
for (const f of fs.readdirSync(tools).filter((f) => f.endsWith('.ts'))) {
  const src = fs.readFileSync(new URL(f, tools), 'utf8');
  for (const m of src.matchAll(/\bt: (['"])((?:\\.|(?!\1).)+)\1/g)) if (!keys.has(m[2])) missing.push(`tools/${f}: ${m[2]}`);
}
assert.deepEqual(missing, []);

(globalThis as any).document = { documentElement: {} };
assert.equal(t('Deny'), 'Deny');
setLang('el');
assert.equal(t('Deny'), 'Άρνηση');
assert.equal(count(3, '1 step', '{n} steps'), '3 βήματα');
assert.equal(t('Allow Clickwhisper on {name}?', { name: 'wetter.com' }), 'Να επιτρέπεται το Clickwhisper στο wetter.com;');
assert.equal(t('not in the list'), 'not in the list');
console.log('i18n self-check ok');

// Tool steps in Greek
{
  const { setLang: sl, step } = await import('./i18n.ts');
  (globalThis as any).document = { documentElement: {} };
  sl('el');
  const eq = (a: string, b: string) => { if (step(a) !== b) throw new Error(`step("${a}") = "${step(a)}", expected "${b}"`); };
  eq('Click at 412, 300 in Αριθμομηχανή', 'Κλικ στο 412, 300 (Αριθμομηχανή)');
  eq('Double-click at 1, 2', 'Διπλό κλικ στο 1, 2');
  eq('Type "10+392=" in Αριθμομηχανή', 'Πληκτρολόγηση «10+392=» (Αριθμομηχανή)');
  eq('Press cmd+c in Finder', 'Πλήκτρο cmd+c (Finder)');
  eq('Scroll down at 5, 6 in Notes', 'Κύλιση κάτω στο 5, 6 (Notes)');
  eq('Open Calculator', 'Άνοιγμα Calculator');
  eq('Take a screenshot', 'Στιγμιότυπο οθόνης');
  eq('Navigate to wttr.in', 'Navigate to wttr.in');
  eq('Read CLAUDE.md', 'Ανάγνωση CLAUDE.md');
  eq('Allowed automatically: Fake: get_time', 'Επιτράπηκε αυτόματα: Fake: get_time');
  eq('Read CLAUDE.md: x', 'Ανάγνωση CLAUDE.md: x');
  sl('en');
  eq('Open Calculator', 'Open Calculator');
  console.log('i18n steps ok');
}
