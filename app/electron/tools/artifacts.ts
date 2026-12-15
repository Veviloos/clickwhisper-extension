import { ipcMain, protocol } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ok, fail, type ToolDef } from './types';

/** Artifacts: pages, documents, pictures and code the model makes, opened in a panel beside the chat. */
const TYPES = ['html', 'markdown', 'svg', 'code', 'mermaid'] as const;
const MAX = 400_000;

export const artifactTools: ToolDef[] = [{
  name: 'artifact',
  description: 'Show the person a standalone piece of work in a panel beside the chat: a web page or small app (html, one self-contained file, '
    + 'no external scripts), a document (markdown), a picture (svg), a diagram (mermaid) or a code file (code). '
    + 'To change one you made, send the same id with the whole new content.',
  schema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Short id, e.g. "budget-page". Same id = new version.' },
      title: { type: 'string' },
      type: { type: 'string', enum: [...TYPES] },
      language: { type: 'string', description: 'code: the language, e.g. "python".' },
      content: { type: 'string' },
    },
    required: ['id', 'title', 'type', 'content'],
  },
  title: (a) => ({ t: 'Artifact', name: String(a?.title ?? '') }),
  note: 'Use the artifact tool for substantial things the person will keep, edit or reuse (a page, a document over ~20 lines, a diagram, '
    + 'a code file). Short answers and small snippets stay in the chat. After making one, say in one sentence what it is.',
  quiet: true,
  run: async (a, ctx) => {
    const type = TYPES.find((t) => t === a?.type);
    const content = typeof a?.content === 'string' ? a.content : '';
    const id = String(a?.id ?? '').replace(/[^\w-]/g, '').slice(0, 60);
    if (!type || !content || !id) return fail('An artifact needs id, title, type (html, markdown, svg, code or mermaid) and content.');
    if (content.length > MAX) return fail('That artifact is too large (over 400 KB).');
    ctx.send({ artifact: { id, title: String(a.title ?? id).slice(0, 120), type, language: String(a.language ?? '').slice(0, 30), content } });
    return ok(`Shown to the person as "${id}".`);
  },
}];

/* Pages, pictures and diagrams run in a sandboxed frame from their own artifact:// address, with their own rules:
   inline scripts and two script CDNs allowed, no requests to other servers (so a page cannot send chat data away). */
protocol.registerSchemesAsPrivileged([{ scheme: 'artifact', privileges: { standard: true, secure: true } }]);
const pages = new Map<string, string>();
const CSP = "default-src 'none'; script-src 'unsafe-inline' artifact: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; "
  + "style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; img-src data: blob: https:; font-src data: https:; media-src data: blob:";
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** The html of a page to show: html as is, svg centred, mermaid drawn by the bundled mermaid. */
export function pageFor(type: string, content: string) {
  if (type === 'html') return content;
  const body = type === 'svg' ? content : `<pre class="mermaid">${esc(content)}</pre>`
    + '<script src="artifact://lib/mermaid.min.js"></script><script>mermaid.initialize({ startOnLoad: true, theme: "neutral" })</script>';
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;height:auto}</style>${body}`;
}

export function registerArtifactProtocol() {
  protocol.handle('artifact', (req) => {
    const u = new URL(req.url);
    if (u.host === 'lib' && u.pathname === '/mermaid.min.js') {
      try {
        return new Response(fs.readFileSync(path.join(__dirname, '..', 'vendor', 'mermaid.min.js')), { headers: { 'content-type': 'text/javascript' } });
      } catch { return new Response('', { status: 404 }); }
    }
    const html = pages.get(u.pathname.slice(1));
    return html === undefined
      ? new Response('Not found', { status: 404 })
      : new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP } });
  });
}

/** The window asks for an address to show an artifact at; kept for the session, at most 50 at a time. */
ipcMain.handle('artifacts:show', (_e, type: unknown, content: unknown) => {
  if (typeof type !== 'string' || typeof content !== 'string' || content.length > MAX) return null;
  const key = randomUUID();
  pages.set(key, pageFor(type, content));
  if (pages.size > 50) pages.delete(pages.keys().next().value!);
  return `artifact://page/${key}`;
});
