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
import { Bridge, getPaths, loadSettings, checkLimits, createLogger, readDownload, approvalText, APPROVAL_MS, STEP_THROTTLE_MS } from '../bridge.mjs';

const OWNER = 111;
const STRANGER = 999;
// fake token, built here so it never appears whole in the source
const TOKEN = ['123456789', 'X'.repeat(35)].join(':');
const flush = () => new Promise((r) => setImmediate(r));

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-'));
  const p = getPaths(base, path.join(base, 'downloads'));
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

test('message from another ID is ignored silently (log only)', async () => {
  const { b, calls, logs, ext } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(STRANGER, 'do something'));
  await b.handleUpdate(msg(STRANGER, '/stop'));
  assert.equal(calls.length, 0);
  assert.equal(ext.sent.length, 0);
  assert.ok(logs.some((l) => l.includes('rejected message from 999')));
});

test('owner message in a group is ignored', async () => {
  const { b, calls, ext } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'do something', 'group'));
  assert.equal(calls.length, 0);
  assert.equal(ext.sent.length, 0);
});

test('new task: "Started.", task sent to the extension, a second one gets "already running"', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'check the weather'));
  assert.equal(texts()[0], 'Started.');
  const t = ext.sent[0];
  assert.equal(t.type, 'task');
  assert.equal(t.text, 'check the weather');
  assert.equal(t.model, 'sonnet');
  assert.deepEqual(t.allowlist, ['example.com']);
  assert.deepEqual(t.limits, { maxMinutes: 15, maxUsd: 1, maxSteps: 50 });
  await b.handleUpdate(msg(OWNER, 'another one'));
  assert.match(texts()[1], /already running/);
  assert.equal(ext.sent.length, 1);
  b.endTask();
});

test('no extension: "not connected"', async () => {
  const { b, texts } = setup();
  await b.handleUpdate(msg(OWNER, 'do something'));
  assert.equal(texts()[0], 'Chrome or the extension is not connected.');
  assert.equal(b.task, null);
});

test('/stop sends stop with the task id', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'task'));
  const id = ext.sent[0].id;
  await b.handleUpdate(msg(OWNER, '/stop'));
  assert.deepEqual(ext.sent[1], { type: 'stop', id });
  assert.equal(b.task, null);
  assert.match(texts().at(-1), /Stopped/);
});

test('/status, /model, /sites', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, '/status'));
  assert.match(texts().at(-1), /No task running/);
  await b.handleUpdate(msg(OWNER, '/model opus'));
  assert.equal(b.config.model, 'opus');
  assert.deepEqual(ext.sent.at(-1), { type: 'config', model: 'opus' });
  await b.handleUpdate(msg(OWNER, '/model gpt-5'));
  assert.equal(b.config.model, 'gpt-5'); // any provider's model: the extension checks it is set up
  await b.handleUpdate(msg(OWNER, '/model <b>'));
  assert.equal(b.config.model, 'gpt-5');
  await b.handleUpdate(msg(OWNER, '/sites add Wikipedia.org'));
  assert.deepEqual(b.config.allowlist, ['example.com', 'wikipedia.org']);
  await b.handleUpdate(msg(OWNER, '/sites remove example.com'));
  assert.deepEqual(ext.sent.at(-1), { type: 'config', allowlist: ['wikipedia.org'] });
  await b.handleUpdate(msg(OWNER, '/sites add ../../etc'));
  assert.deepEqual(b.config.allowlist, ['wikipedia.org']);
  await b.handleUpdate(msg(OWNER, 'task'));
  await b.handleUpdate(msg(OWNER, '/status'));
  assert.deepEqual(ext.sent.at(-1), { type: 'status_request' });
  b.endTask();
});

test('button from another ID is ignored; the owner\'s works once', async () => {
  const { b, ext, calls } = setup();
  b.ext = ext;
  await b.handleExtMessage({ type: 'approval_request', requestId: 'r1', id: 't', kind: 'submit', url: 'https://x', detail: 'form' });
  const kb = calls.find((c) => c.body?.reply_markup).body.reply_markup.inline_keyboard[0];
  const yes = kb[0].callback_data;
  await b.handleUpdate(cb(STRANGER, yes));
  assert.equal(ext.sent.length, 0);
  assert.equal(b.approvals.size, 1);
  await b.handleUpdate(cb(OWNER, yes));
  assert.deepEqual(ext.sent, [{ type: 'approval', requestId: 'r1', approved: true }]);
  await b.handleUpdate(cb(OWNER, yes));
  await b.handleUpdate(cb(OWNER, kb[1].callback_data));
  assert.equal(ext.sent.length, 1, 'a second press sends nothing');
  assert.equal(calls.filter((c) => c.method === 'answerCallbackQuery').at(-1).body.text, 'Expired or already answered');
});

test('approval question: plain words, each thing once, another site stays visible', async () => {
  assert.equal(approvalText('site', 'https://news.example.com/a?b=1', 'Open a site that is not on the list: https://news.example.com/a?b=1'),
    '🌐 Open news.example.com?\n\nNo answer in 10 minutes = No.');
  assert.equal(approvalText('submit', 'https://shop.example.com/login', 'click button «Login» (it submits its form (POST «https://shop.example.com/authenticate»))'),
    '📝 Submit the form on shop.example.com?\nButton: «Login»\n\nNo answer in 10 minutes = No.');
  assert.equal(approvalText('submit', 'https://shop.example.com/login', 'click button «Login» (it submits its form (POST «https://evil.example.net/collect»))'),
    '📝 Submit the form on shop.example.com?\nButton: «Login»\nGoes to evil.example.net\n\nNo answer in 10 minutes = No.');
  assert.equal(approvalText('download', 'https://files.example.com/x', 'Download Images.txt'),
    '⬇️ Download a file from files.example.com?\nFile: Images.txt\n\nNo answer in 10 minutes = No.');
  assert.match(approvalText('constructor', 'not a url', 'press Enter'), /^❓ Allow this step on not a url\?\npress Enter\n/);
  assert.match(approvalText('send', 'https://m.example.com', 'press Enter (it submits its form (GET «https://m.example.com/s»))'), /^✉️ Send on m\.example\.com\?\npress Enter \(it submits its form \(GET\)\)\n\n/);

  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleExtMessage({ type: 'approval_request', requestId: 'r', id: 't', kind: 'site', url: 'https://a.example.com/x', detail: 'Open a site that is not on the list: https://a.example.com/x' });
  assert.ok(!texts().at(-1).includes('https://'), 'the URL is not repeated');
  await b.handleUpdate(cb(OWNER, [...b.approvals.keys()].map((k) => `ap:${k}:y`)[0]));
  assert.equal(texts().at(-1), '✅ OK, going ahead.');
});

test('no answer in 10′ gives approved:false (fake timers)', async () => {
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
    assert.equal(texts().at(-1), "⏱ No answer, so I won't.");
    assert.equal(b.approvals.size, 0);
  } finally { mock.timers.reset(); }
});

test('maxMinutes: the bridge sends stop on its own', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const { b, ext, texts } = setup();
    b.ext = ext;
    b.config.limits.maxMinutes = 2;
    await b.handleUpdate(msg(OWNER, 'task'));
    mock.timers.tick(2 * 60_000);
    await flush();
    assert.deepEqual(ext.sent[1], { type: 'stop', id: ext.sent[0].id });
    assert.match(texts().at(-1), /2-minute limit/);
    assert.equal(b.task, null);
  } finally { mock.timers.reset(); }
});

test('throttled steps: no spam, keeps the latest', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100_000 });
  try {
    const { b, ext, texts } = setup();
    b.ext = ext;
    await b.handleUpdate(msg(OWNER, 'task'));
    const id = ext.sent[0].id;
    for (let i = 1; i <= 5; i++) await b.handleExtMessage({ type: 'step', id, text: `step ${i}` });
    await b.handleExtMessage({ type: 'step', id: 'other', text: 'foreign' });
    assert.deepEqual(texts().filter((t) => t.startsWith('▶️')), ['▶️ step 1']);
    mock.timers.tick(STEP_THROTTLE_MS);
    await flush();
    assert.deepEqual(texts().filter((t) => t.startsWith('▶️')), ['▶️ step 1', '▶️ step 5']);
    await b.handleExtMessage({ type: 'result', id, ok: true, text: 'done' });
    assert.equal(texts().at(-1), '✅ done');
    assert.equal(b.task, null);
  } finally { mock.timers.reset(); }
});

test('the step that asks is shown before its question', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100_000 });
  try {
    const { b, ext, texts } = setup();
    b.ext = ext;
    await b.handleUpdate(msg(OWNER, 'task'));
    const id = ext.sent[0].id;
    await b.handleExtMessage({ type: 'step', id, text: 'navigate' });
    await b.handleExtMessage({ type: 'step', id, text: 'click' }); // held back by the throttle
    await b.handleExtMessage({ type: 'approval_request', id, requestId: 'r1', kind: 'download', url: 'https://example.com/f.txt', detail: 'Download f.txt' });
    const shown = texts();
    assert.ok(shown.indexOf('▶️ click') !== -1 && shown.indexOf('▶️ click') < shown.findIndex((t) => t.startsWith('⬇️')));
  } finally { mock.timers.reset(); }
});

test('a file saved during a task is offered after the result and the screenshot', async () => {
  const { b, ext, p, calls, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'task'));
  const id = ext.sent[0].id;
  fs.writeFileSync(path.join(p.downloads, 'a.txt'), 'x');
  await b.handleExtMessage({ type: 'file', id, name: 'a.txt' });
  assert.ok(!texts().some((t) => t.includes('Saved on the Mac')), 'held while the task runs');
  await b.handleExtMessage({ type: 'screenshot', id, caption: 'Final page', jpegBase64: Buffer.from('jpg').toString('base64') });
  await b.handleExtMessage({ type: 'result', id, ok: true, text: 'done' });
  const order = calls.map((c) => (c.method === 'sendPhoto' ? 'photo' : String(c.body?.text ?? '')));
  const result = order.indexOf('✅ done');
  const offer = order.findIndex((t) => t.includes('Saved on the Mac'));
  assert.ok(result !== -1 && offer > result && offer > order.indexOf('photo'));
  await b.handleUpdate(cb(OWNER, calls[offer].body.reply_markup.inline_keyboard[0][1].callback_data)); // No: clears its timer
});

test('forbidden, error, cost and screenshot are forwarded', async () => {
  const { b, calls, texts } = setup();
  await b.handleExtMessage({ type: 'forbidden', id: 't', kind: 'payment', url: 'https://shop.example/pay', detail: 'checkout' });
  assert.equal(texts().at(-1), "⛔ I won't do this: it's a payment on shop.example. That one is yours.");
  await b.handleExtMessage({ type: 'error', message: 'something' });
  assert.match(texts().at(-1), /^⚠️/);
  await b.handleExtMessage({ type: 'cost', id: 't', usd: 0.0123, inputTokens: 10, outputTokens: 5 });
  assert.match(texts().at(-1), /0\.0123/); // cost with no current task (e.g. after /stop): sent right away
  await b.handleExtMessage({ type: 'cost', id: 't', usd: null, inputTokens: 10, outputTokens: 5 });
  assert.equal(texts().at(-1), '💰 10 in / 5 out tokens'); // a model with no known price: tokens only
  await b.handleExtMessage({ type: 'screenshot', id: 't', caption: 'page', jpegBase64: Buffer.from('jpegdata').toString('base64') });
  const ph = calls.find((c) => c.method === 'sendPhoto');
  assert.ok(ph.body instanceof FormData);
  assert.equal(ph.body.get('chat_id'), String(OWNER));
  assert.equal(Buffer.from(await ph.body.get('photo').arrayBuffer()).toString(), 'jpegdata');
  for (const c of calls) assert.equal(c.body.parse_mode, undefined, 'never parse_mode');
});

test('file: only regular files inside downloads', async () => {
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
    assert.ok(r.err, `must be rejected: ${JSON.stringify(bad)}`);
    await b.handleExtMessage({ type: 'file', id: 't', name: bad });
  }
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0);
  assert.ok(texts().every((t) => t.startsWith('⛔')));

  // A saved file: the bot says where it is and sends a copy only on Yes.
  await b.handleExtMessage({ type: 'file', id: 't', name: 'report.csv' });
  const offer = calls.at(-1);
  assert.match(offer.body.text, /Saved on the Mac: .*report\.csv\nSend a copy here\?/);
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0);
  const [yesBtn, noBtn] = offer.body.reply_markup.inline_keyboard[0];
  await b.handleUpdate(cb(STRANGER, yesBtn.callback_data));
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0, 'only the owner can ask for the copy');
  await b.handleUpdate(cb(OWNER, yesBtn.callback_data));
  await b.handleUpdate(cb(OWNER, noBtn.callback_data)); // already answered: ignored
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 1);
  const doc = calls.find((c) => c.method === 'sendDocument').body.get('document');
  assert.equal(doc.name, 'report.csv');
  assert.equal(await doc.text(), 'a,b\n1,2\n');

  // No: nothing is sent, the file stays.
  await b.handleExtMessage({ type: 'file', id: 't', name: 'report.csv' });
  await b.handleUpdate(cb(OWNER, calls.at(-1).body.reply_markup.inline_keyboard[0][1].callback_data));
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 1);
  assert.match(texts().at(-1), /no copy/);
  assert.ok(fs.existsSync(path.join(p.downloads, 'report.csv')));

  // downloads as a symlink to another folder
  fs.rmSync(p.downloads, { recursive: true });
  fs.symlinkSync(outside, p.downloads);
  assert.match((await readDownload(p, 'secret.txt')).err, /outside/);
});

test('file saved straight into ~/Downloads (another extension renamed it): moved into downloads, then offered', async () => {
  const { b, p, base, calls, texts } = setup();
  const docs = () => calls.filter((c) => c.method === 'sendDocument');
  // setup(): downloads = <base>/downloads, so <base> plays ~/Downloads.
  fs.writeFileSync(path.join(base, 'Images (1).txt'), 'hello');
  await b.handleExtMessage({ type: 'file', id: 't', name: 'Images (1).txt', path: path.join(base, 'Images (1).txt') });
  assert.ok(!fs.existsSync(path.join(base, 'Images (1).txt')), 'no longer in ~/Downloads');
  assert.equal(fs.readFileSync(path.join(p.downloads, 'Images (1).txt'), 'utf8'), 'hello');
  const offer = calls.at(-1);
  assert.match(offer.body.text, /Saved on the Mac: .*Images \(1\)\.txt\nSend a copy here\?/);
  await b.handleUpdate(cb(OWNER, offer.body.reply_markup.inline_keyboard[0][0].callback_data));
  assert.equal(docs().length, 1);
  assert.equal(await docs()[0].body.get('document').text(), 'hello');

  // Same name again: never overwrites, takes " (1)".
  fs.writeFileSync(path.join(base, 'Images (1).txt'), 'second');
  await b.handleExtMessage({ type: 'file', id: 't', name: 'Images (1).txt', path: path.join(base, 'Images (1).txt') });
  assert.equal(fs.readFileSync(path.join(p.downloads, 'Images (1).txt'), 'utf8'), 'hello');
  assert.equal(fs.readFileSync(path.join(p.downloads, 'Images (1) (1).txt'), 'utf8'), 'second');
  assert.match(calls.at(-1).body.text, /Images \(1\) \(1\)\.txt/);
  const no = async () => b.handleUpdate(cb(OWNER, calls.at(-1).body.reply_markup.inline_keyboard[0][1].callback_data));
  await no(); // answer, so no 10′ timer is left open

  // Already in downloads: as before, nothing moves.
  fs.writeFileSync(path.join(p.downloads, 'r.csv'), 'x');
  await b.handleExtMessage({ type: 'file', id: 't', name: 'r.csv', path: path.join(p.downloads, 'r.csv') });
  assert.match(calls.at(-1).body.text, /Saved on the Mac: .*r\.csv/);
  await no();

  // Refused: symlink, another folder, a basename that differs from name, a hard link.
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(base, 'link.txt'));
  fs.writeFileSync(path.join(base, 'real.txt'), 'r');
  fs.linkSync(path.join(outside, 'secret.txt'), path.join(base, 'hard.txt'));
  const before = texts().length;
  for (const [name, src] of [
    ['link.txt', path.join(base, 'link.txt')],
    ['secret.txt', path.join(outside, 'secret.txt')],
    ['other.txt', path.join(base, 'real.txt')],
    ['hard.txt', path.join(base, 'hard.txt')],
    ['passwd', '/etc/passwd'],
  ]) {
    await b.handleExtMessage({ type: 'file', id: 't', name, path: src });
    const t = texts().at(-1);
    assert.match(t, /^⛔ I won't offer the file /, name);
    assert.ok(!t.includes(outside) && !t.includes(base), 'only the basename, never the path');
  }
  assert.equal(texts().length - before, 5);
  assert.ok(fs.lstatSync(path.join(base, 'link.txt')).isSymbolicLink());
  assert.ok(fs.existsSync(path.join(outside, 'secret.txt')) && fs.existsSync(path.join(base, 'real.txt')) && fs.existsSync(path.join(base, 'hard.txt')));
  assert.deepEqual(fs.readdirSync(p.downloads).sort(), ['Images (1) (1).txt', 'Images (1).txt', 'r.csv']);
  assert.equal(docs().length, 1, 'no sendDocument for refused files');
});

test('permissions: secrets/config 0644 refuses to start', () => {
  const { p } = setup();
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER }), { mode: 0o600 });
  fs.writeFileSync(p.secrets, `TELEGRAM_BOT_TOKEN=${TOKEN}\n`, { mode: 0o644 });
  fs.chmodSync(p.secrets, 0o644);
  assert.throws(() => loadSettings(p), /secrets\.env: permissions 644/);
  fs.chmodSync(p.secrets, 0o600);
  fs.chmodSync(p.config, 0o644);
  assert.throws(() => loadSettings(p), /config\.json: permissions 644/);
  fs.chmodSync(p.config, 0o600);
  const s = loadSettings(p);
  assert.equal(s.token, TOKEN);
  assert.equal(s.config.owner_id, OWNER);
  assert.equal(s.config.model, 'default'); // no model in config.json: the one chosen in the extension
});

test('without limits in config.json a task has none: no timer, nothing sent', async () => {
  const { b, ext } = setup();
  b.config.limits = checkLimits(undefined);
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'a long job'));
  assert.deepEqual(ext.sent[0].limits, {});
  assert.equal(b.task.timer, undefined);
  b.endTask();
});

test('limits in config.json: a bad value gives a clear error, a good one passes', () => {
  assert.deepEqual(checkLimits(undefined), {}, 'no limits unless the owner sets them');
  assert.deepEqual(checkLimits({ maxMinutes: 30 }), { maxMinutes: 30 });
  assert.deepEqual(checkLimits({ maxMinutes: 1, maxUsd: 0.5, maxSteps: 1000 }), { maxMinutes: 1, maxUsd: 0.5, maxSteps: 1000 });
  for (const bad of [{ maxMinutes: '15' }, { maxMinutes: 0 }, { maxMinutes: -5 }, { maxMinutes: 2000 }, { maxMinutes: 1.5 },
    { maxUsd: 0 }, { maxUsd: 1000 }, { maxUsd: NaN }, { maxSteps: 2.5 }, { maxSteps: null }, { maxStep: 10 }]) {
    assert.throws(() => checkLimits(bad), /config\.json: (limits\.|unknown)/, JSON.stringify(bad));
  }
  assert.throws(() => checkLimits(null), /object/);
  assert.throws(() => checkLimits([1]), /object/);
  const { p } = setup();
  fs.writeFileSync(p.secrets, `TELEGRAM_BOT_TOKEN=${TOKEN}\n`, { mode: 0o600 });
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER, limits: { maxMinutes: '15' } }), { mode: 0o600 });
  assert.throws(() => loadSettings(p), /limits\.maxMinutes = "15" is not valid/);
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER, limits: { maxMinutes: 20 } }), { mode: 0o600 });
  assert.equal(loadSettings(p).config.limits.maxMinutes, 20);
});

test('bridge.mjs process does not start with secrets 0644 (and shows no token)', () => {
  const { p, base } = setup();
  fs.writeFileSync(p.config, JSON.stringify({ owner_id: OWNER }), { mode: 0o600 });
  fs.writeFileSync(p.secrets, `TELEGRAM_BOT_TOKEN=${TOKEN}\n`);
  fs.chmodSync(p.secrets, 0o644);
  const r = spawnSync(process.execPath, [new URL('../bridge.mjs', import.meta.url).pathname], { env: { ...process.env, CLICKWHISPER_HOME: base }, encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /not starting/);
  assert.ok(!fs.existsSync(p.sock), 'no socket opened');
  const log = fs.readFileSync(p.log, 'utf8');
  assert.match(log, /refusing to start/);
  assert.ok(!log.includes(TOKEN) && !r.stderr.includes(TOKEN));
});

test('log without tokens/keys, with rotation', () => {
  const { p } = setup();
  const log = createLogger(p.log, [TOKEN]);
  log('fetch failed https://api.telegram.org/bot' + TOKEN + '/getUpdates');
  log(new Error('bad ' + TOKEN));
  log(`another token ${'987654321:' + 'Z'.repeat(35)} and key ${'sk-' + 'ant-api03-abcDEF_123'}`);
  const text = fs.readFileSync(p.log, 'utf8');
  assert.ok(!text.includes(TOKEN));
  assert.ok(!text.includes('987654321:ZZZ'));
  assert.ok(!text.includes('sk-ant-api03'));
  assert.equal((text.match(/\[REDACTED\]/g) || []).length, 4);
  assert.equal(fs.statSync(p.log).mode & 0o777, 0o600);
  fs.writeFileSync(p.log, Buffer.alloc(5 * 1024 * 1024 + 1));
  log('after');
  assert.ok(fs.existsSync(p.log + '.1'));
  assert.ok(fs.statSync(p.log).size < 1000);
});

test('Unix socket: 0700/0600, NDJSON both ways, disconnect', async () => {
  const { b, p, texts } = setup();
  await b.listen();
  try {
    assert.equal(fs.statSync(p.run).mode & 0o777, 0o700);
    assert.equal(fs.statSync(p.sock).mode & 0o777, 0o600);
    const c = net.connect(p.sock);
    await new Promise((r) => c.once('connect', r));
    let got = '';
    c.on('data', (d) => { got += d; });
    c.write(JSON.stringify({ type: 'hello', version: '1' }) + '\n' + 'not json\n');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(b.ext);
    await b.handleUpdate(msg(OWNER, 'task'));
    await new Promise((r) => setTimeout(r, 50));
    const [ping, task] = got.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(ping, { type: 'ping' }); // the bridge speaks first so the extension can reset its backoff
    assert.equal(task.type, 'task');
    // message split in two chunks
    const line = JSON.stringify({ type: 'result', id: task.id, ok: true, text: 'finished' }) + '\n';
    c.write(line.slice(0, 10));
    await new Promise((r) => setTimeout(r, 20));
    c.write(line.slice(10));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(texts().at(-1), '✅ finished');
    await b.handleUpdate(msg(OWNER, 'second'));
    c.destroy();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(b.ext, null);
    assert.equal(b.task, null);
    assert.match(texts().at(-1), /disconnected/);
  } finally { b.server.close(); }
});

test('poll(): mock Telegram, offset advances, a network error does not bring the bridge down', async () => {
  const { b, ext } = setup();
  b.ext = ext;
  const batches = [
    [{ ...msg(STRANGER, 'foreign'), update_id: 10 }, { ...msg(OWNER, 'task'), update_id: 11 }],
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
  assert.equal(ext.sent.length, 1, 'only the owner\'s task');
  assert.equal(ext.sent[0].text, 'task');
  b.endTask();
});

test('full path: frame from Chrome → native-host.mjs → socket → bridge → Telegram and back', async () => {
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
    assert.ok(b.ext, 'the bridge sees the extension');
    await b.handleUpdate(msg(OWNER, 'summarize the page'));
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(toChrome[0], { type: 'ping' });
    assert.equal(toChrome[1].type, 'task');
    child.stdin.write(encodeFrame(JSON.stringify({ type: 'result', id: toChrome[1].id, ok: true, text: 'the summary' })));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(texts().at(-1), '✅ the summary');
  } finally { child.kill(); b.server.close(); }
});

test('cost during a task: no message per reply, only the latest together with the result', async () => {
  const { b, ext, texts } = setup();
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'task'));
  const id = ext.sent.find((m) => m.type === 'task').id;
  const before = texts().length;
  for (let i = 1; i <= 5; i++) await b.handleExtMessage({ type: 'cost', id, usd: 0.001 * i, inputTokens: i, outputTokens: i });
  assert.equal(texts().length, before);
  await b.handleExtMessage({ type: 'result', id, ok: true, text: 'finished' });
  assert.equal(texts().at(-1), '✅ finished\n💰 $0.0050 (5 in / 5 out tokens)');
});

test('plain() drops Markdown bold markers', async () => {
  const { plain } = await import('../bridge.mjs');
  assert.equal(plain('Title: **First Council** (381)'), 'Title: First Council (381)');
  assert.equal(plain('a __b__ c'), 'a b c');
  assert.equal(plain('2 * 3 = 6'), '2 * 3 = 6');
});

test('"Started." is sent before the task reaches the extension, so a quick refusal comes after it', async () => {
  const { b, ext, texts } = setup();
  const seen = [];
  ext.write = (l) => { seen.push(texts().slice()); ext.sent.push(JSON.parse(l)); };
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'hi'));
  assert.deepEqual(seen[0], ['Started.']);
  assert.equal(ext.sent[0].type, 'task');
  b.endTask(); // clears the task's 15-minute timer
});

test('a task from the Mac app: answered in the app only, approval with "always" adds the site to the list', async () => {
  const { b, ext, texts } = setup();
  const app = { sent: [], write(l) { this.sent.push(JSON.parse(l)); }, destroy() {} };
  b.ext = ext;
  b.app = app;
  await b.handleAppMessage({ type: 'task', ref: 'r1', text: 'weather' });
  assert.deepEqual(texts(), [], 'nothing in Telegram');
  const id = ext.sent.find((m) => m.type === 'task').id;
  await b.handleExtMessage({ type: 'step', id, text: 'Opening the search' });
  await b.handleExtMessage({ type: 'approval_request', requestId: 'q1', id, kind: 'site', url: 'https://w.example.org/x', detail: '' });
  const ask = app.sent.find((m) => m.type === 'ask');
  assert.equal(ask.ref, 'r1');
  assert.equal(ask.host, 'w.example.org');
  await b.handleAppMessage({ type: 'approval', tok: ask.tok, approved: true, always: true });
  assert.ok(b.config.allowlist.includes('w.example.org'));
  assert.deepEqual(ext.sent.find((m) => m.type === 'config')?.allowlist, b.config.allowlist);
  assert.deepEqual(ext.sent.find((m) => m.type === 'approval'), { type: 'approval', requestId: 'q1', approved: true });
  await b.handleExtMessage({ type: 'cost', id, usd: 0.01, inputTokens: 1, outputTokens: 2 });
  await b.handleExtMessage({ type: 'result', id, ok: true, text: 'It is **sunny**.' });
  assert.deepEqual(app.sent.map((m) => m.type), ['step', 'ask', 'answered', 'result']);
  const res = app.sent.at(-1);
  assert.equal(res.text, 'It is sunny.');
  assert.equal(res.ok, true);
  assert.match(res.cost, /0\.0100/);
  assert.deepEqual(texts(), [], 'still nothing in Telegram');
  assert.equal(b.task, null);
});

test('app tasks: refused without Chrome or while busy, bad messages ignored, closing the app stops its task', async () => {
  const { b, ext, texts } = setup();
  const app = { sent: [], write(l) { this.sent.push(JSON.parse(l)); }, destroy() {} };
  b.app = app;
  await b.handleAppMessage({ type: 'task', ref: 'a', text: 'x' });
  assert.deepEqual(app.sent.at(-1), { type: 'result', ref: 'a', ok: false, text: 'Chrome or the extension is not connected.' });
  await b.handleAppMessage({ type: 'task', text: 'no ref' });
  await b.handleAppMessage({ type: 'approval', tok: 'nope', approved: true });
  b.ext = ext;
  await b.handleUpdate(msg(OWNER, 'telegram task'));
  await b.handleAppMessage({ type: 'task', ref: 'b', text: 'x' });
  assert.equal(app.sent.at(-1).text, 'Another task is already running in Chrome.');
  b.endTask();
  await b.handleAppMessage({ type: 'task', ref: 'c', text: 'x' });
  const id = ext.sent.filter((m) => m.type === 'task').at(-1).id;
  // the Telegram owner can still stop it
  await b.handleUpdate(msg(OWNER, '/stop'));
  assert.equal(texts().at(-1), '⏹ Stopped the task that was started in the app.');
  assert.deepEqual(ext.sent.at(-1), { type: 'stop', id });
  assert.equal(app.sent.at(-1).ok, false);
  assert.equal(b.task, null);
});

test('app socket: 0600, hello says whether Chrome is connected, the task stops when the app closes', async () => {
  const { b, p, ext } = setup();
  b.ext = ext;
  await b.listenApp();
  assert.equal(fs.statSync(p.appSock).mode & 0o777, 0o600);
  const c = net.connect(p.appSock);
  const got = [];
  c.setEncoding('utf8');
  c.on('data', (d) => d.split('\n').filter(Boolean).forEach((l) => got.push(JSON.parse(l))));
  await new Promise((r) => c.on('connect', r));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(got[0], { type: 'hello', ext: true });
  c.write(JSON.stringify({ type: 'task', ref: 'z', text: 'hi' }) + '\n');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(b.task?.ref, 'z');
  c.destroy();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(b.task, null);
  assert.equal(ext.sent.at(-1).type, 'stop');
  b.appServer.close();
});
