/* Skills and plugins: the parts that need no Electron, so skills-lib.test.mts can run them. */
import fs from 'node:fs';
import path from 'node:path';

/** Front matter of a SKILL.md or command file: `---\nname: x\ndescription: y\n---`. Simple `key: value` lines only. */
export function frontMatter(md: string): { meta: Record<string, string>; body: string } {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  if (!m) return { meta: {}, body: md };
  const meta: Record<string, string> = {};
  let key = '';
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) { key = kv[1].toLowerCase(); meta[key] = unquote(kv[2]); }
    else if (key && /^\s+\S/.test(line)) meta[key] = (meta[key] + ' ' + line.trim()).trim(); // folded continuation
  }
  return { meta, body: md.slice(m[0].length) };
}
const unquote = (v: string) => { const s = v.trim(); return /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s.replace(/^[>|]-?$/, ''); };

/** Lower-case, letters/digits/dashes: the form skill, plugin and command names are used in. */
export const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

export type SkillInfo = { name: string; description: string; dir: string };
export type CommandInfo = { name: string; description: string; file: string };
export type PluginInfo = { name: string; description: string; version: string; dir: string; skills: SkillInfo[]; commands: CommandInfo[]; servers: Record<string, ServerCfg> };
export type ServerCfg = { command?: string; args?: string[]; env?: Record<string, string>; url?: string };

const SKIP = new Set(['node_modules', '.git', '__MACOSX']);
/** Real directories under root up to `depth` levels (symlinks are never followed). */
function dirsUnder(root: string, depth: number): string[] {
  const out: string[] = [root];
  if (depth <= 0) return out;
  for (const e of safeList(root)) {
    if (e.isDirectory() && !SKIP.has(e.name)) out.push(...dirsUnder(path.join(root, e.name), depth - 1));
  }
  return out;
}
const safeList = (d: string) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };

/** A skill folder (one with SKILL.md) → its info; null when the file is missing or has no description. */
export function readSkill(dir: string): SkillInfo | null {
  const file = path.join(dir, 'SKILL.md');
  if (!isPlainFile(file)) return null;
  const { meta } = frontMatter(fs.readFileSync(file, 'utf8'));
  const name = slug(meta.name || path.basename(dir));
  if (!name || !meta.description) return null;
  return { name, description: meta.description.slice(0, 1024), dir };
}

/** Every skill folder under root (root itself included), up to 4 levels down. */
export const findSkills = (root: string): SkillInfo[] =>
  dirsUnder(root, 4).map(readSkill).filter((s): s is SkillInfo => !!s);

/** Plugin roots under root: folders with .claude-plugin/plugin.json, up to 4 levels down. */
export const findPluginRoots = (root: string): string[] =>
  dirsUnder(root, 4).filter((d) => isPlainFile(path.join(d, '.claude-plugin', 'plugin.json')));

/** A plugin folder → its skills, commands and connectors (Claude Code plugin layout). */
export function readPlugin(dir: string, fallbackName = ''): PluginInfo {
  let manifest: any = {};
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')); } catch { /* skills-only folder */ }
  const name = slug(String(manifest.name || fallbackName || path.basename(dir)));
  const skills = findSkills(path.join(dir, 'skills'));
  if (!skills.length && !isDir(path.join(dir, 'skills'))) skills.push(...findSkills(dir)); // a bare folder of skills
  const commands: CommandInfo[] = [];
  const cmdDir = path.join(dir, 'commands');
  for (const e of safeList(cmdDir)) {
    const file = path.join(cmdDir, e.name);
    if (!e.isFile() || !e.name.endsWith('.md')) continue;
    const { meta } = frontMatter(fs.readFileSync(file, 'utf8'));
    commands.push({ name: slug(e.name.slice(0, -3)), description: (meta.description ?? '').slice(0, 300), file });
  }
  let servers: Record<string, ServerCfg> = {};
  const raw = manifest.mcpServers && typeof manifest.mcpServers === 'object' ? manifest.mcpServers : readJson(path.join(dir, '.mcp.json'));
  const map = raw?.mcpServers ?? raw;
  if (map && typeof map === 'object') servers = mcpServers(map, dir);
  return {
    name, description: String(manifest.description ?? '').slice(0, 300), version: String(manifest.version ?? ''), dir,
    skills, commands, servers,
  };
}
const readJson = (f: string) => { try { return isPlainFile(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch { return null; } };

/** `.mcp.json` servers → connector settings; ${CLAUDE_PLUGIN_ROOT} becomes the plugin's folder. */
export function mcpServers(map: Record<string, any>, root: string): Record<string, ServerCfg> {
  const sub = (s: unknown) => String(s ?? '').replaceAll('${CLAUDE_PLUGIN_ROOT}', root);
  const out: Record<string, ServerCfg> = {};
  for (const [k, v] of Object.entries(map).slice(0, 20)) {
    if (!v || typeof v !== 'object') continue;
    if (typeof v.url === 'string' && /^https?:\/\//.test(v.url)) out[k] = { url: v.url };
    else if (typeof v.command === 'string' && v.command) {
      const env: Record<string, string> = {};
      for (const [ek, ev] of Object.entries(v.env ?? {})) env[ek] = sub(ev);
      out[k] = { command: sub(v.command), args: Array.isArray(v.args) ? v.args.map(sub) : [], env };
    }
  }
  return out;
}

/** A command file's prompt with the person's words put in ($ARGUMENTS, or added at the end when the file has no place for them). */
export function expandCommand(md: string, args: string): string {
  const { body } = frontMatter(md);
  const a = args.trim();
  if (/\$ARGUMENTS|\$\d/.test(body)) {
    const parts = a.split(/\s+/);
    return body.replaceAll('$ARGUMENTS', a).replace(/\$(\d)/g, (_m, n) => parts[Number(n) - 1] ?? '').trim();
  }
  return a ? `${body.trim()}\n\n${a}` : body.trim();
}

/** "/name rest" → [name, rest]; null when the text is not a slash command. */
export function parseSlash(text: string): [string, string] | null {
  const m = /^\/([a-z0-9][a-z0-9:-]{0,80})(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return m ? [m[1].toLowerCase(), m[2] ?? ''] : null;
}

/** "owner/repo", "github.com/owner/repo" or ".../tree/branch/sub/dir" → the parts, else null. */
export function parseGithub(input: string): { owner: string; repo: string; ref?: string; sub?: string } | null {
  const s = input.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const m = /^(?:github\.com\/)?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:\/tree\/([^/]+)(?:\/(.+))?)?$/.exec(s);
  if (!m || m[2] === '.' || m[2] === '..') return null;
  const sub = m[4]?.split('/').filter(Boolean);
  if (sub?.some((p) => p === '..' || p === '.')) return null;
  return { owner: m[1], repo: m[2], ref: m[3], sub: sub?.join('/') };
}

/** A path inside `root`, or null if it would leave it (also through a symlink). */
export function inside(root: string, rel: string): string | null {
  const p = path.resolve(root, rel);
  if (p !== root && !p.startsWith(root + path.sep)) return null;
  try {
    const real = fs.realpathSync(p), realRoot = fs.realpathSync(root);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) return null;
  } catch { return null; }
  return p;
}

/** Throws if an unpacked tree holds a symlink or is too big: downloaded files must not point outside or fill the disk. */
export function checkTree(root: string, maxBytes = 50 << 20, maxFiles = 3000) {
  let bytes = 0, files = 0;
  const walk = (d: string) => {
    for (const e of safeList(d)) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) throw new Error(`The package holds a link (${e.name}), which is not allowed.`);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { bytes += fs.statSync(p).size; if (++files > maxFiles || bytes > maxBytes) throw new Error('The package is too big.'); }
    }
  };
  walk(root);
}

/** The files of a skill folder (relative paths), for the model to know what it can read. */
export function listFiles(root: string, max = 200): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const e of safeList(d)) {
      if (out.length >= max || SKIP.has(e.name)) return;
      if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + '/');
      else if (e.isFile()) out.push(rel + e.name);
    }
  };
  walk(root, '');
  return out;
}

const isPlainFile = (f: string) => { try { return fs.lstatSync(f).isFile(); } catch { return false; } };
const isDir = (f: string) => { try { return fs.lstatSync(f).isDirectory(); } catch { return false; } };
