import assert from 'node:assert/strict';
import { chatRequest, deltaOf, errorText, modelsRequest, parseModels, splitModel, sseData } from './providers.ts';

assert.deepEqual(splitModel('openrouter:meta/llama-3:free'), ['openrouter', 'meta/llama-3:free']);
assert.deepEqual(splitModel('claude-sonnet-5-5'), ['anthropic', 'claude-sonnet-5-5']);
assert.deepEqual(splitModel('demo:sample'), ['demo', 'sample']);

const s = sseData('data: {"a":1}\n\nevent: x\ndata: [DONE]\ndata: {"par');
assert.deepEqual(s.events, ['{"a":1}', '[DONE]']);
assert.equal(s.rest, 'data: {"par');

assert.deepEqual(deltaOf('anthropic', '{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}'), { text: 'Hi' });
assert.deepEqual(deltaOf('anthropic', '{"type":"message_stop"}'), { done: true });
assert.deepEqual(deltaOf('openai', '{"choices":[{"delta":{"content":"Yo"}}]}'), { text: 'Yo' });
assert.deepEqual(deltaOf('openai', '[DONE]'), { done: true });
assert.deepEqual(deltaOf('openai', '{"error":{"message":"bad key"}}'), { error: 'bad key' });
assert.equal(errorText([{ error: { message: 'quota' } }]), 'quota');

const img = { name: 'a.png', kind: 'image' as const, mime: 'image/png', data: 'AAA' };
const note = { name: 'n.txt', kind: 'text' as const, mime: 'text/plain', data: 'hello' };
const a = chatRequest({ id: 'anthropic', base: 'https://x/v1', key: 'k' }, 'm', 'be kind', [{ role: 'user', content: 'look', attachments: [img, note] }]);
const ab = JSON.parse(a.init.body);
assert.equal(a.url, 'https://x/v1/messages');
assert.equal(ab.system, 'be kind');
assert.deepEqual(ab.messages[0].content.map((c: any) => c.type), ['image', 'text', 'text']);

const o = chatRequest({ id: 'ollama', base: 'http://localhost:11434' }, 'llava', 'sys', [{ role: 'user', content: 'hi', attachments: [img] }]);
const ob = JSON.parse(o.init.body);
assert.equal(o.url, 'http://localhost:11434/v1/chat/completions');
assert.equal(ob.messages[0].role, 'system');
assert.equal(ob.messages[1].content[0].image_url.url, 'data:image/png;base64,AAA');
assert.equal((o.init.headers as any).authorization, undefined);
assert.equal(modelsRequest({ id: 'openai', base: 'https://o/v1', key: 'k' }).init.headers.authorization, 'Bearer k');

assert.deepEqual(parseModels('openai', { data: [{ id: 'text-embedding-3' }, { id: 'gpt-5' }, { id: 'whisper-1' }] }).map((m) => m.id), ['gpt-5']);
assert.deepEqual(parseModels('gemini', { data: [{ id: 'models/gemini-2.5-pro' }] })[0].id, 'gemini-2.5-pro');
assert.equal(parseModels('anthropic', { data: [{ id: 'x', display_name: 'X One' }] })[0].name, 'X One');
console.log('providers self-check ok');
