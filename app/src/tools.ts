import { t as tr } from './i18n.ts';
import type { Cite, Msg, Source, ToolEvent, ToolRun } from './types';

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

/** Records the sources of the text streamed so far, at its end. */
export const addCite = (m: Msg, sources: Source[]): Msg => ({ ...m, cites: [...(m.cites ?? []), { at: m.text.length, sources }] });

/** A text slice (starting at `from` in the reply) with a Markdown link `[site](#cite-N)` where each chip goes, before trailing spaces. */
export function withCites(slice: string, from: number, cites: Cite[] = []) {
  let out = slice;
  cites.map((c, i) => ({ c, i })).filter(({ c }) => c.at > from && c.at <= from + slice.length).reverse().forEach(({ c, i }) => {
    let at = c.at - from;
    while (at > 0 && /\s/.test(out[at - 1])) at--;
    const host = (() => { try { return new URL(c.sources[0].url).hostname.replace(/^www\./, ''); } catch { return 'source'; } })();
    const label = host + (c.sources.length > 1 ? ` +${c.sources.length - 1}` : '');
    out = out.slice(0, at) + ` [${label}](#cite-${i})` + out.slice(at);
  });
  return out;
}

/** The reply's text cut at the places where Chrome tasks ran, in order. */
export function segments(m: Msg): (string | ToolRun)[] {
  const out: (string | ToolRun)[] = [];
  let pos = 0;
  for (const t of m.tools ?? []) {
    const at = Math.min(Math.max(t.at, pos), m.text.length);
    if (at > pos) out.push(withCites(m.text.slice(pos, at), pos, m.cites));
    out.push(t);
    pos = at;
  }
  if (pos < m.text.length) out.push(withCites(m.text.slice(pos), pos, m.cites));
  return out;
}
