// Copyright 2026 Clickwhisper contributors
// SPDX-License-Identifier: Apache-2.0
// The bridge's channel (docs/protocol.md): Chrome native messaging to the host `com.clickwhisper.bridge`. The bridge sends
// tasks from Telegram; each runs as a conversation of the RunManager, with the same agent and tools as a task typed in
// the side panel, and its events go back as short protocol messages. The worker answers the conversation's cards for
// the bridge: write cards and saves become `approval_request`s, the layer's protected steps (payment, password, one-time
// code, access grant) become `forbidden` and are never done. Everything from pages or the model is data in `text` and
// `detail`; nothing the bridge sends is run as code here.
import { createConversation } from '@src/store/conversations';
import { capabilityOf, DEFAULT_SETTINGS, providersStorage, setLive, settingsStorage } from '@src/store/settings';
import { makePair } from '@src/llm';
import type { OpenPrompt, PanelEvent } from '@src/ui/protocol';
import { ZERO_USAGE, addUsage } from '@src/store/types';
import type { Usage } from '@src/store/types';
import type { PanelConnection, RunManager } from './run-manager';
import {
  approvalKind,
  baseName,
  costUsd,
  forbiddenKind,
  limitExceeded,
  limitsOf,
  pickModel,
  stepText,
} from './external-policy';
import type { ApprovalKind, Limits } from './external-policy';
import { setDownloadGate } from './downloads';

const HOST = 'com.clickwhisper.bridge';
const CONFIG_KEY = 'ba.config';
/** The last task's conversation and the tab the bridge opened for it; its tabs close when the next task starts. */
const LAST_TASK_KEY = 'ba.lastTask';
const END_STATUSES = new Set(['done', 'failed', 'stopped', 'capped', 'interrupted']);

type Outgoing = Record<string, unknown> & { type: string };

interface Task {
  id: string;
  text: string;
  model: string;
  conversationId: string;
  tabId: number;
  connection: PanelConnection;
  limits: Limits;
  startedAt: number;
  steps: number;
  usd: number;
  /** False for a model whose price is unknown (not Anthropic): its cost is not shown and a cost limit does not apply. */
  priced: boolean;
  inputTokens: number;
  outputTokens: number;
  lastStep: string;
  lastAnswer: string;
  lastError: string;
  /** Why the worker stopped the run (a limit, or the bridge's stop): the result says it and is not ok. */
  stopReason?: string;
  handled: Set<string>;
  /** The usage of each model reply, by reply id. */
  usage: Map<string, Usage>;
  timer: ReturnType<typeof setInterval>;
  ended: boolean;
  /** Download questions still open: the run's end waits for them, so the answer still counts. */
  downloadAnswers: Promise<void>[];
}

let port: chrome.runtime.Port | null = null;
let retryMs = 1_000;
let current: Task | null = null;
/** Approvals waiting for the bridge, by request id. */
const waiting = new Map<string, (approved: boolean) => void>();
/** Downloads seen during a task: their task and whether the user allowed them. */
const downloads = new Map<number, { taskId: string; state: 'pending' | 'approved' | 'declined' }>();
let watchingDownloads = false;

function post(message: Outgoing): void {
  try {
    port?.postMessage(message);
  } catch (error) {
    console.error('[bridge] send failed', message.type, error);
  }
}

/** Connects to the native host, and again with a growing delay (at most 5 minutes) whenever the port closes. */
function connect(manager: RunManager): void {
  try {
    port = chrome.runtime.connectNative(HOST);
  } catch (error) {
    console.error('[bridge] connect failed', error);
    port = null;
    setTimeout(() => connect(manager), retryMs);
    retryMs = Math.min(retryMs * 2, 5 * 60_000);
    return;
  }
  port.onMessage.addListener((message: unknown) => {
    retryMs = 1_000;
    void handle(manager, message).catch(error => {
      console.error('[bridge] message failed', error);
      post({ type: 'error', message: String(error instanceof Error ? error.message : error).slice(0, 300) });
    });
  });
  port.onDisconnect.addListener(() => {
    console.warn('[bridge] disconnected', chrome.runtime.lastError?.message ?? '');
    port = null;
    // A bridge that goes away cannot answer: what waits for it is declined.
    for (const resolve of waiting.values()) resolve(false);
    waiting.clear();
    setTimeout(() => connect(manager), retryMs);
    retryMs = Math.min(retryMs * 2, 5 * 60_000);
  });
  post({ type: 'hello', version: chrome.runtime.getManifest().version });
}

export function listenForBridge(manager: RunManager): void {
  connect(manager);
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

async function handle(manager: RunManager, raw: unknown): Promise<void> {
  const m = (raw ?? {}) as Record<string, unknown>;
  switch (m.type) {
    case 'ping':
      post({ type: 'pong' });
      return;
    case 'status_request':
      post(statusOf());
      return;
    case 'approval': {
      const resolve = waiting.get(str(m.requestId));
      waiting.delete(str(m.requestId));
      // Only `true` approves.
      resolve?.(m.approved === true);
      return;
    }
    case 'config': {
      const stored = await readConfig();
      const next = {
        model: str(m.model) || stored.model,
        allowlist: Array.isArray(m.allowlist) ? m.allowlist.filter(h => typeof h === 'string') : stored.allowlist,
      };
      await chrome.storage.local.set({ [CONFIG_KEY]: next });
      return;
    }
    case 'stop':
      if (current && (!m.id || m.id === current.id)) stopTask(manager, current, 'Stopped by the user.');
      return;
    case 'task':
      return startTask(manager, m);
    default:
      post({ type: 'error', message: `Unknown message type: ${str(m.type).slice(0, 40)}` });
  }
}

async function readConfig(): Promise<{ model: string; allowlist: string[] }> {
  const stored = (await chrome.storage.local.get(CONFIG_KEY))[CONFIG_KEY] as
    { model?: string; allowlist?: string[] } | undefined;
  return { model: stored?.model || 'default', allowlist: stored?.allowlist ?? [] };
}

/** The task's cost so far in USD, or null when its model's price is unknown. */
function usdOf(task: Task): number | null {
  return task.priced ? Number(task.usd.toFixed(4)) : null;
}

function statusOf(): Outgoing {
  if (!current) return { type: 'status', busy: false };
  return {
    type: 'status',
    busy: true,
    id: current.id,
    task: current.text.slice(0, 300),
    step: current.lastStep,
    elapsedSec: Math.round((Date.now() - current.startedAt) / 1000),
    usd: usdOf(current),
  };
}

async function startTask(manager: RunManager, m: Record<string, unknown>): Promise<void> {
  const id = str(m.id);
  const text = str(m.text).trim();
  const refuse = (reason: string) => post({ type: 'result', id, ok: false, text: reason });
  if (!id || !text) return post({ type: 'error', id, message: 'A task needs an id and a text.' });
  if (current) return refuse(`Another task is running (${current.id}).`);
  // Downloads are watched so each one is asked for; without the permission they could not be seen, so no task runs.
  if (!(await chrome.permissions.contains({ permissions: ['downloads'] }).catch(() => false)))
    return refuse("The extension needs Chrome's downloads permission: allow it in the extension's Settings.");
  const config = await readConfig();
  const wanted = str(m.model) || config.model;
  const allowlist = Array.isArray(m.allowlist)
    ? m.allowlist.filter((h): h is string => typeof h === 'string')
    : [...config.allowlist];
  const providers = await providersStorage.get();
  const settings = (await settingsStorage.get()) ?? DEFAULT_SETTINGS;
  const ref = pickModel(providers, wanted, settings.defaultModel);
  if (!ref) {
    const names = providers.flatMap(p => p.models.map(m => m.name)).slice(0, 15);
    return refuse(
      `No model "${wanted.slice(0, 60)}" is set up in the extension's Settings → Providers.` +
        (names.length ? ` Set up: ${names.join(', ')}.` : ' None is set up yet.'),
    );
  }
  const pair = makePair(ref, settings.reasoning, capabilityOf(providers, ref));

  watchDownloads();
  await closeLastTask(manager);
  const tab = await chrome.tabs.create({ url: 'about:blank', active: true });
  const conversation = await createConversation({ mode: 'ask', tabs: [tab.id!] });
  await chrome.storage.local.set({ [LAST_TASK_KEY]: { conversationId: conversation.id, tabId: tab.id! } });
  const task: Task = {
    id,
    text,
    model: ref.model,
    conversationId: conversation.id,
    tabId: tab.id!,
    connection: { tabId: tab.id!, conversationId: null, sink: event => onEvent(manager, task, event) },
    limits: limitsOf(m.limits),
    startedAt: Date.now(),
    steps: 0,
    usd: 0,
    priced: providers.find(p => p.id === ref.providerId)?.kind === 'anthropic',
    inputTokens: 0,
    outputTokens: 0,
    lastStep: '',
    lastAnswer: '',
    lastError: '',
    handled: new Set(),
    downloadAnswers: [],
    usage: new Map(),
    timer: setInterval(() => checkLimits(manager, task), 5_000),
    ended: false,
  };
  current = task;
  // Registered before the run opens its session, so the session gets the allowlist and the ask-every-write rule.
  manager.external.set(conversation.id, {
    allowlist,
    askSite: (url, signal) => ask(task, 'site', url, `Open a site that is not on the list: ${url}`, signal),
  });
  try {
    await setLive(conversation.id, pair);
    await manager.handle(task.connection, { type: 'subscribe', tabId: task.tabId, conversationId: conversation.id });
    await manager.scope.add(conversation.id, task.tabId, 'start', { move: true });
    post({ type: 'started', id });
    await manager.handle(task.connection, {
      type: 'send',
      tabId: task.tabId,
      conversationId: conversation.id,
      text: `${text}\n\n${TASK_NOTE}`,
      attachments: [],
      context: [],
      mode: 'ask',
      model: pair.model,
      reasoning: pair.reasoning,
    });
  } catch (error) {
    // No run started, so no run status will end the task: end it here, or every later task is refused as busy.
    await finish(
      manager,
      task,
      'failed',
      `The task could not start: ${String(error instanceof Error ? error.message : error).slice(0, 200)}`,
    );
  }
}

function stopTask(manager: RunManager, task: Task, reason: string): void {
  task.stopReason ??= reason;
  for (const resolve of waiting.values()) resolve(false);
  waiting.clear();
  void manager.handle(task.connection, { type: 'stop', conversationId: task.conversationId });
}

function addCost(manager: RunManager, task: Task): void {
  const total = [...task.usage.values()].reduce(addUsage, ZERO_USAGE);
  if (task.priced) task.usd = costUsd(task.model, total);
  task.inputTokens = total.input;
  task.outputTokens = total.output;
  post({
    type: 'cost',
    id: task.id,
    usd: usdOf(task),
    inputTokens: task.inputTokens,
    outputTokens: task.outputTokens,
  });
  checkLimits(manager, task);
}

function checkLimits(manager: RunManager, task: Task): void {
  if (task.ended || task.stopReason) return;
  const over = limitExceeded({ elapsedMs: Date.now() - task.startedAt, usd: task.usd, steps: task.steps }, task.limits);
  if (over) stopTask(manager, task, over);
}

/** Asks the bridge and waits for its answer; the task's end, a stop or the signal decline it. */
function ask(task: Task, kind: ApprovalKind, url: string, detail: string, signal?: AbortSignal): Promise<boolean> {
  if (task.ended || task.stopReason || !port) return Promise.resolve(false);
  const requestId = crypto.randomUUID();
  return new Promise(resolve => {
    waiting.set(requestId, resolve);
    signal?.addEventListener('abort', () => {
      waiting.delete(requestId);
      resolve(false);
    });
    post({
      type: 'approval_request',
      requestId,
      id: task.id,
      kind,
      url: url.slice(0, 2_000),
      detail: detail.slice(0, 500),
    });
  });
}

async function tabUrl(tabId: number | undefined): Promise<string> {
  if (tabId === undefined) return '';
  return (await chrome.tabs.get(tabId).catch(() => null))?.url ?? '';
}

function onEvent(manager: RunManager, task: Task, event: PanelEvent): void {
  if (task.ended) return;
  switch (event.type) {
    case 'tool_execution_start':
      task.steps += 1;
      // The final "done" is no step for the owner: the result message says it.
      if (event.row.tool === 'done') return checkLimits(manager, task);
      task.lastStep = stepText(event.row.tool, event.row.args);
      post({ type: 'step', id: task.id, text: task.lastStep });
      checkLimits(manager, task);
      return;
    case 'message_end':
      if (event.entry.kind === 'assistant') {
        if (event.entry.text.trim()) task.lastAnswer = event.entry.text.trim();
        // Each model reply carries its own usage; kept by reply id (a reply's entry can be sent again), summed for
        // `cost`, whose `usd` is the task's total so far.
        if (event.entry.usage) {
          task.usage.set(event.entry.id, event.entry.usage);
          addCost(manager, task);
        }
      }
      if (event.entry.kind === 'notice' && event.entry.tone === 'error') task.lastError = event.entry.text;
      return;
    case 'prompt_open':
      if (task.handled.has(event.prompt.id)) return;
      task.handled.add(event.prompt.id);
      void answerPrompt(manager, task, event.prompt).catch(error => console.error('[bridge] card failed', error));
      return;
    case 'run_status':
      if (END_STATUSES.has(event.status)) void finish(manager, task, event.status, event.reason);
      return;
  }
}

/** Answers a card of the task's conversation for the bridge. */
async function answerPrompt(manager: RunManager, task: Task, prompt: OpenPrompt): Promise<void> {
  const answer = (value: unknown) =>
    manager.handle(task.connection, { type: 'answer', promptId: prompt.id, answer: value });
  const d = prompt.data;
  const url = await tabUrl(prompt.tabId ?? task.tabId);
  switch (prompt.kind) {
    case 'write-card': {
      const where = d.destinationHost ? ` → ${str(d.destinationHost)}` : '';
      const detail = `${str(d.action)} ${str(d.target)}${where} (${str(d.reason)})`;
      const ok = await ask(task, approvalKind(d), url, detail);
      return answer(ok ? 'approve' : 'decline');
    }
    case 'save-file': {
      const ok = await ask(task, 'download', url, `Save the file ${str(d.filename)} (${Number(d.bytes) || 0} bytes)`);
      return answer(ok ? 'save' : 'discard');
    }
    case 'handover': {
      // The layer did not do it and will not: payments, passwords, one-time codes and access grants are never done.
      const kind = forbiddenKind({ reason: d.reason as never, target: str(d.target) });
      if (kind) post({ type: 'forbidden', id: task.id, kind, url, detail: str(d.target).slice(0, 300) });
      else post({ type: 'step', id: task.id, text: 'The page asked for input that only the user can give; skipped.' });
      return answer('cancelled');
    }
    case 'ask-input':
    case 'ask-takeover':
      // The bridge has no way to type an answer: the agent goes on without one.
      post({ type: 'step', id: task.id, text: `The agent asked: ${str(d.message)}`.slice(0, 300) });
      return answer({ outcome: 'cancel' });
    default:
      return answer('decline');
  }
}

async function finish(manager: RunManager, task: Task, status: string, reason?: string): Promise<void> {
  if (task.ended) return;
  task.ended = true;
  clearInterval(task.timer);
  // A run that ends normally waits for its open download questions (the bridge answers No after 10 minutes).
  if (!task.stopReason) await Promise.all(task.downloadAnswers);
  setDownloadGate(null);
  for (const resolve of waiting.values()) resolve(false);
  waiting.clear();
  manager.external.delete(task.conversationId);
  task.connection.unsubscribe?.();
  await sendScreenshot(task);
  const ok = status === 'done' && !task.stopReason;
  const text = task.stopReason ?? (ok ? task.lastAnswer : task.lastError || reason || task.lastAnswer || status);
  post({
    type: 'cost',
    id: task.id,
    usd: usdOf(task),
    inputTokens: task.inputTokens,
    outputTokens: task.outputTokens,
  });
  post({ type: 'result', id: task.id, ok, text: text || (ok ? 'Done.' : 'The task did not finish.') });
  // The final screenshot is taken: the task's tabs close now, nothing stays open in Chrome.
  await closeLastTask(manager);
  if (current === task) current = null;
}

/**
 * Closes the last task's tabs: the agent's ones and the tab the bridge opened. Called when a task ends, and again
 * when the next one starts (for a task whose end was missed). Tabs the user shared into it are only ungrouped.
 */
async function closeLastTask(manager: RunManager): Promise<void> {
  const last = (await chrome.storage.local.get(LAST_TASK_KEY))[LAST_TASK_KEY] as
    { conversationId?: string; tabId?: number } | undefined;
  if (!last?.conversationId) return;
  await chrome.storage.local.remove(LAST_TASK_KEY);
  await manager.scope.release(last.conversationId, true).catch(() => undefined);
  if (typeof last.tabId === 'number') await chrome.tabs.remove(last.tabId).catch(() => undefined);
}

/** A JPEG of the task's tab as it ended, brought to the front of its window for the capture. */
async function sendScreenshot(task: Task): Promise<void> {
  try {
    const tab = await chrome.tabs.update(task.tabId, { active: true });
    if (!tab) return;
    // A task that only answered never left about:blank; Chrome cannot capture that page, and there is nothing to show.
    if (!/^https?:/.test(tab.url ?? '')) return;
    // Chrome captures what is painted: a moment for the tab switch.
    await new Promise(resolve => setTimeout(resolve, 300));
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 60 });
    post({
      type: 'screenshot',
      id: task.id,
      caption: 'Final page',
      jpegBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    });
  } catch (error) {
    post({
      type: 'error',
      id: task.id,
      message: `No screenshot: ${String(error instanceof Error ? error.message : error)}`,
    });
  }
}

/**
 * Every download during a task asks first: a page's download is paused until the bridge answers, then resumed or
 * cancelled. The agent's own saves asked already (the save-file card). Each finished, allowed download is reported by
 * name only; the bridge finds it in its downloads folder.
 */
/**
 * Added to every task from Telegram. The agent cannot see where a download ends up; the bridge tells the owner, so the
 * agent's answer only needs to say where the file goes, in the owner's language.
 */
export const TASK_NOTE =
  '(From Telegram. Keep the answer short. Only if you downloaded a file: Chrome saves it in the folder ' +
  'Downloads/clickwhisper and the owner is told when it is there, so end with one short sentence that the file is ' +
  'saved in Downloads/clickwhisper and do not say you cannot confirm it. If you downloaded nothing, do not mention ' +
  'downloads at all.)';

/** Where a task's files go, inside Chrome's own Downloads folder: the bridge reads them only there. */
const TASK_FOLDER = 'clickwhisper';

/** A file name kept to one plain name: no folders, no leading dot. */
function plainName(name: string): string {
  return (
    baseName(name)
      .replace(/[\\/:\0]/g, '_')
      .replace(/^\.+/, '') || 'download'
  );
}

function watchDownloads(): void {
  if (!chrome.downloads) return;
  // Chrome writes no file until the gate gives its name: a file is asked about first, then saved, or cancelled.
  setDownloadGate((item, suggest, own) => {
    const task = current;
    if (!task || task.ended) return suggest(own ? { filename: own, conflictAction: 'uniquify' } : undefined);
    if (own) {
      // A file the agent itself saves: its write was already asked about.
      downloads.set(item.id, { taskId: task.id, state: 'approved' });
      return suggest({ filename: `${TASK_FOLDER}/${plainName(own)}`, conflictAction: 'uniquify' });
    }
    const entry = { taskId: task.id, state: 'pending' as 'pending' | 'approved' | 'declined' };
    downloads.set(item.id, entry);
    const source = item.finalUrl || item.url;
    const name = plainName(item.filename || source);
    const answered = ask(task, 'download', source, `Download ${name}`).then(async approved => {
      entry.state = approved ? 'approved' : 'declined';
      // Another extension's name can make Chrome finish the file without waiting for this answer.
      const [now] = await chrome.downloads.search({ id: item.id }).catch(() => []);
      if (approved) {
        suggest({ filename: `${TASK_FOLDER}/${name}`, conflictAction: 'uniquify' });
        if (now?.state === 'complete') reportFile(item.id, now.filename);
        return;
      }
      void chrome.downloads.cancel(item.id).catch(() => undefined);
      downloads.delete(item.id);
      suggest();
      if (now?.state === 'complete')
        post({
          type: 'step',
          id: entry.taskId,
          text: `You said No, but Chrome had already saved ${baseName(now.filename)} in your Downloads (another extension named it). Nothing was sent.`,
        });
    });
    task.downloadAnswers.push(answered);
  });
  if (watchingDownloads) return;
  watchingDownloads = true;
  chrome.downloads.onChanged.addListener(delta => {
    if (delta.state?.current !== 'complete') return;
    const entry = downloads.get(delta.id);
    if (entry?.state !== 'approved') return;
    void chrome.downloads.search({ id: delta.id }).then(([item]) => item && reportFile(delta.id, item.filename));
  });
}

function reportFile(downloadId: number, filename: string): void {
  const entry = downloads.get(downloadId);
  if (!entry) return;
  downloads.delete(downloadId);
  const name = baseName(filename);
  // Full path too: another extension can rename a download into ~/Downloads; the bridge then moves it into our folder.
  if (name) post({ type: 'file', id: entry.taskId, name, path: filename });
}
