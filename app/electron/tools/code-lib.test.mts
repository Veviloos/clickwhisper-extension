import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dangerous, noAskInEdits, editText, firstWord, listFiles, readText, rel, rememberable, resolveInside, runCommand, searchFiles } from './code-lib.ts';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-code-')));
const root = path.join(tmp, 'proj');
const outside = path.join(tmp, 'secret');
fs.mkdirSync(path.join(root, 'src'), { recursive: true });
fs.mkdirSync(path.join(root, 'node_modules', 'x'), { recursive: true });
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, 'key.txt'), 'top secret');
fs.writeFileSync(path.join(root, 'src', 'app.ts'), 'const a = 1;\nconst b = 2;\nconst a2 = 1;\n');
fs.writeFileSync(path.join(root, 'node_modules', 'x', 'i.js'), 'const a = 1;');
fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([1, 0, 2, 3]));
fs.symlinkSync(outside, path.join(root, 'out-link'));                    // folder link out
fs.symlinkSync(path.join(outside, 'key.txt'), path.join(root, 'key'));    // file link out
fs.symlinkSync(path.join(outside, 'nope.txt'), path.join(root, 'dangling')); // broken link out
fs.symlinkSync(path.join(root, 'src'), path.join(root, 'src-link'));     // link that stays inside

const rejects = (p: string) => assert.rejects(resolveInside(root, p), undefined, p);

// Paths inside
assert.equal(await resolveInside(root, ''), root);
assert.equal(await resolveInside(root, 'src/app.ts'), path.join(root, 'src/app.ts'));
assert.equal(await resolveInside(root, 'new/dir/f.txt'), path.join(root, 'new/dir/f.txt'));
assert.equal(await resolveInside(root, path.join(root, 'src')), path.join(root, 'src'));
assert.equal(await resolveInside(root, 'src/../src/app.ts'), path.join(root, 'src/app.ts'));
assert.equal(await resolveInside(root, 'src-link/app.ts'), path.join(root, 'src/app.ts'));
assert.equal(await resolveInside(path.join(root, 'src', '..'), 'src'), path.join(root, 'src')); // root given unnormalized
// Paths out
await rejects('..');
await rejects('../secret/key.txt');
await rejects('src/../../secret');
await rejects(outside);
await rejects('/etc/passwd');
await rejects('out-link');
await rejects('out-link/key.txt');
await rejects('out-link/new/file.txt');
await rejects('key');
await rejects('dangling');
await rejects('a\0b');
// A sibling folder whose name starts with the root's name
fs.mkdirSync(root + '2');
await rejects('../proj2');
// Root itself reached through a link: still fine
fs.symlinkSync(root, path.join(tmp, 'proj-link'));
assert.equal(await resolveInside(path.join(tmp, 'proj-link'), 'src'), path.join(root, 'src'));
assert.equal(await rel(path.join(tmp, 'proj-link'), path.join(root, 'src/app.ts')), path.join('src', 'app.ts'));

// list
const ls = await listFiles(root);
assert.ok(ls.includes('src/') && ls.includes('src/app.ts') && ls.includes('bin.dat'));
assert.ok(!ls.some((l) => l.startsWith('node_modules')));
assert.ok(!(await listFiles(root, 1)).includes('src/app.ts'));
assert.equal((await listFiles(root, 2, 3)).length, 4); // 3 + the "stopped" line

// read
const r = await readText(path.join(root, 'src/app.ts'));
assert.match(r, /^ {5}1\tconst a = 1;\n {5}2\tconst b = 2;/);
assert.match(await readText(path.join(root, 'src/app.ts'), 2, 1), /^ {5}2\tconst b = 2;\n… \(4 lines in all; read on with offset 3\)/);
await assert.rejects(readText(path.join(root, 'bin.dat')), /not text/);
await assert.rejects(readText(path.join(root, 'src')), /not a file/);
fs.writeFileSync(path.join(root, 'big.txt'), ('x'.repeat(99) + '\n').repeat(5000)); // 500 KB
const big = await readText(path.join(root, 'big.txt'), 1, 10000);
assert.ok(big.length <= 200_000 + 100 && /read on with offset \d+/.test(big));

// edit
assert.deepEqual(editText('a b a', 'b', 'c\nd'), { text: 'a c\nd a', count: 1, added: 2, removed: 1 });
assert.throws(() => editText('a b a', 'a', 'x'), /matches 2 places/);
assert.equal(editText('a b a', 'a', 'x', true).text, 'x b x');
assert.throws(() => editText('a b', 'z', 'x'), /not found/);
assert.throws(() => editText('a b', '', 'x'), /empty/);
assert.equal(editText('$& $1', '$&', '$$').text, '$$ $1'); // no replace() pattern surprises

// search
const hits = await searchFiles(root, root, 'const a');
assert.deepEqual(hits, ['src/app.ts:1: const a = 1;', 'src/app.ts:3: const a2 = 1;']);
assert.deepEqual(await searchFiles(root, path.join(root, 'src/app.ts'), 'b ='), ['src/app.ts:2: const b = 2;']);
assert.equal((await searchFiles(root, root, 'x', 2)).length, 3);
assert.throws(() => new RegExp('('));
await assert.rejects(searchFiles(root, root, '('));

// commands (zsh on the Mac; /bin/sh here)
const sh = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
let c = await runCommand('echo hi; echo err >&2; pwd; exit 3', { cwd: root, shell: sh, timeoutMs: 5000 });
assert.equal(c.code, 3);
assert.match(c.out, /hi/); assert.match(c.out, /err/); assert.ok(c.out.includes(root));
c = await runCommand('i=0; while [ $i -lt 20000 ]; do echo line$i; i=$((i+1)); done', { cwd: root, shell: sh, timeoutMs: 20000, cap: 1000 });
assert.equal(c.code, 0);
assert.ok(c.out.length <= 1000 + 40 && c.out.startsWith('… (earlier output cut)') && c.out.trimEnd().endsWith('line19999'));
let t0 = Date.now();
c = await runCommand('sleep 30 & sleep 30; echo never', { cwd: root, shell: sh, timeoutMs: 300 });
assert.ok(c.timedOut && !c.out.includes('never') && Date.now() - t0 < 5000);
const ac = new AbortController();
t0 = Date.now();
setTimeout(() => ac.abort(), 200);
c = await runCommand('sleep 30', { cwd: root, shell: sh, timeoutMs: 60000, signal: ac.signal });
assert.ok(c.stopped && Date.now() - t0 < 5000);
c = await runCommand('true', { cwd: root, shell: '/no/such/shell', timeoutMs: 1000 });
assert.equal(c.code, null); assert.match(c.out, /ENOENT/);

// permission helpers
assert.equal(firstWord('  npm test'), 'npm');
for (const d of ['sudo ls', 'rm -rf /', 'rm -rf / ', 'rm -fr /*', 'rm -r -f ~', 'rm -rf $HOME', 'ls; rm -rf /', 'rm -rf "/"']) assert.ok(dangerous(d), d);
for (const d of ['rm -rf ./build', 'rm -rf dist', 'npm test', 'rm -rf /tmp/x', 'pseudosudo']) assert.ok(!dangerous(d), d);
assert.ok(rememberable('npm test'));
for (const d of ['ls -la', 'git status', 'mkdir src', 'mv a b', 'find . -name x', 'cat a.txt']) assert.ok(noAskInEdits(d), d);
for (const d of ['npm test', 'git push', 'find . -delete', 'rm a', 'cat a | sh', 'ls > x', 'sudo ls', 'curl x',
  'cp a ~/.zshrc', 'mv a /etc/x', 'cp a ../b', 'mkdir ../../x', 'touch $HOME/x', 'git branch -D main', 'git remote add x y',
  'git diff --output=x', 'git log -o x', 'find . -fprintf x y', 'find . -fls x', 'tree -o x']) assert.ok(!noAskInEdits(d), d);
for (const d of ['mv -f src/a.js src/b.js', 'cp -r lib lib2', 'mkdir -p a/b']) assert.ok(noAskInEdits(d), d);
for (const d of ['npm test && curl x', 'npm test; rm x', 'npm test | sh', 'npm $(curl x)', 'npm `id`', 'npm > /etc/x', 'sudo npm', '']) assert.ok(!rememberable(d), d);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('code-lib: all checks passed');

// Line diff
{
  const { lineDiff } = await import('./code-lib.ts');
  assert.equal(lineDiff('a\nb\nc', 'a\nb\nc'), '');
  assert.equal(lineDiff('a\nb\nc', 'a\nB\nc'), '@@ -1 +1 @@\n a\n-b\n+B\n c');
  assert.equal(lineDiff('', 'x\ny'), '@@ -1 +1 @@\n+x\n+y');
  const before = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n');
  const after = before.replace('l2\n', 'L2\n').replace('l25\n', '');
  const d = lineDiff(before, after);
  assert.equal(d.split('\n').filter((l) => l.startsWith('@@')).length, 2, 'two far-apart changes → two hunks');
  assert.ok(d.includes('-l2\n+L2') && d.includes('-l25'));
  assert.match(lineDiff('x', Array.from({ length: 4000 }, () => 'y').join('\n')), /large change/);
  console.log('diff ok');
}
