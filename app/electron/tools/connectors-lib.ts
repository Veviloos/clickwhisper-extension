/* Connectors (MCP servers): the parts that need no Electron, so connectors-lib.test.mts can run them. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ToolResult } from './types';

/** Saved in data.json. Header and env values are secrets and live in connectors.bin instead. */
export type ConnectorCfg = { id: string; name: string; enabled: boolean; url?: string; command?: string; args?: string[]; plugin?: string };
export type Secrets = { headers?: Record<string, string>; env?: Record<string, string> };
export type McpTool = { name: string; description?: string; inputSchema?: any };

export const OAUTH_ERROR = 'This connector needs a sign-in (OAuth), which Clickwhisper does not support yet.';
const TEXT_CAP = 30_000;

/** "Key: value" (headers) or "KEY=value" (env) lines → map. Throws on a line without a separator. */
export function parsePairs(text: string, sep: ':' | '='): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf(sep);
    const key = i > 0 ? line.slice(0, i).trim() : '';
    if (!key || /\s/.test(key)) throw new Error(`Write each line as ${sep === ':' ? '“Name: value”' : '“NAME=value”'}: ${line.slice(0, 40)}`);
    out[key] = line.slice(i + 1).trim();
  }
  return out;
}

/** Splits an arguments line like a shell would for simple cases: spaces, and "quoted" or 'quoted' parts. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Checks what the window sends to add a connector. */
export function checkNew(input: any, taken: string[]): { cfg: Omit<ConnectorCfg, 'id'>; secrets: Secrets } {
  const name = String(input?.name ?? '').trim();
  if (!name || name.length > 40) throw new Error('Give the connector a name (up to 40 characters).');
  if (taken.some((n) => n.toLowerCase() === name.toLowerCase())) throw new Error('A connector with this name already exists.');
  const url = String(input?.url ?? '').trim();
  const command = String(input?.command ?? '').trim();
  if (url) {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('The address must start with http:// or https://');
    return { cfg: { name, enabled: true, url: u.href }, secrets: { headers: parsePairs(String(input?.headers ?? ''), ':') } };
  }
  if (!command) throw new Error('Add a server address or a command.');
  return { cfg: { name, enabled: true, command, args: splitArgs(String(input?.args ?? '')) }, secrets: { env: parsePairs(String(input?.env ?? ''), '=') } };
}

/** `<server>__<tool>` made safe for every provider (^[a-zA-Z0-9_-]{1,64}$) and unique among `taken` (which it joins). */
export function toolName(server: string, tool: string, taken: Set<string>): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
  const base = `${clean(server).slice(0, 20)}__${clean(tool)}`.slice(0, 64);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base.slice(0, 64 - String(i).length - 1) + '_' + i;
  taken.add(name);
  return name;
}

/** The tool's input schema, always an object schema as the providers require. */
export function schemaOf(s: any): { type: 'object'; properties: Record<string, unknown>; required?: string[] } {
  const ok = s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  return { ...ok, type: 'object', properties: ok.properties && typeof ok.properties === 'object' ? ok.properties : {} };
}

/** Arguments for the permission card: compact JSON, cut short. */
export function argsPreview(args: unknown): string {
  const s = JSON.stringify(args ?? {}) ?? '{}';
  return s.length > 600 ? s.slice(0, 600) + '…' : s;
}

/** An MCP tools/call result → what the model reads (text joined, the first png/jpeg image, isError → failed). */
export function resultOf(r: any): ToolResult {
  const parts: string[] = [];
  let image: ToolResult['image'];
  for (const c of Array.isArray(r?.content) ? r.content : []) {
    if (c?.type === 'text') parts.push(String(c.text ?? ''));
    else if (c?.type === 'image' && (c.mimeType === 'image/png' || c.mimeType === 'image/jpeg') && typeof c.data === 'string') {
      if (!image) image = { mime: c.mimeType, data: c.data };
    } else if (c?.type === 'resource' && typeof c.resource?.text === 'string') parts.push(c.resource.text);
    else if (c?.type === 'resource_link') parts.push(`${c.name ?? ''} ${c.uri ?? ''}`.trim());
  }
  if (!parts.length && r?.structuredContent) parts.push(JSON.stringify(r.structuredContent));
  let text = parts.join('\n');
  if (text.length > TEXT_CAP) text = text.slice(0, TEXT_CAP) + '\n… (cut: the result was longer)';
  return { ok: !r?.isError, text: text || (image ? '(an image)' : '(no output)'), ...(image ? { image } : {}) };
}

export const isAuthError = (e: any) => e?.code === 401 || e?.name === 'UnauthorizedError' || /\b401\b|unauthori[sz]ed/i.test(String(e?.message ?? ''));

/** Connects to one server, giving up after `ms`. Remote: Streamable HTTP, then SSE. Local: the command with `path` as PATH. */
export async function openClient(cfg: ConnectorCfg, secrets: Secrets, path: string, ms = 20_000): Promise<Client> {
  const attempt = async (make: () => any, errTail = () => '') => {
    const client = new Client({ name: 'Clickwhisper', version: '1' });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        client.connect(make(), { timeout: ms }),
        new Promise((_, no) => { timer = setTimeout(() => no(new Error('The connector did not answer in time.')), ms); }),
      ]);
      return client;
    } catch (e: any) {
      client.close().catch(() => {});
      const tail = errTail();
      throw tail ? new Error(`${e?.message ?? e}\n${tail}`, { cause: e }) : e;
    } finally { clearTimeout(timer); }
  };
  if (cfg.url) {
    const init = { requestInit: { headers: secrets.headers ?? {} } };
    try {
      return await attempt(() => new StreamableHTTPClientTransport(new URL(cfg.url!), init));
    } catch (e) {
      if (isAuthError(e)) throw new Error(OAUTH_ERROR);
      try { return await attempt(() => new SSEClientTransport(new URL(cfg.url!), init)); } catch (e2) {
        throw isAuthError(e2) ? new Error(OAUTH_ERROR) : e;
      }
    }
  }
  let stderr = '';
  return attempt(() => {
    const t = new StdioClientTransport({
      command: cfg.command!, args: cfg.args ?? [], stderr: 'pipe',
      env: { ...getDefaultEnvironment(), PATH: path, ...(secrets.env ?? {}) },
    });
    t.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-500); });
    return t;
  }, () => stderr.trim());
}
