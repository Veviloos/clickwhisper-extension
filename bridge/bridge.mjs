// SPDX-License-Identifier: Apache-2.0
// Copyright the project contributors. Licensed under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with the License.
// You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
// Γέφυρα Telegram <-> επέκταση Chrome (μέσω Unix socket + native host).
// Καμία TCP θύρα: μόνο εξερχόμενο long polling προς api.telegram.org.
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
const MAX_DOC = 50 * 1024 * 1024; // όριο sendDocument του Bot API
const MAX_PHOTO = 10 * 1024 * 1024; // όριο sendPhoto του Bot API
const MAX_LINE = 64 * 1024 * 1024; // όριο Chrome extension->host
export const MODELS = ['haiku', 'sonnet', 'opus'];
const DEFAULT_LIMITS = { maxMinutes: 15, maxUsd: 1, maxSteps: 50 };
// Λογικά όρια για τιμές στο config.json (μια λάθος τιμή σταματά την εκκίνηση με σαφές μήνυμα).
const LIMIT_RANGES = { maxMinutes: [1, 1440, true], maxUsd: [0.01, 100, false], maxSteps: [1, 1000, true] };

export function checkLimits(given) {
  if (given === undefined) return { ...DEFAULT_LIMITS };
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Error('config.json: το limits πρέπει να είναι αντικείμενο');
  const limits = { ...DEFAULT_LIMITS };
  for (const [key, v] of Object.entries(given)) {
    const range = LIMIT_RANGES[key];
    if (!range) throw new Error(`config.json: άγνωστο όριο limits.${key}`);
    const [min, max, int] = range;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) {
      throw new Error(`config.json: limits.${key} = ${JSON.stringify(v)} δεν είναι έγκυρο (${int ? 'ακέραιος' : 'αριθμός'} από ${min} έως ${max})`);
    }
    limits[key] = v;
  }
  return limits;
}
export const PROJECT = JSON.parse(fs.readFileSync(new URL('./project.json', import.meta.url), 'utf8')).name;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function getPaths(base = process.env.CLICKWHISPER_HOME || path.join(os.homedir(), 'clickwhisper')) {
  return {
    base,
    config: path.join(base, 'config.json'),
    secrets: path.join(base, 'secrets.env'),
    run: path.join(base, 'run'),
    sock: path.join(base, 'run', 'bridge.sock'),
    log: path.join(base, 'logs', 'bridge.log'),
    downloads: path.join(base, 'downloads'),
  };
}

// ---------- log χωρίς μυστικά ----------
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

// ---------- ρυθμίσεις ----------
function checkPrivate(file) {
  const st = fs.lstatSync(file);
  if (!st.isFile()) throw new Error(`${file}: δεν είναι κανονικό αρχείο`);
  if (st.mode & 0o077) throw new Error(`${file}: δικαιώματα ${(st.mode & 0o777).toString(8)}, χρειάζεται 600 (chmod 600)`);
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
  if (!token || !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error('secrets.env: λείπει ή είναι άκυρο το TELEGRAM_BOT_TOKEN');
  const ownerId = Number(raw.owner_id);
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) throw new Error('config.json: άκυρο owner_id');
  const config = {
    owner_id: ownerId,
    model: MODELS.includes(raw.model) ? raw.model : 'sonnet',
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

// ---------- αρχεία μόνο από downloads ----------
// Επιστρέφει {buf, name} ή {err}. Ποτέ δεν ανοίγει κάτι έξω από το downloads.
export async function readDownload(p, name) {
  if (typeof name !== 'string' || !name || name.length > 255 || /[/\\\0]/.test(name) || name.includes('..') || path.basename(name) !== name) {
    return { err: 'μη επιτρεπτό όνομα' };
  }
  let realBase, realDl;
  try { realBase = await fsp.realpath(p.base); realDl = await fsp.realpath(p.downloads); } catch { return { err: 'λείπει ο φάκελος downloads' }; }
  if (!realDl.startsWith(realBase + path.sep)) return { err: 'ο downloads δείχνει έξω από το clickwhisper' };
  const full = path.join(realDl, name);
  let fh;
  try {
    fh = await fsp.open(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); // symlink -> ELOOP
  } catch (e) {
    return { err: e.code === 'ELOOP' ? 'symlink' : `δεν ανοίγει (${e.code})` };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { err: 'όχι κανονικό αρχείο' };
    if (st.nlink > 1) return { err: 'hard link' }; // θα μπορούσε να δείχνει σε αρχείο έξω από downloads
    if (st.size > MAX_DOC) return { err: 'πάνω από 50 MB' };
    if (path.dirname(await fsp.realpath(full)) !== realDl) return { err: 'έξω από downloads' };
    return { buf: await fh.readFile(), name };
  } finally {
    await fh.close();
  }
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

const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

const HELP = [
  `${PROJECT}: γράψε μια εργασία σε απλό κείμενο και την ξεκινάω.`,
  '/stop – σταματά την εργασία',
  '/status – τι γίνεται τώρα',
  '/model haiku|sonnet|opus – αλλαγή μοντέλου',
  '/sites – λίστα επιτρεπτών sites',
  '/sites add <host> · /sites remove <host>',
  '/help – αυτή η βοήθεια',
].join('\n');

// ---------- η γέφυρα ----------
export class Bridge {
  constructor({ config, api, paths, log = () => {}, persist = (c) => saveConfig(paths, c) }) {
    Object.assign(this, { config, api, paths, log, persist });
    this.owner = config.owner_id;
    this.ext = null;
    this.task = null;
    this.approvals = new Map();
    this.lastStepAt = 0;
    this.pendingStep = null;
    this.stepTimer = null;
    this.offset = 0;
  }

  async send(text, extra = {}) {
    try { return await this.api('sendMessage', { chat_id: this.owner, text: cut(text, 4000), ...extra }); }
    catch (e) { this.log('sendMessage failed:', e); }
  }

  extSend(msg) {
    if (!this.ext) return false;
    this.ext.write(JSON.stringify(msg) + '\n');
    return true;
  }

  // ---- Telegram -> γέφυρα ----
  async handleUpdate(u) {
    if (u.callback_query) {
      const cq = u.callback_query;
      if (cq.from?.id !== this.owner || cq.message?.chat?.type !== 'private' || cq.message?.chat?.id !== this.owner) {
        this.log('rejected callback from', cq.from?.id);
        return;
      }
      const m = /^ap:([0-9a-f]{16}):([yn])$/.exec(cq.data || '');
      const known = m && this.approvals.has(m[1]);
      try { await this.api('answerCallbackQuery', { callback_query_id: cq.id, text: known ? 'OK' : 'Έληξε ή απαντήθηκε ήδη' }); } catch (e) { this.log(e); }
      if (known) await this.resolveApproval(m[1], m[2] === 'y', false);
      return;
    }
    const msg = u.message;
    if (!msg) return;
    if (msg.from?.id !== this.owner || msg.chat?.type !== 'private' || msg.chat?.id !== this.owner) {
      this.log('rejected message from', msg.from?.id, 'chat', msg.chat?.id);
      return;
    }
    if (typeof msg.text !== 'string' || !msg.text.trim()) return this.send('Δέχομαι μόνο κείμενο.');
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
        if (!this.task) return this.send('Δεν τρέχει εργασία.');
        return this.stopTask('Σταμάτησε (/stop).');
      case '/status': {
        const ext = this.ext ? 'συνδεδεμένη' : 'ΔΕΝ είναι συνδεδεμένη';
        if (!this.task) return this.send(`Καμία εργασία. Επέκταση: ${ext}. Μοντέλο: ${this.config.model}.`);
        const sec = Math.round((Date.now() - this.task.startedAt) / 1000);
        this.extSend({ type: 'status_request' });
        return this.send(`Τρέχει: «${cut(this.task.text, 200)}» εδώ και ${sec}s. Επέκταση: ${ext}.`);
      }
      case '/model': {
        const m = (args[0] || '').toLowerCase();
        if (!m) return this.send(`Μοντέλο: ${this.config.model}. Αλλαγή: /model haiku|sonnet|opus`);
        if (!MODELS.includes(m)) return this.send('Επιτρέπονται: haiku, sonnet, opus');
        this.config.model = m;
        this.persist(this.config);
        this.extSend({ type: 'config', model: m });
        return this.send(`Μοντέλο: ${m} (ισχύει από την επόμενη εργασία).`);
      }
      case '/sites': {
        const list = this.config.allowlist;
        const [sub, rawHost] = args;
        if (!sub) return this.send(list.length ? 'Επιτρεπτά sites:\n' + list.join('\n') : 'Η λίστα είναι άδεια.');
        const host = (rawHost || '').toLowerCase();
        if (!HOST_RE.test(host)) return this.send('Γράψε host, π.χ. /sites add example.com');
        if (sub === 'add') { if (!list.includes(host)) list.push(host); }
        else if (sub === 'remove') { this.config.allowlist = list.filter((h) => h !== host); }
        else return this.send('Χρήση: /sites, /sites add <host>, /sites remove <host>');
        this.persist(this.config);
        this.extSend({ type: 'config', allowlist: this.config.allowlist });
        return this.send(`OK. Επιτρεπτά: ${this.config.allowlist.join(', ') || '(κανένα)'}`);
      }
      default: return this.send('Άγνωστη εντολή. /help');
    }
  }

  async startTask(text) {
    if (this.task) return this.send('Τρέχει ήδη μια εργασία. /status για να δεις, /stop για να τη σταματήσεις.');
    if (!this.ext) return this.send('Ο Chrome/η επέκταση δεν είναι συνδεδεμένη.');
    const id = crypto.randomUUID();
    const { limits, model, allowlist } = this.config;
    this.task = { id, text, startedAt: Date.now() };
    this.task.timer = setTimeout(() => this.stopTask(`Ξεπέρασε το όριο των ${limits.maxMinutes} λεπτών, σταμάτησε.`), limits.maxMinutes * 60_000);
    this.extSend({ type: 'task', id, text, model, limits: { ...limits }, allowlist: [...allowlist] });
    this.log('task start', id);
    return this.send('Ξεκίνησα.');
  }

  async stopTask(reason) {
    if (!this.task) return;
    this.extSend({ type: 'stop', id: this.task.id });
    this.log('task stop', this.task.id, reason);
    this.endTask();
    return this.send(`⏹ ${reason}`);
  }

  endTask() {
    if (this.task) clearTimeout(this.task.timer);
    clearTimeout(this.stepTimer);
    this.stepTimer = null;
    this.pendingStep = null;
    this.task = null;
  }

  async resolveApproval(tok, approved, timedOut) {
    const a = this.approvals.get(tok);
    if (!a) return;
    this.approvals.delete(tok);
    clearTimeout(a.timer);
    this.extSend({ type: 'approval', requestId: a.requestId, approved });
    this.log('approval', a.requestId, approved, timedOut ? 'timeout' : 'owner');
    if (a.messageId) {
      try { await this.api('editMessageReplyMarkup', { chat_id: this.owner, message_id: a.messageId, reply_markup: { inline_keyboard: [] } }); } catch (e) { this.log(e); }
    }
    return this.send(timedOut ? '⏱ Καμία απάντηση σε 10′ → Όχι.' : approved ? '✅ Εγκρίθηκε.' : '❌ Απορρίφθηκε.');
  }

  // ---- επέκταση -> γέφυρα (όλα τα κείμενα είναι ΔΕΔΟΜΕΝΑ, χωρίς parse_mode) ----
  async handleExtMessage(m) {
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return this.log('bad ext message');
    const current = this.task && m.id === this.task.id;
    switch (m.type) {
      case 'hello': return this.log('extension hello', cut(m.version, 40));
      case 'started': return this.log('extension started', cut(m.id, 60));
      case 'pong': return;
      case 'step': if (current) this.queueStep(cut(m.text, 300)); return;
      case 'screenshot': return this.sendScreenshot(m);
      case 'file': return this.sendFile(m);
      case 'cost': {
        // Η επέκταση στέλνει cost μετά από κάθε απάντηση του μοντέλου (σύνολο ως τώρα): κρατάμε το τελευταίο και το
        // δείχνουμε μία φορά με το result· ένα cost μετά από /stop (η εργασία έχει ήδη κλείσει εδώ) δείχνεται αμέσως.
        const line = `💰 $${Number(m.usd || 0).toFixed(4)} (in ${Number(m.inputTokens) || 0} / out ${Number(m.outputTokens) || 0} tokens)`;
        if (current) { this.task.costLine = line; return; }
        return this.send(line);
      }
      case 'result':
        if (!current) return this.log('result for unknown/old task', cut(m.id, 60));
        await this.flushStep();
        this.log('task end', m.id, m.ok === true);
        const costLine = this.task.costLine;
        this.endTask();
        return this.send(`${m.ok === true ? '✅' : '❌'} ${cut(m.text, 3800)}${costLine ? '\n' + costLine : ''}`);
      case 'forbidden':
        return this.send(`⛔ Δεν επιτρέπεται (${cut(m.kind, 30)}), δεν το έκανα.\n${cut(m.url, 300)}\n${cut(m.detail, 1000)}`);
      case 'approval_request': return this.askApproval(m);
      case 'status':
        return this.send(m.busy
          ? `Κατάσταση επέκτασης: δουλεύει. Βήμα: ${cut(m.step, 300)} · ${Number(m.elapsedSec) || 0}s · $${Number(m.usd || 0).toFixed(4)}`
          : 'Κατάσταση επέκτασης: ελεύθερη.');
      case 'error': return this.send(`⚠️ Σφάλμα επέκτασης: ${cut(m.message, 1000)}`);
      default: return this.log('unknown ext type', cut(m.type, 40));
    }
  }

  queueStep(text) {
    const wait = STEP_THROTTLE_MS - (Date.now() - this.lastStepAt);
    if (!this.stepTimer && wait <= 0) {
      this.lastStepAt = Date.now();
      return this.send(`▶️ ${text}`);
    }
    this.pendingStep = text; // κρατάμε μόνο το πιο πρόσφατο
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
    const tok = crypto.randomBytes(8).toString('hex');
    const a = { requestId: m.requestId, messageId: null };
    a.timer = setTimeout(() => this.resolveApproval(tok, false, true), APPROVAL_MS);
    this.approvals.set(tok, a);
    const sent = await this.send(
      `❓ Θέλει έγκριση (${cut(m.kind, 30)}):\n${cut(m.url, 300)}\n${cut(m.detail, 1500)}\n\nΧωρίς απάντηση σε 10′ = Όχι.`,
      { reply_markup: { inline_keyboard: [[{ text: '✅ Ναι', callback_data: `ap:${tok}:y` }, { text: '❌ Όχι', callback_data: `ap:${tok}:n` }]] } },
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

  async sendFile(m) {
    const r = await readDownload(this.paths, m.name);
    if (r.err) {
      this.log('file rejected:', JSON.stringify(cut(m.name, 300)), r.err);
      return this.send(`⛔ Αρνήθηκα να στείλω το αρχείο (${r.err}).`);
    }
    const fd = new FormData();
    fd.set('chat_id', String(this.owner));
    fd.set('document', new Blob([r.buf]), r.name);
    try { await this.api('sendDocument', fd); this.log('file sent', r.name); } catch (e) { this.log('sendDocument failed:', e); }
  }

  // ---- Unix socket για τον native host ----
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
    // Πρώτο μήνυμα προς την επέκταση: με το pong μηδενίζει το backoff επανασύνδεσης (native-channel.ts).
    this.extSend({ type: 'ping' });
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > MAX_LINE) { this.log('line too long, dropping connection'); return s.destroy(); }
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { this.log('bad JSON from extension'); continue; }
        this.handleExtMessage(msg).catch((e) => this.log('ext handler error:', e));
      }
    });
    s.on('error', (e) => this.log('socket error:', e));
    s.on('close', () => {
      if (this.ext !== s) return;
      this.ext = null;
      this.log('extension disconnected');
      if (this.task) { this.endTask(); this.send('⚠️ Η επέκταση αποσυνδέθηκε· η εργασία σταμάτησε.'); }
    });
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
    process.stderr.write(`bridge: δεν ξεκινά: ${redact(e.message)}\n`);
    process.exit(0); // exit 0: το LaunchAgent (SuccessfulExit=false) δεν το ξαναξεκινά σε βρόχο
  }
  const log = createLogger(paths.log, [settings.token]);
  process.on('uncaughtException', (e) => { log('uncaught:', e); process.exit(1); });
  process.on('unhandledRejection', (e) => { log('unhandled:', e); process.exit(1); });
  const bridge = new Bridge({ config: settings.config, api: telegramApi(settings.token), paths, log });
  const quit = () => { try { fs.unlinkSync(paths.sock); } catch {} process.exit(0); };
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
  await bridge.listen();
  log(`${PROJECT} bridge started`);
  await bridge.poll();
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
