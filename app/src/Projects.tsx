import { useRef, useState, type ReactNode } from 'react';
import { readAll } from './files';
import type { Chat, Project } from './types';
import { ago, AttachmentChip, Icon, I } from './ui';
import { count, t } from './i18n';

/** The system prompt a project's chats are sent with. */
export const systemFor = (p?: Project) =>
  !p ? '' : [p.instructions.trim(), ...p.files.map((f) => `<file name="${f.name}">\n${f.text}\n</file>`)].filter(Boolean).join('\n\n');

export function ProjectsList({ projects, chats, onOpen, onNew }: { projects: Project[]; chats: Chat[]; onOpen(id: string): void; onNew(): void }) {
  return (
    <div className="scroll">
      <div className="history">
        <div className="history-head">
          <h1>{t('Projects')}</h1>
          <button className="btn primary" onClick={onNew}><Icon d={I.plus} size={14} />{t('New project')}</button>
        </div>
        <p className="muted">{t('A project keeps related chats together. Its instructions and files are given to every chat in it.')}</p>
        {!projects.length && <div className="empty-card">{t('No projects yet. Create one to give chats shared instructions and files.')}</div>}
        <div className="cards">
          {[...projects].sort((a, b) => b.updatedAt - a.updatedAt).map((p) => {
            const n = chats.filter((c) => c.projectId === p.id).length;
            return (
              <button key={p.id} className="card" onClick={() => onOpen(p.id)}>
                <span className="card-title"><Icon d={I.folder} />{p.name}</span>
                <span className="card-body">{p.instructions.trim() || t('No instructions yet')}</span>
                <span className="card-foot">{count(n, '1 chat', '{n} chats')} · {count(p.files.length, '1 file', '{n} files')} · {t('updated {name}', { name: ago(p.updatedAt) })}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ProjectPage({ project, chats, composer, onChange, onDelete, onOpenChat }: {
  project: Project; chats: Chat[]; composer: ReactNode;
  onChange(patch: Partial<Project>): void; onDelete(): void; onOpenChat(id: string): void;
}) {
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const add = async (files: FileList) => {
    const { ok, problem } = await readAll(files, false);
    if (ok.length) onChange({ files: [...project.files, ...ok.map((a) => ({ name: a.name, text: a.data }))] });
    setProblem(problem);
  };
  const list = chats.filter((c) => c.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="scroll">
      <div className="history project">
        <div className="history-head">
          <input className="project-name" value={project.name} aria-label={t('Project name')} onChange={(e) => onChange({ name: e.target.value })}
            onBlur={() => !project.name.trim() && onChange({ name: t('Untitled project') })} />
          <button className="icon-btn" title={t('Delete project')} aria-label={t('Delete project')} onClick={onDelete}><Icon d={I.trash} /></button>
        </div>
        {composer}
        <div className="project-grid">
          <section>
            <h3>{t('Chats in this project')}</h3>
            {!list.length && <p className="muted">{t('Start a chat above. It will use this project’s instructions and files.')}</p>}
            {list.map((c) => (
              <div key={c.id} className="history-row" role="button" tabIndex={0} onClick={() => onOpenChat(c.id)} onKeyDown={(e) => e.key === 'Enter' && onOpenChat(c.id)}>
                <div><div className="h-title">{c.title}</div><div className="h-sub">{t('Last message {name}', { name: ago(c.updatedAt) })}</div></div>
              </div>
            ))}
          </section>
          <aside className="project-side">
            <h3>{t('Instructions')}</h3>
            <textarea className="instructions" placeholder={t('How should replies in this project be written? e.g. “Answer in British English, keep it short.”')}
              value={project.instructions} onChange={(e) => onChange({ instructions: e.target.value })} />
            <h3>{t('Files')}</h3>
            <div className="file-drop" onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); e.stopPropagation(); add(e.dataTransfer.files); }}>
              {project.files.map((f, i) => (
                <AttachmentChip key={i} a={{ name: f.name }} onRemove={() => onChange({ files: project.files.filter((_, j) => j !== i) })} />
              ))}
              <button className="btn" onClick={() => input.current?.click()}><Icon d={I.plus} size={14} />{t('Add text files')}</button>
              <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }} />
              <span className="muted small">{t('or drop them here')}</span>
            </div>
            {problem && <p className="problem">{problem}</p>}
          </aside>
        </div>
      </div>
    </div>
  );
}
