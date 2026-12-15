/** Pure helpers for the Code tools (no electron): paths kept inside the chat's folder, file reads, edits, search, commands. */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const SKIP = new Set(['node_modules', '.git']);
export const READ_CAP = 200_000;
export const OUT_CAP = 30_000;

const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/**
 * The real absolute path of `p` (relative to root or absolute), or throws if it leaves root.
 * Realpaths the deepest existing parent, so symlinks pointing out of the folder are refused too.
 * shortcut: checked before use, not atomically (a link swapped in between is not caught); fine for a person's own folder.
 */
export async function resolveInside(root: string, p: string): Promise<string> {
  const realRoot = await fs.realpath(root);
  if (typeof p !== 'string' || p.includes('\0')) throw new Error('Bad path.');
  let cur = path.resolve(realRoot, p || '.');
  const rest: string[] = [];
  for (;;) {
    try {
      const real = path.join(await fs.realpath(cur), ...rest);
      if (!inside(realRoot, real)) throw new Error(`${p} is outside the chat's folder.`);
      return real;
    } catch (e: any) {
      if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') throw e;
      // A link whose target is missing: writing through it could land anywhere.
      if (await fs.lstat(cur).then(() => true, () => false)) throw new Error(`${p} is a broken link.`);
      const up = path.dirname(cur);
      if (up === cur) throw new Error(`${p} is outside the chat's folder.`);
      rest.unshift(path.basename(cur));
      cur = up;
    }
  }
}

/** Path shown to the person and the model: relative to the folder. */
export const rel = async (root: string, abs: string) => path.relative(await fs.realpath(root), abs) || '.';

/** Files and folders under dir (folders end in /), skipping node_modules and .git. */
export async function listFiles(dir: string, depth = 2, cap = 500): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, pre: string, left: number) => {
    const ents = (await fs.readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      if (out.length >= cap) return;
      if (SKIP.has(e.name)) continue;
      const name = pre + e.name;
      if (e.isDirectory()) {
        out.push(name + '/');
        if (left > 1) await walk(path.join(d, e.name), name + '/', left - 1);
      } else out.push(name);
    }
  };
  await walk(dir, '', Math.max(1, Math.min(depth, 10)));
  if (out.length >= cap) out.push(`… (stopped at ${cap} entries)`);
  return out;
}

const isBinary = (b: Buffer) => b.subarray(0, 8000).includes(0);

/** Lines offset..offset+limit-1 (from 1) with line numbers; text files only, output capped at READ_CAP. */
export async function readText(file: string, offset = 1, limit = 2000): Promise<string> {
  const st = await fs.stat(file);
  if (!st.isFile()) throw new Error('That is not a file.');
  if (st.size > 20e6) throw new Error('That file is too big to read (over 20 MB).');
  const buf = await fs.readFile(file);
  if (isBinary(buf)) throw new Error('That file is not text.');
  const lines = buf.toString('utf8').split('\n');
  const from = Math.max(1, Math.floor(offset));
  let out = '';
  let i = from;
  for (; i < from + Math.max(1, Math.floor(limit)) && i <= lines.length; i++) {
    const line = `${String(i).padStart(6)}\t${lines[i - 1]}\n`;
    if (out.length + line.length > READ_CAP) break;
    out += line;
  }
  if (i <= lines.length) out += `… (${lines.length} lines in all; read on with offset ${i})\n`;
  return out || '(empty)';
}

const lineCount = (s: string) => (s ? s.split('\n').length : 0);

/** Replaces old with new: exactly one match unless all. Throws with what went wrong. */
export function editText(text: string, oldText: string, newText: string, all = false) {
  if (!oldText) throw new Error('old_text is empty.');
  const n = text.split(oldText).length - 1;
  if (n === 0) throw new Error('old_text was not found in the file. Read the file and copy the text exactly.');
  if (n > 1 && !all) throw new Error(`old_text matches ${n} places. Add more surrounding text, or set replace_all.`);
  return { text: text.split(oldText).join(newText), count: n, added: lineCount(newText) * n, removed: lineCount(oldText) * n };
}

/** Lines matching a regex in text files under dir: "path:line: text". */
export async function searchFiles(root: string, dir: string, pattern: string, cap = 200): Promise<string[]> {
  // shortcut: a pathological regex can still run slowly on a big file; add a worker with a timeout if that bites.
  const re = new RegExp(pattern);
  const out: string[] = [];
  const realRoot = await fs.realpath(root);
  const walk = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      if (out.length >= cap || SKIP.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { await walk(p); continue; }
      if (!e.isFile()) continue; // links are not followed
      const st = await fs.stat(p);
      if (st.size > 2e6) continue;
      const buf = await fs.readFile(p);
      if (isBinary(buf)) continue;
      buf.toString('utf8').split('\n').forEach((line, i) => {
        if (out.length < cap && re.test(line)) out.push(`${path.relative(realRoot, p)}:${i + 1}: ${line.slice(0, 300)}`);
      });
    }
  };
  const st = await fs.stat(dir);
  if (st.isDirectory()) await walk(dir);
  else if (st.isFile()) {
    (await fs.readFile(dir, 'utf8')).split('\n').forEach((line, i) => {
      if (out.length < cap && re.test(line)) out.push(`${path.relative(realRoot, dir)}:${i + 1}: ${line.slice(0, 300)}`);
    });
  }
  if (out.length >= cap) out.push(`… (stopped at ${cap} matches)`);
  return out;
}

export type RunOut = { code: number | null; out: string; timedOut: boolean; stopped: boolean };

/** Runs `shell -lc command` in cwd; output (stdout+stderr) keeps the last `cap` characters. Kills the whole process group on timeout or abort. */
export function runCommand(command: string, o: { cwd: string; shell?: string; timeoutMs: number; signal?: AbortSignal; cap?: number }): Promise<RunOut> {
  const cap = o.cap ?? OUT_CAP;
  return new Promise((resolve) => {
    let out = '';
    let timedOut = false, stopped = false, cut = false;
    const child = spawn(o.shell ?? '/bin/zsh', ['-lc', command], { cwd: o.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const add = (d: Buffer) => {
      out += d.toString('utf8');
      if (out.length > cap * 2) { out = out.slice(-cap); cut = true; }
    };
    child.stdout!.on('data', add);
    child.stderr!.on('data', add);
    const kill = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs);
    const onAbort = () => { stopped = true; kill(); };
    if (o.signal?.aborted) onAbort(); else o.signal?.addEventListener('abort', onAbort);
    const end = (code: number | null, err?: Error) => {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      if (err) out += `\n${err.message}`;
      if (out.length > cap) { out = out.slice(-cap); cut = true; }
      resolve({ code, out: (cut ? '… (earlier output cut)\n' : '') + out, timedOut, stopped });
    };
    child.on('error', (err) => end(null, err));
    child.on('close', (code) => end(code));
  });
}

/** Commands that always ask and are never remembered: sudo, or rm -r/-f on /, ~ or $HOME. */
export const dangerous = (cmd: string) =>
  /\bsudo\b/.test(cmd) || /\brm\s+(-\S+\s+)*-\S*[rRf]\S*\s+(-\S+\s+)*("|')?(\/|~|\$HOME|\$\{HOME\})("|')?(\/?\*?)?(\s|;|&|\||$)/.test(cmd);

/** The command's first word ("npm" in "npm test"). */
export const firstWord = (cmd: string) => cmd.trim().split(/\s+/)[0] ?? '';

/** Only plain commands may run on a remembered "always": no chaining, pipes, substitution or redirection that could smuggle in another program. */
export const rememberable = (cmd: string) => !!firstWord(cmd) && !dangerous(cmd) && !/[;&|`$<>\n\\()]/.test(cmd);

const READS = new Set(['ls', 'cat', 'head', 'tail', 'pwd', 'wc', 'grep', 'rg', 'stat', 'du', 'which', 'echo', 'diff']);
const GIT_READS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame']);
const FILE_OPS = new Set(['mkdir', 'touch', 'mv', 'cp']);
/** A path argument that stays inside the folder: relative, no "..", no ~ or $. */
const localArg = (arg: string) => !/^[/~]/.test(arg) && !arg.split('/').includes('..') && !arg.includes('$');
/**
 * Like Claude Code's "Accept edits": read-only commands, and the common file commands (mkdir, touch, mv, cp) on paths inside
 * the folder, run without asking. Only plain commands count (no chaining, pipes or redirection); options that write
 * (git --output, find -delete/-exec/-fprint…) still ask.
 */
export function noAskInEdits(cmd: string) {
  if (!rememberable(cmd)) return false;
  const [w, ...args] = cmd.trim().split(/\s+/);
  if (FILE_OPS.has(w)) return args.filter((a) => !a.startsWith('-')).every(localArg);
  if (READS.has(w)) return true;
  if (w === 'git') return GIT_READS.has(args[0] ?? '') && !args.some((a) => a.startsWith('--output') || a === '-o');
  if (w === 'find') return !/\s-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b/.test(cmd);
  return false;
}

/** Marks a diff step or permission text, so the window draws it in colour (green added, red removed). */
export const DIFF_MARK = '@@diff ';

/**
 * Line diff of before → after like `diff -u`: hunks with 3 lines of context, "+" added, "-" removed, " " kept.
 * shortcut: plain LCS table, so files over 3000 lines (either side) only get a summary; upgrade to Myers if that bites.
 */
export function lineDiff(before: string, after: string, context = 3, maxLines = 400): string {
  const a = before === '' ? [] : before.split('\n'), b = after === '' ? [] : after.split('\n');
  if (a.length > 3000 || b.length > 3000) return `(large change: ${a.length} → ${b.length} lines)`;
  // LCS lengths from the end, then walk forward.
  const w = b.length + 1, dp = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  }
  const ops: { op: ' ' | '-' | '+'; s: string; ai: number; bi: number }[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { ops.push({ op: ' ', s: a[i], ai: i, bi: j }); i++; j++; }
    // Removed lines before added ones, like diff -u.
    else if (i < a.length && (j >= b.length || dp[(i + 1) * w + j] >= dp[i * w + j + 1])) { ops.push({ op: '-', s: a[i], ai: i, bi: j }); i++; }
    else { ops.push({ op: '+', s: b[j], ai: i, bi: j }); j++; }
  }
  const out: string[] = [];
  for (let k = 0; k < ops.length;) {
    if (ops[k].op === ' ') { k++; continue; }
    let start = Math.max(0, k - context), end = k;
    // Extend the hunk while changes come within 2×context lines of each other.
    for (;;) {
      while (end < ops.length && ops[end].op !== ' ') end++;
      let next = end;
      while (next < ops.length && ops[next].op === ' ' && next - end < context * 2) next++;
      if (next < ops.length && ops[next].op !== ' ') { end = next; continue; }
      end = Math.min(ops.length, end + context);
      break;
    }
    const first = ops[start];
    out.push(`@@ -${first.ai + 1} +${first.bi + 1} @@`);
    for (let m = start; m < end; m++) out.push(ops[m].op + ops[m].s);
    k = end;
  }
  if (out.length > maxLines) return [...out.slice(0, maxLines), `… (${out.length - maxLines} more diff lines)`].join('\n');
  return out.join('\n');
}
