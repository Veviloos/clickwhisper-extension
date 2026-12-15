import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { groupChats, titleFrom } from './history';
import type { Chat, Msg, Settings, Theme } from './types';

const MODELS = [
  { id: 'claude-opus-5-5', name: 'Deep', note: 'Most capable, for complex work' },
  { id: 'claude-sonnet-5-5', name: 'Balanced', note: 'Smart and quick for everyday tasks' },
  { id: 'claude-haiku-5-5', name: 'Quick', note: 'Fastest, for short simple tasks' },
];
const modelName = (id: string) => MODELS.find((m) => m.id === id)?.name ?? 'Balanced';
const DEFAULTS: Settings = { name: 'You', theme: 'system', defaultModel: MODELS[1].id };
const SUGGESTIONS = [
  ['Write', 'Help me write a friendly note to a new neighbour'],
  ['Learn', 'Explain how vaccines train the immune system, simply'],
  ['Plan', 'Plan a week of easy, healthy dinners'],
  ['Brainstorm', 'Give me ten names for a small coffee shop'],
];

const I = {
  plus: 'M12 5v14M5 12h14',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.2-4.2',
  sidebar: 'M4 5h16v14H4zM9.5 5v14',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  chats: 'M4 5h16v11H9l-5 4z',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  pencil: 'M4 20l4-1 11-11-3-3L5 16z',
  chevron: 'M7 10l5 5 5-5',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  check: 'M5 12l5 5 9-10',
  x: 'M6 6l12 12M18 6L6 18',
};
const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 30 * 86400) return rtf.format(-Math.round(s / 86400), 'day');
  return new Date(t).toLocaleDateString();
}

function useSystemDark() {
  const mq = useMemo(() => matchMedia('(prefers-color-scheme: dark)'), []);
  const [dark, setDark] = useState(mq.matches);
  useEffect(() => {
    const on = () => setDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [mq]);
  return dark;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [hasKey, setHasKey] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [showSettings, setShowSettings] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draftModel, setDraftModel] = useState(DEFAULTS.defaultModel);

  useEffect(() => {
    window.api.load().then((d) => {
      const s = { ...DEFAULTS, ...d.settings };
      setChats(d.chats);
      setSettings(s);
      setDraftModel(s.defaultModel);
      setHasKey(d.hasKey);
      if (d.screenshot && d.chats[0]) setCurrentId(d.chats[0].id);
      setReady(true);
    });
  }, []);
  useEffect(() => { if (ready) window.api.saveChats(chats); }, [chats, ready]);
  useEffect(() => { if (ready) window.api.saveSettings(settings); }, [settings, ready]);

  const sysDark = useSystemDark();
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && sysDark);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);

  const current = chats.find((c) => c.id === currentId) ?? null;
  const model = current?.model ?? draftModel;
  const setModel = (id: string) =>
    current ? setChats((cs) => cs.map((c) => (c.id === current.id ? { ...c, model: id } : c))) : setDraftModel(id);

  const newChat = () => { setCurrentId(null); setView('chat'); setDraftModel(settings.defaultModel); };
  const openChat = (id: string) => { setCurrentId(id); setView('chat'); };
  const renameChat = (id: string, title: string) => setChats((cs) => cs.map((c) => (c.id === id ? { ...c, title } : c)));
  const deleteChat = (id: string) => {
    const c = chats.find((x) => x.id === id);
    if (!c || !confirm(`Delete “${c.title}”? This can’t be undone.`)) return;
    setChats((cs) => cs.filter((x) => x.id !== id));
    if (currentId === id) setCurrentId(null);
  };

  async function send(text: string) {
    const now = Date.now();
    const base: Chat = current ?? { id: crypto.randomUUID(), title: titleFrom(text), model, createdAt: now, updatedAt: now, messages: [] };
    const chat: Chat = { ...base, messages: [...base.messages, { role: 'user', text, at: now }], updatedAt: now };
    setChats((cs) => [chat, ...cs.filter((c) => c.id !== chat.id)]);
    setCurrentId(chat.id);
    setView('chat');
    setBusy(chat.id);
    const r = await window.api.reply({
      model: chat.model,
      messages: chat.messages.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.text })),
    }).catch((e: Error) => ({ error: e.message, text: undefined, demo: false }));
    const reply: Msg = { role: 'assistant', text: r.error ?? r.text ?? '', at: Date.now(), demo: r.demo, error: !!r.error };
    setChats((cs) => cs.map((c) => (c.id === chat.id ? { ...c, messages: [...c.messages, reply], updatedAt: reply.at } : c)));
    setBusy(null);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === 'n') { e.preventDefault(); newChat(); }
      else if (e.key === ',') { e.preventDefault(); setShowSettings(true); }
      else if (e.key === '\\') { e.preventDefault(); setCollapsed((v) => !v); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  if (!ready) return <div className="app" />;

  const composer = (
    <Composer key={currentId ?? 'new'} onSend={send} busy={!!busy} model={model} setModel={setModel}
      placeholder={current ? 'Reply…' : 'How can I help you today?'} />
  );
  const toggle = (
    <button className="icon-btn nodrag" onClick={() => setCollapsed((v) => !v)} title="Toggle sidebar (⌘\)" aria-label="Toggle sidebar">
      <Icon d={I.sidebar} size={18} />
    </button>
  );

  return (
    <div className={'app' + (collapsed ? ' collapsed' : '')}>
      {!collapsed && (
        <Sidebar chats={chats} currentId={view === 'chat' ? currentId : null} historyActive={view === 'history'} name={settings.name}
          toggle={toggle} onNew={newChat} onOpen={openChat} onHistory={() => setView('history')}
          onRename={renameChat} onDelete={deleteChat} onSettings={() => setShowSettings(true)} />
      )}
      <main className="main">
        <header className="topbar drag">
          {collapsed && <div className="topbar-left">{toggle}<button className="icon-btn nodrag" onClick={newChat} title="New chat" aria-label="New chat"><Icon d={I.plus} size={18} /></button></div>}
          <div className="title">{view === 'history' ? 'Chats' : current?.title ?? ''}</div>
        </header>
        {view === 'history' ? (
          <History chats={chats} onOpen={openChat} onNew={newChat} onDelete={deleteChat} />
        ) : current ? (
          <Thread chat={current} busy={busy === current.id} composer={composer} />
        ) : (
          <div className="welcome">
            <h1><span className="dot" />{greeting()}, {settings.name}</h1>
            {composer}
            <div className="chips">
              {SUGGESTIONS.map(([label, prompt]) => (
                <button key={label} className="chip" onClick={() => send(prompt)} disabled={!!busy}>{label}</button>
              ))}
            </div>
            {!hasKey && <p className="note">Sample replies are on. Add your API key in <button className="link" onClick={() => setShowSettings(true)}>Settings</button> for real answers.</p>}
          </div>
        )}
      </main>
      {showSettings && (
        <SettingsModal settings={settings} setSettings={setSettings} hasKey={hasKey} setHasKey={setHasKey}
          chatCount={chats.length} onClose={() => setShowSettings(false)}
          onClearAll={() => { setChats([]); setCurrentId(null); }} />
      )}
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function Sidebar(p: {
  chats: Chat[]; currentId: string | null; historyActive: boolean; name: string; toggle: React.ReactNode;
  onNew(): void; onOpen(id: string): void; onHistory(): void; onRename(id: string, t: string): void; onDelete(id: string): void; onSettings(): void;
}) {
  const [q, setQ] = useState('');
  const shown = p.chats.filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase()));
  const groups = groupChats(shown);
  return (
    <aside className="sidebar">
      <div className="side-top drag">{p.toggle}</div>
      <div className="brand">Clickwhisper</div>
      <button className="side-item new" onClick={p.onNew}><span className="plus"><Icon d={I.plus} size={14} /></span>New chat</button>
      <button className={'side-item' + (p.historyActive ? ' active' : '')} onClick={p.onHistory}><Icon d={I.chats} />Chats</button>
      <label className="side-search"><Icon d={I.search} size={14} /><input placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="side-list">
        {groups.map((g) => (
          <div key={g.label}>
            <div className="group-label">{g.label}</div>
            {g.items.map((c) => (
              <ChatRow key={c.id} chat={c} active={c.id === p.currentId} onOpen={() => p.onOpen(c.id)}
                onRename={(t) => p.onRename(c.id, t)} onDelete={() => p.onDelete(c.id)} />
            ))}
          </div>
        ))}
        {!groups.length && <div className="side-empty">{q ? 'No matching chats' : 'Your chats will show up here'}</div>}
      </div>
      <button className="side-foot" onClick={p.onSettings} title="Settings (⌘,)">
        <span className="avatar">{(p.name.trim()[0] ?? 'Y').toUpperCase()}</span>
        <span className="uname">{p.name}</span>
        <Icon d={I.sliders} />
      </button>
    </aside>
  );
}

function ChatRow({ chat, active, onOpen, onRename, onDelete }: { chat: Chat; active: boolean; onOpen(): void; onRename(t: string): void; onDelete(): void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(chat.title);
  const cancel = useRef(false);
  if (editing) {
    return (
      <input className="row-edit" autoFocus value={val} onChange={(e) => setVal(e.target.value)}
        onBlur={() => { if (!cancel.current && val.trim()) onRename(val.trim()); cancel.current = false; setEditing(false); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur(); }
        }} />
    );
  }
  return (
    <div className={'row' + (active ? ' active' : '')} onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <span className="row-title">{chat.title}</span>
      <span className="row-actions">
        <button title="Rename" aria-label="Rename" onClick={(e) => { e.stopPropagation(); setVal(chat.title); setEditing(true); }}><Icon d={I.pencil} size={14} /></button>
        <button title="Delete" aria-label="Delete" onClick={(e) => { e.stopPropagation(); onDelete(); }}><Icon d={I.trash} size={14} /></button>
      </span>
    </div>
  );
}

function ModelPicker({ value, onChange }: { value: string; onChange(id: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="picker">
      <button className="picker-btn" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}>
        {modelName(value)} <Icon d={I.chevron} size={14} />
      </button>
      {open && (
        <>
          <div className="backdrop" onClick={() => setOpen(false)} />
          <div className="menu" role="listbox">
            {MODELS.map((m) => (
              <button key={m.id} role="option" aria-selected={m.id === value} className="menu-item" onClick={() => { onChange(m.id); setOpen(false); }}>
                <span><b>{m.name}</b><small>{m.note}</small></span>
                {m.id === value && <span className="tick"><Icon d={I.check} /></span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Composer({ onSend, busy, model, setModel, placeholder }: { onSend(t: string): void; busy: boolean; model: string; setModel(id: string): void; placeholder: string }) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 240) + 'px'; }
  }, [text]);
  const submit = () => { if (!text.trim() || busy) return; onSend(text.trim()); setText(''); };
  return (
    <div className="composer">
      <textarea ref={ref} rows={1} value={text} autoFocus placeholder={placeholder} aria-label="Message"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
      <div className="composer-bar">
        <ModelPicker value={model} onChange={setModel} />
        <button className="send" disabled={!text.trim() || busy} onClick={submit} aria-label="Send"><Icon d={I.arrowUp} size={18} /></button>
      </div>
    </div>
  );
}

function Thread({ chat, busy, composer }: { chat: Chat; busy: boolean; composer: React.ReactNode }) {
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [chat.id, chat.messages.length, busy]);
  return (
    <>
      <div className="scroll" ref={scroll}>
        <div className="thread">
          {chat.messages.map((m, i) => <Message key={i} m={m} />)}
          {busy && <div className="msg assistant"><span className="mark pulse" /><div className="typing"><i /><i /><i /></div></div>}
        </div>
      </div>
      <div className="composer-wrap">
        {composer}
        <div className="hint">Clickwhisper can make mistakes. Double-check important answers.</div>
      </div>
    </>
  );
}

function Message({ m }: { m: Msg }) {
  const [copied, setCopied] = useState(false);
  if (m.role === 'user') return <div className="msg user"><div className="bubble">{m.text}</div></div>;
  return (
    <div className={'msg assistant' + (m.error ? ' error' : '')}>
      <span className="mark" />
      <div className="body">
        <div className="text">{m.text}</div>
        <div className="msg-actions">
          <button className="icon-btn small" title="Copy" aria-label="Copy"
            onClick={() => navigator.clipboard.writeText(m.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}>
            <Icon d={copied ? I.check : I.copy} size={14} />
          </button>
          {m.demo && <span className="tag">Sample reply</span>}
        </div>
      </div>
    </div>
  );
}

function History({ chats, onOpen, onNew, onDelete }: { chats: Chat[]; onOpen(id: string): void; onNew(): void; onDelete(id: string): void }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = [...chats]
    .filter((c) => !needle || c.title.toLowerCase().includes(needle) || c.messages.some((m) => m.text.toLowerCase().includes(needle)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="scroll">
      <div className="history">
        <div className="history-head">
          <h1>Your chats</h1>
          <button className="btn primary" onClick={onNew}><Icon d={I.plus} size={14} />New chat</button>
        </div>
        <label className="search-big"><Icon d={I.search} /><input autoFocus placeholder="Search your chats…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="count">{list.length} {list.length === 1 ? 'chat' : 'chats'}{needle && ` matching “${q.trim()}”`}</div>
        {list.map((c) => (
          <div key={c.id} className="history-row" role="button" tabIndex={0} onClick={() => onOpen(c.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(c.id)}>
            <div>
              <div className="h-title">{c.title}</div>
              <div className="h-sub">{modelName(c.model)} · Last message {ago(c.updatedAt)}</div>
            </div>
            <button className="icon-btn" title="Delete" aria-label="Delete" onClick={(e) => { e.stopPropagation(); onDelete(c.id); }}><Icon d={I.trash} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function SettingsModal(p: {
  settings: Settings; setSettings(s: Settings): void; hasKey: boolean; setHasKey(v: boolean): void;
  chatCount: number; onClose(): void; onClearAll(): void;
}) {
  const [tab, setTab] = useState<'general' | 'appearance' | 'models' | 'data'>('general');
  const [key, setKey] = useState('');
  const [keyMsg, setKeyMsg] = useState('');
  const set = (patch: Partial<Settings>) => p.setSettings({ ...p.settings, ...patch });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });
  const saveKey = async (k: string | null) => {
    try {
      const ok = await window.api.setKey(k);
      p.setHasKey(ok);
      setKey('');
      setKeyMsg(ok ? 'Key saved. Replies now come from the live service.' : 'Key removed. Sample replies are back on.');
    } catch (e) {
      setKeyMsg((e as Error).message);
    }
  };
  const themes: [Theme, string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match system']];
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal" role="dialog" aria-label="Settings">
        <nav className="modal-nav">
          <h2>Settings</h2>
          {(['general', 'appearance', 'models', 'data'] as const).map((t) => (
            <button key={t} className={'nav-item' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          <div className="version">Clickwhisper 0.1.0</div>
        </nav>
        <section className="modal-body">
          <button className="icon-btn close" onClick={p.onClose} aria-label="Close"><Icon d={I.x} size={18} /></button>
          {tab === 'general' && (
            <>
              <h3>General</h3>
              <label className="field">
                <span>What should Clickwhisper call you?</span>
                <input value={p.settings.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
              </label>
              <p className="muted">Shortcuts: ⌘N new chat · ⌘, settings · ⌘\ show or hide the sidebar · Shift+Return new line</p>
            </>
          )}
          {tab === 'appearance' && (
            <>
              <h3>Appearance</h3>
              <div className="themes">
                {themes.map(([t, label]) => (
                  <button key={t} className={'theme-card' + (p.settings.theme === t ? ' active' : '')} onClick={() => set({ theme: t })}>
                    <span className={'swatch ' + t}><i /><i /></span>{label}
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === 'models' && (
            <>
              <h3>Default model</h3>
              <div className="radio-list">
                {MODELS.map((m) => (
                  <label key={m.id} className={'radio' + (p.settings.defaultModel === m.id ? ' active' : '')}>
                    <input type="radio" name="model" checked={p.settings.defaultModel === m.id} onChange={() => set({ defaultModel: m.id })} />
                    <span><b>{m.name}</b><small>{m.note}</small></span>
                  </label>
                ))}
              </div>
              <h3>API key</h3>
              <p className="muted">{p.hasKey ? 'A key is saved, encrypted in your Mac’s keychain.' : 'No key yet, so you get sample replies. Paste a key from your AI provider account to get real answers.'}</p>
              <div className="key-row">
                <input type="password" placeholder={p.hasKey ? '••••••••••••' : 'Paste your API key'} value={key} onChange={(e) => setKey(e.target.value)} />
                <button className="btn primary" disabled={!key.trim()} onClick={() => saveKey(key)}>Save</button>
                {p.hasKey && <button className="btn" onClick={() => saveKey(null)}>Remove</button>}
              </div>
              {keyMsg && <p className="muted">{keyMsg}</p>}
            </>
          )}
          {tab === 'data' && (
            <>
              <h3>Data</h3>
              <p className="muted">Your chats are stored only on this Mac. You have {p.chatCount} {p.chatCount === 1 ? 'chat' : 'chats'}.</p>
              <button className="btn danger" disabled={!p.chatCount}
                onClick={() => confirm('Delete all chats? This can’t be undone.') && p.onClearAll()}>Delete all chats</button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
