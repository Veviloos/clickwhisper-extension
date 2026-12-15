/*
 * Clickwhisper for Android: laid out like the Claude app for Android, in Clickwhisper's colours.
 * Tabs at the bottom (Chats, Projects, Code, Artifacts), a drawer with pinned and recent chats, a pill-shaped composer,
 * the model as a sheet from the bottom. The chat itself, projects, settings and artifacts are the Mac app's own parts.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { App as Cap } from '@capacitor/app';
import { ChatMenu, defaultEffort, EFFORTS, effortName, FAMILIES, History, Thread, greeting, useEscape, type MobileModel } from '../App';
import { modelKey } from '../Settings';
import { newest } from '../tools';
import { ArtifactPanel } from '../Artifacts';
import { readAll } from '../files';
import { t } from '../i18n';
import type { Artifact, Attachment, Chat, Model, Project } from '../types';
import { ago, AttachmentChip, I, Icon, Mark } from '../ui';
import { online } from '../../electron/sync-core';
import wordmarkDark from '../brand/wordmark-dark.svg';
import wordmarkLight from '../brand/wordmark-light.svg';
import './mobile.css';

type Tab = 'chats' | 'projects' | 'code' | 'artifacts';
const TABS: [Tab, string, string][] = [['chats', 'Chats', I.chats], ['projects', 'Projects', I.stack], ['code', 'Code', I.code], ['artifacts', 'Artifacts', I.cards]];

export function MobileShell({ m }: { m: MobileModel }) {
  const [tab, setTab] = useState<Tab>('chats');
  const [drawer, setDrawer] = useState(false);
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<null | 'more' | 'devices' | 'chatArtifacts' | 'model'>(null);
  const chatOpen = m.view === 'chat' && !!m.current;
  const projectOpen = m.view === 'project' && !!m.project;

  const openChat = (id: string) => {
    const c = m.chats.find((x) => x.id === id);
    m.openChat(id);
    setTab(c?.folder ? 'code' : tab === 'projects' && c?.projectId ? 'projects' : 'chats');
    setDrawer(false); setSearching(false);
  };
  const home = () => { m.newChat(); setTab('chats'); setDrawer(false); setSearching(false); };
  /** Back from a chat: to its project when it was opened there, else to the tab's start. */
  const back = () => {
    if (chatOpen && tab === 'projects' && m.current?.projectId) m.openProject(m.current.projectId);
    else if (projectOpen) m.setView('projects');
    else m.newChat();
  };
  const goTab = (x: Tab) => {
    setTab(x); setSearching(false);
    if (x === 'chats') m.newChat(); else if (x === 'projects') m.setView('projects'); else m.setView('library');
  };

  // Android's back button (and gesture): closes what is on top, then goes back, then leaves the app.
  const state = useRef({ drawer, searching, chatOpen, projectOpen, tab, panel: !!m.panel, settings: m.settingsOpen });
  state.current = { drawer, searching, chatOpen, projectOpen, tab, panel: !!m.panel, settings: m.settingsOpen };
  const backRef = useRef(back); backRef.current = back;
  const goTabRef = useRef(goTab); goTabRef.current = goTab;
  useEffect(() => {
    const h = Cap.addListener('backButton', () => {
      const s = state.current;
      if (document.querySelector('.menu, .m-sheet')) dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      else if (s.settings) m.closeSettings();
      else if (s.panel) m.setPanel(null);
      else if (s.drawer) setDrawer(false);
      else if (s.searching) setSearching(false);
      else if (s.chatOpen || s.projectOpen) backRef.current();
      else if (s.tab !== 'chats') goTabRef.current('chats');
      else Cap.exitApp();
    });
    return () => { h.then((x) => x.remove()); };
  }, []);

  const iconBtn = (d: string, label: string, onClick: () => void, on = false) => (
    <button className={'m-round' + (on ? ' on' : '')} onClick={onClick} aria-label={label} title={label}><Icon d={d} size={22} /></button>
  );
  const menuBtn = iconBtn(I.menu, t('Menu'), () => setDrawer(true));
  // Like the Claude app: the model is a small button inside the message box ("Opus 5.5 Medium").
  const cur = m.picker.models.find((x) => modelKey(x) === m.picker.value);
  const anth = m.picker.value.startsWith('anthropic:');
  const researchChip = { on: m.research, off: () => m.setResearch(false) };
  // A Code session from the phone runs on this Mac: its name in the box, and a line while it has not started.
  const mac = m.sync.devices.find((d) => d.id === m.device);
  const waitNote = m.waiting ? <p className="m-note">{t('Waiting for {name}… Clickwhisper has to be open on it.', { name: mac?.name ?? t('Mac') })}</p> : null;
  const model = { label: `${(cur?.name ?? m.picker.value.slice(m.picker.value.indexOf(':') + 1)).replace(/^Claude /, '')}${anth ? ' ' + effortName(m.picker.effort ?? defaultEffort(m.picker.value)) : ''}`, onOpen: () => setSheet('model') };

  let screen;
  if (searching) {
    screen = (
      <>
        <header className="m-top">{iconBtn(I.back, t('Back'), () => setSearching(false))}<span className="m-title">{t('Search')}</span><span /></header>
        <div className="m-sheet-body"><History chats={m.chats} names={m.names} models={m.models} onOpen={openChat} onNew={home} onDelete={m.deleteChat} /></div>
      </>
    );
  } else if (chatOpen) {
    const c = m.current!;
    const viewOnly = !!c.folder && !m.sync.devices.some((d) => d.platform === 'mac'); // Code sessions run on the Mac: without one they can only be read
    screen = (
      <>
        <header className="m-top">
          {iconBtn(I.back, t('Back'), back)}
          <div className="m-chat-title">
            <span className="m-crumb">{c.projectId && <><Icon d={I.stack} size={18} /><span className="m-sep">/</span></>}<b>{c.incognito ? t('Incognito chat') : c.title}</b></span>
          </div>
          <span className="m-top-right">
            {iconBtn(I.laptop, t('Devices'), () => setSheet('devices'))}
            {iconBtn(I.file, t('Artifacts in this chat'), () => setSheet('chatArtifacts'))}
            {iconBtn(I.pencil, t('New chat'), home)}
          </span>
          <ChatMenu chat={c} onPin={() => m.pinChat(c.id)} onDelete={() => { m.deleteChat(c.id); }}
            onRename={() => { const n = prompt(t('Rename'), c.title); if (n?.trim()) m.renameChat(c.id, n.trim()); }} />
        </header>
        <div className="m-sheet-body m-thread">
          <Thread chat={c} hint={false} onOpen={m.setPanel} onRetry={m.retry}
            composer={viewOnly ? <p className="m-note">{t('Coding sessions run on your Mac. Starting and continuing them from the phone is coming next.')}</p>
              : <>{waitNote}<MobileComposer key={c.id} onSend={(x, a) => m.send(x, a)} onStop={m.stop} streaming={m.streaming} placeholder={t('Reply…')} onMore={() => setSheet('more')} model={model} research={researchChip} device={c.folder ? { name: mac?.name ?? t('Mac') } : undefined} /></>} />
        </div>
      </>
    );
  } else if (projectOpen) {
    screen = <ProjectScreen m={m} p={m.project!} onBack={back} onOpenChat={openChat}
      composer={<MobileComposer key={'p' + m.project!.id} onSend={(x, a) => m.send(x, a, m.project!.id)} onStop={m.stop} streaming={m.streaming}
        placeholder={t('Ask Clickwhisper')} onMore={() => setSheet('more')} model={model} research={researchChip} />} />;
  } else if (tab === 'projects') {
    const sorted = [...m.projects].sort((a, b) => b.updatedAt - a.updatedAt);
    const pinned = sorted.filter((p) => p.pinned);
    screen = (
      <>
        <header className="m-top">{menuBtn}<span />{iconBtn(I.search, t('Search'), () => setSearching(true))}</header>
        <h1 className="m-h1">{t('Projects')}</h1>
        <div className="m-sheet-body m-list">
          <div className="m-section">{t('Pinned')}</div>
          {pinned.length ? pinned.map((p) => <ProjectRow key={p.id} p={p} onOpen={() => m.openProject(p.id)} onPin={() => m.pinProject(p.id)} />)
            : <div className="m-empty-box">{t('Pin projects you use often. They show up here.')}</div>}
          <div className="m-section">{t('All')}</div>
          {sorted.map((p) => <ProjectRow key={p.id} p={p} onOpen={() => m.openProject(p.id)} onPin={() => m.pinProject(p.id)} />)}
          {!sorted.length && <p className="m-note">{t('No projects yet. Create one to give chats shared instructions and files.')}</p>}
        </div>
        <button className="m-fab" onClick={m.newProject}><Icon d={I.plus} size={20} />{t('New project')}</button>
      </>
    );
  } else if (tab === 'code') {
    const sessions = m.chats.filter((c) => c.folder).sort((a, b) => b.updatedAt - a.updatedAt);
    screen = (
      <>
        <header className="m-top">{menuBtn}<span /><span /></header>
        <h1 className="m-h1">{t('Code')}</h1>
        <div className="m-sheet-body m-list">
          <div className="m-section">{t('Devices')}</div>
          {m.syncOn ? <div className="m-group"><DeviceRows sync={m.sync} /></div>
            : <button className="m-row" onClick={() => m.openSettings('sync')}><Icon d={I.plus} size={22} /><span className="m-row-main"><b>{t('Add device')}</b></span></button>}
          {sessions.length ? (
            <>
              <div className="m-section">{t('Sessions')}</div>
              {sessions.map((c) => (
                <button key={c.id} className="m-row" onClick={() => openChat(c.id)}>
                  <Icon d={I.folder} size={20} /><span className="m-row-main"><b>{c.title}</b><small>{c.folder!.split('/').filter(Boolean).pop()}</small></span><span className="m-when">{ago(c.updatedAt)}</span>
                </button>
              ))}
            </>
          ) : (
            <div className="m-empty">
              <Mark size={64} />
              <b>{t('Start your first session')}</b>
              <span>{t('Ask Clickwhisper to build a feature, fix a bug or explain your code.')}</span>
            </div>
          )}
        </div>
        <div className="m-bottom"><button className="m-composer fake" onClick={() => alert(t('Coding sessions run on your Mac. Starting and continuing them from the phone is coming next.'))}>
          <span className="m-plus"><Icon d={I.plus} size={20} /></span><span className="m-ph">{t('Start a coding session')}</span></button></div>
      </>
    );
  } else if (tab === 'artifacts') {
    screen = (
      <>
        <header className="m-top">{menuBtn}<span />{iconBtn(I.search, t('Search'), () => setSearching(true))}</header>
        <h1 className="m-h1">{t('Artifacts')}</h1>
        <div className="m-sheet-body m-list">
          {m.artifacts.map((x, i) => <ArtifactCard key={x.chat.id + x.a.id + i} a={x.a} at={x.at} onOpen={() => m.setPanel(x.a)} />)}
          {!m.artifacts.length && <div className="m-empty"><Mark size={64} /><b>{t('No artifacts yet')}</b><span>{t('Artifacts you make in chats show up here.')}</span></div>}
        </div>
        <div className="m-bottom">
          <MobileComposer onSend={(x, a) => { setTab('chats'); m.send(x, a, undefined, 'The person started this chat from Artifacts: make what they ask for with the artifact tool.'); }}
            onStop={m.stop} streaming={m.streaming} placeholder={t('New artifact')} model={model} research={researchChip} />
        </div>
      </>
    );
  } else {
    screen = (
      <>
        <header className="m-top">
          {menuBtn}
          <span />
          <span className="m-top-right">
            {iconBtn(I.search, t('Search'), () => setSearching(true))}
            {iconBtn(I.ghost, t('Incognito chat'), () => m.setIncognito(!m.incognito), m.incognito)}
          </span>
        </header>
        <div className="m-sheet-body m-home">
          <div className="m-greet">
            {m.incognito ? <><Icon d={I.ghost} size={44} /><h1>{t('Incognito chat')}</h1><p>{t('This chat isn’t saved, synced or added to memory.')}</p></>
              : <><Mark size={44} /><h1>{t(greeting())}, {m.name}</h1></>}
            {!m.anyProvider && <p className="m-note">{t('Sample replies are on. Add a provider in')} <button className="link" onClick={() => m.openSettings('providers')}>{t('Settings')}</button> {t('for real answers.')}</p>}
          </div>
          <div className="m-bottom">
            <MobileComposer onSend={(x, a) => m.send(x, a)} onStop={m.stop} streaming={m.streaming} placeholder={t('Ask Clickwhisper')}
              projects={m.projects} projectId={m.draftProject} onProject={m.setDraftProject} onMore={() => setSheet('more')} model={model} research={researchChip} />
          </div>
        </div>
      </>
    );
  }

  const showTabs = !chatOpen && !projectOpen && !searching;
  return (
    <div className={'m-app' + (showTabs ? ' with-tabs' : '')}>
      {screen}
      {showTabs && (
        <nav className="m-tabs">
          {TABS.map(([x, label, d]) => (
            <button key={x} className={tab === x ? 'on' : ''} onClick={() => goTab(x)} aria-label={t(label)} aria-current={tab === x}><Icon d={d} size={24} /></button>
          ))}
        </nav>
      )}
      {drawer && <Drawer m={m} onOpen={openChat} onNew={home} onClose={() => setDrawer(false)} onSettings={() => { setDrawer(false); m.openSettings(); }} />}
      {sheet === 'more' && <MoreSheet m={m} onClose={() => setSheet(null)} onDevices={() => setSheet('devices')} />}
      {sheet === 'model' && <ModelSheet m={m} onClose={() => setSheet(null)} />}
      {sheet === 'devices' && <DevicesSheet m={m} onClose={() => setSheet(null)} />}
      {sheet === 'chatArtifacts' && m.current && (
        <Sheet title={t('Artifacts in this chat')} onClose={() => setSheet(null)}>
          {(() => {
            const list = m.current!.messages.flatMap((x) => (x.tools ?? []).filter((r) => r.artifact).map((r) => r.artifact!));
            return list.length ? list.map((a, i) => (
              <button key={i} className="m-srow" onClick={() => { setSheet(null); m.setPanel(a); }}><span className="m-sicon"><Icon d={I.file} size={20} /></span><span className="m-row-main"><b>{a.title}</b></span></button>
            )) : <p className="m-note">{t('No artifacts in this chat yet.')}</p>;
          })()}
        </Sheet>
      )}
      {m.panel && <div className="m-panel"><ArtifactPanel a={m.panel} dark={m.dark} onClose={() => m.setPanel(null)} /></div>}
    </div>
  );
}

function ProjectRow({ p, onOpen, onPin }: { p: { name: string; updatedAt: number; pinned?: boolean }; onOpen(): void; onPin(): void }) {
  return (
    <div className="m-row" role="button" tabIndex={0} onClick={onOpen} onContextMenu={(e) => { e.preventDefault(); onPin(); }}>
      <Icon d={I.stack} size={22} /><span className="m-row-main"><b>{p.name}</b></span>
      <span className="m-when">{ago(p.updatedAt)}</span>
      <button className={'m-pin' + (p.pinned ? ' on' : '')} aria-label={t(p.pinned ? 'Unpin' : 'Pin')} onClick={(e) => { e.stopPropagation(); onPin(); }}><Icon d={I.pin} size={16} /></button>
    </div>
  );
}

/** An artifact as a card with a small live preview (pages, pictures, diagrams) or its first lines. */
function ArtifactCard({ a, at, onOpen }: { a: Artifact; at: number; onOpen(): void }) {
  const runs = a.type === 'html' || a.type === 'svg' || a.type === 'mermaid';
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { if (runs) window.api.invoke('artifacts:show', a.type, a.content).then(setSrc); }, [a, runs]);
  return (
    <button className="m-card" onClick={onOpen}>
      <span className="m-card-preview">
        {runs ? src && <iframe title={a.title} src={src} sandbox="allow-scripts" tabIndex={-1} loading="lazy" /> : <pre>{a.content.slice(0, 600)}</pre>}
      </span>
      <span className="m-card-foot"><b>{a.title}</b><small>{ago(at)}</small></span>
    </button>
  );
}

function Drawer({ m, onOpen, onNew, onClose, onSettings }: { m: MobileModel; onOpen(id: string): void; onNew(): void; onClose(): void; onSettings(): void }) {
  const [q, setQ] = useState('');
  const [more, setMore] = useState({ pinned: false, recent: false });
  useEscape(true, onClose);
  const needle = q.trim().toLowerCase();
  const list = [...m.chats].filter((c) => !c.incognito && (!needle || c.title.toLowerCase().includes(needle))).sort((a, b) => b.updatedAt - a.updatedAt);
  const pinned = list.filter((c) => c.pinned), recent = list.filter((c) => !c.pinned);
  // A long press on a chat, like the Claude app: a sheet to pin/unpin or delete it.
  const [held, setHeld] = useState<Chat | null>(null);
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; fired?: boolean }>({});
  const hold = (c: Chat) => ({
    onPointerDown: () => { press.current.fired = false; clearTimeout(press.current.timer); press.current.timer = setTimeout(() => { press.current.fired = true; setHeld(c); }, 500); },
    onPointerUp: () => clearTimeout(press.current.timer),
    onPointerLeave: () => clearTimeout(press.current.timer),
    onPointerCancel: () => clearTimeout(press.current.timer),
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); press.current.fired = true; setHeld(c); },
  });
  const row = (c: Chat) => (
    <button key={c.id} className={'m-drow' + (c.id === m.current?.id ? ' on' : '')} {...hold(c)}
      onClick={() => { if (press.current.fired) { press.current.fired = false; return; } onOpen(c.id); }}>
      <span>{c.title}</span>
      {c.folder ? <Icon d={I.code} size={18} /> : c.projectId ? <Icon d={I.stack} size={18} /> : null}
    </button>
  );
  const section = (key: 'pinned' | 'recent', label: string, items: Chat[]) => items.length > 0 && (
    <>
      <div className="m-section">{t(label)}</div>
      {(more[key] ? items : items.slice(0, key === 'pinned' ? 5 : 12)).map(row)}
      {items.length > (key === 'pinned' ? 5 : 12) && <button className="m-more" onClick={() => setMore((x) => ({ ...x, [key]: !x[key] }))}>{t(more[key] ? 'Show less' : 'Show more')}</button>}
    </>
  );
  return (
    <>
      <div className="m-drawer-back" onClick={onClose} />
      <aside className="m-drawer">
        <div className="m-brand"><img className="wm-dark" src={wordmarkDark} alt="Clickwhisper" /><img className="wm-light" src={wordmarkLight} alt="Clickwhisper" /></div>
        <div className="m-drawer-list">
          {section('pinned', 'Pinned', pinned)}
          {section('recent', 'Recents', recent)}
          {!list.length && <p className="m-note">{t(needle ? 'No matching chats' : 'Your chats will show up here')}</p>}
        </div>
        <div className="m-drawer-foot">
          <button className="m-round" onClick={onSettings} aria-label={t('Settings')}><Icon d={I.gear} size={22} /></button>
          <input className="m-search" placeholder={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search chats')} />
          <button className="m-round accent" onClick={onNew} aria-label={t('New chat')}><Icon d={I.pencil} size={22} /></button>
        </div>
      </aside>
      {held && (
        <Sheet title={held.title} onClose={() => setHeld(null)}>
          <div className="m-group">
            <button className="m-srow" onClick={() => { m.pinChat(held.id); setHeld(null); }}><span className="m-sicon"><Icon d={I.pin} size={22} /></span><span className="m-row-main"><b>{t(held.pinned ? 'Unpin' : 'Pin')}</b></span></button>
            <button className="m-srow danger" onClick={() => { const id = held.id; setHeld(null); m.deleteChat(id); }}><span className="m-sicon"><Icon d={I.trash} size={22} /></span><span className="m-row-main"><b>{t('Delete')}</b></span></button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/** The pill-shaped message box: "+" (camera, photos, files, project), the text, send or stop. */
function MobileComposer({ onSend, onStop, streaming, placeholder, projects, projectId, onProject, onMore, model, research, device }: {
  onSend(text: string, a: Attachment[]): void; onStop(): void; streaming: boolean; placeholder: string;
  projects?: { id: string; name: string }[]; projectId?: string; onProject?(id?: string): void; onMore?(): void;
  model?: { label: string; onOpen(): void }; research?: { on: boolean; off(): void }; device?: { name: string };
}) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState('');
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState('');
  const [menu, setMenu] = useState<null | 'plus' | 'project'>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const camera = useRef<HTMLInputElement>(null), photos = useRef<HTMLInputElement>(null), files = useRef<HTMLInputElement>(null);
  useEscape(!!menu, () => setMenu(null));
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 160) + 'px'; }
  }, [text]);
  const add = async (f: FileList) => { const r = await readAll(f); setAtts((a) => [...a, ...r.ok]); setProblem(r.problem); };
  const ready = (!!text.trim() || atts.length > 0) && !streaming;
  const submit = () => { if (!ready) return; onSend(text.trim(), atts); setText(''); setAtts([]); setProblem(''); };
  const project = projects?.find((p) => p.id === projectId);
  const input = (r: React.RefObject<HTMLInputElement | null>, accept?: string, capture?: boolean) => (
    <input ref={r} type="file" hidden multiple={!capture} accept={accept} {...(capture ? { capture: 'environment' } : {})}
      onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }} />
  );
  return (
    <div className="m-compose-wrap">
      {problem && <div className="problem">{problem}</div>}
      {(atts.length > 0 || project || research?.on || device) && (
        <div className="m-atts">
          {device && <span className="m-chip"><Icon d={I.laptop} size={14} />{device.name}</span>}
          {research?.on && <span className="m-chip accent"><Icon d={I.research} size={14} />{t('Research')}<button onClick={research.off} aria-label={t('Turn off Research')}><Icon d={I.x} size={12} /></button></span>}
          {project && <span className="m-chip"><Icon d={I.stack} size={14} />{project.name}<button onClick={() => onProject?.(undefined)} aria-label={t('Remove')}><Icon d={I.x} size={12} /></button></span>}
          {atts.map((a, i) => <AttachmentChip key={i} a={a} onRemove={() => setAtts((x) => x.filter((_, j) => j !== i))} />)}
        </div>
      )}
      {/* Like the Claude app: a pill at rest; while writing, the text on top and "+", the model and send below. */}
      <div className={'m-composer' + (focused || text || atts.length ? ' open' : '')}>
        <textarea ref={ref} rows={1} value={text} placeholder={placeholder} aria-label={t('Message')} onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        <button className="m-plus" onMouseDown={(e) => e.preventDefault()} onClick={() => setMenu(menu ? null : 'plus')} aria-label={t('Add files, photos and more')} aria-expanded={!!menu}><Icon d={I.plus} size={20} /></button>
        {model && <button className="m-model-chip" onMouseDown={(e) => e.preventDefault()} onClick={model.onOpen}>{model.label}</button>}
        {streaming
          ? <button className="m-send" onClick={onStop} aria-label={t('Stop')}><Icon d={I.stop} size={18} /></button>
          : <button className="m-send" disabled={!ready} onClick={submit} aria-label={t('Send')}><Icon d={I.arrowUp} size={20} /></button>}
      </div>
      {input(camera, 'image/*', true)}{input(photos, 'image/*')}{input(files)}
      {menu && (
        <>
          <div className="backdrop" onClick={() => setMenu(null)} />
          <div className="menu m-pop">
            {menu === 'plus' ? (
              <>
                <button className="menu-item" onClick={() => { setMenu(null); camera.current?.click(); }}><span className="mi"><Icon d={I.camera} size={20} />{t('Camera')}</span></button>
                <button className="menu-item" onClick={() => { setMenu(null); photos.current?.click(); }}><span className="mi"><Icon d={I.image} size={20} />{t('Photos')}</span></button>
                <button className="menu-item" onClick={() => { setMenu(null); files.current?.click(); }}><span className="mi"><Icon d={I.file} size={20} />{t('Files')}</span></button>
                {onProject && (
                  <button className="menu-item" onClick={() => setMenu('project')}>
                    <span className="mi"><Icon d={I.stack} size={20} /><span><b>{t('Project')}</b>{project && <small>{project.name}</small>}</span></span><Icon d={I.right} size={16} />
                  </button>
                )}
                {onMore && <><div className="menu-sep" /><button className="menu-item" onClick={() => { setMenu(null); onMore(); }}><span className="mi"><Icon d={I.dots} size={20} />{t('More')}</span></button></>}
              </>
            ) : (
              <>
                {(projects ?? []).map((p) => (
                  <button key={p.id} className="menu-item" onClick={() => { setMenu(null); onProject?.(p.id); }}>
                    <span className="mi"><Icon d={I.stack} size={20} />{p.name}</span>{p.id === projectId && <span className="tick"><Icon d={I.check} /></span>}
                  </button>
                ))}
                {!projects?.length && <div className="menu-empty">{t('No projects yet')}</div>}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** A sheet from the bottom, like the Claude app's: a handle, ✕ and a title. */
function Sheet({ title, onClose, children }: { title: string; onClose(): void; children: React.ReactNode }) {
  useEscape(true, onClose);
  return (
    <>
      <div className="m-sheet-back" onClick={onClose} />
      <div className="m-sheet" role="dialog" aria-label={title}>
        <span className="m-handle" />
        <header><button className="m-x" onClick={onClose} aria-label={t('Close')}><Icon d={I.x} size={24} /></button><b>{title}</b><span /></header>
        <div className="m-sheet-scroll">{children}</div>
      </div>
    </>
  );
}

const Toggle = ({ on, onChange, label, disabled }: { on: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) => (
  <button className={'m-toggle' + (on ? ' on' : '')} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}><span /></button>
);

/** "More" under "+": the permission mode, the devices, web search and memory. */
function MoreSheet({ m, onClose, onDevices }: { m: MobileModel; onClose(): void; onDevices(): void }) {
  const [modes, setModes] = useState(false);
  const [memory, setMemory] = useState<boolean | null>(null);
  useEffect(() => { window.api.invoke('memory:get').then((x) => setMemory(!!x?.on), () => setMemory(null)); }, []);
  const modeName = m.chatMode === 'ask' ? t('Manual') : t('Auto');
  return (
    <Sheet title={t('More')} onClose={onClose}>
      {modes ? (
        <div className="m-group">
          {([['auto', 'Auto', 'Works on its own and stops to ask when something looks unsafe'], ['ask', 'Manual', 'Asks before using new tools or opening new websites']] as const).map(([x, name, desc]) => (
            <button key={x} className="m-srow" onClick={() => { m.setChatMode(x); setModes(false); }}>
              <span className="m-row-main"><b>{t(name)}</b><small>{t(desc)}</small></span>{m.chatMode === x && <Icon d={I.check} size={20} />}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="m-group">
            <button className="m-srow" onClick={() => setModes(true)}><span className="m-sicon"><Icon d={I.shield} size={22} /></span><span className="m-row-main"><b>{t('Permission')}</b><small>{modeName}</small></span><Icon d={I.right} size={18} /></button>
            <button className="m-srow" onClick={onDevices}><span className="m-sicon"><Icon d={I.laptop} size={22} /></span><span className="m-row-main"><b>{t('Devices')}</b><small>{[t('This phone'), ...m.sync.devices.filter((d) => d.id !== m.sync.me && m.sync.ok && online(d)).map((d) => d.name)].join(' · ')}</small></span><Icon d={I.right} size={18} /></button>
          </div>
          <div className="m-group">
            <div className="m-srow"><span className="m-sicon"><Icon d={I.research} size={22} /></span><span className="m-row-main"><b>{t('Research')}</b>{!m.picker.value.startsWith('anthropic:') && <small>{t('Needs a Claude model')}</small>}</span>
              <Toggle on={m.research} onChange={m.setResearch} label={t('Research')} /></div>
            <div className="m-srow"><span className="m-sicon"><Icon d={I.brain} size={22} /></span><span className="m-row-main"><b>{t('Memory')}</b>{m.current?.incognito && <small>{t('Off in incognito chats')}</small>}</span>
              <Toggle on={!!memory && !m.current?.incognito} disabled={memory === null || !!m.current?.incognito} label={t('Memory')}
                onChange={(v) => window.api.invoke('memory:setOn', v).then(() => setMemory(v))} /></div>
          </div>
        </>
      )}
    </Sheet>
  );
}

/** Like the Claude app's "Devices": only the devices connected now (open and syncing), then this one. */
export function DeviceRows({ sync }: { sync: MobileModel['sync'] }) {
  const others = sync.devices.filter((d) => d.id !== sync.me && sync.ok && online(d)).sort((a, b) => b.seen - a.seen);
  const status = (ok: boolean, text: string) => <small className="m-status"><span className={'m-dot' + (ok ? ' on' : '')} />{text}</small>;
  return (
    <>
      {others.map((d) => (
        <div key={d.id} className="m-srow"><span className="m-sicon"><Icon d={d.platform === 'mac' ? I.laptop : I.chats} size={22} /></span>
          <span className="m-row-main"><b>{d.name}</b>{status(true, t('Connected · synced'))}</span></div>
      ))}
      <div className="m-srow"><span className="m-sicon"><Icon d={window.api.platform === 'mac' ? I.laptop : I.chats} size={22} /></span>
        <span className="m-row-main"><b>{t(window.api.platform === 'mac' ? 'This Mac' : 'This phone')}</b>{status(sync.ok, sync.ok ? t('Synced') : t(sync.error ?? 'Not syncing right now'))}</span></div>
    </>
  );
}

function DevicesSheet({ m, onClose }: { m: MobileModel; onClose(): void }) {
  const manage = () => { onClose(); m.openSettings('sync'); };
  return (
    <Sheet title={t('Devices')} onClose={onClose}>
      <div className="m-group">
        {m.syncOn ? <DeviceRows sync={m.sync} /> : <button className="m-srow" onClick={manage}><span className="m-sicon"><Icon d={I.plus} size={22} /></span><span className="m-row-main"><b>{t('Add device')}</b><small>{t('Pair with Clickwhisper on your Mac')}</small></span></button>}
        {m.syncOn && <button className="m-srow" onClick={manage}><span className="m-sicon"><Icon d={I.gear} size={22} /></span><span className="m-row-main"><b>{t('Manage devices')}</b></span><Icon d={I.right} size={18} /></button>}
      </div>
    </Sheet>
  );
}

/** The model, like the Claude app's sheet: the main models with a line each, then Effort and More models. */
function ModelSheet({ m, onClose }: { m: MobileModel; onClose(): void }) {
  const p = m.picker;
  const [view, setView] = useState<'main' | 'effort' | 'all'>('main');
  const [q, setQ] = useState('');
  const claude = p.models.filter((x) => x.provider === 'anthropic');
  const main: { m: Model; desc: string }[] = claude.length
    ? FAMILIES.map(([f, desc]) => ({ m: newest(claude, f)!, desc })).filter((x) => x.m)
    : p.models.slice(0, 4).map((x) => ({ m: x, desc: '' }));
  const cur = p.models.find((x) => modelKey(x) === p.value);
  if (cur && !main.some((x) => x.m === cur)) main.unshift({ m: cur, desc: '' });
  const anth = p.value.startsWith('anthropic:');
  const eff = p.effort ?? defaultEffort(p.value);
  const pick = (x: Model) => { p.onChange(modelKey(x)); onClose(); };
  const row = (x: Model, sub: string) => (
    <button key={modelKey(x)} className={'m-srow' + (modelKey(x) === p.value ? ' picked' : '')} onClick={() => pick(x)}>
      <span className="m-row-main"><b>{x.name.replace(/^Claude /, '')}</b>{sub && <small>{sub}</small>}</span>{modelKey(x) === p.value && <Icon d={I.check} size={22} />}
    </button>
  );
  const needle = q.trim().toLowerCase();
  const shown = p.models.filter((x) => `${x.name} ${x.id}`.toLowerCase().includes(needle));
  return (
    <Sheet title={t(view === 'effort' ? 'Effort' : view === 'all' ? 'More models' : 'Model')} onClose={view === 'main' ? onClose : () => setView('main')}>
      {view === 'main' && (
        <>
          <div className="m-group">{main.map((x) => row(x.m, x.desc ? t(x.desc) : ''))}{!p.models.length && <p className="m-note">{t('Loading models…')}</p>}</div>
          {anth && <div className="m-group"><button className="m-srow" onClick={() => setView('effort')}><span className="m-row-main"><b>{t('Effort')}</b></span><span className="m-when">{effortName(eff)}</span><Icon d={I.right} size={18} /></button></div>}
          <div className="m-group"><button className="m-srow" onClick={() => setView('all')}><span className="m-row-main"><b>{t('More models')}</b></span><Icon d={I.right} size={18} /></button></div>
        </>
      )}
      {view === 'effort' && (
        <div className="m-group">
          {EFFORTS.map(([e, name]) => (
            <button key={e} className={'m-srow' + (e === eff ? ' picked' : '')} onClick={() => { p.onEffort(e === defaultEffort(p.value) ? undefined : e); setView('main'); }}>
              <span className="m-row-main"><b>{t(name)}</b>{e === defaultEffort(p.value) && <small>{t('Default')}</small>}</span>{e === eff && <Icon d={I.check} size={22} />}
            </button>
          ))}
        </div>
      )}
      {view === 'all' && (
        <>
          {p.models.length > 8 && <input className="m-search wide" placeholder={t('Search models')} value={q} onChange={(e) => setQ(e.target.value)} />}
          {[...new Set(shown.map((x) => x.provider))].map((g) => (
            <div key={g}><div className="m-section">{p.names[g] ?? g}</div><div className="m-group">{shown.filter((x) => x.provider === g).map((x) => row(x, x.name !== x.id ? x.id : ''))}</div></div>
          ))}
          {Object.entries(p.errors).map(([g, e]) => <p key={g} className="m-note">{p.names[g] ?? g}: {e}</p>)}
          <div className="m-group"><button className="m-srow" onClick={() => { onClose(); p.onManage(); }}><span className="m-row-main"><b>{t('Manage providers…')}</b></span></button></div>
        </>
      )}
    </Sheet>
  );
}

/** A project, like the Claude app: instructions, files and memory as three tiles, then its recent chats, then the message box. */
function ProjectScreen({ m, p, onBack, onOpenChat, composer }: { m: MobileModel; p: Project; onBack(): void; onOpenChat(id: string): void; composer: React.ReactNode }) {
  const [open, setOpen] = useState<null | 'menu' | 'instructions' | 'files'>(null);
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const chats = m.chats.filter((c) => c.projectId === p.id).sort((a, b) => b.updatedAt - a.updatedAt);
  const add = async (f: FileList) => {
    const { ok, problem } = await readAll(f, false);
    if (ok.length) m.updateProject(p.id, { files: [...p.files, ...ok.map((a) => ({ name: a.name, text: a.data }))] });
    setProblem(problem);
  };
  const close = () => setOpen(null);
  return (
    <>
      <header className="m-top">
        <button className="m-round" onClick={onBack} aria-label={t('Back')}><Icon d={I.back} size={22} /></button>
        <span className="m-title">{p.name}</span>
        <button className="m-round" onClick={() => setOpen('menu')} aria-label={t('More')}><Icon d={I.vdots} size={22} /></button>
      </header>
      <div className="m-sheet-body">
        <div className="m-list m-project">
          <div className="m-tiles">
            <button className="m-tile" onClick={() => setOpen('instructions')}><Icon d={I.note} size={26} /><span>{t('Instructions')}</span></button>
            <button className="m-tile" onClick={() => setOpen('files')}><Icon d={I.cards} size={26} /><span>{p.files.length === 1 ? t('1 file') : t('{n} files', { n: p.files.length })}</span></button>
            <button className="m-tile" onClick={() => m.openSettings('memory')}><Icon d={I.brain} size={26} /><span>{t('Memory')}</span></button>
          </div>
          <div className="m-section">{t('Recents')}</div>
          {chats.map((c) => (
            <button key={c.id} className="m-row" onClick={() => onOpenChat(c.id)}><span className="m-row-main"><b>{c.title}</b></span><span className="m-when">{ago(c.updatedAt)}</span></button>
          ))}
          {!chats.length && <p className="m-note">{t('Start a chat below. It will use this project’s instructions and files.')}</p>}
        </div>
        <div className="m-bottom">{composer}</div>
      </div>
      {open === 'menu' && (
        <Sheet title={p.name} onClose={close}>
          <div className="m-group">
            <button className="m-srow" onClick={() => { close(); const n = prompt(t('Rename'), p.name); if (n?.trim()) m.updateProject(p.id, { name: n.trim() }); }}><span className="m-sicon"><Icon d={I.pencil} size={20} /></span><b>{t('Rename')}</b></button>
            <button className="m-srow" onClick={() => { close(); m.pinProject(p.id); }}><span className="m-sicon"><Icon d={I.pin} size={20} /></span><b>{t(p.pinned ? 'Unpin' : 'Pin')}</b></button>
            <button className="m-srow danger" onClick={() => { close(); m.deleteProject(p.id); }}><span className="m-sicon"><Icon d={I.trash} size={20} /></span><b>{t('Delete project')}</b></button>
          </div>
        </Sheet>
      )}
      {open === 'instructions' && (
        <Sheet title={t('Instructions')} onClose={close}>
          <textarea className="m-textarea" autoFocus value={p.instructions} onChange={(e) => m.updateProject(p.id, { instructions: e.target.value })}
            placeholder={t('How should replies in this project be written? e.g. “Answer in British English, keep it short.”')} />
        </Sheet>
      )}
      {open === 'files' && (
        <Sheet title={t('Files')} onClose={close}>
          <div className="m-group">
            {p.files.map((f, i) => (
              <div key={i} className="m-srow"><span className="m-sicon"><Icon d={I.file} size={20} /></span><span className="m-row-main"><b>{f.name}</b></span>
                <button className="m-pin" aria-label={t('Remove')} onClick={() => m.updateProject(p.id, { files: p.files.filter((_, j) => j !== i) })}><Icon d={I.x} size={18} /></button></div>
            ))}
            <button className="m-srow" onClick={() => input.current?.click()}><span className="m-sicon"><Icon d={I.plus} size={20} /></span><b>{t('Add text files')}</b></button>
          </div>
          {problem && <p className="m-note">{problem}</p>}
          <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }} />
        </Sheet>
      )}
    </>
  );
}
