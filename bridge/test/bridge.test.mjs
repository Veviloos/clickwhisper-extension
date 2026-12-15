// SPDX-License-Identifier: Apache-2.0
// Copyright the project contributors. Licensed under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with the License.
// You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { Bridge, getPaths, loadSettings, checkLimits, createLogger, readDownload, APPROVAL_MS, STEP_THROTTLE_MS } from '../bridge.mjs';

const OWNER = 111;
const STRANGER = 999;
// ψεύτικο token, φτιάχνεται εδώ ώστε να μην υπάρχει αυτούσιο στον κώδικα
const TOKEN = ['123456789', 'X'.repeat(35)].join(':');
const flush = () => new Promise((r) => setImmediate(r));

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-'));
  const p = getPaths(base);
  for (const d of [p.run, path.dirname(p.log), p.downloads]) fs.mkdirSync(d, { recursive: true });
  const calls = [];
  let mid = 1;
  const api = async (method, body) => { calls.push({ method, body }); return method === 'sendMessage' ? { message_id: mid++ } : true; };
  const logs = [];
  const config = { owner_id: OWNER, model: 'sonnet', allowlist: ['example.com'], limits: { maxMinutes: 15, maxUsd: 1, maxSteps: 50 } };
  const b = new Bridge({ config, api, paths: p, log: (...a) => logs.push(a.join(' ')), persist: () => {} });
  const ext = { sent: [], write(l) { this.sent.push(JSON.parse(l)); }, destroy() {} };
  return { b, p, calls, logs, ext, base, texts: () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.body.text) };
}
const msg = (from, text, chatType = 'private') => ({ update_id: 1, message: { from: { id: from }, chat: { id: chatType === 'private' ? from : -5, type: chatType }, text } });
const cb = (from, data) => ({ update_id: 2, callback_query: { id: 'q', from: { id: from }, data, message: { chat: { id: OWNER, type: 'private' } } } });

test('μήνυμα από άλλο ID αγνοείται σιωπηλά (μόνο log)', async () => {
  const { b, calls, logs, ext } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(STRANGER, 'κάνε κάτι'));
  await b.handleUpdate(msg(STRANGER, '/stop'));
  assert.equal(calls.length, 0);
  assert.equal(ext.sent.length, 0);
  assert.ok(logs.some((l) => l.includes('rejected message from 999')));
});

test('μήνυμα του owner σε group αγνοείται', async () => {
  const { b, calls, ext } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'κάνε κάτι', 'group'));
  assert.equal(calls.length, 0);
  assert.equal(ext.sent.length, 0);
});

test('νέα εργασία: «Ξεκίνησα», task στην επέκταση, δεύτερη → «τρέχει ήδη»', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'βρες τον καιρό'));
  assert.equal(texts()[0], 'Ξεκίνησα.');
  const t = ext.sent[0];
  assert.equal(t.type, 'task');
  assert.equal(t.text, 'βρες τον καιρό');
  assert.equal(t.model, 'sonnet');
  assert.deepEqual(t.allowlist, ['example.com']);
  assert.deepEqual(t.limits, { maxMinutes: 15, maxUsd: 1, maxSteps: 50 });
  await b.handleUpdate(msg(OWNER, 'κι άλλη'));
  assert.match(texts()[1], /Τρέχει ήδη/);
  assert.equal(ext.sent.length, 1);
  b.endTask();
});

test('χωρίς επέκταση → «δεν είναι συνδεδεμένη»', async () => {
  const { b, texts } = setup();
  await b.handleUpdate(msg(OWNER, 'κάνε κάτι'));
  assert.equal(texts()[0], 'Ο Chrome/η επέκταση δεν είναι συνδεδεμένη.');
  assert.equal(b.task, null);
});

test('/stop στέλνει stop με το id της εργασίας', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'εργασία'));
  const id = ext.sent[0].id;
  await b.handleUpdate(msg(OWNER, '/stop'));
  assert.deepEqual(ext.sent[1], { type: 'stop', id });
  assert.equal(b.task, null);
  assert.match(texts().at(-1), /Σταμάτησε/);
});

test('/status, /model, /sites', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, '/status'));
  assert.match(texts().at(-1), /Καμία εργασία/);
  await b.handleUpdate(msg(OWNER, '/model opus'));
  assert.equal(b.config.model, 'opus');
  assert.deepEqual(ext.sent.at(-1), { type: 'config', model: 'opus' });
  await b.handleUpdate(msg(OWNER, '/model gpt'));
  assert.equal(b.config.model, 'opus');
  await b.handleUpdate(msg(OWNER, '/sites add Wikipedia.org'));
  assert.deepEqual(b.config.allowlist, ['example.com', 'wikipedia.org']);
  await b.handleUpdate(msg(OWNER, '/sites remove example.com'));
  assert.deepEqual(ext.sent.at(-1), { type: 'config', allowlist: ['wikipedia.org'] });
  await b.handleUpdate(msg(OWNER, '/sites add ../../etc'));
  assert.deepEqual(b.config.allowlist, ['wikipedia.org']);
  await b.handleUpdate(msg(OWNER, 'εργασία'));
  await b.handleUpdate(msg(OWNER, '/status'));
  assert.deepEqual(ext.sent.at(-1), { type: 'status_request' });
  b.endTask();
});

test('κουμπί από άλλο ID αγνοείται· του owner δουλεύει μία φορά', async () => {
  const { b, ext, calls } = setup();
  b.ext = ext;
  await b.handleExtMessage({ type: 'approval_request', requestId: 'r1', id: 't', kind: 'submit', url: 'https://x', detail: 'φόρμα' });
  const kb = calls.find((c) => c.body?.reply_markup).body.reply_markup.inline_keyboard[0];
  const yes = kb[0].callback_data;
  await b.handleUpdate(cb(STRANGER, yes));
  assert.equal(ext.sent.length, 0);
  assert.equal(b.approvals.size, 1);
  await b.handleUpdate(cb(OWNER, yes));
  assert.deepEqual(ext.sent, [{ type: 'approval', requestId: 'r1', approved: true }]);
  await b.handleUpdate(cb(OWNER, yes));
  await b.handleUpdate(cb(OWNER, kb[1].callback_data));
  assert.equal(ext.sent.length, 1, 'δεύτερο πάτημα δεν στέλνει τίποτα');
  assert.equal(calls.filter((c) => c.method === 'answerCallbackQuery').at(-1).body.text, 'Έληξε ή απαντήθηκε ήδη');
});

test('χωρίς απάντηση σε 10′ → approved:false (fake timers)', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const { b, ext, texts } = setup();
    b.ext = ext;
    await b.handleExtMessage({ type: 'approval_request', requestId: 'r2', id: 't', kind: 'send', url: 'u', detail: 'd' });
    mock.timers.tick(APPROVAL_MS - 1);
    await flush();
    assert.equal(ext.sent.length, 0);
    mock.timers.tick(1);
    await flush(); await flush();
    assert.deepEqual(ext.sent, [{ type: 'approval', requestId: 'r2', approved: false }]);
    assert.match(texts().at(-1), /10′ → Όχι/);
    assert.equal(b.approvals.size, 0);
  } finally { mock.timers.reset(); }
});

test('maxMinutes: η γέφυρα στέλνει μόνη της stop', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const { b, ext, texts } = setup();
    b.ext = ext;
    b.config.limits.maxMinutes = 2;
    await b.handleUpdate(msg(OWNER, 'εργασία'));
    mock.timers.tick(2 * 60_000);
    await flush();
    assert.deepEqual(ext.sent[1], { type: 'stop', id: ext.sent[0].id });
    assert.match(texts().at(-1), /όριο των 2 λεπτών/);
    assert.equal(b.task, null);
  } finally { mock.timers.reset(); }
});

test('steps με throttling: όχι spam, κρατά το πιο πρόσφατο', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100_000 });
  try {
    const { b, ext, texts } = setup();
    b.ext = ext;
    await b.handleUpdate(msg(OWNER, 'εργασία'));
    const id = ext.sent[0].id;
    for (let i = 1; i <= 5; i++) await b.handleExtMessage({ type: 'step', id, text: `βήμα ${i}` });
    await b.handleExtMessage({ type: 'step', id: 'άλλο', text: 'ξένο' });
    assert.deepEqual(texts().filter((t) => t.startsWith('▶️')), ['▶️ βήμα 1']);
    mock.timers.tick(STEP_THROTTLE_MS);
    await flush();
    assert.deepEqual(texts().filter((t) => t.startsWith('▶️')), ['▶️ βήμα 1', '▶️ βήμα 5']);
    await b.handleExtMessage({ type: 'result', id, ok: true, text: 'τέλος' });
    assert.equal(texts().at(-1), '✅ τέλος');
    assert.equal(b.task, null);
  } finally { mock.timers.reset(); }
});

test('forbidden, error, cost, screenshot προωθούνται', async () => {
  const { b, calls, texts } = setup();
  await b.handleExtMessage({ type: 'forbidden', id: 't', kind: 'payment', url: 'https://shop', detail: 'checkout' });
  assert.match(texts().at(-1), /^⛔/);
  await b.handleExtMessage({ type: 'error', message: 'κάτι' });
  assert.match(texts().at(-1), /^⚠️/);
  await b.handleExtMessage({ type: 'cost', id: 't', usd: 0.0123, inputTokens: 10, outputTokens: 5 });
  assert.match(texts().at(-1), /0\.0123/); // cost χωρίς τρέχουσα εργασία (π.χ. μετά από /stop): αμέσως
  await b.handleExtMessage({ type: 'screenshot', id: 't', caption: 'σελίδα', jpegBase64: Buffer.from('jpegdata').toString('base64') });
  const ph = calls.find((c) => c.method === 'sendPhoto');
  assert.ok(ph.body instanceof FormData);
  assert.equal(ph.body.get('chat_id'), String(OWNER));
  assert.equal(Buffer.from(await ph.body.get('photo').arrayBuffer()).toString(), 'jpegdata');
  for (const c of calls) assert.equal(c.body.parse_mode, undefined, 'ποτέ parse_mode');
});

test('file: μόνο κανονικά αρχεία μέσα στο downloads', async () => {
  const { b, p, base, calls, texts } = setup();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  fs.writeFileSync(path.join(base, 'config-copy.txt'), 'x');
  fs.writeFileSync(path.join(p.downloads, 'report.csv'), 'a,b\n1,2\n');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(p.downloads, 'link.txt'));
  fs.symlinkSync(path.join(p.downloads, 'report.csv'), path.join(p.downloads, 'innerlink.csv'));
  fs.linkSync(path.join(outside, 'secret.txt'), path.join(p.downloads, 'hard.txt'));
  fs.mkdirSync(path.join(p.downloads, 'dir'));

  for (const bad of ['../config-copy.txt', '..', path.join(outside, 'secret.txt'), '/etc/passwd', 'dir/x', 'link.txt', 'innerlink.csv', 'hard.txt', 'dir', 'missing.txt', '', 'a\0b', 42]) {
    const r = await readDownload(p, bad);
    assert.ok(r.err, `πρέπει να απορριφθεί: ${JSON.stringify(bad)}`);
    await b.handleExtMessage({ type: 'file', id: 't', name: bad });
  }
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0);
  assert.ok(texts().every((t) => t.startsWith('⛔')));

  await b.handleExtMessage({ type: 'file', id: 't', name: 'report.csv' });
  const doc = calls.find((c) => c.method === 'sendDocument').body.get('document');
  assert.equal(doc.name, 'report.csv');
  assert.equal(await doc.text(), 'a,b\n1,2\n');

  // downloads που είναι symlink προς φάκελο έξω από το clickwhisper
  fs.rmSync(p.downloads, { recursive: true });
  fs.symlinkSync(outside, p.downloads);
  assert.match((await readDownload(p, 'secret.txt')).err, /έξω/);
});

test('permissions: secrets/config 0644 → άρνηση εκκίνησης', () => {
  const { p } = setup();
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER }), { mode: 0o600 });
  fs.writeFileSync(p.secrets, `TELEGRAM_BOT_TOKEN=${TOKEN}\n`, { mode: 0o644 });
  fs.chmodSync(p.secrets, 0o644);
  assert.throws(() => loadSettings(p), /secrets\.env: δικαιώματα 644/);
  fs.chmodSync(p.secrets, 0o600);
  fs.chmodSync(p.config, 0o644);
  assert.throws(() => loadSettings(p), /config\.json: δικαιώματα 644/);
  fs.chmodSync(p.config, 0o600);
  const s = loadSettings(p);
  assert.equal(s.token, TOKEN);
  assert.equal(s.config.owner_id, OWNER);
});

test('limits στο config.json: λάθος τιμή → σαφές σφάλμα, σωστή → περνά', () => {
  assert.deepEqual(checkLimits(undefined), { maxMinutes: 15, maxUsd: 1, maxSteps: 50 });
  assert.deepEqual(checkLimits({ maxMinutes: 30 }), { maxMinutes: 30, maxUsd: 1, maxSteps: 50 });
  assert.deepEqual(checkLimits({ maxMinutes: 1, maxUsd: 0.5, maxSteps: 1000 }), { maxMinutes: 1, maxUsd: 0.5, maxSteps: 1000 });
  for (const bad of [{ maxMinutes: '15' }, { maxMinutes: 0 }, { maxMinutes: -5 }, { maxMinutes: 2000 }, { maxMinutes: 1.5 },
    { maxUsd: 0 }, { maxUsd: 1000 }, { maxUsd: NaN }, { maxSteps: 2.5 }, { maxSteps: null }, { maxStep: 10 }]) {
    assert.throws(() => checkLimits(bad), /config\.json: (limits\.|άγνωστο)/, JSON.stringify(bad));
  }
  assert.throws(() => checkLimits(null), /αντικείμενο/);
  assert.throws(() => checkLimits([1]), /αντικείμενο/);
  const { p } = setup();
  fs.writeFileSync(p.secrets, `TELEGRAM_BOT_TOKEN=${TOKEN}\n`, { mode: 0o600 });
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER, limits: { maxMinutes: '15' } }), { mode: 0o600 });
  assert.throws(() => loadSettings(p), /limits\.maxMinutes = "15" δεν είναι έγκυρο/);
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER, limits: { maxMinutes: 20 } }), { mode: 0o600 });
  assert.equal(loadSettings(p).config.limits.maxMinutes, 20);
});

test('η διεργασία bridge.mjs δεν ξεκινά με secrets 0644 (και δεν δείχνει token)', () => {
  const { p, base } = setup();
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER }), { mode: 0o600 });
  fs.writeFileSync(p.secrets, `TELEGRAM_BOT_TOKEN=${TOKEN}\n`);
  fs.chmodSync(p.secrets, 0o644);
  const r = spawnSync(process.execPath, [new URL('../bridge.mjs', import.meta.url).pathname], { env: { ...process.env, CLICKWHISPER_HOME: base }, encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /δεν ξεκινά/);
  assert.ok(!fs.existsSync(p.sock), 'δεν άνοιξε socket');
  const log = fs.readFileSync(p.log, 'utf8');
  assert.match(log, /refusing to start/);
  assert.ok(!log.includes(TOKEN) && !r.stderr.includes(TOKEN));
});

test('log χωρίς token/κλειδιά, με περιστροφή', () => {
  const { p } = setup();
  const log = createLogger(p.log, [TOKEN]);
  log('fetch failed https://api.telegram.org/bot' + TOKEN + '/getUpdates');
  log(new Error('bad ' + TOKEN));
  log(`άλλο token ${'987654321:' + 'Z'.repeat(35)} και κλειδί ${'sk-' + 'ant-api03-abcDEF_123'}`);
  const text = fs.readFileSync(p.log, 'utf8');
  assert.ok(!text.includes(TOKEN));
  assert.ok(!text.includes('987654321:ZZZ'));
  assert.ok(!text.includes('sk-ant-api03'));
  assert.equal((text.match(/\[REDACTED\]/g) || []).length, 4);
  assert.equal(fs.statSync(p.log).mode & 0o777, 0o600);
  fs.writeFileSync(p.log, Buffer.alloc(5 * 1024 * 1024 + 1));
  log('μετά');
  assert.ok(fs.existsSync(p.log + '.1'));
  assert.ok(fs.statSync(p.log).size < 1000);
});

test('Unix socket: 0700/0600, NDJSON και στις δύο κατευθύνσεις, αποσύνδεση', async () => {
  const { b, p, texts } = setup();
  await b.listen();
  try {
    assert.equal(fs.statSync(p.run).mode & 0o777, 0o700);
    assert.equal(fs.statSync(p.sock).mode & 0o777, 0o600);
    const c = net.connect(p.sock);
    await new Promise((r) => c.once('connect', r));
    let got = '';
    c.on('data', (d) => { got += d; });
    c.write(JSON.stringify({ type: 'hello', version: '1' }) + '\n' + 'όχι json\n');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(b.ext);
    await b.handleUpdate(msg(OWNER, 'εργασία'));
    await new Promise((r) => setTimeout(r, 50));
    const [ping, task] = got.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(ping, { type: 'ping' }); // η γέφυρα μιλά πρώτη, ώστε η επέκταση να μηδενίσει το backoff
    assert.equal(task.type, 'task');
    // μήνυμα σπασμένο σε δύο κομμάτια
    const line = JSON.stringify({ type: 'result', id: task.id, ok: true, text: 'έγινε' }) + '\n';
    c.write(line.slice(0, 10));
    await new Promise((r) => setTimeout(r, 20));
    c.write(line.slice(10));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(texts().at(-1), '✅ έγινε');
    await b.handleUpdate(msg(OWNER, 'δεύτερη'));
    c.destroy();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(b.ext, null);
    assert.equal(b.task, null);
    assert.match(texts().at(-1), /αποσυνδέθηκε/);
  } finally { b.server.close(); }
});

test('poll(): mock Telegram, offset προχωρά, σφάλμα δικτύου δεν ρίχνει τη γέφυρα', async () => {
  const { b, ext } = setup();
  b.ext = ext;
  const batches = [
    [{ ...msg(STRANGER, 'ξένο'), update_id: 10 }, { ...msg(OWNER, 'εργασία'), update_id: 11 }],
    new Error('fetch failed'),
  ];
  const seen = [];
  const inner = b.api;
  b.api = async (method, body) => {
    if (method !== 'getUpdates') return inner(method, body);
    seen.push(body.offset);
    const next = batches.shift();
    if (!next) { b.running = false; return []; }
    if (next instanceof Error) throw next;
    return next;
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const done = b.poll();
    for (let i = 0; i < 5; i++) { await flush(); mock.timers.tick(5000); }
    await done;
  } finally { mock.timers.reset(); }
  assert.deepEqual(seen.slice(0, 2), [0, 12]);
  assert.equal(ext.sent.length, 1, 'μόνο η εργασία του owner');
  assert.equal(ext.sent[0].text, 'εργασία');
  b.endTask();
});

test('ολόκληρη διαδρομή: frame από Chrome → native-host.mjs → socket → γέφυρα → Telegram και πίσω', async () => {
  const { spawn } = await import('node:child_process');
  const { encodeFrame, FrameDecoder } = await import('../native-host.mjs');
  const { b, base, texts } = setup();
  await b.listen();
  const child = spawn(process.execPath, [new URL('../native-host.mjs', import.meta.url).pathname], { env: { ...process.env, CLICKWHISPER_HOME: base } });
  const dec = new FrameDecoder();
  const toChrome = [];
  child.stdout.on('data', (c) => toChrome.push(...dec.push(c).map((s) => JSON.parse(s))));
  try {
    child.stdin.write(encodeFrame(JSON.stringify({ type: 'hello', version: '0.1' })));
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(b.ext, 'η γέφυρα βλέπει την επέκταση');
    await b.handleUpdate(msg(OWNER, 'περίληψη σελίδας'));
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(toChrome[0], { type: 'ping' });
    assert.equal(toChrome[1].type, 'task');
    child.stdin.write(encodeFrame(JSON.stringify({ type: 'result', id: toChrome[1].id, ok: true, text: 'η περίληψη' })));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(texts().at(-1), '✅ η περίληψη');
  } finally { child.kill(); b.server.close(); }
});

test('cost κατά τη διάρκεια της εργασίας: όχι μήνυμα ανά απάντηση, μόνο το τελευταίο μαζί με το result', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'εργασία'));
  const id = ext.sent.find((m) => m.type === 'task').id;
  const before = texts().length;
  for (let i = 1; i <= 5; i++) await b.handleExtMessage({ type: 'cost', id, usd: 0.001 * i, inputTokens: i, outputTokens: i });
  assert.equal(texts().length, before);
  await b.handleExtMessage({ type: 'result', id, ok: true, text: 'έγινε' });
  assert.equal(texts().at(-1), '✅ έγινε\n💰 $0.0050 (in 5 / out 5 tokens)');
});
