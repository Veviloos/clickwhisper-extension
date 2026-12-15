// SPDX-License-Identifier: Apache-2.0
// Copyright the project contributors. Licensed under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with the License.
// You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
// Telegram <-> Chrome extension bridge (through a Unix socket and the native host).
// No TCP port: only outbound long polling to api.telegram.org.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APPROVAL_MS = 10 * 60 * 1000;
export const STEP_THROTTLE_MS = 4000;
const LOG_MAX = 5 * 1024 * 1024;
const MAX_DOC = 50 * 1024 * 1024; // Bot API sendDocument limit
const MAX_PHOTO = 10 * 1024 * 1024; // Bot API sendPhoto limit
const MAX_LINE = 64 * 1024 * 1024; // Chrome extension->host limit
const MAX_APP_LINE = 64 * 1024; // the app sends only short commands

/** Reads NDJSON from a socket; drops the connection if a line grows past max. */
function readLines(s, max, onMsg, log) {
  let buf = '';
  s.setEncoding('utf8');
  s.on('data', (chunk) => {
    buf += chunk;
    if (buf.length > max) { log('line too long, dropping connection'); return s.destroy(); }
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { log('bad JSON'); continue; }
      Promise.resolve(onMsg(msg)).catch((e) => log('handler error: ' + e));
    }
  });
  s.on('error', (e) => log('socket error: ' + e));
}
// "default" = the model chosen in the extension's Settings; haiku/sonnet/opus = an Anthropic family; else a model's exact name.
export const MODEL_RE = /^[\w.:/@+-]{1,100}$/;
// No limit unless the owner sets one in config.json: each owner decides what their agent may spend.
const DEFAULT_LIMITS = {};
// Sane ranges for config.json values (a bad value stops startup with a clear message).
const LIMIT_RANGES = { maxMinutes: [1, 1440, true], maxUsd: [0.01, 100, false], maxSteps: [1, 1000, true] };

export function checkLimits(given) {
  if (given === undefined) return { ...DEFAULT_LIMITS };
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Error('config.json: limits must be an object');
  const limits = { ...DEFAULT_LIMITS };
  for (const [key, v] of Object.entries(given)) {
    const range = LIMIT_RANGES[key];
    if (!range) throw new Error(`config.json: unknown limit limits.${key}`);
    const [min, max, int] = range;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) {
      throw new Error(`config.json: limits.${key} = ${JSON.stringify(v)} is not valid (${int ? 'an integer' : 'a number'} from ${min} to ${max})`);
    }
    limits[key] = v;
  }
  return limits;
}
export const PROJECT = JSON.parse(fs.readFileSync(new URL('./project.json', import.meta.url), 'utf8')).name;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// Downloads: a folder of Chrome's own Downloads, where the extension saves a task's files once the owner says Yes.
// shortcut: assumes Chrome saves to ~/Downloads (its default); set CLICKWHISPER_DOWNLOADS if Chrome uses another folder.
export function getPaths(
  base = process.env.CLICKWHISPER_HOME || path.join(os.homedir(), 'clickwhisper'),
  downloads = process.env.CLICKWHISPER_DOWNLOADS || path.join(os.homedir(), 'Downloads', 'clickwhisper'),
) {
  return {
    base,
    config: path.join(base, 'config.json'),
    secrets: path.join(base, 'secrets.env'),
    run: path.join(base, 'run'),
    sock: path.join(base, 'run', 'bridge.sock'),
    appSock: path.join(base, 'run', 'app.sock'),
    log: path.join(base, 'logs', 'bridge.log'),
    downloads,
  };
}

// ---------- log without secrets ----------
export function redact(s, secrets = []) {
  let out = String(s);
  for (const x of secrets) if (x) out = out.split(x).join('[REDACTED]');
  return out
    .replace(/\d{5,}:[A-Za-z0-9_-]{30,}/g, '[REDACTED]') // Telegram bot token
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, '[REDACTED]'); // Anthropic key
}

export function createLogger(file, secrets = []) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return (...parts) => {
    const text = parts.map((p) => (p instanceof Error ? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
    const line = `${new Date().toISOString()} ${redact(text, secrets)}\n`;
    try {
      try { if (fs.statSync(file).size > LOG_MAX) fs.renameSync(file, file + '.1'); } catch {}
      fs.appendFileSync(file, line, { mode: 0o600 });
    } catch { process.stderr.write('bridge: log write failed\n'); }
  };
}

// ---------- settings ----------
function checkPrivate(file) {
  const st = fs.lstatSync(file);
  if (!st.isFile()) throw new Error(`${file}: not a regular file`);
  if (st.mode & 0o077) throw new Error(`${file}: permissions ${(st.mode & 0o777).toString(8)}, needs 600 (chmod 600)`);
}

export function loadSettings(p) {
  checkPrivate(p.config);
  checkPrivate(p.secrets);
  const raw = JSON.parse(fs.readFileSync(p.config, 'utf8'));
  const env = {};
  for (const line of fs.readFileSync(p.secrets, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token || !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error('secrets.env: TELEGRAM_BOT_TOKEN is missing or invalid');
  const ownerId = Number(raw.owner_id);
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) throw new Error('config.json: invalid owner_id');
  const config = {
    owner_id: ownerId,
    model: typeof raw.model === 'string' && MODEL_RE.test(raw.model) ? raw.model : 'default',
    allowlist: Array.isArray(raw.allowlist) ? raw.allowlist.filter((h) => HOST_RE.test(h)) : [],
    limits: checkLimits(raw.limits),
  };
  return { config, token };
}

export function saveConfig(p, config) {
  const tmp = p.config + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, p.config);
}

// ---------- files only from downloads ----------
// Returns {buf, name} or {err}. Never opens anything outside downloads.
const badName = (name) => typeof name !== 'string' || !name || name.length > 255 || /[/\\\0]/.test(name) || name.includes('..') || path.basename(name) !== name;

export async function readDownload(p, name) {
  if (badName(name)) return { err: 'name not allowed' };
  let realDl;
  try {
    // The folder itself must not be a symlink: it could lead anywhere.
    if ((await fsp.lstat(p.downloads)).isSymbolicLink()) return { err: 'downloads folder is a symlink, outside downloads' };
    realDl = await fsp.realpath(p.downloads);
  } catch { return { err: 'downloads folder is missing' }; }
  const full = path.join(realDl, name);
  let fh;
  try {
    fh = await fsp.open(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); // symlink -> ELOOP
  } catch (e) {
    return { err: e.code === 'ELOOP' ? 'symlink' : `cannot open (${e.code})` };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { err: 'not a regular file' };
    if (st.nlink > 1) return { err: 'hard link' }; // could point to a file outside downloads
    if (st.size > MAX_DOC) return { err: 'over 50 MB' };
    if (path.dirname(await fsp.realpath(full)) !== realDl) return { err: 'outside downloads' };
    return { buf: await fh.readFile(), name };
  } finally {
    await fh.close();
  }
}

// Another extension can make Chrome save a download straight into ~/Downloads (not our folder).
// Moves such a file into downloads, never overwriting; returns {name} or {err}.
export async function moveIntoDownloads(p, name, src) {
  if (badName(name) || path.basename(src) !== name) return { err: 'name not allowed' };
  const dl = path.resolve(p.downloads);
  const dir = path.dirname(path.resolve(src));
  if (dir === dl) return { name };
  if (dir !== path.dirname(dl)) return { err: 'saved outside the Downloads folder' };
  let st;
  try { st = await fsp.lstat(src); } catch (e) { return { err: `cannot open (${e.code})` }; }
  if (st.isSymbolicLink()) return { err: 'symlink' };
  if (!st.isFile()) return { err: 'not a regular file' };
  if (st.nlink > 1) return { err: 'hard link' };
  if (st.size > MAX_DOC) return { err: 'over 50 MB' };
  try {
    await fsp.mkdir(dl, { recursive: true });
    if ((await fsp.lstat(dl)).isSymbolicLink()) return { err: 'downloads folder is a symlink, outside downloads' };
  } catch (e) { return { err: `cannot create the downloads folder (${e.code})` }; }
  const { name: stem, ext } = path.parse(name);
  for (let i = 0; i < 100; i++) {
    const to = i ? `${stem} (${i})${ext}` : name;
    if (to.length > 255) break;
    try { await fsp.lstat(path.join(dl, to)); continue; } catch (e) { if (e.code !== 'ENOENT') return { err: `cannot check the name (${e.code})` }; }
    try { await fsp.rename(src, path.join(dl, to)); } catch (e) { return { err: `cannot move (${e.code})` }; }
    return { name: to, moved: true };
  }
  return { err: 'too many files with that name' };
}

// ---------- Telegram ----------
export function telegramApi(token, fetchImpl = fetch) {
  return async (method, body) => {
    const form = body instanceof FormData;
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: form ? undefined : { 'content-type': 'application/json' },
      body: form ? body : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(method === 'getUpdates' ? 70_000 : 60_000),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`);
    return j.result;
  };
}

// Telegram gets plain text (no parse_mode), so drop Markdown bold markers the model adds.
export const plain = (s) => String(s ?? '').replace(/\*\*(.+?)\*\*/gs, '$1').replace(/__(.+?)__/gs, '$1');
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// ---------- approval question: plain words, each thing once ----------
const FORBIDDEN = { payment: 'a payment', password: 'a password', '2fa': 'a security code', permission_grant: 'an access grant' };
const ASK = { site: '🌐 Open', submit: '📝 Submit the form on', send: '✉️ Send on', delete: '🗑 Delete on', upload: '📤 Upload a file to', download: '⬇️ Download a file from' };
const URL_RE = /https?:\/\/[^\s«»"'()<>]+/gi;
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

export function approvalText(kind, url, detail) {
  const host = hostOf(url);
  const lines = [`${Object.hasOwn(ASK, kind) ? ASK[kind] : '❓ Allow this step on'} ${cut(host || url, 100)}?`];
  const d = String(detail ?? '').trim();
  const bare = d.replace(URL_RE, ' ');
  const file = /^Download (.+)$/.exec(d);
  const button = /^click\b[^«]*«([^»]*[^»\s][^»]*)»/i.exec(bare);
  const rest = bare.replace(/^Open a site that is not on the list:/, '').replace(/«\s*»/g, '');
  let clean = rest;
  for (let prev; prev !== clean;) { prev = clean; clean = clean.replace(/\(\s*\)/g, ''); }
  clean = clean.replace(/\s+/g, ' ').replace(/ \)/g, ')').trim();
  if (file && !/https?:\/\//i.test(file[1])) lines.push(`File: ${cut(file[1], 200)}`);
  else if (button) lines.push(`Button: «${cut(button[1].trim(), 150)}»`);
  else if (clean) lines.push(cut(clean, 200));
  // Safety: a form posting to another site must stay visible.
  const away = [...new Set((d.match(URL_RE) ?? []).map(hostOf).filter((h) => h && h !== host))].slice(0, 3);
  for (const h of away) lines.push(`Goes to ${cut(h, 100)}`);
  lines.push('', 'No answer in 10 minutes = No.');
  return lines.join('\n');
}

const HELP = [
  `${PROJECT}: send me a task in plain text and I'll start on it.`,
  '/stop – stop the task',
  '/status – what is happening now',
  '/model – the model; /model default|haiku|sonnet|opus|<name> to switch',
  '/sites – list allowed sites',
  '/sites add <host> · /sites remove <host>',
  '/help – this help',
].join('\n');

// ---------- the bridge ----------
export class Bridge {
  constructor({ config, api, paths, log = () => {}, persist = (c) => saveConfig(paths, c) }) {
    Object.assign(this, { config, api, paths, log, persist });
    this.owner = config.owner_id;
    this.ext = null;
    /** The Mac app's connection, if it is open: tasks from it are answered there, not in Telegram. */
    this.app = null;
    this.task = null;
    this.approvals = new Map();
    /** Files saved on the Mac, waiting for the owner's answer to "send a copy here?". */
    this.copies = new Map();
    this.lastStepAt = 0;
    this.pendingStep = null;
    this.stepTimer = null;
    this.offset = 0;
  }

  async send(text, extra = {}) {
    try { return await this.api('sendMessage', { chat_id: this.owner, text: cut(text, 4000), ...extra }); }
    catch (e) { this.log('sendMessage failed:', e); }
  }

  appSend(msg) {
    if (!this.app) return false;
    this.app.write(JSON.stringify(msg) + '\n');
    return true;
  }

  /** Whether the running task came from the Mac app. */
  get fromApp() { return this.task?.origin === 'app'; }

  extSend(msg) {
    if (!this.ext) return false;
    this.ext.write(JSON.stringify(msg) + '\n');
    return true;
  }

  // ---- Telegram -> bridge ----
  async handleUpdate(u) {
    if (u.callback_query) {
      const cq = u.callback_query;
      if (cq.from?.id !== this.owner || cq.message?.chat?.type !== 'private' || cq.message?.chat?.id !== this.owner) {
        this.log('rejected callback from', cq.from?.id);
        return;
      }
      const m = /^(ap|cp):([0-9a-f]{16}):([yn])$/.exec(cq.data || '');
      const known = m && (m[1] === 'ap' ? this.approvals : this.copies).has(m[2]);
      try { await this.api('answerCallbackQuery', { callback_query_id: cq.id, text: known ? 'OK' : 'Expired or already answered' }); } catch (e) { this.log(e); }
      if (known && m[1] === 'ap') await this.resolveApproval(m[2], m[3] === 'y', false);
      if (known && m[1] === 'cp') await this.resolveCopy(m[2], m[3] === 'y', false);
      return;
    }
    const msg = u.message;
    if (!msg) return;
    if (msg.from?.id !== this.owner || msg.chat?.type !== 'private' || msg.chat?.id !== this.owner) {
      this.log('rejected message from', msg.from?.id, 'chat', msg.chat?.id);
      return;
    }
    if (typeof msg.text !== 'string' || !msg.text.trim()) return this.send('I only take text messages.');
    return this.handleText(msg.text.trim());
  }

  async handleText(text) {
    if (!text.startsWith('/')) return this.startTask(text);
    const [rawCmd, ...args] = text.split(/\s+/);
    const cmd = rawCmd.split('@')[0].toLowerCase();
    switch (cmd) {
      case '/start':
      case '/help': return this.send(HELP);
      case '/stop':
        if (!this.task) return this.send('No task is running.');
        if (this.fromApp) await this.send('⏹ Stopped the task that was started in the app.');
        return this.stopTask('Stopped (/stop).');
      case '/status': {
        const ext = this.ext ? 'connected' : 'NOT connected';
        if (!this.task) return this.send(`No task running. Extension: ${ext}. Model: ${this.config.model}.`);
        const sec = Math.round((Date.now() - this.task.startedAt) / 1000);
        this.extSend({ type: 'status_request' });
        return this.send(`Running: "${cut(this.task.text, 200)}" for ${sec}s. Extension: ${ext}.`);
      }
      case '/model': {
        const m = args[0] || '';
        if (!m) return this.send(`Model: ${this.config.model}.\nTo switch: /model default (the one chosen in the extension), /model haiku|sonnet|opus, or /model <exact name from the extension's Settings>.`);
        if (!MODEL_RE.test(m)) return this.send('That is not a model name. Example: /model default');
        this.config.model = m;
        this.persist(this.config);
        this.extSend({ type: 'config', model: m });
        return this.send(`Model: ${m} (from the next task on).`);
      }
      case '/sites': {
        const list = this.config.allowlist;
        const [sub, rawHost] = args;
        if (!sub) return this.send(list.length ? 'Allowed sites:\n' + list.join('\n') : 'The list is empty.');
        const host = (rawHost || '').toLowerCase();
        if (!HOST_RE.test(host)) return this.send('Give me a host, e.g. /sites add example.com');
        if (sub === 'add') { if (!list.includes(host)) list.push(host); }
        else if (sub === 'remove') { this.config.allowlist = list.filter((h) => h !== host); }
        else return this.send('Usage: /sites, /sites add <host>, /sites remove <host>');
        this.persist(this.config);
        this.extSend({ type: 'config', allowlist: this.config.allowlist });
        return this.send(`OK. Allowed: ${this.config.allowlist.join(', ') || '(none)'}`);
      }
      default: return this.send('Unknown command. /help');
    }
  }

  /** ref: the app's own id for a task from the Mac app; none for a task from Telegram. */
  async startTask(text, ref) {
    const app = ref !== undefined;
    const refuse = (msg) => (app ? this.appSend({ type: 'result', ref, ok: false, text: msg }) : this.send(msg));
    if (this.task) return refuse(app ? 'Another task is already running in Chrome.' : 'A task is already running. /status to check it, /stop to stop it.');
    if (!this.ext) return refuse('Chrome or the extension is not connected.');
    const id = crypto.randomUUID();
    const { limits, model, allowlist } = this.config;
    this.task = { id, text, startedAt: Date.now(), files: [], origin: app ? 'app' : 'telegram', ref };
    if (limits.maxMinutes) this.task.timer = setTimeout(() => this.stopTask(`Hit the ${limits.maxMinutes}-minute limit, so I stopped it.`), limits.maxMinutes * 60_000);
    // "Started." goes out first, so a quick refusal from the extension cannot arrive before it.
    if (!app) await this.send('Started.');
    if (this.task?.id !== id) return; // stopped while that message was being sent
    this.extSend({ type: 'task', id, text, model, limits: { ...limits }, allowlist: [...allowlist] });
    this.log('task start', id);
  }

  async stopTask(reason) {
    if (!this.task) return;
    this.extSend({ type: 'stop', id: this.task.id });
    this.log('task stop', this.task.id, reason);
    const { origin, ref } = this.task;
    this.endTask();
    if (origin === 'app') return this.appSend({ type: 'result', ref, ok: false, text: reason });
    return this.send(`⏹ ${reason}`);
  }

  endTask() {
    if (this.task) clearTimeout(this.task.timer);
    clearTimeout(this.stepTimer);
    this.stepTimer = null;
    this.pendingStep = null;
    this.task = null;
  }

  /** always: the owner also allowed the site for good (the app's "Always for this site"); it goes on the allowlist. */
  async resolveApproval(tok, approved, timedOut, always = false) {
    const a = this.approvals.get(tok);
    if (!a) return;
    this.approvals.delete(tok);
    clearTimeout(a.timer);
    if (approved && always && a.host && HOST_RE.test(a.host) && !this.config.allowlist.includes(a.host)) {
      this.config.allowlist.push(a.host);
      this.persist(this.config);
      this.extSend({ type: 'config', allowlist: this.config.allowlist });
      this.log('allowlist add', a.host);
    }
    this.extSend({ type: 'approval', requestId: a.requestId, approved });
    this.log('approval', a.requestId, approved, timedOut ? 'timeout' : 'owner');
    if (a.ref !== undefined) return this.appSend({ type: 'answered', ref: a.ref, tok, approved, timedOut: !!timedOut });
    if (a.messageId) {
      try { await this.api('editMessageReplyMarkup', { chat_id: this.owner, message_id: a.messageId, reply_markup: { inline_keyboard: [] } }); } catch (e) { this.log(e); }
    }
    return this.send(timedOut ? '⏱ No answer, so I won\'t.' : approved ? '✅ OK, going ahead.' : '❌ OK, I won\'t.');
  }

  // ---- extension -> bridge (all texts are DATA, no parse_mode) ----
  async handleExtMessage(m) {
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return this.log('bad ext message');
    const current = this.task && m.id === this.task.id;
    switch (m.type) {
      case 'hello': return this.log('extension hello', cut(m.version, 40));
      case 'started': return this.log('extension started', cut(m.id, 60));
      case 'pong': return;
      case 'step':
        if (current && this.fromApp) return this.appSend({ type: 'step', ref: this.task.ref, text: cut(m.text, 300) });
        if (current) this.queueStep(cut(m.text, 300));
        return;
      case 'screenshot':
        if (current && this.fromApp && typeof m.jpegBase64 === 'string' && m.jpegBase64.length <= MAX_PHOTO * 1.4) {
          return this.appSend({ type: 'screenshot', ref: this.task.ref, jpegBase64: m.jpegBase64 });
        }
        return (this.photo = this.sendScreenshot(m));
      case 'file': return this.offerCopy(m);
      case 'cost': {
        // The extension sends cost after every model reply (running total): keep the latest and show it
        // once with the result. A cost after /stop (the task is already closed here) is shown right away.
        // usd is null for a model whose price the extension does not know (not Anthropic): tokens only.
        const tokens = `${Number(m.inputTokens) || 0} in / ${Number(m.outputTokens) || 0} out tokens`;
        const line = m.usd == null ? `💰 ${tokens}` : `💰 $${Number(m.usd).toFixed(4)} (${tokens})`;
        if (current) { this.task.costLine = line; return; }
        return this.send(line);
      }
      case 'result':
        if (!current) return this.log('result for unknown/old task', cut(m.id, 60));
        await this.flushStep();
        this.log('task end', m.id, m.ok === true);
        const { costLine, files, origin, ref } = this.task;
        this.endTask();
        if (origin === 'app') {
          this.appSend({ type: 'result', ref, ok: m.ok === true, text: cut(plain(m.text), 3800), cost: costLine ?? null });
          for (const f of files) await this.reportFileToApp(f, ref);
          return;
        }
        await this.send(`${m.ok === true ? '✅' : '❌'} ${cut(plain(m.text), 3800)}${costLine ? '\n' + costLine : ''}`);
        // Files saved during the task come last: after the result and its final screenshot.
        await this.photo;
        for (const f of files) await this.offerCopy(f);
        return;
      case 'forbidden': {
        await this.flushStep(); // the step comes first, then why it stopped
        const what = FORBIDDEN[m.kind] ?? 'a step that is yours to do';
        if (this.fromApp) return this.appSend({ type: 'forbidden', ref: this.task.ref, text: `I won't do this: it's ${what} on ${cut(hostOf(m.url) || m.url, 100)}. That one is yours.` });
        return this.send(`⛔ I won't do this: it's ${what} on ${cut(hostOf(m.url) || m.url, 100)}. That one is yours.`);
      }
      case 'approval_request': return this.askApproval(m);
      case 'status':
        return this.send(m.busy
          ? `Extension: working. Step: ${cut(m.step, 300)} · ${Number(m.elapsedSec) || 0}s${m.usd == null ? '' : ` · $${Number(m.usd).toFixed(4)}`}`
          : 'Extension: idle.');
      case 'error':
        if (this.fromApp) return this.appSend({ type: 'error', ref: this.task.ref, text: cut(m.message, 1000) });
        return this.send(`⚠️ Extension error: ${cut(m.message, 1000)}`);
      default: return this.log('unknown ext type', cut(m.type, 40));
    }
  }

  queueStep(text) {
    const wait = STEP_THROTTLE_MS - (Date.now() - this.lastStepAt);
    if (!this.stepTimer && wait <= 0) {
      this.lastStepAt = Date.now();
      return this.send(`▶️ ${text}`);
    }
    this.pendingStep = text; // keep only the latest
    if (!this.stepTimer) this.stepTimer = setTimeout(() => { this.stepTimer = null; this.flushStep(); }, Math.max(wait, 0));
  }

  async flushStep() {
    clearTimeout(this.stepTimer);
    this.stepTimer = null;
    const t = this.pendingStep;
    this.pendingStep = null;
    if (t) { this.lastStepAt = Date.now(); await this.send(`▶️ ${t}`); }
  }

  async askApproval(m) {
    if (typeof m.requestId !== 'string' && typeof m.requestId !== 'number') return this.log('approval without requestId');
    await this.flushStep(); // the step that asks comes first, then the question
    const tok = crypto.randomBytes(8).toString('hex');
    const a = { requestId: m.requestId, messageId: null, host: hostOf(m.url) };
    a.timer = setTimeout(() => this.resolveApproval(tok, false, true), APPROVAL_MS);
    this.approvals.set(tok, a);
    if (this.fromApp) {
      a.ref = this.task.ref;
      return this.appSend({ type: 'ask', ref: a.ref, tok, kind: cut(m.kind, 40), host: a.host, text: approvalText(m.kind, m.url, m.detail) });
    }
    const sent = await this.send(
      approvalText(m.kind, m.url, m.detail),
      { reply_markup: { inline_keyboard: [[{ text: '✅ Yes', callback_data: `ap:${tok}:y` }, { text: '❌ No', callback_data: `ap:${tok}:n` }]] } },
    );
    if (sent) a.messageId = sent.message_id;
  }

  async sendScreenshot(m) {
    if (typeof m.jpegBase64 !== 'string') return this.log('screenshot without data');
    const buf = Buffer.from(m.jpegBase64, 'base64');
    if (!buf.length || buf.length > MAX_PHOTO) return this.log('screenshot rejected, size', buf.length);
    const fd = new FormData();
    fd.set('chat_id', String(this.owner));
    if (m.caption) fd.set('caption', cut(m.caption, 1000));
    fd.set('photo', new Blob([buf], { type: 'image/jpeg' }), 'screenshot.jpg');
    try { await this.api('sendPhoto', fd); } catch (e) { this.log('sendPhoto failed:', e); }
  }

  // A file is on the Mac: say where, and send a copy to Telegram only if the owner says Yes.
  async offerCopy(m) {
    // shortcut: a file held for a task that never sends its result (extension gone) is not offered; it stays on the Mac.
    if (this.task && m.id === this.task.id) return void this.task.files.push(m);
    const f = await this.checkFile(m);
    if (f.err) return this.send(f.err);
    const { name, where } = f;
    const tok = crypto.randomBytes(8).toString('hex');
    const c = { name, messageId: null };
    c.timer = setTimeout(() => this.resolveCopy(tok, false, true), APPROVAL_MS);
    this.copies.set(tok, c);
    const sent = await this.send(`📥 Saved on the Mac: ${where}
Send a copy here?`, {
      reply_markup: { inline_keyboard: [[{ text: '✅ Yes', callback_data: `cp:${tok}:y` }, { text: '❌ No', callback_data: `cp:${tok}:n` }]] },
    });
    if (sent) c.messageId = sent.message_id;
  }

  /** A file saved by a task from the app: it stays on the Mac and the app is told where (no copy to Telegram). */
  async reportFileToApp(m, ref) {
    const f = await this.checkFile(m);
    this.appSend(f.err ? { type: 'error', ref, text: f.err } : { type: 'file', ref, name: f.name, where: f.where });
  }

  /** Moves a saved file into downloads if needed and checks it: {name, where} or {err} (a line to show). */
  async checkFile(m) {
    let name = m.name;
    if (typeof m.path === 'string') {
      const mv = await moveIntoDownloads(this.paths, m.name, m.path);
      const shown = cut(path.basename(m.path), 100);
      if (mv.err) {
        this.log('file not moved:', JSON.stringify(shown), mv.err);
        return { err: `⛔ I won't offer the file ${shown} (${mv.err}).` };
      }
      if (mv.moved) this.log('file moved into downloads:', JSON.stringify(mv.name));
      name = mv.name;
    }
    const r = await readDownload(this.paths, name);
    if (r.err) {
      this.log('file rejected:', JSON.stringify(cut(m.name, 300)), r.err);
      return { err: `⛔ I won't offer the file (${r.err}).` };
    }
    return { name: r.name, where: path.join(this.paths.downloads, r.name).replace(os.homedir(), '~') };
  }

  async resolveCopy(tok, yes, timedOut) {
    const c = this.copies.get(tok);
    if (!c) return;
    this.copies.delete(tok);
    clearTimeout(c.timer);
    if (c.messageId) {
      try { await this.api('editMessageReplyMarkup', { chat_id: this.owner, message_id: c.messageId, reply_markup: { inline_keyboard: [] } }); } catch (e) { this.log(e); }
    }
    if (!yes) return this.send(timedOut ? '⏱ No answer, so no copy. The file stays on the Mac.' : 'OK, no copy. The file stays on the Mac.');
    return this.sendFile({ name: c.name });
  }

  async sendFile(m) {
    const r = await readDownload(this.paths, m.name);
    if (r.err) {
      this.log('file rejected:', JSON.stringify(cut(m.name, 300)), r.err);
      return this.send(`⛔ I refused to send the file (${r.err}).`);
    }
    const fd = new FormData();
    fd.set('chat_id', String(this.owner));
    fd.set('document', new Blob([r.buf]), r.name);
    try { await this.api('sendDocument', fd); this.log('file sent', r.name); } catch (e) { this.log('sendDocument failed:', e); }
  }

  // ---- Unix socket for the native host ----
  async listen() {
    const { run, sock } = this.paths;
    fs.mkdirSync(run, { recursive: true, mode: 0o700 });
    fs.chmodSync(run, 0o700);
    try { if (fs.lstatSync(sock).isSocket()) fs.unlinkSync(sock); } catch {}
    this.server = net.createServer((s) => this.onConnection(s));
    await new Promise((res, rej) => { this.server.once('error', rej); this.server.listen(sock, res); });
    fs.chmodSync(sock, 0o600);
    this.log('listening on socket');
  }

  onConnection(s) {
    if (this.ext) { this.log('new extension connection replaces old'); this.ext.destroy(); }
    this.ext = s;
    this.log('extension connected');
    this.appSend({ type: 'ext', connected: true });
    // First message to the extension: its pong resets the reconnect backoff (native-channel.ts).
    this.extSend({ type: 'ping' });
    readLines(s, MAX_LINE, (msg) => this.handleExtMessage(msg), (e) => this.log('extension:', e));
    s.on('close', () => {
      if (this.ext !== s) return;
      this.ext = null;
      this.log('extension disconnected');
      this.appSend({ type: 'ext', connected: false });
      if (!this.task) return;
      const { origin, ref } = this.task;
      this.endTask();
      if (origin === 'app') this.appSend({ type: 'result', ref, ok: false, text: 'The extension disconnected, so the task stopped.' });
      else this.send('⚠️ The extension disconnected, so the task stopped.');
    });
  }

  // ---- Unix socket for the Mac app (same user only: the socket is 0600 in a 0700 folder) ----
  async listenApp() {
    const sock = this.paths.appSock;
    try { if (fs.lstatSync(sock).isSocket()) fs.unlinkSync(sock); } catch {}
    this.appServer = net.createServer((s) => this.onAppConnection(s));
    await new Promise((res, rej) => { this.appServer.once('error', rej); this.appServer.listen(sock, res); });
    fs.chmodSync(sock, 0o600);
    this.log('listening for the app');
  }

  onAppConnection(s) {
    if (this.app) { this.log('new app connection replaces old'); this.app.destroy(); }
    this.app = s;
    this.log('app connected');
    this.appSend({ type: 'hello', ext: !!this.ext });
    readLines(s, MAX_APP_LINE, (msg) => this.handleAppMessage(msg), (e) => this.log('app:', e));
    s.on('close', () => {
      if (this.app !== s) return;
      this.app = null;
      this.log('app disconnected');
      if (this.fromApp) this.stopTask('The app closed, so the task stopped.');
    });
  }

  async handleAppMessage(m) {
    if (!m || typeof m !== 'object') return;
    const ref = typeof m.ref === 'string' && m.ref.length > 0 && m.ref.length <= 100 ? m.ref : null;
    switch (m.type) {
      case 'task':
        if (!ref || typeof m.text !== 'string' || !m.text.trim()) return this.log('bad app task');
        return this.startTask(cut(m.text.trim(), 4000), ref);
      case 'stop':
        if (this.fromApp && ref === this.task.ref) return this.stopTask('Stopped.');
        return;
      case 'approval': {
        const a = typeof m.tok === 'string' && this.approvals.get(m.tok);
        if (!a || a.ref === undefined) return this.log('app approval for unknown request');
        return this.resolveApproval(m.tok, m.approved === true, false, m.always === true);
      }
      case 'status': return this.appSend({ type: 'hello', ext: !!this.ext });
      default: return this.log('unknown app type', cut(m.type, 40));
    }
  }

  async poll() {
    this.running = true;
    while (this.running) {
      try {
        const updates = await this.api('getUpdates', { offset: this.offset, timeout: 50, allowed_updates: ['message', 'callback_query'] });
        for (const u of updates) {
          this.offset = u.update_id + 1;
          await this.handleUpdate(u).catch((e) => this.log('update error:', e));
        }
      } catch (e) {
        this.log('getUpdates failed:', e);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }
}

async function main() {
  process.umask(0o077);
  const paths = getPaths();
  let settings;
  try { settings = loadSettings(paths); } catch (e) {
    createLogger(paths.log)('refusing to start:', e);
    process.stderr.write(`bridge: not starting: ${redact(e.message)}\n`);
    process.exit(0); // exit 0: the LaunchAgent (SuccessfulExit=false) won't restart it in a loop
  }
  const log = createLogger(paths.log, [settings.token]);
  process.on('uncaughtException', (e) => { log('uncaught:', e); process.exit(1); });
  process.on('unhandledRejection', (e) => { log('unhandled:', e); process.exit(1); });
  const bridge = new Bridge({ config: settings.config, api: telegramApi(settings.token), paths, log });
  const quit = () => { for (const f of [paths.sock, paths.appSock]) { try { fs.unlinkSync(f); } catch {} } process.exit(0); };
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
  await bridge.listen();
  await bridge.listenApp();
  log(`${PROJECT} bridge started`);
  await bridge.poll();
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
