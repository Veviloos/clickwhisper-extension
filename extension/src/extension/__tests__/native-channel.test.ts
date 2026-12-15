// Copyright 2026 Clickwhisper contributors
// SPDX-License-Identifier: Apache-2.0
// The bridge's channel with a fake chrome and a fake RunManager: messages in, messages out (docs/protocol.md).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@src/store/conversations', () => ({ createConversation: async () => ({ id: 'conv-1' }) }));
vi.mock('@src/store/settings', () => ({
  DEFAULT_SETTINGS: { reasoning: 'off' },
  capabilityOf: () => ({}),
  setLive: async () => undefined,
  providersStorage: {
    get: async () => [
      { id: 'p', kind: 'anthropic', models: [{ name: 'claude-sonnet-4-5' }] },
      { id: 'o', kind: 'openai', models: [{ name: 'gpt-5' }] },
    ],
  },
  settingsStorage: { get: async () => undefined },
}));
vi.mock('@src/llm', () => ({ makePair: (ref: { model: string }) => ({ model: ref, reasoning: 'off' }) }));

type Listener = (m: unknown) => void;
const sent: Array<Record<string, unknown>> = [];
let onMessage: Listener = () => undefined;
let store: Record<string, unknown> = {};
type Determine = (item: unknown, suggest: (s?: { filename: string }) => void) => boolean | void;
let onDownload: Determine | undefined;
const cancelled: number[] = [];
const removed: number[] = [];

function fakeChrome() {
  const port = {
    postMessage: (m: Record<string, unknown>) => sent.push(m),
    onMessage: { addListener: (l: Listener) => (onMessage = l) },
    onDisconnect: { addListener: () => undefined },
  };
  return {
    runtime: { connectNative: () => port, getManifest: () => ({ version: '0.3.0' }), id: 'ext', lastError: undefined },
    permissions: { contains: async () => true },
    storage: {
      local: {
        get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
        remove: async (key: string) => void delete store[key],
      },
    },
    tabs: {
      create: async () => ({ id: 7 }),
      get: async () => ({ url: 'about:blank' }),
      update: async () => undefined,
      remove: async (tabId: number) => void removed.push(tabId),
    },
    downloads: {
      onDeterminingFilename: {
        hasListener: () => !!onDownload,
        addListener: (l: Determine) => (onDownload = l),
        removeListener: () => (onDownload = undefined),
      },
      onChanged: { addListener: () => undefined },
      pause: async () => undefined,
      resume: async () => undefined,
      cancel: async (id: number) => void cancelled.push(id),
      search: async () => [{ state: 'complete', filename: '/Users/u/Downloads/clickwhisper/notes.txt' }],
    },
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('native channel', () => {
  beforeEach(() => {
    sent.length = 0;
    store = {};
    removed.length = 0;
    cancelled.length = 0;
    onDownload = undefined;
    vi.resetModules();
    vi.stubGlobal('chrome', fakeChrome());
  });

  it('says hello, answers ping, and a task that cannot start ends with a result so the next one runs', async () => {
    const { listenForBridge } = await import('../native-channel');
    let failSubscribe = true;
    const manager = {
      external: new Map(),
      scope: { add: async () => undefined, release: vi.fn(async () => undefined) },
      handle: vi.fn(async (_c: unknown, command: { type: string }) => {
        if (command.type === 'subscribe' && failSubscribe) throw new Error('tab gone');
      }),
    };
    listenForBridge(manager as never);
    expect(sent[0]).toEqual({ type: 'hello', version: '0.3.0' });

    onMessage({ type: 'ping' });
    await flush();
    expect(sent.at(-1)).toEqual({ type: 'pong' });

    onMessage({ type: 'task', id: 't1', text: 'hi', model: 'sonnet', limits: {}, allowlist: ['example.com'] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'result' && m.id === 't1')).toBeTruthy());
    expect(sent.find(m => m.type === 'result')).toMatchObject({ ok: false });
    expect(String(sent.find(m => m.type === 'result')?.text)).toContain('could not start');

    failSubscribe = false;
    onMessage({ type: 'task', id: 't2', text: 'again', model: 'sonnet', limits: {}, allowlist: [] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'started' && m.id === 't2')).toBeTruthy());
    expect(sent.find(m => m.type === 'result' && m.id === 't2')).toBeUndefined();
  });

  it('runs any configured model, names the set-up ones for an unknown one, and shows no cost without a price', async () => {
    const { listenForBridge } = await import('../native-channel');
    const manager = {
      external: new Map(),
      scope: { add: async () => undefined, release: vi.fn(async () => undefined) },
      handle: vi.fn(async (_c: unknown, command: { type: string }) => {
        if (command.type === 'subscribe') throw new Error('tab gone');
      }),
    };
    listenForBridge(manager as never);

    onMessage({ type: 'task', id: 'x', text: 'hi', model: 'llama-9', limits: {}, allowlist: [] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'result' && m.id === 'x')).toBeTruthy());
    expect(String(sent.find(m => m.id === 'x')?.text)).toContain('Set up: claude-sonnet-4-5, gpt-5.');

    onMessage({ type: 'task', id: 'g', text: 'hi', model: 'gpt-5', limits: {}, allowlist: [] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'result' && m.id === 'g')).toBeTruthy());
    expect(sent.find(m => m.type === 'cost' && m.id === 'g')).toMatchObject({ usd: null });
  });

  it("closes the previous task's tabs when the next task starts", async () => {
    const { listenForBridge, TASK_NOTE } = await import('../native-channel');
    const release = vi.fn(async () => undefined);
    const manager = {
      external: new Map(),
      scope: { add: async () => undefined, release },
      handle: vi.fn(async () => undefined),
    };
    store['ba.lastTask'] = { conversationId: 'conv-0', tabId: 5 };
    listenForBridge(manager as never);
    onMessage({ type: 'task', id: 'a', text: 'one', model: 'sonnet', limits: {}, allowlist: [] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'started' && m.id === 'a')).toBeTruthy());
    expect(release).toHaveBeenCalledWith('conv-0', true);
    expect(removed).toEqual([5]);
    // The agent gets the task with the note on where downloads go.
    const send = (manager.handle.mock.calls as unknown as Array<[unknown, { type: string; text?: string }]>).find(
      ([, c]) => c.type === 'send',
    );
    expect(send?.[1].text).toBe(`one\n\n${TASK_NOTE}`);
    // This task is the one the next task closes.
    expect(store['ba.lastTask']).toEqual({ conversationId: 'conv-1', tabId: 7 });
  });

  it('a run that ends while a download question is open waits for the answer, then sends the file', async () => {
    const { listenForBridge } = await import('../native-channel');
    let sink: ((e: unknown) => void) | undefined;
    const manager = {
      external: new Map(),
      scope: { add: async () => undefined, release: async () => undefined },
      handle: vi.fn(async (c: { sink: (e: unknown) => void }) => void (sink = c.sink)),
    };
    listenForBridge(manager as never);
    onMessage({ type: 'task', id: 'd', text: 'download it', model: 'sonnet', limits: {}, allowlist: [] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'started')).toBeTruthy());

    // Chrome asks the gate for the name; no file is written until it answers.
    const suggestions: Array<{ filename: string } | undefined> = [];
    expect(
      onDownload!({ id: 1, url: 'https://example.com/notes.txt', filename: 'notes.txt' }, s => suggestions.push(s)),
    ).toBe(true);
    const question = sent.find(m => m.type === 'approval_request');
    expect(question).toMatchObject({ kind: 'download' });
    expect(suggestions).toEqual([]);

    sink!({ type: 'run_status', status: 'done' });
    await flush();
    expect(sent.find(m => m.type === 'result')).toBeUndefined();

    onMessage({ type: 'approval', requestId: question!.requestId, approved: true });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'result')).toBeTruthy());
    expect(suggestions).toEqual([{ filename: 'clickwhisper/notes.txt', conflictAction: 'uniquify' }]);
    // Chrome had already finished it (another extension named it): it is reported now, with its path.
    expect(sent.find(m => m.type === 'file')).toMatchObject({ name: 'notes.txt' });
    expect(onDownload).toBeUndefined(); // the gate is gone with the task
    expect(removed).toEqual([7]); // the task's tab is closed once it ends
  });

  it('a declined download is cancelled before any file is written', async () => {
    const { listenForBridge } = await import('../native-channel');
    const manager = {
      external: new Map(),
      scope: { add: async () => undefined, release: async () => undefined },
      handle: vi.fn(async () => undefined),
    };
    listenForBridge(manager as never);
    onMessage({ type: 'task', id: 'n', text: 'download it', model: 'sonnet', limits: {}, allowlist: [] });
    await vi.waitFor(() => expect(sent.find(m => m.type === 'started')).toBeTruthy());
    const suggestions: unknown[] = [];
    onDownload!({ id: 2, url: 'https://example.com/../x.sh', filename: '../x.sh' }, s => suggestions.push(s));
    const question = sent.find(m => m.type === 'approval_request');
    expect(String(question!.detail)).toBe('Download x.sh');
    onMessage({ type: 'approval', requestId: question!.requestId, approved: false });
    await vi.waitFor(() => expect(cancelled).toEqual([2]));
    expect(suggestions).toEqual([undefined]);
    // Already saved by Chrome before the No: the owner is told, nothing is sent.
    expect(String(sent.find(m => m.type === 'step' && /said No/.test(String(m.text)))?.text)).toContain('notes.txt');
    expect(sent.find(m => m.type === 'file')).toBeUndefined();
  });
});
