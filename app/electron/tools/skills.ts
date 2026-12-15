/* Skills and plugins, like the Claude app: a skill is a folder with SKILL.md that the model reads only when a task needs it;
   a plugin bundles skills, "/" commands and connectors. Both live in the app's data folder. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow, dialog, ipcMain } from 'electron';
import { addPluginServers, removePluginServers } from './connectors';
import { store } from './setup';
import {
  checkTree, expandCommand, findPluginRoots, findSkills, inside, listFiles, parseGithub, parseSlash, readPlugin, readSkill,
  type PluginInfo, type SkillInfo,
} from './skills-lib';
import { fail, ok, type ToolDef } from './types';

const execP = promisify(execFile);
const skillsDir = () => path.join(store.dataDir, 'skills');
const pluginsDir = () => path.join(store.dataDir, 'plugins');
const off = (k: 'skillsOff' | 'pluginsOff'): string[] => (Array.isArray(store.readData()[k]) ? store.readData()[k] : []);
const setOff = (k: 'skillsOff' | 'pluginsOff', key: string, on: boolean) =>
  store.writeData({ [k]: on ? off(k).filter((x) => x !== key) : [...new Set([...off(k), key])] });

const subdirs = (d: string) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name)); } catch { return []; } };
const plugins = (): PluginInfo[] => (store.shot ? [] : subdirs(pluginsDir()).map((d) => readPlugin(d)));
const ownSkills = (): SkillInfo[] => (store.shot ? [] : subdirs(skillsDir()).map(readSkill).filter((s): s is SkillInfo => !!s));

type Skill = SkillInfo & { key: string; source: string; enabled: boolean };
/** Every skill: your own as "name", a plugin's as "plugin:name". A plugin's skills are on only while the plugin is. */
function allSkills(): Skill[] {
  const sOff = off('skillsOff'), pOff = off('pluginsOff');
  const out: Skill[] = ownSkills().map((s) => ({ ...s, key: s.name, source: '', enabled: !sOff.includes(s.name) }));
  for (const p of plugins()) for (const s of p.skills) {
    const key = `${p.name}:${s.name}`;
    out.push({ ...s, key, source: p.name, enabled: !pOff.includes(p.name) && !sOff.includes(key) });
  }
  return out;
}

export function skillsPrompt(): string {
  const on = allSkills().filter((s) => s.enabled);
  if (!on.length) return '';
  return 'Skills you have (folders of instructions for a kind of task). When a task fits one, read it with the skill tool first and follow it; '
    + 'read several if several fit. Do not read skills the task does not need.\n'
    + on.map((s) => `- ${s.key}: ${s.description}`).join('\n');
}

export const skillTools: ToolDef[] = [{
  name: 'skill',
  description: 'Read one of your skills (its SKILL.md, or another file in its folder) before doing a task it covers.',
  schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The skill, as listed (e.g. "pdf" or "marketing:seo-audit").' },
      file: { type: 'string', description: 'Optional: a file inside the skill\'s folder that SKILL.md points to, e.g. "reference.md".' },
    },
    required: ['name'],
  },
  title: () => ({ t: 'Read a skill' }),
  detail: (a) => [a?.name, a?.file].filter(Boolean).join(' · '),
  available: () => allSkills().some((s) => s.enabled),
  quiet: false,
  run: async (a, ctx) => {
    const s = allSkills().find((x) => x.key === String(a?.name ?? '').trim().toLowerCase() && x.enabled);
    if (!s) return fail('No skill with that name is on. Use a name from the list.');
    const rel = String(a?.file ?? 'SKILL.md').trim() || 'SKILL.md';
    const file = inside(s.dir, rel);
    if (!file || !fs.statSync(file).isFile()) return fail(`No file "${rel}" in this skill. Its files: ${listFiles(s.dir).join(', ')}`);
    ctx.step(rel === 'SKILL.md' ? s.key : `${s.key} · ${rel}`);
    const text = fs.readFileSync(file, 'utf8').slice(0, 80_000);
    const others = listFiles(s.dir).filter((f) => f !== 'SKILL.md');
    return ok(rel === 'SKILL.md' && others.length ? `${text}\n\n[Other files in this skill: ${others.join(', ')}]` : text);
  },
}];

/** The person's "/name words": a plugin command's prompt, or "use this skill". Unknown names stay as written. */
export function expandSlash(text: string): string {
  const p = parseSlash(text);
  if (!p) return text;
  const [name, args] = p;
  const pOff = off('pluginsOff');
  for (const pl of plugins()) {
    if (pOff.includes(pl.name)) continue;
    const c = pl.commands.find((x) => x.name === name || `${pl.name}:${x.name}` === name);
    if (c) { try { return expandCommand(fs.readFileSync(c.file, 'utf8'), args); } catch { return text; } }
  }
  const s = allSkills().find((x) => x.enabled && (x.key === name || x.name === name));
  return s ? `Use the skill "${s.key}" (read it with the skill tool first) for this:\n\n${args || '(no further details)'}` : text;
}

/* Installing: from a .skill/.zip file, a folder, or a GitHub repo. Everything is unpacked in a temporary folder and checked first. */
async function unzip(file: string, dest: string) {
  if (process.platform === 'darwin') await execP('/usr/bin/ditto', ['-x', '-k', file, dest], { timeout: 120_000 });
  else await execP('unzip', ['-q', file, '-d', dest], { timeout: 120_000 });
}
async function unpack(src: string): Promise<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clickwhisper-pkg-'));
  if (fs.lstatSync(src).isDirectory()) fs.cpSync(src, path.join(tmp, path.basename(src)), { recursive: true, verbatimSymlinks: true });
  else await unzip(src, tmp);
  checkTree(tmp);
  return tmp;
}
const replaceDir = (from: string, to: string) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
};

async function installSkills(src: string): Promise<string[]> {
  const tmp = await unpack(src);
  try {
    const found = findSkills(tmp);
    if (!found.length) throw new Error('No skill found: a skill is a folder with a SKILL.md that has a name and a description.');
    for (const s of found) replaceDir(s.dir, path.join(skillsDir(), s.name));
    return found.map((s) => s.name);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function installPlugins(tmp: string, fallbackName: string): Promise<string[]> {
  try {
    let roots = findPluginRoots(tmp);
    if (!roots.length) roots = [tmp]; // a repo or folder of plain skills becomes one plugin
    const names: string[] = [];
    for (const r of roots.slice(0, 30)) {
      const p = readPlugin(r, roots.length === 1 ? fallbackName : '');
      if (!p.name || (!p.skills.length && !p.commands.length && !Object.keys(p.servers).length)) continue;
      const dest = path.join(pluginsDir(), p.name);
      replaceDir(r, dest);
      await addPluginServers(p.name, readPlugin(dest).servers);
      names.push(p.name);
    }
    if (!names.length) throw new Error('No plugin found: no skills, commands or connectors in it.');
    return names;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function fromGithub(input: string): Promise<string[]> {
  const g = parseGithub(input);
  if (!g) throw new Error('Write the repo as owner/repo or paste its GitHub address.');
  const res = await fetch(`https://codeload.github.com/${g.owner}/${g.repo}/zip/${g.ref ? encodeURIComponent(g.ref) : 'HEAD'}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(res.status === 404 ? 'That repo was not found (or it is private).' : `GitHub answered ${res.status}.`);
  if (Number(res.headers.get('content-length') ?? 0) > 60 << 20) throw new Error('The package is too big.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 60 << 20) throw new Error('The package is too big.');
  const zip = path.join(os.tmpdir(), `clickwhisper-gh-${Date.now()}.zip`);
  fs.writeFileSync(zip, buf);
  try {
    const tmp = await unpack(zip);
    const top = fs.readdirSync(tmp).length === 1 ? path.join(tmp, fs.readdirSync(tmp)[0]) : tmp; // codeload puts everything in repo-ref/
    const root = g.sub ? inside(top, g.sub) : top;
    if (!root) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('That folder is not in the repo.'); }
    if (root !== tmp) { const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'clickwhisper-pkg-')); fs.cpSync(root, keep, { recursive: true }); fs.rmSync(tmp, { recursive: true, force: true }); return await installPlugins(keep, g.sub ? path.basename(g.sub) : g.repo); }
    return await installPlugins(tmp, g.repo);
  } finally { fs.rmSync(zip, { force: true }); }
}

async function pick(kind: 'skill' | 'plugin'): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const opts = {
    title: kind === 'skill' ? 'Add a skill' : 'Add a plugin',
    properties: ['openFile', 'openDirectory'] as ('openFile' | 'openDirectory')[],
    filters: [{ name: kind === 'skill' ? 'Skill' : 'Plugin', extensions: kind === 'skill' ? ['skill', 'zip'] : ['zip', 'plugin'] }],
  };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : r.filePaths[0] ?? null;
}

const guard = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (_e: unknown, ...a: A) => {
  if (store.shot) throw new Error('Not available in screenshot mode.');
  return f(...a);
};

ipcMain.handle('skills:list', () => allSkills().map((s) => ({ key: s.key, name: s.name, description: s.description, source: s.source, enabled: s.enabled })));
ipcMain.handle('skills:toggle', guard(async (key: unknown, on: unknown) => { if (typeof key === 'string') setOff('skillsOff', key, on === true); }));
ipcMain.handle('skills:remove', guard(async (key: unknown) => {
  const s = ownSkills().find((x) => x.name === key);
  if (s) fs.rmSync(s.dir, { recursive: true, force: true });
}));
ipcMain.handle('skills:add', guard(async () => { const f = await pick('skill'); return f ? installSkills(f) : []; }));

ipcMain.handle('plugins:list', () => {
  const pOff = off('pluginsOff');
  return plugins().map((p) => ({
    name: p.name, description: p.description, version: p.version, enabled: !pOff.includes(p.name),
    skills: p.skills.length, commands: p.commands.length, connectors: Object.keys(p.servers).length,
  }));
});
ipcMain.handle('plugins:toggle', guard(async (name: unknown, on: unknown) => { if (typeof name === 'string') setOff('pluginsOff', name, on === true); }));
ipcMain.handle('plugins:remove', guard(async (name: unknown) => {
  const p = plugins().find((x) => x.name === name);
  if (!p) return;
  await removePluginServers(p.name);
  fs.rmSync(p.dir, { recursive: true, force: true });
}));
ipcMain.handle('plugins:addGithub', guard(async (input: unknown) => fromGithub(String(input ?? ''))));
ipcMain.handle('plugins:addFile', guard(async () => {
  const f = await pick('plugin');
  return f ? installPlugins(await unpack(f), path.basename(f).replace(/\.(zip|plugin)$/, '')) : [];
}));

/** For the "/" menu in the message box: commands of plugins that are on, then skills that are on. */
ipcMain.handle('commands:list', () => {
  const pOff = off('pluginsOff');
  const cmds = plugins().filter((p) => !pOff.includes(p.name)).flatMap((p) => p.commands.map((c) => ({ name: c.name, description: c.description || p.name, kind: 'command' })));
  const skills = allSkills().filter((s) => s.enabled).map((s) => ({ name: s.key, description: s.description, kind: 'skill' }));
  return [...cmds, ...skills];
});

