import { t as tr } from './i18n.ts';
import type { Artifact, Cite, Label, Msg, Source, ToolEvent, ToolRun } from './types';

export const label = (l?: Label) => (l ? tr(l.t, { name: l.name }) : '');

/** Applies one tool event to the reply that is streaming. */
export function applyTool(m: Msg, ev: ToolEvent): Msg {
  const tools = m.tools ?? [];
  if (ev.start !== undefined) {
    return { ...m, tools: [...tools, { id: ev.id, task: ev.start, at: m.text.length, steps: [], t0: Date.now(), ...(ev.kind ? { kind: ev.kind } : {}), ...(ev.title ? { title: ev.title } : {}), ...(ev.where ? { where: ev.where } : {}) }] };
  }
  return {
    ...m,
    tools: tools.map((t): ToolRun => {
      if (t.id !== ev.id) return t;
      if (ev.step) return { ...t, steps: [...t.steps, ev.step] };
      if (ev.ask) return { ...t, ask: ev.ask };
      if (ev.answered) {
        const a = ev.answered;
        const what = a.timedOut ? 'No answer, so not allowed' : a.answer === 'always' ? 'Always allowed' : a.answer === 'once' ? 'Allowed' : 'Not allowed';
        return { ...t, ask: undefined, steps: [...t.steps, tr(what) + (t.ask?.title.name ? `: ${t.ask.title.name}` : '')] };
      }
      if (ev.done) return { ...t, ask: undefined, done: ev.done };
      return t;
    }),
  };
}

/** Adds an artifact card at this point of the reply. */
export const addArtifact = (m: Msg, a: Artifact): Msg =>
  ({ ...m, tools: [...(m.tools ?? []), { id: `artifact:${(m.tools ?? []).length}`, kind: 'artifact', task: a.title, at: m.text.length, steps: [], artifact: a }] });

/** What the model reads of an earlier reply: its text with a short line for each tool it used, where it used it. */
export function historyText(m: Msg) {
  let out = '', pos = 0;
  for (const t of m.tools ?? []) {
    out += m.text.slice(pos, t.at);
    pos = Math.max(pos, t.at);
    const what = t.kind === 'artifact' ? `artifact "${t.artifact?.id}" (${t.artifact?.type}): ${t.task}`
      : t.kind === 'search' ? `web search: ${t.steps[0] ?? ''}`
      : `${t.title ? tr(t.title.t, { name: t.title.name }) : 'Use Chrome'}: ${t.task}${t.done ? ` → ${t.done.ok ? '' : 'failed: '}${t.done.text.slice(0, 600)}` : ''}`;
    out += `\n[${what}]\n`;
  }
  out += m.text.slice(pos);
  // The task list is drawn apart from the text; keep it in what the model sees later.
  if (m.todos?.length) out += `\n[task list: ${m.todos.map((x) => `${x.status === 'completed' ? '✓' : x.status === 'in_progress' ? '…' : '○'} ${x.content}`).join('; ')}]`;
  return out;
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

/** The reply's text cut at the places where tools ran, in order. */
export function segments(m: Msg): (string | ToolRun)[] {
  const out: (string | ToolRun)[] = [];
  let pos = 0;
  for (const t of m.tools ?? []) {
    const at = Math.min(Math.max(t.at, pos), m.text.length);
    const between = m.text.slice(pos, at).trim();
    const prev = out[out.length - 1];
    // Like the Claude app: the work of a reply is one line in the chat (its latest step); what the model said
    // in between ("Now the 2.") goes inside as a step, and a click opens the whole progress.
    if (typeof prev === 'object' && sameTool(prev, t)) out[out.length - 1] = merge(prev, t, between);
    else {
      if (at > pos) out.push(withCites(m.text.slice(pos, at), pos, m.cites));
      out.push(t);
    }
    pos = at;
  }
  if (pos < m.text.length) out.push(withCites(m.text.slice(pos), pos, m.cites));
  return out;
}

// Every ordinary tool run of one reply joins one block (searches and artifacts keep their own cards).
const sameTool = (a: ToolRun, b: ToolRun) => !a.kind && !b.kind;
const asSteps = (r: ToolRun) => (r.group ? r.steps : [r.task, ...r.steps].filter(Boolean));
function merge(a: ToolRun, b: ToolRun, said = ''): ToolRun {
  return {
    ...a, group: true, task: '', steps: [...asSteps(a), ...(said ? [said] : []), ...asSteps(b)],
    titles: [...(a.titles ?? (a.title ? [a.title] : [])), ...(b.title ? [b.title] : [])],
    ask: b.ask ?? a.ask, where: a.where ?? b.where,
    // Like Claude: a failed step on the way (then fixed) does not mark the whole work as failed; the last step decides.
    done: b.done,
  };
}

/** Like the Claude app's finished work line: "Ran 2 commands, read 3 files". */
export function summary(titles: Label[]): string {
  const n = (k: string) => titles.filter((x) => x.t === k).length;
  const many = (c: number, one: string, more: string) => (c ? tr(c === 1 ? one : more, { n: c }) : '');
  const parts = [
    many(n('Run command'), 'ran 1 command', 'ran {n} commands'),
    many(n('Read {name}'), 'read 1 file', 'read {n} files'),
    many(n('Edit {name}') + n('Write {name}'), 'changed 1 file', 'changed {n} files'),
    n('List files') + n('Search files') ? tr('looked through files') : '',
    n('Use Chrome') ? tr('used Chrome') : '',
    n('Use the Mac') ? tr('used the Mac') : '',
    many(titles.filter((x) => x.t === 'Agent: {name}').length, 'ran 1 helper', 'ran {n} helpers'),
    n('Read a skill') ? tr('read a skill') : '',
    ...[...new Set(titles.filter((x) => x.t === 'Use {name}').map((x) => x.name))].map((name) => tr('used {name}', { name })),
  ].filter(Boolean);
  const s = parts.join(', ');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** The newest model of a family by the version in its id ("claude-opus-5-5" beats "claude-opus-4-5-20251101"); the API's order is not by version. */
export function newest<T extends { id: string }>(models: T[], family: string): T | undefined {
  const ver = (id: string) => {
    const m = new RegExp(`${family}-(\\d{1,2})(?:-(\\d{1,2}))?(?!\\d)`, 'i').exec(id);
    return m ? Number(m[1]) * 100 + Number(m[2] ?? 0) : -1;
  };
  return models.filter((m) => ver(m.id) >= 0).sort((a, b) => ver(b.id) - ver(a.id) || a.id.length - b.id.length)[0];
}
