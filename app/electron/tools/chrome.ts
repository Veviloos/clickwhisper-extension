import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fail, type Ctx, type ToolDef, type ToolResult } from './types';

/* The Clickwhisper bridge (bridge/bridge.mjs): runs Chrome tasks through the extension. One JSON message per line. */
const bridgeSock = path.join(process.env.CLICKWHISPER_HOME || path.join(os.homedir(), 'clickwhisper'), 'run', 'app.sock');
let bridge: net.Socket | null = null;
let extUp = false;
const bridgeTasks = new Map<string, (m: any) => void>();
const bridgeSend = (m: object) => bridge?.write(JSON.stringify(m) + '\n');

export function connectBridge() {
  const s = net.connect(bridgeSock);
  let buf = '';
  s.setEncoding('utf8');
  s.on('connect', () => { bridge = s; });
  s.on('data', (d: string) => {
    buf += d;
    if (buf.length > 4e6) return s.destroy(); // a line far bigger than any bridge message
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      if (m?.type === 'hello') extUp = !!m.ext;
      else if (m?.type === 'ext') extUp = !!m.connected;
      else if (typeof m?.ref === 'string') bridgeTasks.get(m.ref)?.(m);
    }
  });
  s.on('error', () => { /* not running: retried on close */ });
  s.on('close', () => {
    if (bridge === s) bridge = null;
    extUp = false;
    for (const h of [...bridgeTasks.values()]) h({ type: 'result', ok: false, text: 'The Clickwhisper bridge stopped.' });
    setTimeout(connectBridge, 2000);
  });
}

let seq = 0;
/** Runs one task in Chrome; its steps and approval questions show in the chat. */
function runChrome(task: string, ctx: Ctx): Promise<ToolResult> {
  return new Promise((resolve) => {
    if (!bridge) return resolve(fail('The Clickwhisper bridge is not running on this Mac.'));
    if (!extUp) return resolve(fail('Chrome with the Clickwhisper extension is not connected. Ask the person to open Chrome.'));
    const ref = `${ctx.chatId.slice(0, 60)}:${++seq}`;
    const notes: string[] = [];
    const asks = new Map<string, AbortController>();
    const finish = (okay: boolean, text: string) => {
      bridgeTasks.delete(ref);
      ctx.signal.removeEventListener('abort', onAbort);
      asks.forEach((a) => a.abort());
      resolve({ ok: okay, text: [text, ...notes].filter(Boolean).join('\n') });
    };
    const onAbort = () => { bridgeSend({ type: 'stop', ref }); finish(false, 'Stopped.'); };
    ctx.signal.addEventListener('abort', onAbort);
    bridgeTasks.set(ref, (m) => {
      const text = typeof m.text === 'string' ? m.text : '';
      if (m.type === 'step') ctx.step(text);
      else if (m.type === 'ask') {
        const tok = String(m.tok);
        const host = typeof m.host === 'string' ? m.host : '';
        const ac = new AbortController();
        asks.set(tok, ac);
        ctx.ask({
          title: host ? { t: 'Allow Clickwhisper on {name}?', name: host } : { t: 'Allow this step?' },
          text,
          ...(host ? { always: { t: 'Always for this site' } } : {}),
        }, ac.signal).then((a) => {
          asks.delete(tok);
          if (!ac.signal.aborted) bridgeSend({ type: 'approval', tok, approved: a !== 'deny', always: a === 'always' });
        });
      } else if (m.type === 'answered' && m.timedOut) asks.get(String(m.tok))?.abort(); // the bridge gave up waiting (10 minutes)
      else if (m.type === 'forbidden' || m.type === 'error') { ctx.step(text); notes.push(text); }
      else if (m.type === 'file') notes.push(`Saved a file: ${m.name} (${m.where})`);
      else if (m.type === 'result') finish(!!m.ok, text);
    });
    bridgeSend({ type: 'task', ref, text: task });
  });
}

export const chromeTools: ToolDef[] = [{
  name: 'use_chrome',
  description: 'Do a task in the person\'s own Chrome browser with the Clickwhisper extension: open sites, search, read pages, click and fill in forms. '
    + 'Use it when a task needs a real browser. Describe the whole task in plain words. Returns what was found or done.',
  schema: { type: 'object', properties: { task: { type: 'string', description: 'The task, e.g. "Find tomorrow\'s weather in Berlin on a weather site".' } }, required: ['task'] },
  title: () => ({ t: 'Use Chrome' }),
  detail: (a) => String(a?.task ?? ''),
  note: 'You can use the person\'s Chrome with the use_chrome tool when a task needs a real browser: clicking, forms, '
    + 'a logged-in account or a page that search does not cover. The person sees each step and approves sites, so just use it, '
    + 'then answer naturally from what you found.',
  available: () => !!bridge,
  run: (a, ctx) => {
    const task = String(a?.task ?? '').trim();
    return task ? runChrome(task.slice(0, 4000), ctx) : Promise.resolve(fail('use_chrome needs a task.'));
  },
}];
