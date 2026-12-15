/* Connectors: MCP servers the person adds in Settings → Connectors. Each server tool becomes one tool for the model. */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, ipcMain } from 'electron';
import { decrypt, encrypt, secretsAvailable } from '../secret';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { argsPreview, checkNew, isAuthError, OAUTH_ERROR, openClient, resultOf, schemaOf, toolName, type ConnectorCfg, type McpTool, type Secrets } from './connectors-lib';
import { onInit, store } from './setup';
import { fail, type ToolDef } from './types';

type Live = { status: 'connecting' | 'connected' | 'error' | 'off'; error?: string; client?: Client; tools: McpTool[] };
const live = new Map<string, Live>();

const cfgs = (): ConnectorCfg[] => store.readData().connectors ?? [];
const saveCfgs = (c: ConnectorCfg[]) => store.writeData({ connectors: c });
/** "Always allow" answers: connector id → tool names. */
const allowed = (): Record<string, string[]> => store.readData().connectorAllowed ?? {};

/* Header and env values: one encrypted JSON map per connector id, like keys.bin in main.ts. */
const secretsFile = () => path.join(store.dataDir, 'connectors.bin');
function readSecrets(): Record<string, Secrets> {
  try {
    if (secretsAvailable() && fs.existsSync(secretsFile())) {
      const { text, legacy } = decrypt(fs.readFileSync(secretsFile()));
      const s = JSON.parse(text);
      if (legacy) writeSecrets(s);
      return s;
    }
  } catch { /* unreadable: connectors run without their secrets */ }
  return {};
}
function writeSecrets(s: Record<string, Secrets>) {
  if (!secretsAvailable()) throw new Error('Secure storage is not available on this Mac.');
  fs.writeFileSync(secretsFile(), encrypt(JSON.stringify(s)), { mode: 0o600 });
}

// Apps opened from the Finder get a bare PATH (no Homebrew, nvm, uv…), so npx/uvx would not be found.
// Ask the login shell for its PATH once and give it to every local command; we still spawn the command
// directly (not through the shell) so its arguments never need shell quoting.
let loginPath: Promise<string> | undefined;
const shellPath = () => loginPath ??= new Promise((resolve) => {
  const fallback = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');
  if (process.platform !== 'darwin') return resolve(process.env.PATH ?? fallback);
  execFile(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "@@%s@@" "$PATH"'], { timeout: 5000 }, (_e, out) => {
    resolve(/@@(.*)@@/.exec(String(out ?? ''))?.[1] || fallback);
  });
});

async function connect(c: ConnectorCfg) {
  await disconnect(c.id);
  if (!c.enabled) return void live.set(c.id, { status: 'off', tools: [] });
  const me: Live = { status: 'connecting', tools: [] };
  live.set(c.id, me);
  try {
    const client = await openClient(c, readSecrets()[c.id] ?? {}, await shellPath());
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 20_000 });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor && tools.length < 500);
    if (live.get(c.id) !== me) return void client.close().catch(() => {}); // removed or reconnected meanwhile
    Object.assign(me, { status: 'connected', client, tools });
    client.onclose = () => { if (live.get(c.id) === me) Object.assign(me, { status: 'error', error: 'The connector stopped.', client: undefined, tools: [] }); };
  } catch (e: any) {
    if (live.get(c.id) === me) Object.assign(me, { status: 'error', error: isAuthError(e) ? OAUTH_ERROR : String(e?.message ?? e).slice(0, 600) });
  }
}

async function disconnect(id: string) {
  const l = live.get(id);
  live.delete(id);
  if (l?.client) { l.client.onclose = undefined; await l.client.close().catch(() => {}); }
}

onInit(() => {
  if (store.shot) return;
  for (const c of cfgs()) void connect(c);
  app.on('will-quit', () => { for (const id of [...live.keys()]) void disconnect(id); });
});

/* What the Settings tab sees: never the header or env values, only their names. */
ipcMain.handle('connectors:list', () => {
  if (store.shot) return [];
  const sec = readSecrets();
  return cfgs().map((c) => {
    const l = live.get(c.id) ?? { status: c.enabled ? 'connecting' : 'off', tools: [] };
    return {
      id: c.id, name: c.name, plugin: c.plugin ?? '', enabled: c.enabled, url: c.url ?? '', command: c.command ?? '', args: c.args ?? [],
      headerNames: Object.keys(sec[c.id]?.headers ?? {}), envNames: Object.keys(sec[c.id]?.env ?? {}),
      status: l.status, error: l.error ?? '', tools: l.tools.length,
    };
  });
});

ipcMain.handle('connectors:add', async (_e, input: unknown) => {
  if (store.shot) return;
  const { cfg, secrets } = checkNew(input, cfgs().map((c) => c.name));
  const c: ConnectorCfg = { id: crypto.randomUUID(), ...cfg };
  if (Object.keys(secrets.headers ?? secrets.env ?? {}).length) writeSecrets({ ...readSecrets(), [c.id]: secrets });
  saveCfgs([...cfgs(), c]);
  await connect(c);
});

ipcMain.handle('connectors:toggle', async (_e, id: unknown, enabled: unknown) => {
  const list = cfgs().map((c) => (c.id === id ? { ...c, enabled: !!enabled } : c));
  const c = list.find((x) => x.id === id);
  if (!c || store.shot) return;
  saveCfgs(list);
  await connect(c);
});

ipcMain.handle('connectors:reconnect', async (_e, id: unknown) => {
  const c = cfgs().find((x) => x.id === id);
  if (c && !store.shot) await connect(c);
});

ipcMain.handle('connectors:remove', async (_e, id: unknown) => {
  if (typeof id !== 'string' || store.shot) return;
  await disconnect(id);
  saveCfgs(cfgs().filter((c) => c.id !== id));
  const { [id]: _a, ...rest } = allowed();
  store.writeData({ connectorAllowed: rest });
  const sec = readSecrets();
  if (sec[id]) { delete sec[id]; writeSecrets(sec); }
});

/**
 * A plugin's connectors join the list switched off: a plugin's local command runs code from the download,
 * so the person turns each one on in Settings, where its command is shown.
 */
export async function addPluginServers(plugin: string, servers: Record<string, { command?: string; args?: string[]; env?: Record<string, string>; url?: string }>) {
  await removePluginServers(plugin);
  const list = cfgs();
  const sec = readSecrets();
  let wroteSecrets = false;
  for (const [server, s] of Object.entries(servers)) {
    let name = `${plugin}-${server}`.slice(0, 40);
    for (let i = 2; list.some((c) => c.name.toLowerCase() === name.toLowerCase()); i++) name = `${plugin}-${server}`.slice(0, 37) + '-' + i;
    const c: ConnectorCfg = { id: crypto.randomUUID(), name, enabled: false, plugin, ...(s.url ? { url: s.url } : { command: s.command, args: s.args ?? [] }) };
    if (s.env && Object.keys(s.env).length) { sec[c.id] = { env: s.env }; wroteSecrets = true; }
    list.push(c);
    live.set(c.id, { status: 'off', tools: [] });
  }
  if (wroteSecrets) writeSecrets(sec);
  saveCfgs(list);
}

export async function removePluginServers(plugin: string) {
  const gone = cfgs().filter((c) => c.plugin === plugin);
  if (!gone.length) return;
  for (const c of gone) await disconnect(c.id);
  saveCfgs(cfgs().filter((c) => c.plugin !== plugin));
  const sec = readSecrets();
  if (gone.some((c) => sec[c.id])) { for (const c of gone) delete sec[c.id]; writeSecrets(sec); }
}

/** One tool per server tool of every connected connector. */
export const connectorTools = (): ToolDef[] => {
  const taken = new Set<string>();
  const out: ToolDef[] = [];
  for (const c of cfgs()) {
    const l = live.get(c.id);
    if (l?.status !== 'connected') continue;
    for (const tool of l.tools) out.push({
      name: toolName(c.name, tool.name, taken),
      description: `[${c.name}] ${tool.description ?? tool.name}`.slice(0, 1024),
      schema: schemaOf(tool.inputSchema),
      title: () => ({ t: 'Use {name}', name: c.name }),
      detail: () => tool.name,
      run: async (args, ctx) => {
        const client = live.get(c.id)?.client;
        if (!client) return fail(`The ${c.name} connector is not connected.`);
        // Like the Claude app: ask before the first use; read-only hints are not trusted.
        if (!allowed()[c.id]?.includes(tool.name)) {
          const a = await ctx.ask({ title: { t: 'Allow {name} to run?', name: `${c.name}: ${tool.name}` }, text: argsPreview(args), always: { t: 'Always allow' } });
          if (a === 'deny') return fail('The person did not allow this tool.');
          if (a === 'always') {
            const all = allowed();
            store.writeData({ connectorAllowed: { ...all, [c.id]: [...new Set([...(all[c.id] ?? []), tool.name])] } });
          }
        }
        const r = await client.callTool({ name: tool.name, arguments: args ?? {} }, undefined, { signal: ctx.signal, timeout: 300_000 });
        return resultOf(r);
      },
    });
  }
  return out;
};
