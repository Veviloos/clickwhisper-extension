export type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'openrouter' | 'compat' | 'ollama';
export type Attachment = { name: string; kind: 'image' | 'text'; mime: string; data: string };
export type Turn = { role: 'user' | 'assistant'; content: string; attachments?: Attachment[] };
export type Conn = { id: ProviderId; base: string; key?: string };
export type Model = { provider: ProviderId; id: string; name: string };

export const PROVIDERS: Record<ProviderId, { name: string; base: string; needsKey: boolean; needsUrl: boolean }> = {
  anthropic: { name: 'Anthropic', base: 'https://api.anthropic.com/v1', needsKey: true, needsUrl: false },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', needsKey: true, needsUrl: false },
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', needsKey: true, needsUrl: false },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', needsKey: true, needsUrl: false },
  compat: { name: 'OpenAI-compatible server', base: '', needsKey: false, needsUrl: true },
  ollama: { name: 'Ollama', base: 'http://localhost:11434', needsKey: false, needsUrl: true },
};
export const isProvider = (id: unknown): id is ProviderId => typeof id === 'string' && Object.hasOwn(PROVIDERS, id);

/** "openrouter:meta/llama:free" → ["openrouter", "meta/llama:free"]; bare ids are from older versions (Anthropic only). */
export function splitModel(value: string): [string, string] {
  const i = value.indexOf(':');
  const p = value.slice(0, i);
  return i > 0 && (isProvider(p) || p === 'demo') ? [p, value.slice(i + 1)] : ['anthropic', value];
}

/** Base URL of the OpenAI-style API; Ollama serves it under /v1. */
export const apiBase = (c: Conn) => (c.id === 'ollama' ? c.base.replace(/\/v1$/, '') + '/v1' : c.base);

const headers = (c: Conn): Record<string, string> =>
  c.id === 'anthropic'
    ? { 'x-api-key': c.key ?? '', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }
    : { 'content-type': 'application/json', ...(c.key ? { authorization: `Bearer ${c.key}` } : {}) };

const fileText = (a: Attachment) => `<file name="${a.name}">\n${a.data}\n</file>`;

export type ToolCall = { id: string; name: string; args: string };

export type ToolSpec = { name: string; description: string; schema: object };
/** A tool's answer for the model: text, and maybe a picture. */
export type ToolOut = { text: string; image?: { mime: string; data: string } };

/**
 * tools: the app's tools offered to the model. extra: native messages from earlier tool rounds of this reply
 * (see toolTurn), sent after the turns. search: Anthropic's own web search.
 */
/** effort: Anthropic's output_config.effort (low, medium, high…); left out, the model's own default applies. */
/** Research, like the Claude app's: many searches, then a full report with sources (with Anthropic's own web search). */
export const RESEARCH_SEARCHES = 30;
export const RESEARCH_NOTE = 'RESEARCH MODE (the person turned on Research): investigate the question in depth before answering. '
  + 'Plan the sub-questions, then use web_search many times (10 to 30 searches: different angles, primary and recent sources, check facts '
  + 'against each other). Then write a thorough, well-structured report with headings, the key findings first, numbers and dates, '
  + 'disagreements between sources, and what is uncertain; cite sources inline. Put the report in an artifact (type markdown, title = the topic), '
  + 'then give a short summary in the chat. Answer in the person\'s language.';
export function chatRequest(c: Conn, model: string, system: string, turns: Turn[], tools: ToolSpec[] = [], extra: unknown[] = [], search = false, effort?: string, searches = 5) {
  let body: unknown;
  if (c.id === 'anthropic') {
    const messages = turns.map((t) => ({
      role: t.role,
      content: [
        ...(t.attachments ?? []).map((a) => a.kind === 'image'
          ? { type: 'image', source: { type: 'base64', media_type: a.mime, data: a.data } }
          : { type: 'text', text: fileText(a) }),
        ...(t.content ? [{ type: 'text', text: t.content }] : []),
      ],
    }));
    body = {
      model, max_tokens: 8192, stream: true, ...(system ? { system } : {}), messages: [...messages, ...extra],
      ...(effort ? { output_config: { effort } } : {}),
      ...(tools.length || search ? { tools: [
        ...tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })),
        // Anthropic runs the search itself and streams the results back in the same reply.
        ...(search ? [{ type: 'web_search_20250305', name: 'web_search', max_uses: searches }] : []),
      ] } : {}),
    };
  } else {
    const messages = [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...turns.map((t) => ({
        role: t.role,
        content: t.attachments?.length
          ? [
              ...t.attachments.map((a) => a.kind === 'image'
                ? { type: 'image_url', image_url: { url: `data:${a.mime};base64,${a.data}` } }
                : { type: 'text', text: fileText(a) }),
              ...(t.content ? [{ type: 'text', text: t.content }] : []),
            ]
          : t.content,
      })),
    ];
    body = {
      model, stream: true, messages: [...messages, ...extra],
      ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}),
    };
  }
  const url = (c.id === 'anthropic' ? c.base + '/messages' : apiBase(c) + '/chat/completions');
  return { url, init: { method: 'POST', headers: headers(c), body: JSON.stringify(body) } };
}

export const modelsRequest = (c: Conn) => ({
  url: c.id === 'anthropic' ? c.base + '/models?limit=1000' : apiBase(c) + '/models',
  init: { headers: headers(c) },
});

const NOT_CHAT = /embed|tts|whisper|dall-e|moderation|transcribe|audio|realtime|imagen|image|davinci|babbage|aqa|search|computer-use/i;
export function parseModels(id: ProviderId, body: any): Model[] {
  const list: any[] = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
  return list
    .map((m) => {
      const mid = String(m.id ?? m.name ?? '').replace(/^models\//, '');
      return { provider: id, id: mid, name: String(m.display_name ?? (id === 'openrouter' ? m.name : '') ?? '') || mid };
    })
    .filter((m) => m.id && (id === 'openrouter' || id === 'anthropic' || !NOT_CHAT.test(m.id)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Splits streamed text into complete `data:` payloads and the unfinished remainder. */
export function sseData(buffer: string) {
  const lines = buffer.split('\n');
  const rest = lines.pop() ?? '';
  const events = lines.map((l) => l.trim()).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
  return { events, rest };
}

/** A piece of a tool call: `index` says which call it belongs to; id and name come first, args in pieces. */
export type CallPart = { index: number; id?: string; name?: string; args?: string };
export type Source = { url: string; title: string };
export type Delta = {
  text?: string; error?: string; done?: boolean; calls?: CallPart[];
  /** Anthropic web search: started (index of its block), finished (results), or a source the text cites. */
  search?: { index: number; id: string }; searched?: { id: string; results: Source[]; error?: string }; cite?: Source;
  /** A content block ended (Anthropic): the place its citations belong to. */
  blockEnd?: boolean;
};

export function deltaOf(id: ProviderId, data: string): Delta {
  if (data === '[DONE]') return { done: true };
  let j: any;
  try { j = JSON.parse(data); } catch { return {}; }
  if (j?.error) return { error: errorText(j) };
  if (id === 'anthropic') {
    if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta') return { text: j.delta.text };
    if (j.type === 'content_block_start' && j.content_block?.type === 'tool_use') {
      return { calls: [{ index: j.index, id: j.content_block.id, name: j.content_block.name }] };
    }
    if (j.type === 'content_block_delta' && j.delta?.type === 'input_json_delta') return { calls: [{ index: j.index, args: j.delta.partial_json }] };
    const b = j.content_block;
    if (j.type === 'content_block_start' && b?.type === 'server_tool_use' && b.name === 'web_search') return { search: { index: j.index, id: String(b.id) } };
    if (j.type === 'content_block_start' && b?.type === 'web_search_tool_result') {
      const list = Array.isArray(b.content) ? b.content : [];
      return { searched: {
        id: String(b.tool_use_id),
        results: list.filter((r: any) => r?.type === 'web_search_result' && typeof r.url === 'string').map((r: any) => ({ url: r.url, title: String(r.title ?? r.url) })),
        ...(Array.isArray(b.content) ? {} : { error: String(b.content?.error_code ?? 'search failed') }),
      } };
    }
    if (j.type === 'content_block_delta' && j.delta?.type === 'citations_delta' && typeof j.delta.citation?.url === 'string') {
      return { cite: { url: j.delta.citation.url, title: String(j.delta.citation.title ?? j.delta.citation.url) } };
    }
    if (j.type === 'content_block_stop') return { blockEnd: true };
    return j.type === 'message_stop' ? { done: true } : {};
  }
  const d = j.choices?.[0]?.delta;
  const out: Delta = {};
  if (typeof d?.content === 'string' && d.content) out.text = d.content;
  if (Array.isArray(d?.tool_calls)) {
    out.calls = d.tool_calls.map((t: any, i: number) => ({
      index: typeof t.index === 'number' ? t.index : i, id: t.id || undefined, name: t.function?.name || undefined, args: t.function?.arguments || undefined,
    }));
  }
  return out;
}

/** Adds streamed call pieces to the calls of this round. */
export function addCallParts(calls: (ToolCall & { index: number })[], parts: CallPart[]) {
  for (const p of parts) {
    let c = calls.find((x) => x.index === p.index);
    if (!c && !p.id && !p.name) continue; // input of a block that is not ours (Anthropic's own web search)
    if (!c) calls.push(c = { index: p.index, id: '', name: '', args: '' });
    if (p.id) c.id = p.id;
    if (p.name) c.name += p.name;
    if (p.args) c.args += p.args;
  }
}

/** The native messages for one tool round: what the model said and called, then the results. */
export function toolTurn(id: ProviderId, text: string, calls: ToolCall[], results: ToolOut[]): unknown[] {
  const input = (c: ToolCall) => { try { return JSON.parse(c.args || '{}'); } catch { return {}; } };
  if (id === 'anthropic') {
    return [
      { role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), ...calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: input(c) }))] },
      { role: 'user', content: calls.map((c, i) => ({
        type: 'tool_result', tool_use_id: c.id,
        content: results[i].image
          ? [{ type: 'text', text: results[i].text }, { type: 'image', source: { type: 'base64', media_type: results[i].image!.mime, data: results[i].image!.data } }]
          : results[i].text,
      })) },
    ];
  }
  // OpenAI-style tool messages take text only: pictures follow in one user message.
  const pics = results.flatMap((r) => (r.image ? [{ type: 'image_url', image_url: { url: `data:${r.image.mime};base64,${r.image.data}` } }] : []));
  return [
    { role: 'assistant', content: text || null, tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })) },
    ...calls.map((c, i) => ({ role: 'tool', tool_call_id: c.id, content: results[i].text })),
    ...(pics.length ? [{ role: 'user', content: [{ type: 'text', text: 'Pictures from the tool results above.' }, ...pics] }] : []),
  ];
}

/** The readable message inside a provider's error reply (each shapes it a little differently). */
export function errorText(body: any): string {
  const b = Array.isArray(body) ? body[0] : body;
  const e = b?.error;
  return typeof e === 'string' ? e : String(e?.message ?? b?.message ?? 'The service returned an error.');
}
