// Self-check for connectors-lib.ts: node --no-warnings electron/tools/connectors-lib.test.mts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { argsPreview, checkNew, OAUTH_ERROR, openClient, parsePairs, resultOf, schemaOf, splitArgs, toolName } from './connectors-lib.ts';

// Names: safe, ≤64, unique.
const taken = new Set<string>();
assert.equal(toolName('My Files', 'read.file', taken), 'My_Files__read_file');
assert.equal(toolName('My Files', 'read file', taken), 'My_Files__read_file_2');
const long = toolName('x'.repeat(50), 'y'.repeat(80), taken);
assert.match(long, /^[a-zA-Z0-9_-]{1,64}$/);
assert.equal(toolName('Ελληνικά', 'δ', taken), 'x__x');

assert.deepEqual(parsePairs('Authorization: Bearer a:b\n\n X-Y : 1 ', ':'), { Authorization: 'Bearer a:b', 'X-Y': '1' });
assert.deepEqual(parsePairs('A=1=2', '='), { A: '1=2' });
assert.throws(() => parsePairs('no separator', ':'));
assert.deepEqual(splitArgs('-y @scope/pkg "/a b/c" \'d e\''), ['-y', '@scope/pkg', '/a b/c', 'd e']);

assert.throws(() => checkNew({ name: 'A', url: 'ftp://x' }, []));
assert.throws(() => checkNew({ name: 'a', command: 'x' }, ['A']), /already/);
assert.throws(() => checkNew({ name: 'A' }, []));
assert.deepEqual(checkNew({ name: ' A ', url: 'https://x.dev/mcp', headers: 'K: v' }, []),
  { cfg: { name: 'A', enabled: true, url: 'https://x.dev/mcp' }, secrets: { headers: { K: 'v' } } });

assert.deepEqual(schemaOf(undefined), { type: 'object', properties: {} });
assert.deepEqual(schemaOf({ type: 'object', properties: { a: {} }, required: ['a'] }).required, ['a']);
assert.ok(argsPreview({ s: 'x'.repeat(1000) }).length <= 601);

const r = resultOf({ content: [{ type: 'text', text: 'a' }, { type: 'image', mimeType: 'image/png', data: 'AA' }, { type: 'image', mimeType: 'image/png', data: 'BB' }, { type: 'text', text: 'b' }] });
assert.deepEqual(r, { ok: true, text: 'a\nb', image: { mime: 'image/png', data: 'AA' } });
assert.equal(resultOf({ content: [{ type: 'text', text: 'bad' }], isError: true }).ok, false);
assert.ok(resultOf({ content: [{ type: 'text', text: 'x'.repeat(40000) }] }).text.length < 30100);
assert.equal(resultOf({ content: [{ type: 'image', mimeType: 'image/gif', data: 'A' }] }).image, undefined);

// A real MCP server over stdio, built with the SDK's server classes.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mcp-'));
const sdk = (p: string) => JSON.stringify(path.resolve('node_modules/@modelcontextprotocol/sdk/dist/cjs', p));
fs.writeFileSync(path.join(dir, 'server.cjs'), `
const { Server } = require(${sdk('server/index.js')});
const { StdioServerTransport } = require(${sdk('server/stdio.js')});
const { ListToolsRequestSchema, CallToolRequestSchema } = require(${sdk('types.js')});
const s = new Server({ name: 't', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }));
s.setRequestHandler(CallToolRequestSchema, async (q) => ({ content: [{ type: 'text', text: q.params.arguments.text + ' ' + process.env.SECRET }] }));
s.connect(new StdioServerTransport());
`);
// PATH holds only node's folder: the command is found through the PATH we pass, as on a Mac with the login PATH.
const client = await openClient({ id: '1', name: 'T', enabled: true, command: 'node', args: [path.join(dir, 'server.cjs')] },
  { env: { SECRET: 's3' } }, path.dirname(process.execPath));
const { tools } = await client.listTools();
assert.deepEqual(tools.map((t) => t.name), ['echo']);
assert.deepEqual(resultOf(await client.callTool({ name: 'echo', arguments: { text: 'hi' } })), { ok: true, text: 'hi s3' });
// An aborted call rejects.
const ac = new AbortController(); ac.abort();
await assert.rejects(client.callTool({ name: 'echo', arguments: { text: 'x' } }, undefined, { signal: ac.signal }));
await client.close();

// A missing command fails with an error, not a hang.
await assert.rejects(openClient({ id: '2', name: 'B', enabled: true, command: 'no-such-cmd-xyz' }, {}, '/nonexistent', 5000));

// A remote server answering 401 → the OAuth message.
const http = await import('node:http');
const srv = http.createServer((_q, res) => { res.writeHead(401, { 'www-authenticate': 'Bearer' }); res.end('{}'); }).listen(0);
const port = (srv.address() as any).port;
await assert.rejects(openClient({ id: '3', name: 'C', enabled: true, url: `http://127.0.0.1:${port}/mcp` }, { headers: { Authorization: 'Bearer x' } }, '', 5000),
  (e: Error) => e.message === OAUTH_ERROR);
srv.close();

// A remote Streamable HTTP server gets the saved headers.
const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
let auth = '';
const web = http.createServer(async (q, res) => {
  auth = String(q.headers.authorization ?? '');
  const m = new McpServer({ name: 'w', version: '1' });
  m.registerTool('ping', { description: 'Ping' }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await m.connect(t);
  await t.handleRequest(q, res);
}).listen(0);
const wc = await openClient({ id: '4', name: 'W', enabled: true, url: `http://127.0.0.1:${(web.address() as any).port}/mcp` }, { headers: { Authorization: 'Bearer t0k' } }, '', 5000);
assert.equal(resultOf(await wc.callTool({ name: 'ping', arguments: {} })).text, 'pong');
assert.equal(auth, 'Bearer t0k');
await wc.close();
web.close();
fs.rmSync(dir, { recursive: true });
console.log('connectors-lib: ok');
