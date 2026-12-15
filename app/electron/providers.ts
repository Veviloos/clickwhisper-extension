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

export function chatRequest(c: Conn, model: string, system: string, turns: Turn[]) {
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
    body = { model, max_tokens: 8192, stream: true, ...(system ? { system } : {}), messages };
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
    body = { model, stream: true, messages };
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

export function deltaOf(id: ProviderId, data: string): { text?: string; error?: string; done?: boolean } {
  if (data === '[DONE]') return { done: true };
  let j: any;
  try { j = JSON.parse(data); } catch { return {}; }
  if (j?.error) return { error: errorText(j) };
  if (id === 'anthropic') {
    if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta') return { text: j.delta.text };
    return j.type === 'message_stop' ? { done: true } : {};
  }
  const text = j.choices?.[0]?.delta?.content;
  return typeof text === 'string' && text ? { text } : {};
}

/** The readable message inside a provider's error reply (each shapes it a little differently). */
export function errorText(body: any): string {
  const b = Array.isArray(body) ? body[0] : body;
  const e = b?.error;
  return typeof e === 'string' ? e : String(e?.message ?? b?.message ?? 'The service returned an error.');
}
