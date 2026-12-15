import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, LIMITS } from '../server.mjs';

const TOK = 'a'.repeat(43), OTHER = 'b'.repeat(43);
async function start(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cws-'))) {
  const srv = createServer(dir);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = (method, p, tok, body, headers = {}) => fetch(base + p, { method, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...headers }, body: body && JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, json: await r.json() }));
  return { srv, dir, call };
}
const item = (id, data = 'QUJD') => ({ id: id.padEnd(16, 'x'), data });

test('pair, put, get, restart keeps items', async () => {
  const { srv, dir, call } = await start();
  assert.equal((await call('POST', '/v1/pair', TOK)).status, 200);
  assert.equal((await call('POST', '/v1/pair', OTHER)).status, 401, 'one account per server');
  assert.equal((await call('PUT', '/v1/items', TOK, { items: [item('one'), item('two')] })).json.seq, 2);
  let g = await call('GET', '/v1/items?since=1', TOK);
  assert.deepEqual(g.json.items.map((i) => i.id), [item('two').id]);
  await call('PUT', '/v1/items', TOK, { items: [{ id: item('one').id, deleted: true }] });
  srv.close();
  const again = await start(dir);
  g = await again.call('GET', '/v1/items?since=0', TOK);
  assert.equal(g.json.seq, 3);
  assert.deepEqual(g.json.items.map((i) => [i.seq, i.deleted]), [[2, false], [3, true]]);
  again.srv.close();
});

test('long poll wakes on a change', async () => {
  const { srv, call } = await start();
  await call('POST', '/v1/pair', TOK);
  const t0 = Date.now();
  const p = call('GET', '/v1/items?since=0&wait=10', TOK);
  setTimeout(() => call('PUT', '/v1/items', TOK, { items: [item('x1')] }), 300);
  const g = await p;
  assert.equal(g.json.items.length, 1);
  assert.ok(Date.now() - t0 < 3000);
  srv.close();
});

test('bad input and limits', async () => {
  const { srv, call } = await start();
  await call('POST', '/v1/pair', TOK);
  assert.equal((await call('PUT', '/v1/items', TOK, { items: [{ id: '../../etc', data: 'QQ==' }] })).status, 400);
  assert.equal((await call('PUT', '/v1/items', TOK, { items: [item('z1', 'not base64!')] })).status, 400);
  assert.equal((await call('GET', '/v1/items', null)).status, 401);
  const old = LIMITS.item; LIMITS.item = 4;
  assert.equal((await call('PUT', '/v1/items', TOK, { items: [item('big', 'QUJDREVG')] })).status, 413);
  LIMITS.item = old;
  srv.close();
});

test('wrong tokens lock out one device, not the others behind the proxy', async () => {
  const { srv, call } = await start();
  await call('POST', '/v1/pair', TOK);
  const bad = { 'x-forwarded-for': '203.0.113.9' };
  for (let i = 0; i < 10; i++) await call('GET', '/v1/items', OTHER, undefined, bad);
  assert.equal((await call('GET', '/v1/items', TOK, undefined, bad)).status, 429);
  assert.equal((await call('GET', '/v1/items', TOK, undefined, { 'x-forwarded-for': '198.51.100.7' })).status, 200);
  for (let i = 0; i < 10; i++) await call('GET', '/v1/items', OTHER, undefined, { 'cf-connecting-ip': '192.0.2.5' });
  assert.equal((await call('GET', '/v1/items', TOK, undefined, { 'cf-connecting-ip': '192.0.2.5' })).status, 429);
  assert.equal((await call('GET', '/v1/items', TOK, undefined, { 'cf-connecting-ip': '192.0.2.6' })).status, 200);
  srv.close();
});
