// Two devices syncing through the real sync server (../sync/server.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeLists, deriveKeys, newSyncKey, open, pairingText, parsePairing, seal, SyncClient, checkUrl, type Rec, type SyncState } from './sync-core.ts';
// @ts-ignore plain JS module
import { createServer } from '../../sync/server.mjs';

const srv = createServer(fs.mkdtempSync(path.join(os.tmpdir(), 'cws-')));
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(srv.address() as any).port}`;

const raw = newSyncKey();
const keys = await deriveKeys(raw);
assert.deepEqual(await open(keys, await seal(keys, { k: 'a', v: { x: 1 }, t: 5 })), { k: 'a', v: { x: 1 }, t: 5 });
await assert.rejects(open(await deriveKeys(newSyncKey()), await seal(keys, { k: 'a', v: 1, t: 1 })), 'other key cannot read');
const p = parsePairing(pairingText('https://s.example.com', raw));
assert.equal(p.url, 'https://s.example.com'); assert.deepEqual(p.raw, raw);
assert.throws(() => checkUrl('http://s.example.com'));
assert.throws(() => parsePairing('hello'));

function device() {
  const data = new Map<string, Rec>();
  const state: SyncState = { seq: 0, known: {} };
  const c = new SyncClient({ url, keys, state, saveState: () => {}, apply: (rs) => { for (const r of rs) r.v === null ? data.delete(r.k) : data.set(r.k, r); } });
  const push = () => c.push([...data.values()], ['chat:']);
  return { data, c, push };
}
const mac = device(), phone = device();
await mac.c.pair();
mac.data.set('chat:1', { k: 'chat:1', v: { title: 'hi' }, t: 100 });
mac.data.set('settings', { k: 'settings', v: { name: 'S' }, t: 0 });
await mac.push();
assert.equal(await phone.c.pull(), 2);
assert.deepEqual(phone.data.get('chat:1')?.v, { title: 'hi' });
assert.equal(await mac.c.pull(), 0, 'own items are not applied again');
await mac.push(); assert.equal(await phone.c.pull(), 0, 'unchanged: nothing sent');

// newer wins; an older edit is not sent over a newer one
phone.data.set('chat:1', { k: 'chat:1', v: { title: 'phone' }, t: 200 });
await phone.push(); await mac.c.pull();
assert.deepEqual(mac.data.get('chat:1')?.v, { title: 'phone' });
mac.data.set('chat:1', { k: 'chat:1', v: { title: 'stale' }, t: 150 });
await mac.push(); await phone.c.pull();
assert.deepEqual(phone.data.get('chat:1')?.v, { title: 'phone' });

// a record kept back (a chat being answered) is not a deletion
await mac.c.push([...mac.data.values()].filter((r) => r.k !== 'chat:1'), ['chat:'], ['chat:1']); await phone.c.pull();
assert.ok(phone.data.has('chat:1'));

// deletion travels
phone.data.delete('chat:1'); await phone.push(); await mac.c.pull();
assert.equal(mac.data.has('chat:1'), false);

// long poll wakes the other device
mac.c.start();
phone.data.set('chat:2', { k: 'chat:2', v: 'x', t: 300 }); await phone.push();
for (let i = 0; i < 40 && !mac.data.has('chat:2'); i++) await new Promise((r) => setTimeout(r, 50));
assert.ok(mac.data.has('chat:2'));
mac.c.stop(); srv.close();
// The window's older list does not undo changes from the other device
{
  const pending = new Map([['b', { t: 5, deleted: false }], ['c', { t: 9, deleted: true }]]);
  const cur = [{ id: 'b', updatedAt: 5 }, { id: 'a', updatedAt: 1 }];
  const out = mergeLists([{ id: 'a', updatedAt: 1 }, { id: 'c', updatedAt: 3 }], cur, pending);
  assert.deepEqual(out.map((x) => x.id), ['b', 'a']);
  assert.equal(pending.size, 2, 'the window has neither change yet');
  mergeLists([{ id: 'b', updatedAt: 5 }], cur, pending);
  assert.equal(pending.size, 0);
}
console.log('sync-core: all checks passed');
