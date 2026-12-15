import assert from 'node:assert/strict';
import { newest, summary, addArtifact, addCite, applyTool, historyText, segments, withCites } from './tools.ts';

let m: any = { role: 'assistant', text: 'Let me look.', at: 0 };
m = applyTool(m, { id: 'r1', start: 'weather Berlin' });
m = applyTool(m, { id: 'r1', step: 'Searching' });
m = applyTool(m, { id: 'r1', ask: { tok: 't', text: 'Open wetter.com?', title: { t: 'Allow Clickwhisper on {name}?', name: 'wetter.com' } } });
assert.equal(m.tools[0].ask.title.name, 'wetter.com');
m = applyTool(m, { id: 'r1', answered: { tok: 't', answer: 'once', timedOut: false } });
assert.deepEqual(m.tools[0].steps, ['Searching', 'Allowed: wetter.com']); // English is the default language
assert.equal(m.tools[0].ask, undefined);
m = applyTool(m, { id: 'r1', done: { ok: true, text: '4°C' } });
m = { ...m, text: m.text + ' It will be 4°C.' };
const seg = segments(m);
assert.deepEqual(seg.map((s) => (typeof s === 'string' ? s : 'TOOL')), ['Let me look.', 'TOOL', ' It will be 4°C.']);
assert.deepEqual(segments({ role: 'assistant', text: 'hi', at: 0 }), ['hi']);
let w: any = applyTool({ role: 'assistant', text: '', at: 0 }, { id: 's', start: '', kind: 'search' });
w = applyTool(w, { id: 's', step: 'weather berlin' });
w = applyTool(w, { id: 's', done: { ok: true, text: '', links: [{ url: 'https://a.b', title: 'A' }] } });
assert.equal(w.tools[0].kind, 'search');
assert.equal(w.tools[0].done.links[0].url, 'https://a.b');
// Citation chips go right after the text they back, before its trailing whitespace.
let c: any = { role: 'assistant', text: '- Temp: 3°C\n', at: 0 };
c = addCite(c, [{ url: 'https://www.yr.no/x', title: 'Yr' }, { url: 'https://b.c', title: 'B' }]);
c = { ...c, text: c.text + '- Wind: low' };
assert.deepEqual(segments(c), ['- Temp: 3°C [yr.no +1](#cite-0)\n- Wind: low']);
assert.equal(withCites('abc', 10, [{ at: 5, sources: [] }]), 'abc');
// Earlier replies keep a short line for each tool, where it ran.
assert.equal(historyText(m), 'Let me look.\n[Use Chrome: weather Berlin → 4°C]\n It will be 4°C.');
const art = addArtifact({ role: 'assistant', text: 'Here:', at: 0 }, { id: 'p', title: 'Page', type: 'html', content: '<p>' });
assert.equal(art.tools![0].kind, 'artifact');
assert.equal(historyText(art), 'Here:\n[artifact "p" (html): Page]\n');
// All tool runs of a reply are one block; the text between them goes inside as a step; text after the last stays outside.
const mac = { t: 'Use the Mac' };
let g: any = { role: 'assistant', text: 'Opening it.', at: 0 };
g = applyTool(g, { id: 'a', start: 'Open Calculator', title: mac });
g = applyTool(g, { id: 'a', done: { ok: true, text: '' } });
g = { ...g, text: g.text + ' Now the 2.' };
g = applyTool(g, { id: 'b', start: 'Click at 1, 2', title: mac });
g = applyTool(g, { id: 'b', done: { ok: true, text: '' } });
g = applyTool(g, { id: 'c', start: 'Open page', title: { t: 'Use Chrome' } });
g = { ...g, text: g.text + ' Done: 342.' };
const gs = segments(g) as any[];
assert.equal(gs.length, 3);
assert.equal(gs[0], 'Opening it.');
assert.deepEqual(gs[1].steps, ['Open Calculator', 'Now the 2.', 'Click at 1, 2', 'Open page']);
assert.equal(gs[1].group, true);
assert.equal(gs[2].trim(), 'Done: 342.');
assert.deepEqual(gs[1].titles.map((x: any) => x.t), ['Use the Mac', 'Use the Mac', 'Use Chrome']);
assert.equal(summary([{ t: 'Run command' }, { t: 'Run command' }, { t: 'Read {name}', name: 'a' }, { t: 'Use {name}', name: 'Slack' }]), 'Ran 2 commands, read 1 file, used Slack');
assert.equal(summary([]), '');
const ids = ['claude-opus-4-5-20251101', 'claude-fable-5', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-4-6', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5', 'claude-3-opus-20240229'].map((id) => ({ id }));
assert.deepEqual(['fable', 'opus', 'sonnet', 'haiku'].map((f) => newest(ids, f)?.id), ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
assert.equal(newest([{ id: 'gpt-5' }], 'opus'), undefined);
console.log('tools self-check ok');
