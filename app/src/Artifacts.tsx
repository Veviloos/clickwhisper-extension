import { useEffect, useState } from 'react';
import { t } from './i18n';
import Markdown from './Markdown';
import type { Artifact } from './types';
import { Icon, I } from './ui';

const EXT: Record<Artifact['type'], string> = { html: 'html', markdown: 'md', svg: 'svg', code: 'txt', mermaid: 'mmd' };
const LANG_EXT: Record<string, string> = { python: 'py', javascript: 'js', typescript: 'ts', tsx: 'tsx', jsx: 'jsx', bash: 'sh', shell: 'sh', json: 'json', css: 'css', html: 'html', swift: 'swift', go: 'go', rust: 'rs', java: 'java', ruby: 'rb', sql: 'sql', yaml: 'yml' };

/** An artifact beside the chat: pages, pictures and diagrams run in a sandboxed frame; documents and code are shown as text. */
export function ArtifactPanel({ a, onClose }: { a: Artifact; dark: boolean; onClose(): void }) {
  const runs = a.type === 'html' || a.type === 'svg' || a.type === 'mermaid';
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [src, setSrc] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setTab('preview');
    setSrc(null);
    if (runs) window.api.invoke('artifacts:show', a.type, a.content).then(setSrc);
  }, [a, runs]);
  const name = (a.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || a.id) + '.' + (a.type === 'code' ? LANG_EXT[a.language?.toLowerCase() ?? ''] ?? 'txt' : EXT[a.type]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([a.content], { type: 'text/plain' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const showCode = !runs || tab === 'code';
  return (
    <aside className="artifact-panel" aria-label={a.title}>
      <header>
        <b title={a.title}>{a.title}</b>
        {runs && (
          <span className="seg">
            <button className={tab === 'preview' ? 'on' : ''} onClick={() => setTab('preview')}>{t('Preview')}</button>
            <button className={tab === 'code' ? 'on' : ''} onClick={() => setTab('code')}>{t('Code')}</button>
          </span>
        )}
        <span className="grow" />
        <button className="icon-btn" title={t('Copy')} aria-label={t('Copy')}
          onClick={() => navigator.clipboard.writeText(a.content).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}>
          <Icon d={copied ? I.check : I.copy} size={16} />
        </button>
        <button className="icon-btn" title={t('Download')} aria-label={t('Download')} onClick={download}><Icon d={I.download} size={16} /></button>
        <button className="icon-btn" title={t('Close')} aria-label={t('Close')} onClick={onClose}><Icon d={I.x} size={16} /></button>
      </header>
      <div className="artifact-body">
        {showCode
          ? a.type === 'markdown' && !runs ? <div className="artifact-doc"><Markdown text={a.content} /></div> : <pre className="artifact-code">{a.content}</pre>
          : src && <iframe title={a.title} src={src} sandbox="allow-scripts allow-forms allow-modals allow-popups" />}
      </div>
    </aside>
  );
}
