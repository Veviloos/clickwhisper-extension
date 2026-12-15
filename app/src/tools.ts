import { t as tr } from './i18n.ts';
import type { Msg, Source, ToolEvent, ToolRun } from './types';

/** Applies one Chrome tool event to the reply that is streaming. */
export function applyTool(m: Msg, ev: ToolEvent): Msg {
  const tools = m.tools ?? [];
  if (ev.start !== undefined) return { ...m, tools: [...tools, { id: ev.id, task: ev.start, at: m.text.length, steps: [], ...(ev.kind ? { kind: ev.kind } : {}) }] };
  return {
    ...m,
    tools: tools.map((t): ToolRun => {
      if (t.id !== ev.id) return t;
      if (ev.step) return { ...t, steps: [...t.steps, ev.step] };
      if (ev.ask) return { ...t, ask: ev.ask };
      if (ev.answered) {
        const a = ev.answered;
        const what = a.timedOut ? 'No answer, so not allowed' : a.approved ? 'Allowed' : 'Not allowed';
        return { ...t, ask: undefined, steps: [...t.steps, `${tr(what)}: ${t.ask?.host || tr('this step')}`] };
      }
      if (ev.done) return { ...t, ask: undefined, done: ev.done };
      return t;
    }),
  };
}

/** Adds a source the reply cites, once per address. */
export const addSource = (m: Msg, s: Source): Msg =>
  m.sources?.some((x) => x.url === s.url) ? m : { ...m, sources: [...(m.sources ?? []), s] };

/** The reply's text cut at the places where Chrome tasks ran, in order. */
export function segments(m: Msg): (string | ToolRun)[] {
  const out: (string | ToolRun)[] = [];
  let pos = 0;
  for (const t of m.tools ?? []) {
    const at = Math.min(Math.max(t.at, pos), m.text.length);
    if (at > pos) out.push(m.text.slice(pos, at));
    out.push(t);
    pos = at;
  }
  if (pos < m.text.length) out.push(m.text.slice(pos));
  return out;
}
