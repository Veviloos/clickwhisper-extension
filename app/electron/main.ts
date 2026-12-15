import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, shell } from 'electron';
import { decrypt, encrypt, secretsAvailable } from './secret';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addCallParts, chatRequest, deltaOf, RESEARCH_NOTE, RESEARCH_SEARCHES, errorText, toolTurn, type ToolOut, isProvider, modelsRequest, parseModels, PROVIDERS, splitModel, sseData,
  type Conn, type Model, type ProviderId, type ToolCall, type Turn,
} from './providers';
import { artifactTools, registerArtifactProtocol } from './tools/artifacts';
import { chromeTools, connectBridge } from './tools/chrome';
import { codeTools } from './tools/code';
import { connectorTools } from './tools/connectors';
import { macTools } from './tools/mac';
import { memoryPrompt, memoryTools } from './tools/memory';
import { initTools } from './tools/setup';
import { expandSlash, skillsPrompt, skillTools } from './tools/skills';
import type { Answer, Ctx, Label, Mode, ToolDef, ToolResult } from './tools/types';
import { DIFF_MARK } from './tools/code-lib';
import { changed as syncChanged, initSync, mergeList } from './sync';

const label = (l: Label) => l.t.replace('{name}', l.name ?? '');

const shotIdx = process.argv.indexOf('--screenshot');
const shotFile = shotIdx > -1 ? path.resolve(process.argv[shotIdx + 1] ?? 'screenshot.png') : null;

app.setName('Clickwhisper');
// Screenshot runs never touch the person's real chats, settings or keys.
if (shotFile) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'clickwhisper-shot-')));

const file = (name: string) => path.join(app.getPath('userData'), name);
const dataFile = () => file('data.json');

function readData(): Record<string, any> {
  if (!fs.existsSync(dataFile())) return {};
  try {
    return JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
  } catch {
    // Keep a broken file aside instead of overwriting it on the next save.
    fs.renameSync(dataFile(), dataFile().replace(/\.json$/, `.broken-${Date.now()}.json`));
    return {};
  }
}

function writeData(patch: Record<string, unknown>) {
  if (shotFile) return;
  const tmp = dataFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ ...readData(), ...patch }));
  fs.renameSync(tmp, dataFile());
  syncChanged();
}

/* API keys: one encrypted JSON map per provider (see secret.ts). */
function readKeys(): Partial<Record<ProviderId, string>> {
  try {
    if (!secretsAvailable()) return {};
    if (fs.existsSync(file('keys.bin'))) {
      const { text, legacy } = decrypt(fs.readFileSync(file('keys.bin')));
      const keys = JSON.parse(text);
      if (legacy && !shotFile) writeKeys(keys); // one last keychain question, then never again after updates
      return keys;
    }
    // Version 0.1 kept a single Anthropic key.
    if (fs.existsSync(file('key.bin'))) return { anthropic: safeStorage.decryptString(fs.readFileSync(file('key.bin'))) };
  } catch { /* unreadable keys behave as "not set up" */ }
  return {};
}
function writeKeys(keys: Partial<Record<ProviderId, string>>) {
  if (!secretsAvailable()) throw new Error('Secure storage is not available on this Mac.');
  fs.writeFileSync(file('keys.bin'), encrypt(JSON.stringify(keys)), { mode: 0o600 });
  fs.rmSync(file('key.bin'), { force: true });
  syncChanged();
}

const urls = (): Partial<Record<ProviderId, string>> => readData().providerUrls ?? {};
function conn(id: ProviderId, keys = readKeys(), u = urls()): Conn | null {
  const p = PROVIDERS[id];
  const key = keys[id];
  const base = p.needsUrl ? u[id] : p.base;
  if (!base || (p.needsKey && !key)) return null;
  return { id, base, key };
}
const configured = () => {
  const keys = readKeys(), u = urls();
  return (Object.keys(PROVIDERS) as ProviderId[]).map((id) => conn(id, keys, u)).filter((c): c is Conn => !!c);
};

ipcMain.handle('providers:get', () => {
  const keys = readKeys(), u = urls();
  return (Object.keys(PROVIDERS) as ProviderId[]).map((id) => ({
    id, ...PROVIDERS[id], url: u[id] ?? '', hasKey: !!keys[id], configured: !!conn(id, keys, u),
  }));
});

ipcMain.handle('providers:set', (_e, id: unknown, patch: { key?: unknown; url?: unknown }) => {
  if (!isProvider(id) || shotFile) return;
  if ('url' in patch) {
    const u = { ...urls() };
    if (typeof patch.url === 'string' && patch.url.trim()) {
      const parsed = new URL(patch.url.trim());
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('The address must start with http:// or https://');
      u[id] = parsed.href.replace(/\/+$/, '');
    } else delete u[id];
    writeData({ providerUrls: u });
  }
  if ('key' in patch) {
    const keys = readKeys();
    if (typeof patch.key === 'string' && patch.key.trim()) keys[id] = patch.key.trim();
    else delete keys[id];
    writeKeys(keys);
  }
});

const errMsg = (e: unknown) => {
  const err = e as Error & { cause?: { code?: string } };
  return err.cause?.code ? `${err.message} (${err.cause.code})` : err.message;
};

ipcMain.handle('models:list', async () => {
  const models: Model[] = [];
  const errors: Record<string, string> = {};
  const conns = configured();
  const lists = await Promise.all(conns.map(async (c) => {
    try {
      const { url, init } = modelsRequest(c);
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
      const text = await res.text();
      const body = text ? JSON.parse(text) : {};
      if (!res.ok) throw new Error(errorText(body));
      return parseModels(c.id, body);
    } catch (e) {
      errors[c.id] = errMsg(e);
      return [];
    }
  }));
  lists.forEach((l) => models.push(...l));
  return { models, errors };
});

const SEARCH_NOTE = '\n\nFor facts that may have changed (weather, news, prices, opening hours), use web_search first: it is much faster than Chrome.';
// Tool rounds in one reply: using the Mac or writing code takes many small steps.
const MAX_ROUNDS = 60;

/* The app's tools (electron/tools/): which are offered depends on the chat (e.g. a folder for Code). */
const allTools = (): ToolDef[] => [...chromeTools, ...macTools, ...memoryTools, ...artifactTools, ...codeTools, ...skillTools, ...connectorTools()];

/* Permission cards waiting for the person: tok → resolve. */
const pendingAsks = new Map<string, (a: Answer) => void>();
ipcMain.handle('tool:answer', (_e, tok: unknown, answer: unknown) => {
  if (typeof tok === 'string' && (answer === 'once' || answer === 'always' || answer === 'deny')) pendingAsks.get(tok)?.(answer);
});

/** Runs one tool call: its block, steps and permission cards in the chat; what the model gets back. */
async function runTool(def: ToolDef, args: any, id: string, chat: ChatState, send: (ev: object) => void, signal: AbortSignal, c: Conn, model: string): Promise<ToolOut> {
  const show = !def.quiet;
  if (show) send({ tool: { id, title: def.title(args), start: (def.detail?.(args) ?? '').slice(0, 500) } });
  let n = 0;
  const ctx: Ctx = {
    chatId: chat.chatId, folder: chat.folder, mode: chat.mode, signal,
    step: (text) => { if (show) send({ tool: { id, step: String(text).slice(0, String(text).startsWith(DIFF_MARK) ? 20_000 : 300) } }); },
    setMode: (m) => { chat.mode = m; send({ mode: m }); },
    // A helper agent: its own conversation with read-only tools; its tool calls show as steps of this block.
    // Auto mode's check: anything but a clear SAFE (or an error) means the person is asked.
    judge: async (action) => {
      try {
        const said = await converse({
          c, model, baseSystem: JUDGE_SYSTEM, bare: true, chat, tools: () => [], send: () => {}, signal, idPrefix: `${id}:judge`, search: false, text: false,
          turns: [{ role: 'user', content: `What the person asked:\n${(chat.request ?? '').slice(0, 4000)}\n\nThe action:\n${action.slice(0, 4000)}` }],
        });
        return /^\W*SAFE\b/i.test(said.trim());
      } catch { return false; }
    },
    subagent: (task) => converse({
      c, model, baseSystem: AGENT_SYSTEM, turns: [{ role: 'user', content: task }], chat: { ...chat, mode: 'plan' },
      tools: () => allTools().filter((t) => READ_ONLY.has(t.name) && (t.available?.(chat) ?? true)),
      send: (ev: any) => { if (ev.tool?.start !== undefined && ev.tool.title) ctx.step(`${label(ev.tool.title)}${ev.tool.start && ev.tool.start !== ev.tool.title.name ? ': ' + ev.tool.start : ''}`); },
      signal, idPrefix: `${id}:sub`, search: c.id === 'anthropic', text: false,
    }),
    send,
    ask: async (q, cancel) => {
      // Chat in Auto, like Claude: it goes on by itself unless a quick check finds the action unsafe. (Code tools check their own.)
      if (!chat.folder && chat.mode === 'auto' && await ctx.judge(`${label(q.title)}\n${q.text ?? ''}`)) {
        ctx.step(q.title.name ? `Allowed automatically: ${q.title.name}` : 'Allowed automatically');
        return 'once';
      }
      return askPerson(q, cancel);
    },
  };
  const askPerson = (q: Parameters<Ctx['ask']>[0], cancel?: AbortSignal) => new Promise<Answer>((resolve) => {
      const tok = `${id}:${++n}`;
      const end = (a: Answer, timedOut = false) => {
        if (!pendingAsks.delete(tok)) return;
        signal.removeEventListener('abort', stop);
        cancel?.removeEventListener('abort', gone);
        send({ tool: { id, answered: { tok, answer: a, timedOut } } });
        resolve(a);
      };
      const stop = () => end('deny');
      const gone = () => end('deny', true);
      pendingAsks.set(tok, end);
      if (signal.aborted || cancel?.aborted) return end('deny', !!cancel?.aborted);
      signal.addEventListener('abort', stop);
      cancel?.addEventListener('abort', gone);
      send({ tool: { id, ask: { tok, title: q.title, text: q.text ?? '', always: q.always } } });
    });
  let r: ToolResult;
  try { r = await def.run(args, ctx); } catch (err) { r = { ok: false, text: errMsg(err) }; }
  if (show) send({ tool: { id, done: { ok: r.ok, text: r.text.slice(0, 2000) } } });
  return { text: (r.ok ? '' : 'Error: ') + r.text, image: r.image };
}

/* The phone's chats use this Mac's Chrome and the Mac itself, like the Claude app reaching the computer (electron/sync.ts relays). */
const remoteTools = () => [...chromeTools, ...macTools].filter((t) => t.available?.({ chatId: '', mode: 'ask' }) ?? true);
const calls = new Map<string, AbortController>();
type CallReq = { chatId?: string; name?: string; args?: unknown; mode?: string; request?: string };
type CallState = { evs: object[]; out?: ToolOut & { ok: boolean } };
/** Runs one tool call asked for by the phone; report() gets its events (blocks, steps, permission cards) and then the result. */
async function runCall(id: string, v: CallReq, report: (s: CallState, now?: boolean) => void) {
  const st: CallState = { evs: [] };
  const def = remoteTools().find((t) => t.name === v.name);
  if (!def || calls.has(id)) {
    if (!def) report({ evs: [], out: { ok: false, text: `Error: ${v.name} is not available on this Mac right now.` } }, true);
    return;
  }
  const ac = new AbortController();
  calls.set(id, ac);
  // Auto mode's safety check needs a model: the Mac's default one; without it, Manual (the person is asked).
  const want = String(readData().settings?.defaultModel ?? '');
  const [provider, model] = splitModel(want);
  const c = isProvider(provider) ? conn(provider) : null;
  const chat: ChatState = { chatId: String(v.chatId ?? 'phone'), mode: c && v.mode === 'auto' ? 'auto' : 'ask', request: String(v.request ?? '').slice(0, 4000) };
  const send = (ev: any) => { if (ev?.tool) { st.evs.push(ev); report(st, !!(ev.tool.ask || ev.tool.answered)); } };
  try {
    const out = await runTool(def, v.args ?? {}, id, chat, send, ac.signal, c as Conn, model);
    report({ ...st, out: { ...out, ok: !out.text.startsWith('Error: ') } }, true);
  } finally { calls.delete(id); }
}

/* Streaming chat: replies arrive as 'chat:event' messages; 'chat:stop' cancels. */
const streams = new Map<string, AbortController>();
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const validTurn = (t: any): t is Turn =>
  (t?.role === 'user' || t?.role === 'assistant') && typeof t.content === 'string'
  && (t.attachments === undefined || (Array.isArray(t.attachments) && t.attachments.every((a: any) =>
    typeof a?.name === 'string' && typeof a.data === 'string'
    && (a.kind === 'text' || (a.kind === 'image' && IMAGE_TYPES.has(a.mime))))));

function sampleReply(last: Turn) {
  const files = last.attachments?.length ? `\n- You attached **${last.attachments.map((a) => a.name).join(', ')}**.` : '';
  return `This is a **sample reply**, so you can try Clickwhisper without an account.\n\n- You wrote: “${last.content.slice(0, 200)}”${files}\n- To get real answers, open **Settings → Providers** and add a key.`;
}

type ChatState = { chatId: string; folder?: string; mode: Mode; request?: string; effort?: string; memory?: boolean; hint?: string; research?: boolean };

/** The folder's own instructions, like Claude Code: CLAUDE.md (or AGENTS.md) at its top, if there is one. */
function folderInstructions(folder?: string): string {
  if (!folder) return '';
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    try {
      const text = fs.readFileSync(path.join(folder, name), 'utf8').slice(0, 30_000);
      if (text.trim()) return `Instructions from ${name} in the working folder (follow them):\n${text}`;
    } catch { /* not there */ }
  }
  return '';
}

/**
 * One model conversation with tools: stream, run the tools it asks for, repeat. Used by the chat and by sub-agents
 * (which get their own tools and a send() that only passes their steps on). Returns what the model said last.
 */
async function converse(o: {
  c: Conn; model: string; baseSystem: string; turns: Turn[]; tools: () => ToolDef[]; chat: ChatState;
  send(ev: object): void; signal: AbortSignal; idPrefix: string; search: boolean; text: boolean;
  /** Only baseSystem as the system prompt (no memory, skills or folder instructions). */
  bare?: boolean;
}): Promise<string> {
  const { c, model, chat, send, signal } = o;
  let search = o.search, noTools = false, lastSaid = '', effort = o.bare ? undefined : chat.effort;
  const extra: unknown[] = [];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // Offered again every round: approving a plan changes the mode, and with it which tools may run.
    const offered = noTools ? [] : o.tools();
    const folderNote = chat.folder ? `The working folder is "${path.basename(chat.folder)}" (${chat.folder}).` : '';
    const system = o.bare ? o.baseSystem : [o.baseSystem, chat.memory === false ? '' : memoryPrompt(), chat.hint ?? '', offered.some((t) => t.name === 'skill') ? skillsPrompt() : '', ...offered.map((t) => t.note ?? ''),
      folderNote, folderInstructions(chat.folder), search ? SEARCH_NOTE : '', search && chat.research ? RESEARCH_NOTE : ''].filter(Boolean).join('\n\n');
    const { url, init } = chatRequest(c, model, system, o.turns, offered.map((t) => ({ name: t.name, description: t.description, schema: t.schema })), extra, search, effort, search && chat.research ? RESEARCH_SEARCHES : 5);
    const res = await fetch(url, { ...init, signal });
    if (!res.ok) {
      const text = await res.text();
      let msg = `Request failed (${res.status}).`;
      try { msg = errorText(JSON.parse(text)); } catch { /* not JSON */ }
      // Some models (often local ones) take no tools: ask again without them.
      // Web search may be off in the person's Anthropic Console: then ask again without it.
      if (search && res.status === 400 && /web.?search|server.?tool/i.test(msg)) { search = false; round--; continue; }
      // A model without "effort": ask again with its own default.
      if (effort && res.status === 400 && /effort|output_config/i.test(msg)) { effort = undefined; round--; continue; }
      if (offered.length && res.status === 400 && /tool|function/i.test(msg)) { noTools = true; round--; continue; }
      throw new Error(msg);
    }
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '', said = '';
    const calls: (ToolCall & { index: number })[] = [];
    const searches = new Map<number, { id: string; query: string }>();
    let cites: { url: string; title: string }[] = []; // sources of the text block being streamed
    read: for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const { events, rest } = sseData(buf + dec.decode(value, { stream: true }));
      buf = rest;
      for (const data of events) {
        const ev = deltaOf(c.id, data);
        if (ev.error) throw new Error(ev.error);
        if (ev.text) { said += ev.text; if (o.text) send({ text: ev.text }); }
        if (ev.search) {
          searches.set(ev.search.index, { id: ev.search.id, query: '' });
          send({ tool: { id: `${o.idPrefix}:${ev.search.id}`, start: '', kind: 'search' } });
        }
        if (ev.calls) {
          for (const p of ev.calls) { const s = searches.get(p.index); if (s && p.args) s.query += p.args; }
          addCallParts(calls, ev.calls);
        }
        if (ev.searched) {
          const s = [...searches.values()].find((x) => x.id === ev.searched!.id);
          let query = '';
          try { query = String(JSON.parse(s?.query || '{}').query ?? ''); } catch { /* partial */ }
          const id = `${o.idPrefix}:${ev.searched.id}`;
          if (query) send({ tool: { id, step: query } });
          send({ tool: { id, done: { ok: !ev.searched.error, text: ev.searched.error ?? '', links: ev.searched.results.slice(0, 10) } } });
        }
        if (ev.cite && !cites.some((x) => x.url === ev.cite!.url)) cites.push(ev.cite);
        // Sent when its text block ends, so the window puts the chip right after the text it backs.
        if (ev.blockEnd && cites.length) { if (o.text) send({ cite: cites }); cites = []; }
        if (ev.done) break read;
      }
    }
    if (said.trim()) lastSaid = said;
    if (!calls.length) break;
    if (round === MAX_ROUNDS - 1) { if (o.text) send({ text: '\n\n(Stopped after many tool steps in one reply.)' }); break; }
    for (const call of calls) if (!call.id) call.id = `call_${round}_${call.index}`;
    const run = (call: ToolCall & { index: number }) => {
      let args: any = {};
      try { args = JSON.parse(call.args || '{}'); } catch { /* bad args: the tool says what is missing */ }
      const def = offered.find((t) => t.name === call.name);
      return def ? runTool(def, args, `${o.idPrefix}:${round}:${call.index}`, chat, send, signal, c, model) : Promise.resolve({ text: `Error: there is no tool named ${call.name}.` } as ToolOut);
    };
    // Like Claude Code: agents asked for in the same turn work at the same time; everything else runs in order.
    const results: ToolOut[] = new Array(calls.length);
    await Promise.all(calls.map((call, k) => (call.name === 'agent' ? run(call).then((r) => { results[k] = r; }) : null)));
    for (let k = 0; k < calls.length; k++) if (calls[k].name !== 'agent') results[k] = await run(calls[k]);
    if (signal.aborted) throw new Error('stopped');
    extra.push(...toolTurn(c.id, said, calls, results));
  }
  return lastSaid;
}

/** A mode from the window; Bypass only when it is allowed in Settings (like Claude), else Manual. */
function validMode(m: unknown): Mode {
  if (m === 'bypass') return readData().settings?.allowBypass === true ? 'bypass' : 'ask';
  return m === 'auto' || m === 'edits' || m === 'plan' ? m : 'ask';
}
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.on('ui:confirm', (e, message: unknown, ok: unknown, cancel: unknown) => {
  const opts = { type: 'warning' as const, message: String(message).slice(0, 500), buttons: [String(ok).slice(0, 40), String(cancel).slice(0, 40)], defaultId: 1, cancelId: 1 };
  const win = BrowserWindow.fromWebContents(e.sender);
  e.returnValue = (win ? dialog.showMessageBoxSync(win, opts) : dialog.showMessageBoxSync(opts)) === 0;
});

const JUDGE_SYSTEM = 'You check one action an AI assistant wants to take on the person\'s Mac, for an "auto" permission mode. '
  + 'Answer with exactly one word: SAFE if the action clearly serves what the person asked and cannot harm anything outside the '
  + 'project (no deleting or overwriting outside it, no publishing, pushing, sending or paying, no downloading and running code, '
  + 'no reading secrets, no changing system settings). Otherwise answer ASK.';

const READ_ONLY = new Set(['list_files', 'read_file', 'search', 'skill']);
const AGENT_SYSTEM = 'You are a helper agent working on one task for another assistant. Work on your own with the read-only tools '
  + 'you have (you cannot change files or run commands), then answer with a short, complete report of what you found: '
  + 'file paths with line numbers, facts, and anything uncertain. The person never sees your report directly.';

ipcMain.handle('chat:start', async (e, reqId: unknown, req: { model?: unknown; system?: unknown; turns?: unknown; chatId?: unknown; folder?: unknown; mode?: unknown; effort?: unknown; search?: unknown; memory?: unknown; hint?: unknown; research?: unknown }) => {
  if (typeof reqId !== 'string' || streams.has(reqId)) return;
  const send = (ev: object) => { if (!e.sender.isDestroyed()) e.sender.send('chat:event', reqId, ev); };
  const turns = Array.isArray(req?.turns) ? req.turns : [];
  if (typeof req?.model !== 'string' || typeof req.system !== 'string' || !turns.length || !turns.every(validTurn)) {
    return send({ done: true, error: 'That message could not be sent.' });
  }
  // "/command words" from the person becomes the plugin command's prompt (or "use this skill"); the chat keeps showing what they typed.
  for (const t of turns as Turn[]) if (t.role === 'user' && t.content.startsWith('/')) t.content = expandSlash(t.content);
  const chat: ChatState = {
    chatId: typeof req.chatId === 'string' ? req.chatId.slice(0, 100) : reqId, folder: validFolder(req.folder),
    mode: validMode(req.mode),
    request: [...(turns as Turn[])].reverse().find((t) => t.role === 'user')?.content,
    effort: typeof req.effort === 'string' && ['low', 'medium', 'high', 'xhigh', 'max'].includes(req.effort) ? req.effort : undefined,
    memory: req.memory !== false, hint: typeof req.hint === 'string' ? req.hint.slice(0, 500) : undefined, research: req.research === true,
  };
  if (chat.research) chat.effort ??= 'high'; // research thinks harder by default, like Claude's
  const ac = new AbortController();
  streams.set(reqId, ac);
  const [provider, model] = splitModel(req.model);
  try {
    if (provider === 'demo') {
      for (const word of sampleReply(turns[turns.length - 1]).split(/(?<=\s)/)) {
        if (ac.signal.aborted) throw new Error('stopped');
        send({ text: word });
        await new Promise((r) => setTimeout(r, 35));
      }
    } else {
      const c = isProvider(provider) ? conn(provider) : null;
      if (!c) throw new Error(`${PROVIDERS[provider as ProviderId]?.name ?? 'This provider'} isn’t set up. Open Settings → Providers.`);
      await converse({
        c, model, baseSystem: req.system as string, turns: turns as Turn[], chat, send, signal: ac.signal, idPrefix: reqId,
        tools: () => allTools().filter((t) => (t.available?.(chat) ?? true) && (chat.memory !== false || t.name !== 'memory')), search: c.id === 'anthropic' && (req.search !== false || req.research === true), text: true,
      });
    }
    send({ done: true });
  } catch (err) {
    send(ac.signal.aborted ? { done: true, stopped: true } : { done: true, error: errMsg(err) });
  } finally {
    streams.delete(reqId);
  }
});
ipcMain.handle('chat:stop', (_e, reqId: unknown) => { streams.get(String(reqId))?.abort(); });

/** The chat's working folder, only if it is an existing folder given as an absolute path. */
function validFolder(f: unknown) {
  if (typeof f !== 'string' || !path.isAbsolute(f)) return undefined;
  try { return fs.statSync(f).isDirectory() ? path.resolve(f) : undefined; } catch { return undefined; }
}

/* Local data */
const DAY = 864e5;
function sample() {
  const now = Date.now();
  const chat = (id: string, title: string, ago: number, messages: object[] = [], projectId?: string) => ({
    id, title, model: 'demo:sample', createdAt: now - ago, updatedAt: now - ago, projectId,
    messages: messages.map((m, i) => ({ ...m, at: now - ago + i })),
  });
  const plan = 'Here’s an easygoing plan built around **food and walking**:\n\n'
    + '1. **Day 1 — Alfama and the river.** Wander the lanes, lunch on grilled sardines, sunset at a viewpoint.\n'
    + '2. **Day 2 — Belém and pastries.** Tram out, visit the cloisters, custard tarts while they’re warm.\n\n'
    + '| Time | Day 1 | Day 2 |\n|---|---|---|\n| Morning | Alfama lanes | Belém cloisters |\n| Lunch | Family tasca | Market hall |\n| Evening | Bairro Alto | Riverside walk |\n\n'
    + 'A packing checklist you can paste into notes:\n\n```markdown\n- Comfortable shoes\n- Light rain jacket\n- Reusable water bottle\n```';
  return {
    projects: [{ id: 'p1', name: 'Travel plans', instructions: 'Keep suggestions relaxed and budget-friendly.', files: [{ name: 'preferences.txt', text: 'Vegetarian-friendly. Prefers walking to taxis.' }], createdAt: now - 9 * DAY, updatedAt: now - 60e3 }],
    chats: [
      chat('s1', 'Weekend trip to Lisbon', 60e3, [
        { role: 'user', text: 'Plan a relaxed two-day weekend in Lisbon for someone who likes food and walking.', attachments: [{ name: 'dates.txt', kind: 'text', mime: 'text/plain', data: 'Fri 12 – Sun 14' }] },
        { role: 'assistant', text: plan },
      ], 'p1'),
      chat('s2', 'Rewrite my cover letter intro', 3 * 3600e3),
      chat('s3', 'Explain compound interest simply', DAY + 3600e3),
      chat('s4', 'Ideas for a garden on a balcony', 3 * DAY),
      chat('s5', 'Sourdough starter schedule', 5 * DAY),
      chat('s6', 'Summarise meeting notes', 12 * DAY),
      chat('s7', 'Birthday message for my sister', 40 * DAY),
    ],
  };
}

ipcMain.handle('store:load', () => {
  if (shotFile) return { ...sample(), settings: { name: 'Sam' }, screenshot: true };
  const d = readData();
  return { chats: d.chats ?? [], projects: d.projects ?? [], settings: d.settings ?? {}, screenshot: false };
});
ipcMain.handle('store:save', (_e, key: unknown, value: unknown) => {
  if ((key === 'chats' || key === 'projects') && Array.isArray(value)) writeData({ [key]: mergeList(key, value) });
  if (key === 'settings' && value && typeof value === 'object') writeData({ settings: value });
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 760, minHeight: 520,
    show: false,
    title: 'Clickwhisper',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#EDEAE3',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // A dropped file or clicked link must never replace the app's page.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '../dist/index.html'));

  if (shotFile) {
    win.showInactive();
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const img = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(shotFile), { recursive: true });
      fs.writeFileSync(shotFile, img.toPNG());
      app.exit(0);
    }, 2000));
  } else {
    win.once('ready-to-show', () => win.show());
  }
}

app.whenReady().then(() => {
  const icon = path.join(__dirname, '../build/icon.png');
  if (process.platform === 'darwin' && !app.isPackaged && !shotFile && fs.existsSync(icon)) app.dock?.setIcon(icon);
  createWindow();
  if (!shotFile) connectBridge();
  registerArtifactProtocol();
  initTools({ dataDir: app.getPath('userData'), readData, writeData, shot: !!shotFile });
  if (!shotFile) initSync({ file, readData, writeData, readKeys: () => readKeys() as Record<string, string>, writeKeys: (k) => writeKeys(k as any), encrypt, decrypt, secretsAvailable,
    answer: (tok, a) => pendingAsks.get(tok)?.(a),
    remoteTools: () => remoteTools().map((t) => ({ name: t.name, description: t.description, schema: t.schema, note: t.note })),
    runCall, stopCall: (id) => calls.get(id)?.abort() });
});
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || shotFile) app.quit(); });
