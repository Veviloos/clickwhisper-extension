import assert from 'node:assert/strict';
import { addCite, applyTool, segments, withCites } from './tools.ts';

let m: any = { role: 'assistant', text: 'Let me look.', at: 0 };
m = applyTool(m, { id: 'r1', start: 'weather Berlin' });
m = applyTool(m, { id: 'r1', step: 'Searching' });
m = applyTool(m, { id: 'r1', ask: { tok: 't', text: 'Open wetter.com?', host: 'wetter.com' } });
assert.equal(m.tools[0].ask.host, 'wetter.com');
m = applyTool(m, { id: 'r1', answered: { tok: 't', approved: true, timedOut: false } });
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
console.log('tools self-check ok');
