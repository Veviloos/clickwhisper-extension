import assert from 'node:assert/strict';
import { addCallParts, chatRequest, toolTurn, deltaOf, errorText, modelsRequest, parseModels, splitModel, sseData } from './providers.ts';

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

// Effort goes to Anthropic as output_config.effort, and only when chosen.
assert.deepEqual(JSON.parse(chatRequest({ id: 'anthropic', base: 'https://x/v1', key: 'k' }, 'm', '', [{ role: 'user', content: 'hi' }], [], [], false, 'low').init.body).output_config, { effort: 'low' });
assert.equal(JSON.parse(a.init.body).output_config, undefined);
// Research: the same web search, with many more searches allowed.
assert.equal(JSON.parse(chatRequest({ id: 'anthropic', base: 'https://x/v1', key: 'k' }, 'm', '', [{ role: 'user', content: 'hi' }], [], [], true, undefined, 30).init.body).tools.at(-1).max_uses, 30);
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
// Tool calls, Anthropic: start, then args in pieces; OpenAI: pieces under tool_calls.
const ac: any[] = [];
addCallParts(ac, deltaOf('anthropic', '{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu1","name":"use_chrome"}}').calls!);
addCallParts(ac, deltaOf('anthropic', '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"task\\":"}}').calls!);
addCallParts(ac, deltaOf('anthropic', '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"x\\"}"}}').calls!);
assert.deepEqual(ac, [{ index: 1, id: 'tu1', name: 'use_chrome', args: '{"task":"x"}' }]);
const at = toolTurn('anthropic', 'Let me look.', ac, [{ text: 'done' }]) as any[];
assert.deepEqual(at[0].content[1], { type: 'tool_use', id: 'tu1', name: 'use_chrome', input: { task: 'x' } });
assert.deepEqual(at[1].content[0], { type: 'tool_result', tool_use_id: 'tu1', content: 'done' });

const oc: any[] = [];
addCallParts(oc, deltaOf('openai', '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"use_chrome","arguments":""}}]}}]}').calls!);
addCallParts(oc, deltaOf('openai', '{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"task\\":\\"y\\"}"}}]}}]}').calls!);
assert.deepEqual(oc, [{ index: 0, id: 'c1', name: 'use_chrome', args: '{"task":"y"}' }]);
const ot = toolTurn('openai', '', oc, [{ text: 'ok' }]) as any[];
assert.equal(ot[0].tool_calls[0].function.arguments, '{"task":"y"}');
assert.deepEqual(ot[1], { role: 'tool', tool_call_id: 'c1', content: 'ok' });

const withTools = JSON.parse(chatRequest({ id: 'openai', base: 'https://o/v1', key: 'k' }, 'm', '', [{ role: 'user', content: 'hi' }], [{ name: 'use_chrome', description: 'd', schema: { type: 'object' } }], ot).init.body);
assert.equal(withTools.tools[0].function.name, 'use_chrome');
assert.equal(withTools.messages.length, 3);
assert.equal(JSON.parse(a.init.body).tools, undefined);
// Anthropic web search: its blocks are reported, its input is not taken for a call of ours.
const ws: any[] = [];
assert.deepEqual(deltaOf('anthropic', '{"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"s1","name":"web_search"}}'), { search: { index: 0, id: 's1' } });
addCallParts(ws, deltaOf('anthropic', '{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":\\"x\\"}"}}').calls!);
assert.deepEqual(ws, []);
assert.deepEqual(deltaOf('anthropic', '{"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"s1","content":[{"type":"web_search_result","url":"https://a.b","title":"A"}]}}').searched,
  { id: 's1', results: [{ url: 'https://a.b', title: 'A' }] });
assert.equal(deltaOf('anthropic', '{"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"s1","content":{"type":"web_search_tool_result_error","error_code":"max_uses_exceeded"}}}').searched!.error, 'max_uses_exceeded');
assert.deepEqual(deltaOf('anthropic', '{"type":"content_block_delta","index":2,"delta":{"type":"citations_delta","citation":{"type":"web_search_result_location","url":"https://a.b","title":"A"}}}'), { cite: { url: 'https://a.b', title: 'A' } });
const sr = JSON.parse(chatRequest({ id: 'anthropic', base: 'https://x/v1', key: 'k' }, 'm', '', [{ role: 'user', content: 'hi' }], [{ name: 'use_chrome', description: 'd', schema: { type: 'object' } }], [], true).init.body);
assert.deepEqual(sr.tools.map((t: any) => t.name), ['use_chrome', 'web_search']);
// Pictures in tool results: inside tool_result for Anthropic, in a following user message for OpenAI.
const pic = { text: 'shot', image: { mime: 'image/png', data: 'QQ' } };
assert.equal((toolTurn('anthropic', '', ac, [pic]) as any[])[1].content[0].content[1].source.data, 'QQ');
const op = toolTurn('openai', '', oc, [pic]) as any[];
assert.equal(op[1].content, 'shot');
assert.equal(op[2].content[1].image_url.url, 'data:image/png;base64,QQ');
console.log('providers self-check ok');
