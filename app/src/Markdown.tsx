import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Cite } from './types';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

function CodeBlock({ children, node }: { children?: ReactNode; node?: any }) {
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const lang = String(node?.children?.[0]?.properties?.className?.[0] ?? '').replace('language-', '');
  const copy = () => navigator.clipboard.writeText(pre.current?.innerText ?? '').then(() => {
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  });
  return (
    <div className="code">
      <div className="code-bar"><span>{lang || 'code'}</span><button onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></div>
      <pre ref={pre}>{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  table: ({ children }) => <div className="table-wrap"><table>{children}</table></div>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
};

/** A source chip after cited text: the site's name; it opens the first source, and lists all on hover. */
function CiteChip({ cite, label }: { cite?: Cite; label: ReactNode }) {
  if (!cite?.sources.length) return null;
  return (
    <a className="cite" href={cite.sources[0].url} target="_blank" rel="noreferrer" title={cite.sources.map((s) => s.title).join('\n')}>{label}</a>
  );
}

/** Markdown with tables and task lists; raw HTML in replies is shown as text, never run. */
export default function Markdown({ text, cites }: { text: string; cites?: Cite[] }) {
  const comps = useMemo<Components>(() => ({
    ...components,
    a: ({ href, children }) => href?.startsWith('#cite-')
      ? <CiteChip cite={cites?.[Number(href.slice(6))]} label={children} />
      : <a href={href} target="_blank" rel="noreferrer">{children}</a>,
  }), [cites]);
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={comps}>{text}</ReactMarkdown></div>;
}
