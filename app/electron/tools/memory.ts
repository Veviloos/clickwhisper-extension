import { ipcMain } from 'electron';
import { store } from './setup';
import { fail, ok, type ToolDef } from './types';

/** Memory: short facts about the person, kept on this Mac and given to every chat while it is on. */
type Item = { id: string; text: string; at: number };
type Memory = { on: boolean; items: Item[] };
const MAX_ITEMS = 200;

const read = (): Memory => {
  const m = store.readData().memory;
  return { on: m?.on !== false, items: Array.isArray(m?.items) ? m.items : [] };
};
const write = (m: Memory) => store.writeData({ memory: m });

export function memoryPrompt() {
  const m = read();
  if (!m.on || !m.items.length) return '';
  return 'What you remember about the person from earlier chats (use it only where it changes the answer; never list it unasked):\n'
    + m.items.map((i) => `- [${i.id}] ${i.text}`).join('\n');
}

export const memoryTools: ToolDef[] = [{
  name: 'memory',
  description: 'Save or forget a lasting fact about the person (name, preferences, ongoing projects, how they want answers). '
    + 'Save only what they told you and that will still matter in later chats; forget when they ask or a fact is wrong.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['save', 'forget'] },
      text: { type: 'string', description: 'save: the fact, one short sentence in the person\'s language.' },
      id: { type: 'string', description: 'forget: the id shown in [brackets].' },
    },
    required: ['action'],
  },
  title: (a) => ({ t: a?.action === 'forget' ? 'Forgot' : 'Saved to memory' }),
  detail: (a) => String(a?.text ?? ''),
  note: 'You have a memory across chats (the memory tool). Save a fact when the person asks you to remember something, '
    + 'or shares something lasting about themselves; do not save passwords, card numbers or health details unless they ask. Do not mention memory unless asked.',
  available: () => read().on && !store.shot,
  run: async (a, ctx) => {
    const m = read();
    if (a?.action === 'forget') {
      const item = m.items.find((i) => i.id === String(a.id ?? ''));
      if (!item) return fail('No memory with that id.');
      write({ ...m, items: m.items.filter((i) => i !== item) });
      ctx.step(item.text);
      return ok('Forgotten.');
    }
    const text = String(a?.text ?? '').trim().slice(0, 500);
    if (!text) return fail('Nothing to save.');
    if (m.items.some((i) => i.text === text)) return ok('Already saved.');
    const id = Math.random().toString(36).slice(2, 8);
    write({ ...m, items: [...m.items, { id, text, at: Date.now() }].slice(-MAX_ITEMS) });
    return ok(`Saved as ${id}.`);
  },
}];

ipcMain.handle('memory:get', () => read());
ipcMain.handle('memory:setOn', (_e, on: unknown) => { if (!store.shot) write({ ...read(), on: on === true }); });
ipcMain.handle('memory:delete', (_e, id: unknown) => { if (!store.shot) { const m = read(); write({ ...m, items: m.items.filter((i) => i.id !== id) }); } });
ipcMain.handle('memory:clear', () => { if (!store.shot) write({ ...read(), items: [] }); });
