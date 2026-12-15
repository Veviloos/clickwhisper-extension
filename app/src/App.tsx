import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readAll, useFileDrop } from './files';
import { groupChats, titleFrom } from './history';
import Markdown from './Markdown';
import { addArtifact, addCite, applyTool, historyText, label, newest, segments, summary } from './tools';
import { ArtifactPanel } from './Artifacts';
import { ProjectPage, ProjectsList, systemFor } from './Projects';
import { PluginsPage } from './Skills';
import { MobileShell } from './mobile/Shell';
import { online } from '../electron/sync-core';
import { modelKey, SettingsModal, type Tab } from './Settings';
import type { Artifact, Attachment, Chat, Mode, Model, Msg, Project, Provider, Settings, Todo, ToolRun } from './types';
import { ago, AttachmentChip, Icon, I, Mark, confirmIt } from './ui';
import { count, setLang, step, t } from './i18n';
import wordmarkDark from './brand/wordmark-dark.svg';
import wordmarkLight from './brand/wordmark-light.svg';

const DEMO: Model = { provider: 'demo', id: 'sample', name: 'Sample replies' };
const DEFAULTS: Settings = { name: 'You', theme: 'system', defaultModel: 'demo:sample', language: 'en' };
type View = 'chat' | 'history' | 'projects' | 'project' | 'plugins' | 'library';
/** Like the Claude app: Chat and Code, switched at the top of the sidebar. Code chats are the ones with a folder. */
type Surface = 'chat' | 'code';
/** Everything the phone's layout (mobile/Shell.tsx) needs from the app. */
export type MobileModel = {
  chats: Chat[]; projects: Project[]; current: Chat | null; project: Project | null; view: View; setView(v: View): void;
  name: string; names: Record<string, string>; models: Model[]; anyProvider: boolean; dark: boolean;
  newChat(): void; openChat(id: string): void; openProject(id: string): void; newProject(): void; deleteChat(id: string): void;
  pinChat(id: string): void; renameChat(id: string, title: string): void; updateProject(id: string, patch: Partial<Project>): void;
  deleteProject(id: string): void; pinProject(id: string): void;
  send(text: string, a: Attachment[], inProject?: string, hint?: string): void; stop(): void; retry(): void; streaming: boolean;
  picker: Picker; artifacts: { a: Artifact; chat: Chat; at: number }[]; panel: Artifact | null; setPanel(a: Artifact | null): void;
  openSettings(tab?: Tab): void; settingsOpen: boolean; closeSettings(): void;
  draftProject?: string; setDraftProject(id?: string): void; incognito: boolean; setIncognito(v: boolean): void;
  chatMode: Mode; setChatMode(m: Mode): void; research: boolean; setResearch(v: boolean): void; syncOn: boolean; sync: SyncInfo;
  /** The Mac that answers this chat (picked under Devices), or null for the phone itself. waiting: the Mac has not started yet. */
  device: string | null; setDevice(id: string | null): void; waiting: boolean;
};
/** Sync as the window shows it: on, working (ok) or the error, this device's id and every device heard of. */
export type SyncInfo = { on: boolean; ok: boolean; error?: string; me: string | null; devices: { id: string; name: string; platform: 'mac' | 'android'; seen: number }[] };
export type Picker = { value: string; onChange(v: string): void; models: Model[]; errors: Record<string, string>; names: Record<string, string>; onManage(): void; effort?: string; onEffort(e?: string): void };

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

/** Saves shortly after the last change, and right away if the window closes first. */
function useSaved(key: 'chats' | 'projects' | 'settings', value: unknown, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const save = () => { clearTimeout(t); removeEventListener('beforeunload', save); window.api.save(key, value); };
    const t = setTimeout(save, 300);
    addEventListener('beforeunload', save);
    return () => { clearTimeout(t); removeEventListener('beforeunload', save); };
  }, [key, value, ready]);
}

/** Picked under Devices: this chat stays on the phone, even with the Mac connected. */
const PHONE = 'phone';

export default function App() {
  const [ready, setReady] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [modelList, setModelList] = useState<{ models: Model[]; errors: Record<string, string> } | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [view, setView] = useState<View>('chat');
  const [settingsTab, setSettingsTab] = useState<Tab | null>(null);
  const android = window.api.platform === 'android';
  // On the phone the sidebar is a drawer over the chat: closed at the start and after each choice.
  const [collapsed, setCollapsed] = useState(android);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draftFolder, setDraftFolder] = useState<string | undefined>(undefined);
  const [draftMode, setDraftMode] = useState<Mode>('auto');
  const [draftProject, setDraftProject] = useState<string | undefined>(undefined);
  const [incognito, setIncognito] = useState(false);
  const [draftDevice, setDraftDevice] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncInfo>({ on: false, ok: true, me: null, devices: [] });
  useEffect(() => {
    const devs = () => window.api.invoke('sync:devices').then((d) => setSync((s) => ({ ...s, me: d?.me ?? null, devices: d?.list ?? [] })), () => {});
    window.api.invoke('sync:status').then((x) => setSync((s) => ({ ...s, on: !!x?.on, ok: x?.ok !== false, error: x?.error })), () => {});
    devs();
    const tick = setInterval(() => setSync((s) => ({ ...s })), 30_000); // "connected" turns into "last seen" as time passes
    const off = window.api.onSync((ch, p) => {
      if (ch === 'sync:status') { setSync((s) => ({ ...s, on: !!p?.on, ok: p?.ok !== false, error: p?.error })); devs(); }
      else if (p?.devices) devs();
    });
    return () => { off(); clearInterval(tick); };
  }, []);
  const [surface, setSurface] = useState<Surface>('chat');
  const [trustAsk, setTrustAsk] = useState<string | null>(null);
  const [instrFor, setInstrFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [panel, setPanel] = useState<Artifact | null>(null);
  const [streaming, setStreaming] = useState<{ reqId: string; chatId: string } | null>(null);
  const streamRef = useRef(streaming);

  const refreshModels = () => window.api.models().then(setModelList);
  useEffect(() => {
    window.api.load().then((d) => {
      setChats(d.chats);
      setProjects(d.projects);
      setSettings({ ...DEFAULTS, ...d.settings });
      if (d.screenshot && d.chats[0]) setCurrentId(d.chats[0].id);
      setReady(true);
    });
    window.api.providers().then(setProviders);
    refreshModels();
  }, []);
  // Changes from the other device (Sync): newer chats and projects replace these, deleted ones go; the chat being answered stays.
  useEffect(() => window.api.onSync((ch, p) => {
    if (ch !== 'sync:changed') return;
    const merge = <T extends { id: string; updatedAt: number }>(list: T[], c?: { put: T[]; del: string[] }) => {
      if (!c) return list;
      const busy = streamRef.current?.chatId;
      let out = list.filter((x) => x.id === busy || !c.del.includes(x.id));
      for (const x of c.put) {
        if (x.id === busy) continue;
        const i = out.findIndex((y) => y.id === x.id);
        if (i < 0) out = [x, ...out];
        else if ((x.updatedAt ?? 0) >= (out[i].updatedAt ?? 0)) out = out.map((y, j) => (j === i ? x : y));
      }
      return out;
    };
    if (p.chats) setChats((cs) => merge(cs, p.chats));
    // Stop tapped on the phone for the chat this Mac is answering.
    if (p.stop?.includes(streamRef.current?.chatId)) window.api.stop(streamRef.current!.reqId);
    if (p.projects) setProjects((ps) => merge(ps, p.projects));
    if (p.settings) setSettings((s) => ({ ...DEFAULTS, ...p.settings }));
    if (p.keys || p.providerUrls) { window.api.providers().then(setProviders); refreshModels(); }
  }), []);
  // Incognito chats live only in the window: never saved, so never synced.
  const kept = useMemo(() => chats.filter((c) => !c.incognito), [chats]);
  useSaved('chats', kept, ready);
  useSaved('projects', projects, ready);
  useSaved('settings', settings, ready);

  useEffect(() => window.api.onChatEvent((reqId, ev) => {
    const s = streamRef.current;
    if (!s || s.reqId !== reqId) return;
    setChats((cs) => cs.map((c) => c.id !== s.chatId ? c : {
      ...c, updatedAt: Date.now(), ...(ev.mode ? { mode: ev.mode } : {}),
      messages: c.messages.map((m, i) => i < c.messages.length - 1 ? m
        : { ...(ev.tool ? applyTool(m, ev.tool) : ev.cite ? addCite(m, ev.cite) : ev.artifact ? addArtifact(m, ev.artifact) : m), ...(ev.todos ? { todos: ev.todos } : {}),
          text: m.text + (ev.text ?? ''), streaming: !ev.done, stopped: ev.stopped || undefined, error: ev.error ?? m.error }),
    }));
    if (ev.artifact) setPanel(ev.artifact); // a new artifact opens beside the chat, as it is made
    if (ev.done) { streamRef.current = null; setStreaming(null); }
  }), []);
  const stop = () => { if (streamRef.current) window.api.stop(streamRef.current.reqId); };

  const sysDark = useSystemDark();
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && sysDark);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  setLang(settings.language); // before rendering, so every t() below uses it

  /* Models: the real lists of the providers that are set up, or sample replies when none are. */
  const anyProvider = providers.some((p) => p.configured);
  const models = anyProvider ? modelList?.models ?? [] : [DEMO];
  const keys = new Set(models.map(modelKey));
  const pick = (want?: string | null) =>
    want && (keys.has(want) || (anyProvider && !modelList)) ? want : keys.has(settings.defaultModel) ? settings.defaultModel : models[0] ? modelKey(models[0]) : settings.defaultModel;

  const current = chats.find((c) => c.id === currentId) ?? null;
  const project = projects.find((p) => p.id === projectId) ?? null;
  const inChat = view === 'chat' && current;
  const model = pick(inChat ? current.model : draftModel);
  // Like the Claude app: the model you pick is also the one new chats start with.
  const setModel = (id: string) => {
    if (inChat) setChats((cs) => cs.map((c) => (c.id === current.id ? { ...c, model: id } : c))); else setDraftModel(id);
    setSettings((s) => ({ ...s, defaultModel: id }));
  };
  // Like the Claude app, Chat starts in Auto; the mode picked last is kept for new chats.
  const chatDefault: Mode = settings.chatMode ?? 'auto';
  const names: Record<string, string> = { demo: t('Without a provider'), ...Object.fromEntries(providers.map((p) => [p.id, p.name])) };
  const openSettings = (tab: Tab = 'general') => setSettingsTab(tab);
  const picker: Picker = { value: model, onChange: setModel, models, errors: anyProvider ? modelList?.errors ?? {} : {}, names, onManage: () => openSettings('providers'),
    effort: settings.effort, onEffort: (e) => setSettings((s) => ({ ...s, effort: e })) };

  const newChat = () => { setCurrentId(null); setView('chat'); setDraftModel(null); setDraftFolder(undefined); setDraftMode('auto'); setDraftProject(undefined); setIncognito(false); setPanel(null); };
  const openChat = (id: string) => {
    const c = chats.find((x) => x.id === id);
    if (c) setSurface(c.folder ? 'code' : 'chat');
    setCurrentId(id); setView('chat'); setPanel(null);
  };
  const switchSurface = (s: Surface) => { if (s !== surface) { setSurface(s); newChat(); } };
  const openProject = (id: string) => { setProjectId(id); setView('project'); setDraftModel(null); };
  const pinChat = (id: string) => setChats((cs) => cs.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c)));
  const renameChat = (id: string, title: string) => setChats((cs) => cs.map((c) => (c.id === id ? { ...c, title } : c)));
  const deleteChat = (id: string) => {
    const c = chats.find((x) => x.id === id);
    if (!c || !confirmIt(t('Delete “{name}”? This can’t be undone.', { name: c.title }), t('Delete'))) return;
    if (streamRef.current?.chatId === id) stop();
    setChats((cs) => cs.filter((x) => x.id !== id));
    if (currentId === id) setCurrentId(null);
  };
  const newProject = () => {
    const now = Date.now();
    const p: Project = { id: crypto.randomUUID(), name: t('Untitled project'), instructions: '', files: [], createdAt: now, updatedAt: now };
    setProjects((ps) => [p, ...ps]);
    openProject(p.id);
  };
  const updateProject = (id: string, patch: Partial<Project>) =>
    setProjects((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)));
  const deleteProject = (id: string) => {
    const p = projects.find((x) => x.id === id);
    if (!p || !confirmIt(t('Delete the project “{name}”? Its chats are kept and move out of the project.', { name: p.name }), t('Delete'))) return;
    setProjects((ps) => ps.filter((x) => x.id !== id));
    setChats((cs) => cs.map((c) => (c.projectId === id ? { ...c, projectId: undefined } : c)));
    setView('projects');
  };

  function send(text: string, attachments: Attachment[], inProject?: string, hint?: string) {
    if (streamRef.current) return;
    const now = Date.now();
    const inP = inProject ?? (surface === 'chat' ? draftProject : undefined);
    const base: Chat = (!inProject && inChat ? current : null)
      ?? { id: crypto.randomUUID(), title: titleFrom(text || attachments[0]?.name || ''), model, createdAt: now, updatedAt: now, messages: [], projectId: inP,
        ...(incognito && !inProject ? { incognito: true } : {}),
        ...(surface === 'code' && draftFolder ? { folder: draftFolder, mode: draftMode } : { mode: chatDefault }) };
    const user: Msg = { role: 'user', text, at: now, ...(attachments.length ? { attachments } : {}) };
    // On the phone, with a Mac picked for the chat (Devices), or a Code session: the Mac answers (see the effect below run()).
    const dev = android ? target(base, !base.messages.length) : null;
    if (dev) {
      const auto = !(base.remote && !base.remote.auto) && !(!base.messages.length && draftDevice);
      const c: Chat = { ...base, model: pick(base.model), updatedAt: now, remote: { ...base.remote, device: dev, at: now, auto }, messages: [...base.messages, user] };
      setChats((cs) => [c, ...cs.filter((x) => x.id !== c.id)]);
      setCurrentId(c.id);
      setView('chat');
      return;
    }
    // A new chat started with "This phone" picked keeps it, so its next messages stay on the phone too.
    const kept = android && !base.messages.length && draftDevice === PHONE ? { remote: { device: PHONE, auto: false } } : {};
    run({ ...base, ...kept, model: pick(base.model), updatedAt: now, messages: [...base.messages, user, { role: 'assistant', text: '', at: now, streaming: true }] }, hint);
  }
  /** Like the Claude app's retry: the last reply is asked for again. */
  function retry() {
    if (streamRef.current || !current) return;
    const i = current.messages.map((m) => m.role).lastIndexOf('user');
    if (i < 0) return;
    const now = Date.now();
    // A chat the Mac answers (picked on the phone): the Mac answers again.
    const dev = android ? target(current, false) : null;
    if (dev) return setChats((cs) => cs.map((c) => (c.id !== current.id ? c : { ...c, updatedAt: now, remote: { auto: true, ...c.remote, device: dev, at: now }, messages: c.messages.slice(0, i + 1) })));
    run({ ...current, model: pick(current.model), updatedAt: now, messages: [...current.messages.slice(0, i + 1), { role: 'assistant', text: '', at: now, streaming: true }] });
  }
  /** Shows the chat with its new reply on the way and starts that reply. */
  function run(chat: Chat, hint?: string, quiet = false) {
    setChats((cs) => [chat, ...cs.filter((c) => c.id !== chat.id)]);
    if (!quiet) { setCurrentId(chat.id); setView('chat'); }
    const s = { reqId: crypto.randomUUID(), chatId: chat.id };
    streamRef.current = s;
    setStreaming(s);
    const turns = chat.messages.slice(0, -1)
      .filter((m) => m.error !== true && (m.text || m.attachments?.length))
      .map((m) => ({ role: m.role, content: m.role === 'assistant' ? historyText(m) : m.text, ...(m.attachments ? { attachments: m.attachments } : {}) }));
    window.api.start(s.reqId, { model: chat.model, system: systemFor(projects.find((p) => p.id === chat.projectId)), chatId: chat.id, folder: chat.folder,
      mode: chat.mode ?? (chat.folder ? 'ask' : chatDefault), effort: chat.model.startsWith('anthropic:') ? settings.effort : undefined,
      research: !!settings.research && chat.model.startsWith('anthropic:'), memory: !chat.incognito, hint, turns });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && streamRef.current && !settingsTab) return stop();
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === 'n' && !e.shiftKey) { e.preventDefault(); newChat(); }
      else if (e.key === ',') { e.preventDefault(); openSettings(); }
      else if (e.key === '\\') { e.preventDefault(); setCollapsed((v) => !v); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  /** A connected Mac (green dot): it answers the phone's chats, like the Claude app reaching the computer. */
  const liveMac = () => (sync.ok ? macs().find(online)?.id ?? null : null);
  const macs = () => sync.devices.filter((d) => d.platform === 'mac' && d.id !== sync.me).sort((a, b) => b.seen - a.seen);
  /** Where a phone chat is answered: the device picked for it under Devices, else a connected Mac, else the phone itself (null). */
  function target(c: Chat | null, isNew: boolean): string | null {
    const picked = c?.remote && !c.remote.auto ? c.remote.device : isNew ? draftDevice : null;
    if (picked === PHONE) return null;
    return picked ?? liveMac() ?? (c?.folder ? firstMac() : null);
  }
  /** The newest Mac heard of: where the phone's Code sessions run. */
  const firstMac = () => macs()[0]?.id ?? null;
  // The Mac answers chats the phone sent to it, one at a time, without changing what its window shows.
  useEffect(() => {
    if (android || !ready || !sync.me || streamRef.current) return;
    const c = chats.find((x) => x.remote?.device === sync.me && x.remote.at && x.remote.at !== x.remote.started && x.messages.at(-1)?.role === 'user');
    if (!c) return;
    const now = Date.now();
    run({ ...c, model: pick(c.model), updatedAt: now, remote: { ...c.remote!, started: c.remote!.at }, messages: [...c.messages, { role: 'assistant', text: '', at: now, streaming: true }] }, undefined, true);
  }, [chats, streaming, sync.me, ready]);

  if (!ready) return <div className="app" />;

  const folder = inChat ? current.folder : draftFolder;
  const setFolder = (f: string | undefined) =>
    inChat ? setChats((cs) => cs.map((c) => (c.id === current.id ? { ...c, folder: f } : c))) : setDraftFolder(f);
  const mode: Mode = (inChat ? current.mode : draftMode) ?? 'ask';
  // Like Claude: the mode picked is remembered for the folder.
  const setMode = (m: Mode) => {
    if (inChat) setChats((cs) => cs.map((c) => (c.id === current.id ? { ...c, mode: m } : c))); else setDraftMode(m);
    if (folder) setSettings((s) => ({ ...s, folderModes: { ...s.folderModes, [folder]: m } }));
  };
  const useFolder = (f: string) => {
    setFolder(f);
    if (!inChat) setDraftMode(settings.folderModes?.[f] ?? 'auto');
  };
  // Like Claude: a folder used for the first time is trusted first.
  const chooseFolder = async (f?: string) => {
    const picked = f ?? await window.api.invoke('code:pickFolder');
    if (typeof picked !== 'string') return;
    if (settings.trustedFolders?.includes(picked)) useFolder(picked); else setTrustAsk(picked);
  };
  const recent = [...new Set([...chats].sort((a, b) => b.updatedAt - a.updatedAt).map((c) => c.folder).filter((f): f is string => !!f))].slice(0, 6);
  const isCode = surface === 'code' && (view === 'chat' || view === 'history');
  const chatMode: Mode = (inChat ? current.mode : undefined) ?? chatDefault;
  const setChatMode = (m: Mode) => {
    if (inChat) setChats((cs) => cs.map((c) => (c.id === current.id ? { ...c, mode: m } : c)));
    setSettings((s) => ({ ...s, chatMode: m }));
  };
  const composer = (key: string, placeholder: string, inProject?: string) => (
    <Composer key={key} onSend={(t, a) => send(t, a, inProject)} onStop={stop} streaming={!!streaming} picker={picker} placeholder={placeholder}
      code={isCode ? {
        folder, recent, mode, onMode: setMode, onChoose: chooseFolder, allowBypass: !!settings.allowBypass,
        onAllowBypass: () => openSettings('code'), onPlugins: () => setView('plugins'),
        onInstructions: !inChat && folder ? () => setInstrFor(folder) : undefined,
      } : undefined}
      chat={isCode ? undefined : {
        mode: chatMode, onMode: setChatMode, onPlugins: () => setView('plugins'), hint: !!inChat,
        research: !!settings.research, onResearch: (v) => setSettings((s) => ({ ...s, research: v })),
        ...(!inChat && !inProject ? { projects, projectId: draftProject, onProject: setDraftProject } : {}),
      }} />
  );
  const toggle = (
    <button className="icon-btn nodrag" onClick={() => setCollapsed((v) => !v)} title={t('Toggle sidebar (⌘\\)')} aria-label={t('Toggle sidebar (⌘\\)')}>
      <Icon d={I.sidebar} size={18} />
    </button>
  );
  const chatProject = current?.projectId ? projects.find((p) => p.id === current.projectId) : undefined;
  const title = { history: t(surface === 'code' ? 'Sessions' : 'Chats'), projects: t('Projects'), project: project?.name ?? '', chat: current?.title ?? (surface === 'code' ? t('New session') : ''), plugins: t('Plugins'), library: t('Your library') }[view];
  // Every artifact of the chats, newest first: the library, like the Claude app's.
  const artifacts = chats.flatMap((c) => c.messages.flatMap((m) => (m.tools ?? []).filter((x) => x.artifact).map((x) => ({ a: x.artifact!, chat: c, at: m.at }))))
    .sort((x, y) => y.at - x.at);
  const openArtifact = (chatId: string, a: Artifact) => { openChat(chatId); setPanel(a); };
  const shown = chats.filter((c) => !!c.folder === (surface === 'code'));

  if (android) {
    // A chat the Mac answers: waiting until it starts, then live; Stop cancels the wait or stops the Mac.
    const r = inChat ? current.remote : undefined;
    const remoteWaiting = !!(r?.at && r.at !== r.started && current!.messages.at(-1)?.role === 'user');
    const remoteLive = !!(r && current!.messages.at(-1)?.streaming && !streaming);
    const stopHere = () => {
      if (!remoteWaiting && !remoteLive) return stop();
      const id = current!.id;
      if (remoteWaiting) setChats((cs) => cs.map((c) => (c.id === id ? { ...c, updatedAt: Date.now(), remote: { ...c.remote!, started: c.remote!.at } } : c)));
      window.api.invoke('sync:stop', id).catch(() => {});
    };
    const m: MobileModel = {
      chats, projects, current, project, view, setView, name: settings.name === 'You' ? t('You') : settings.name, names, models, anyProvider, dark,
      newChat, openChat, openProject, newProject, deleteChat, pinChat, renameChat, updateProject, deleteProject,
      pinProject: (id) => setProjects((ps) => ps.map((p) => (p.id === id ? { ...p, pinned: !p.pinned } : p))),
      send, stop: stopHere, retry, streaming: !!streaming || remoteWaiting || remoteLive, picker, artifacts, panel, setPanel,
      openSettings, settingsOpen: !!settingsTab, closeSettings: () => setSettingsTab(null),
      draftProject, setDraftProject, incognito, setIncognito,
      chatMode, setChatMode, research: !!settings.research, setResearch: (v) => setSettings((s) => ({ ...s, research: v })),
      syncOn: sync.on, sync,
      device: target(inChat ? current : null, !inChat), waiting: remoteWaiting,
      setDevice: (id) => inChat
        ? setChats((cs) => cs.map((c) => (c.id !== current.id ? c : { ...c, updatedAt: Date.now(), remote: { ...c.remote, device: id ?? PHONE, auto: false } })))
        : setDraftDevice(id ?? PHONE),
    };
    return (
      <>
        <MobileShell m={m} />
        {settingsTab && (
          <SettingsModal tab={settingsTab} settings={settings} setSettings={setSettings}
            providers={providers} models={anyProvider ? modelList?.models ?? [] : [DEMO]} modelErrors={modelList?.errors ?? {}}
            onSetProvider={async (id, patch) => { await window.api.setProvider(id, patch); setProviders(await window.api.providers()); await refreshModels(); }}
            chatCount={chats.length} projectCount={projects.length} onClose={() => setSettingsTab(null)}
            onClearAll={() => { stop(); setChats([]); setCurrentId(null); }} />
        )}
      </>
    );
  }

  let body;
  if (view === 'history') body = <History chats={shown} names={names} models={models} onOpen={openChat} onNew={newChat} onDelete={deleteChat} />;
  else if (view === 'plugins') body = <PluginsPage />;
  else if (view === 'library') body = <Library items={artifacts} onOpen={openArtifact} />;
  else if (view === 'projects') body = <ProjectsList projects={projects} chats={chats} onOpen={openProject} onNew={newProject} />;
  else if (view === 'project' && project) {
    body = (
      <ProjectPage project={project} chats={chats} composer={composer('p' + project.id, t('Start a chat in {name}…', { name: project.name }), project.id)}
        onChange={(patch) => updateProject(project.id, patch)} onDelete={() => deleteProject(project.id)} onOpenChat={openChat} />
    );
  } else if (current) body = <Thread chat={current} composer={composer(current.id, t('Reply…'))} hint={!!current.folder} onOpen={setPanel} onRetry={retry} />;
  else if (surface === 'code') {
    body = (
      <div className="welcome code">
        <h1>{t('Welcome, {name}', { name: settings.name === 'You' ? t('You') : settings.name })}</h1>
        {composer('code-new', t('Describe a task or ask a question'))}
      </div>
    );
  } else {
    body = (
      <div className="welcome">
        <h1><Mark size={34} className="dot" />{t(greeting())}, {settings.name === 'You' ? t('You') : settings.name}</h1>
        {composer('new', t('How can I help you today?'))}
        {/* Like the Claude app: the newest artifacts under the box, instead of suggestions. */}
        {artifacts.length > 0 && (
          <div className="recent-art">
            <div className="recent-head"><span className="muted">{t('Recent artifacts')}</span><button className="link" onClick={() => setView('library')}>{t('View all')}</button></div>
            <div className="art-grid">{artifacts.slice(0, 3).map((x, i) => <ArtCard key={i} a={x.a} sub={ago(x.at)} onOpen={() => openArtifact(x.chat.id, x.a)} />)}</div>
          </div>
        )}
        {!anyProvider && <p className="note">{t('Sample replies are on. Add a provider in')} <button className="link" onClick={() => openSettings('providers')}>{t('Settings')}</button> {t('for real answers.')}</p>}
      </div>
    );
  }

  return (
    <div className={'app' + (collapsed ? ' collapsed' : '')}>
      {!collapsed && android && <div className="drawer-backdrop" onClick={() => setCollapsed(true)} />}
      {!collapsed && (
        <Sidebar android={android} onPicked={() => { if (android) setCollapsed(true); }} chats={shown} currentId={view === 'chat' ? currentId : null} view={view} name={settings.name === 'You' ? t('You') : settings.name}
          surface={surface} onSurface={switchSurface} toggle={toggle} onNew={newChat} onOpen={openChat} onHistory={() => setView('history')} onProjects={() => setView('projects')} onPlugins={() => setView('plugins')}
          onLibrary={() => setView('library')} onRename={renameChat} onDelete={deleteChat} onPin={pinChat} renaming={renaming} setRenaming={setRenaming} onSettings={() => openSettings()} />
      )}
      <main className="main">
        <header className="topbar drag">
          {collapsed && <div className="topbar-left">{toggle}<button className="icon-btn nodrag" onClick={newChat} title={t('New chat')} aria-label={t('New chat')}><Icon d={I.plus} size={18} /></button></div>}
          {view === 'chat' && chatProject && (
            <><button className="crumb nodrag" onClick={() => openProject(chatProject.id)}><Icon d={I.folder} size={14} />{chatProject.name}</button><span className="crumb-sep">/</span></>
          )}
          <div className="title">{title}</div>
          {view === 'chat' && current && (
            <ChatMenu chat={current} className="nodrag" onPin={() => pinChat(current.id)} onDelete={() => deleteChat(current.id)}
              onRename={() => { setCollapsed(false); setRenaming(current.id); }} />
          )}
        </header>
        {body}
      </main>
      {panel && view === 'chat' && <ArtifactPanel a={panel} dark={dark} onClose={() => setPanel(null)} />}
      {trustAsk && (
        <TrustDialog folder={trustAsk} onCancel={() => setTrustAsk(null)} onTrust={() => {
          setSettings((s) => ({ ...s, trustedFolders: [...(s.trustedFolders ?? []).filter((x) => x !== trustAsk), trustAsk] }));
          useFolder(trustAsk);
          setTrustAsk(null);
        }} />
      )}
      {instrFor && <InstructionsDialog folder={instrFor} onClose={() => setInstrFor(null)} />}
      {settingsTab && (
        <SettingsModal tab={settingsTab} settings={settings} setSettings={setSettings}
          providers={providers} models={anyProvider ? modelList?.models ?? [] : [DEMO]} modelErrors={modelList?.errors ?? {}}
          onSetProvider={async (id, patch) => {
            await window.api.setProvider(id, patch);
            setProviders(await window.api.providers());
            await refreshModels();
          }}
          chatCount={chats.length} projectCount={projects.length} onClose={() => setSettingsTab(null)}
          onClearAll={() => { stop(); setChats([]); setCurrentId(null); }} />
      )}
    </div>
  );
}

/** Like Claude Code's "Trust this workspace?" before a folder is used the first time. */
function TrustDialog({ folder, onCancel, onTrust }: { folder: string; onCancel(): void; onTrust(): void }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="dialog" aria-label={t('Trust this workspace?')}>
        <h3>{t('Trust this workspace?')}</h3>
        <p>{t('Clickwhisper can read, write or run files in this folder. Only continue if you trust this workspace.')}</p>
        <code className="dialog-path">{folder}</code>
        <div className="dialog-actions">
          <button className="btn" onClick={onCancel} autoFocus>{t('Cancel')}</button>
          <button className="btn primary" onClick={onTrust}>{t('Trust workspace')}</button>
        </div>
      </div>
    </div>
  );
}

/** "Add instructions", like Claude: the folder's CLAUDE.md, which every session in it reads first. */
function InstructionsDialog({ folder, onClose }: { folder: string; onClose(): void }) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { window.api.invoke('code:readInstructions', folder).then((x) => setText(typeof x === 'string' ? x : ''), () => setText('')); }, [folder]);
  const save = () => window.api.invoke('code:writeInstructions', folder, text ?? '').then(onClose, (e) => setProblem(String(e?.message ?? e)));
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" role="dialog" aria-label={t('Instructions')}>
        <h3>{t('Instructions for {name}', { name: folder.split('/').filter(Boolean).pop() ?? folder })}</h3>
        <p className="muted">{t('Saved as CLAUDE.md in the folder. Every session in this folder reads it first.')}</p>
        <textarea className="dialog-text" value={text ?? ''} disabled={text === null} autoFocus onChange={(e) => setText(e.target.value)}
          placeholder={t('For example: answer in Greek, run the tests after every change.')} />
        {problem && <p className="problem">{problem}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>{t('Cancel')}</button>
          <button className="btn primary" onClick={save} disabled={text === null}>{t('Save')}</button>
        </div>
      </div>
    </div>
  );
}

function ArtCard({ a, sub, onOpen }: { a: Artifact; sub: string; onOpen(): void }) {
  return (
    <button className="art-card" onClick={onOpen}>
      <span className="art-thumb"><Icon d={I.file} size={22} /><small>{t(ARTIFACT_KIND[a.type])}</small></span>
      <span className="art-name">{a.title}</span>
      <span className="muted small">{sub}</span>
    </button>
  );
}

/** Like the Claude app's "Your library": every artifact made in your chats. */
function Library({ items, onOpen }: { items: { a: Artifact; chat: Chat; at: number }[]; onOpen(chatId: string, a: Artifact): void }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = items.filter((x) => !needle || x.a.title.toLowerCase().includes(needle) || x.chat.title.toLowerCase().includes(needle));
  return (
    <div className="scroll">
      <div className="history">
        <div className="history-head"><h1>{t('Your library')}</h1></div>
        <label className="search-big"><Icon d={I.search} /><input placeholder={t('Search artifacts…')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {list.length ? (
          <div className="art-grid wide">{list.map((x, i) => <ArtCard key={i} a={x.a} sub={`${x.chat.title} · ${ago(x.at)}`} onOpen={() => onOpen(x.chat.id, x.a)} />)}</div>
        ) : <p className="muted">{t(items.length ? 'No matching artifacts' : 'Artifacts you make in chats show up here.')}</p>}
      </div>
    </div>
  );
}

const ARTIFACT_KIND = { html: 'Page', markdown: 'Document', svg: 'Picture', code: 'Code', mermaid: 'Diagram' } as const;

export function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function Sidebar(p: {
  chats: Chat[]; currentId: string | null; view: View; name: string; toggle: React.ReactNode; surface: Surface; onSurface(s: Surface): void;
  onNew(): void; onOpen(id: string): void; onHistory(): void; onProjects(): void; onPlugins(): void; onLibrary(): void;
  onRename(id: string, t: string): void; onDelete(id: string): void; onPin(id: string): void; onSettings(): void;
  renaming: string | null; setRenaming(id: string | null): void;
  /** The phone: no Code and no Plugins (they need the Mac); onPicked closes the drawer after a choice. */
  android?: boolean; onPicked?(): void;
}) {
  // Like the Claude app: pinned chats first, then the rest as "Recents".
  const sorted = [...p.chats].sort((a, b) => b.updatedAt - a.updatedAt);
  const pinned = sorted.filter((c) => c.pinned), recents = sorted.filter((c) => !c.pinned);
  const row = (c: Chat) => (
    <ChatRow key={c.id} chat={c} active={c.id === p.currentId} onOpen={() => p.onOpen(c.id)} editing={p.renaming === c.id}
      onEdit={(on) => p.setRenaming(on ? c.id : null)} onRename={(t) => p.onRename(c.id, t)} onDelete={() => p.onDelete(c.id)} onPin={() => p.onPin(c.id)} />
  );
  const code = p.surface === 'code';
  return (
    <aside className="sidebar" onClick={(e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (b && !b.closest('.row-actions, .menu, .side-top, .chat-row.editing')) p.onPicked?.();
    }}>
      <div className="side-top drag">
        {p.toggle}
        {!p.android && <div className="surface-switch nodrag" role="radiogroup" aria-label={t('Mode')}>
          <button role="radio" aria-checked={!code} className={!code ? 'on' : ''} onClick={() => p.onSurface('chat')} title={t('Chat')} aria-label={t('Chat')}><Icon d={I.chats} size={16} /></button>
          <button role="radio" aria-checked={code} className={code ? 'on' : ''} onClick={() => p.onSurface('code')} title={t('Code')} aria-label={t('Code')}><Icon d={I.code} size={16} /></button>
        </div>}
      </div>
      <div className="brand">
        <img className="wm-dark" src={wordmarkDark} alt="Clickwhisper" />
        <img className="wm-light" src={wordmarkLight} alt="Clickwhisper" />
      </div>
      <button className="side-item new" onClick={p.onNew}><span className="plus"><Icon d={I.plus} size={14} /></span>{t(code ? 'New session' : 'New chat')}</button>
      <button className={'side-item' + (p.view === 'history' ? ' active' : '')} onClick={p.onHistory}><Icon d={I.search} />{t('Search')}</button>
      <button className={'side-item' + (p.view === 'projects' || p.view === 'project' ? ' active' : '')} onClick={p.onProjects}><Icon d={I.folder} />{t('Projects')}</button>
      <button className={'side-item' + (p.view === 'library' ? ' active' : '')} onClick={p.onLibrary}><Icon d={I.library} />{t('Your library')}</button>
      {!p.android && <button className={'side-item' + (p.view === 'plugins' ? ' active' : '')} onClick={p.onPlugins}><Icon d={I.plug} />{t('Plugins')}</button>}
      <div className="side-list">
        {pinned.length > 0 && <><div className="group-label">{t('Pinned')}</div>{pinned.map(row)}</>}
        {recents.length > 0 && <><div className="group-label">{t('Recents')}</div>{recents.map(row)}</>}
        {!p.chats.length && <div className="side-empty">{t(code ? 'Your sessions will show up here' : 'Your chats will show up here')}</div>}
      </div>
      <button className="side-foot" onClick={p.onSettings} title={t('Settings') + ' (⌘,)'}>
        <span className="avatar">{(p.name.trim()[0] ?? 'Y').toUpperCase()}</span>
        <span className="uname">{p.name}</span>
        <Icon d={I.sliders} />
      </button>
    </aside>
  );
}

/** A chat's actions, like the Claude app's "···": pin, rename, delete. */
export function ChatMenu({ chat, onPin, onRename, onDelete, className = '' }: { chat: Chat; onPin(): void; onRename(): void; onDelete(): void; className?: string }) {
  const [open, setOpen] = useState(false);
  useEscape(open, () => setOpen(false));
  const act = (f: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); setOpen(false); f(); };
  return (
    <span className={'picker chat-menu ' + className}>
      <button className="icon-btn small" title={t('More options')} aria-label={t('More options')} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}><Icon d={I.dots} size={16} /></button>
      {open && (
        <>
          <div className="backdrop" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div className="menu down">
            <button className="menu-item" onClick={act(onPin)}><span className="mi"><Icon d={I.pin} size={16} />{t(chat.pinned ? 'Unpin' : 'Pin')}</span></button>
            <button className="menu-item" onClick={act(onRename)}><span className="mi"><Icon d={I.pencil} size={16} />{t('Rename')}</span></button>
            <button className="menu-item danger" onClick={act(onDelete)}><span className="mi"><Icon d={I.trash} size={16} />{t('Delete')}</span></button>
          </div>
        </>
      )}
    </span>
  );
}

function ChatRow({ chat, active, editing, onEdit, onOpen, onRename, onDelete, onPin }: {
  chat: Chat; active: boolean; editing: boolean; onEdit(on: boolean): void; onOpen(): void; onRename(t: string): void; onDelete(): void; onPin(): void;
}) {
  const [val, setVal] = useState(chat.title);
  const cancel = useRef(false);
  useEffect(() => { if (editing) setVal(chat.title); }, [editing]);
  if (editing) {
    return (
      <input className="row-edit" autoFocus value={val} onChange={(e) => setVal(e.target.value)}
        onBlur={() => { if (!cancel.current && val.trim()) onRename(val.trim()); cancel.current = false; onEdit(false); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur(); }
        }} />
    );
  }
  return (
    <div className={'row' + (active ? ' active' : '')} onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <span className="row-title">{chat.title}</span>
      <span className="row-actions"><ChatMenu chat={chat} onPin={onPin} onRename={() => onEdit(true)} onDelete={onDelete} /></span>
    </div>
  );
}

/** Esc closes an open menu, like in the Claude app (and does not also stop the reply). */
export function useEscape(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [open]);
}

/* Like the Claude app's model menu: the main models with a line on what each is for, then Effort and More models. */
export const FAMILIES: [string, string][] = [
  ['fable', 'For your toughest challenges'], ['opus', 'For complex work and everyday tasks'],
  ['sonnet', 'Most efficient for simpler tasks'], ['haiku', 'Fastest for quick answers'],
];
export const EFFORTS: [string, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
/** Anthropic's default effort: medium on Opus 5.5 and Haiku 5.5, high on the others. */
export const defaultEffort = (key: string) => (/(opus|haiku)-5-5/.test(key) ? 'medium' : 'high');
export const effortName = (e: string) => t(EFFORTS.find(([x]) => x === e)?.[1] ?? 'High');

export function ModelPicker({ value, onChange, models, errors, names, onManage, effort, onEffort }: Picker) {
  const [view, setView] = useState<null | 'main' | 'effort' | 'all'>(null);
  const [q, setQ] = useState('');
  const current = models.find((m) => modelKey(m) === value);
  const label = current?.name ?? (value.slice(value.indexOf(':') + 1) || t('Choose a model'));
  const anthropic = value.startsWith('anthropic:');
  const shownEffort = effort ?? defaultEffort(value);
  // Main list: the newest model of each Claude family (the API lists newest first); with other providers, the first few.
  const claude = models.filter((m) => m.provider === 'anthropic');
  const main = claude.length
    ? FAMILIES.map(([family, desc]) => ({ m: newest(claude, family), desc })).filter((x): x is { m: Model; desc: string } => !!x.m)
    : models.slice(0, 4).map((m) => ({ m, desc: '' }));
  if (current && !main.some((x) => x.m === current)) main.unshift({ m: current, desc: '' });
  const needle = q.trim().toLowerCase();
  const shown = models.filter((m) => `${m.name} ${m.id}`.toLowerCase().includes(needle));
  const groups = [...new Set(shown.map((m) => m.provider))];
  const close = () => { setView(null); setQ(''); };
  const pick = (m: Model) => { onChange(modelKey(m)); close(); };
  useEscape(!!view, close);
  // The menu opens upwards; on the welcome screen there is little room above, so the list is made to fit the window.
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const m = menuRef.current, list = m?.querySelector<HTMLElement>('.menu-scroll');
    if (!m || !list) return;
    list.style.maxHeight = '';
    const over = 12 - m.getBoundingClientRect().top;
    if (over > 0) list.style.maxHeight = Math.max(120, list.getBoundingClientRect().height - over) + 'px';
  }, [view, shown.length]);
  return (
    <div className="picker">
      <button className="picker-btn" onClick={() => setView(view ? null : 'main')} aria-haspopup="listbox" aria-expanded={!!view}>
        {label}{anthropic && <span className="effort">{effortName(shownEffort)}</span>} <Icon d={I.chevron} size={14} />
      </button>
      {view && (
        <>
          <div className="backdrop" onClick={close} />
          <div className="menu model-menu" ref={menuRef}>
            {view === 'main' && (
              <>
                <div className="menu-scroll" role="listbox">
                  {main.map(({ m, desc }) => (
                    <button key={modelKey(m)} role="option" aria-selected={modelKey(m) === value} className="menu-item" onClick={() => pick(m)}>
                      <span><b>{m.name}</b>{desc && <small>{t(desc)}</small>}</span>
                      {modelKey(m) === value && <span className="tick"><Icon d={I.check} /></span>}
                    </button>
                  ))}
                  {!models.length && <div className="menu-empty">{t('Loading models…')}</div>}
                </div>
                <div className="menu-sep" />
                {anthropic && <button className="menu-item" onClick={() => setView('effort')}><b>{t('Effort')}</b><span className="muted">{effortName(shownEffort)} ›</span></button>}
                <button className="menu-item" onClick={() => setView('all')}><b>{t('More models')}</b><span className="muted">›</span></button>
              </>
            )}
            {view === 'effort' && (
              <div role="listbox" aria-label={t('Effort')}>
                {EFFORTS.map(([e, name]) => (
                  <button key={e} role="option" aria-selected={e === shownEffort} className="menu-item" onClick={() => { onEffort(e === defaultEffort(value) ? undefined : e); close(); }}>
                    <span><b>{t(name)}</b>{e === defaultEffort(value) && <small>{t('Default')}</small>}</span>
                    {e === shownEffort && <span className="tick"><Icon d={I.check} /></span>}
                  </button>
                ))}
              </div>
            )}
            {view === 'all' && (
              <>
                {models.length > 8 && <input className="menu-search" autoFocus placeholder={t('Search models')} value={q} onChange={(e) => setQ(e.target.value)} />}
                <div className="menu-scroll" role="listbox">
                  {groups.map((g) => (
                    <div key={g}>
                      <div className="menu-group">{names[g] ?? g}</div>
                      {shown.filter((m) => m.provider === g).map((m) => (
                        <button key={modelKey(m)} role="option" aria-selected={modelKey(m) === value} className="menu-item" onClick={() => pick(m)}>
                          <span><b>{m.name}</b>{m.name !== m.id && <small>{m.id}</small>}</span>
                          {modelKey(m) === value && <span className="tick"><Icon d={I.check} /></span>}
                        </button>
                      ))}
                    </div>
                  ))}
                  {!shown.length && <div className="menu-empty">{t(models.length ? 'No matching models' : 'Loading models…')}</div>}
                  {Object.entries(errors).map(([p, e]) => <div key={p} className="menu-error">{names[p] ?? p}: {e}</div>)}
                </div>
                <button className="menu-foot" onClick={() => { close(); onManage(); }}>{t('Manage providers…')}</button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Chat's permission mode, like the Claude app: Manual or Auto. */
const CHAT_MODES: [Mode, string, string][] = [
  ['ask', 'Manual', 'Asks before using new tools or opening new websites'],
  ['auto', 'Auto', 'Works on its own and stops to ask when something looks unsafe'],
];
function ModeButton({ mode, onMode }: { mode: Mode; onMode(m: Mode): void }) {
  const [open, setOpen] = useState(false);
  useEscape(open, () => setOpen(false));
  return (
    <div className="picker">
      <button className="picker-btn" onClick={() => setOpen(!open)} aria-expanded={open} title={t('Permission mode')}>{t(mode === 'auto' ? 'Auto' : 'Manual')}</button>
      {open && (
        <>
          <div className="backdrop" onClick={() => setOpen(false)} />
          <div className="menu mode-menu">
            <div className="menu-group">{t('Permission mode')}</div>
            {CHAT_MODES.map(([m, name, desc]) => (
              <button key={m} role="option" aria-selected={m === mode} className="menu-item" onClick={() => { onMode(m); setOpen(false); }}>
                <span><b>{t(name)}</b><small>{t(desc)}</small></span>{m === mode && <span className="tick"><Icon d={I.check} /></span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Like Claude Code's permission modes, in the same order and words. */
const MODES: [Mode, string, string][] = [
  ['auto', 'Auto', 'Does lower-risk actions on its own judgement and asks before the rest'],
  ['ask', 'Manual', 'Asks before edits and most commands'],
  ['edits', 'Accept edits', 'Edits and deletes project files without asking'],
  ['plan', 'Plan', 'Explores first and proposes a plan before editing'],
  ['bypass', 'Bypass permissions', 'Runs without asking, except for dangerous commands'],
];
const modeName = (m: Mode) => t(MODES.find(([x]) => x === m)?.[1] ?? 'Manual');
type CodeBar = {
  folder?: string; recent: string[]; mode: Mode; onMode(m: Mode): void; onChoose(f?: string): void;
  allowBypass: boolean; onAllowBypass(): void; onPlugins(): void; onInstructions?: () => void;
};
const folderName = (f: string) => f.split('/').filter(Boolean).pop() ?? f;
/** Chat's row under the box, like the Claude app: the project (new chats), the model and the permission mode. */
type ChatBar = {
  mode: Mode; onMode(m: Mode): void; onPlugins(): void; hint?: boolean; research: boolean; onResearch(v: boolean): void;
  projects?: Project[]; projectId?: string; onProject?(id?: string): void;
};

function Composer({ onSend, onStop, streaming, picker, placeholder, code, chat }: {
  onSend(t: string, a: Attachment[]): void; onStop(): void; streaming: boolean; picker: Picker; placeholder: string; code?: CodeBar; chat?: ChatBar;
}) {
  // Menus: "+", the permission modes inside it (Code), the folder, the environment and the project.
  const [menu, setMenu] = useState<null | 'plus' | 'modes' | 'folder' | 'env' | 'project'>(null);
  const [memoryOn, setMemoryOn] = useState<boolean | null>(null);
  useEffect(() => { if (menu === 'plus' && chat) window.api.invoke('memory:get').then((m) => setMemoryOn(!!m?.on), () => setMemoryOn(null)); }, [menu]);
  useEffect(() => {
    if (!code && !chat) return;
    // Like Claude: ⌘U adds files, ⌘⇧M opens the permission modes (Code), Esc closes a menu.
    const onKey = (e: KeyboardEvent) => {
      if (code && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); setMenu('modes'); }
      else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'u') { e.preventDefault(); setMenu(null); fileInput.current?.click(); }
      else if (e.key === 'Escape') setMenu((m) => { if (m) e.stopImmediatePropagation(); return null; });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [!!code, !!chat]);
  const [text, setText] = useState('');
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Like the Claude app: "/" at the start opens the commands of plugins and the skills that are on.
  const [cmds, setCmds] = useState<{ name: string; description: string; kind: string }[]>([]);
  const [pick, setPick] = useState(0);
  const [menuOff, setMenuOff] = useState(false);
  const slash = /^\/([^\s]*)$/.exec(text);
  // Loaded each time the menu opens (also when the "/…" text arrives at once, e.g. pasted).
  useEffect(() => { if (slash) window.api.invoke('commands:list').then((c) => setCmds(c as typeof cmds), () => setCmds([])); }, [!!slash]);
  const matches = slash && !menuOff ? cmds.filter((c) => c.name.includes(slash[1].toLowerCase())).slice(0, 8) : [];
  const choose = (name: string) => { setText(`/${name} `); setPick(0); ref.current?.focus(); };
  const add = async (files: FileList) => {
    const r = await readAll(files);
    setAtts((a) => [...a, ...r.ok]);
    setProblem(r.problem);
  };
  const dragging = useFileDrop(add);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 240) + 'px'; }
  }, [text]);
  const ready = (!!text.trim() || atts.length > 0) && !streaming && (!code || !!code.folder);
  const submit = () => { if (!ready) return; onSend(text.trim(), atts); setText(''); setAtts([]); setProblem(''); };
  const close = () => setMenu(null);
  const box = (
    <div className={'composer' + (dragging ? ' dragging' : '')}>
      {dragging && <div className="drop-hint">{t('Drop images or text files to attach')}</div>}
      {atts.length > 0 && <div className="atts">{atts.map((a, i) => <AttachmentChip key={i} a={a} onRemove={() => setAtts((x) => x.filter((_, j) => j !== i))} />)}</div>}
      <textarea ref={ref} rows={1} value={text} autoFocus placeholder={placeholder} aria-label={t('Message')}
        onChange={(e) => { setText(e.target.value); setPick(0); setMenuOff(false); }}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
        onKeyDown={(e) => {
          if (matches.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return; }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { e.preventDefault(); choose(matches[Math.min(pick, matches.length - 1)].name); return; }
            if (e.key === 'Escape') { e.preventDefault(); setMenuOff(true); return; }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
        }} />
      {matches.length > 0 && (
        <div className="slash-menu" role="listbox" aria-label={t('Commands')}>
          {matches.map((c, i) => (
            <button key={c.name} role="option" aria-selected={i === pick} className={'slash-item' + (i === pick ? ' active' : '')}
              onMouseDown={(e) => { e.preventDefault(); choose(c.name); }}>
              <b>/{c.name}</b><span className="muted">{c.kind === 'skill' ? t('Skill') : t('Command')} · {c.description}</span>
            </button>
          ))}
        </div>
      )}
      {problem && <div className="problem">{problem}</div>}
      <div className="composer-bar">
        <div className="bar-left">
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }} />
          {code || chat ? (
            <div className="picker">
              <button className="icon-btn" title={t('Add files, folders and more')} aria-label={t('Add files, folders and more')} aria-expanded={menu === 'plus' || menu === 'modes'}
                onClick={() => setMenu(menu === 'plus' ? null : 'plus')}><Icon d={I.plus} size={18} /></button>
              {(menu === 'plus' || menu === 'modes') && (
                <>
                  <div className="backdrop" onClick={close} />
                  <div className="menu plus-menu">
                    {menu === 'plus' && chat ? (
                      <>
                        <button className="menu-item" onClick={() => { close(); fileInput.current?.click(); }}><span className="mi"><Icon d={I.upload} size={16} />{t('Upload')}</span>{window.api.platform === 'mac' && <span className="muted">⌘U</span>}</button>
                        {window.api.platform === 'mac' && <button className="menu-item" onClick={() => { close(); chat.onPlugins(); }}><span className="mi"><Icon d={I.plug} size={16} />{t('Plugins')}</span><Icon d={I.right} size={14} /></button>}
                        <button className="menu-item" role="menuitemcheckbox" aria-checked={!!memoryOn} disabled={memoryOn === null}
                          onClick={() => window.api.invoke('memory:setOn', !memoryOn).then(() => setMemoryOn(!memoryOn))}>
                          <span className="mi"><Icon d={I.brain} size={16} />{t('Memory')}</span>{memoryOn && <span className="tick"><Icon d={I.check} /></span>}
                        </button>
                        <div className="menu-sep" />
                        <button className="menu-item" role="menuitemcheckbox" aria-checked={chat.research} onClick={() => { close(); chat.onResearch(!chat.research); }}>
                          <span className="mi"><Icon d={I.research} size={16} />{t('Research')}</span>{chat.research && <span className="tick"><Icon d={I.check} /></span>}
                        </button>
                      </>
                    ) : menu === 'plus' && code ? (
                      <>
                        <button className="menu-item" onClick={() => { close(); fileInput.current?.click(); }}><span className="mi"><Icon d={I.clip} size={16} />{t('Add files or photos')}</span><span className="muted">⌘U</span></button>
                        <button className="menu-item" onClick={() => { close(); code.onChoose(); }}><span className="mi"><Icon d={I.folder} size={16} />{t('Add folder')}</span></button>
                        <button className="menu-item" onClick={() => { close(); setText('/'); ref.current?.focus(); }}><span className="mi"><Icon d={I.slash} size={16} />{t('Slash commands')}</span></button>
                        <button className="menu-item" onClick={() => { close(); code.onPlugins(); }}><span className="mi"><Icon d={I.plug} size={16} />{t('Plugins')}</span><Icon d={I.right} size={14} /></button>
                        <button className="menu-item" onClick={() => setMenu('modes')}><span className="mi"><Icon d={I.shield} size={16} />{t('Permission mode')}</span><span className="muted">{modeName(code.mode)} ›</span></button>
                      </>
                    ) : code && (
                      <>
                        {MODES.filter(([m]) => m !== 'bypass' || code.allowBypass).map(([m, name, desc]) => (
                          <button key={m} role="option" aria-selected={m === code.mode} className="menu-item" onClick={() => { code.onMode(m); close(); }}>
                            <span><b>{t(name)}{m === 'auto' && <span className="badge">{t('Default')}</span>}</b><small>{t(desc)}</small></span>
                            {m === code.mode && <span className="tick"><Icon d={I.check} /></span>}
                          </button>
                        ))}
                        {!code.allowBypass && <button className="menu-foot" onClick={() => { close(); code.onAllowBypass(); }}>{t('Allow “Bypass permissions” in Settings')}</button>}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : null}
          {chat?.research && <button className="research-chip" onClick={() => chat.onResearch(false)} title={t('Turn off Research')}><Icon d={I.research} size={14} />{t('Research')}<Icon d={I.x} size={12} /></button>}
          {code || chat ? null : (
            <>
              <button className="icon-btn" title={t('Attach images or text files')} aria-label={t('Attach images or text files')} onClick={() => fileInput.current?.click()}><Icon d={I.clip} size={18} /></button>
              <ModelPicker {...picker} />
            </>
          )}
        </div>
        {streaming
          ? <button className="send stop" onClick={onStop} aria-label={t('Stop')} title={t('Stop (Esc)')}><span className="stop-square" /></button>
          : <button className="send" disabled={!ready} onClick={submit} aria-label={t('Send')}><Icon d={I.arrowUp} size={18} /></button>}
      </div>
    </div>
  );
  if (chat) {
    const project = chat.projects?.find((p) => p.id === chat.projectId);
    return (
      <div className="code-composer">
        {box}
        <div className="code-row">
          {chat.onProject && (
            <div className="picker">
              <button className="picker-btn" onClick={() => setMenu(menu === 'project' ? null : 'project')} aria-expanded={menu === 'project'}>
                {project ? <><Icon d={I.folder} size={14} />{project.name}</> : t('Project')} <Icon d={I.chevron} size={14} />
              </button>
              {menu === 'project' && (
                <>
                  <div className="backdrop" onClick={close} />
                  <div className="menu">
                    <div className="menu-scroll">
                      {project && <button className="menu-item" onClick={() => { close(); chat.onProject!(undefined); }}><b>{t('No project')}</b></button>}
                      {(chat.projects ?? []).map((p) => (
                        <button key={p.id} className="menu-item" onClick={() => { close(); chat.onProject!(p.id); }}>
                          <span className="mi"><Icon d={I.folder} size={16} />{p.name}</span>{p.id === chat.projectId && <span className="tick"><Icon d={I.check} /></span>}
                        </button>
                      ))}
                      {!chat.projects?.length && <div className="menu-empty">{t('No projects yet')}</div>}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          {chat.hint && <span className="row-hint">{t('Clickwhisper can make mistakes. Double-check important answers.')}</span>}
          <span className="code-row-gap" />
          <ModelPicker {...picker} />
          <ModeButton mode={chat.mode} onMode={chat.onMode} />
        </div>
      </div>
    );
  }
  if (!code) return box;
  // Like Claude Code: under the box, the folder, where it runs, and the model.
  return (
    <div className="code-composer">
      {box}
      <div className="code-row">
        <div className="picker">
          <button className="picker-btn" onClick={() => setMenu(menu === 'folder' ? null : 'folder')} aria-expanded={menu === 'folder'} title={code.folder}>
            <Icon d={I.folder} size={14} />{code.folder ? folderName(code.folder) : t('Choose folder')} <Icon d={I.chevron} size={14} />
          </button>
          {menu === 'folder' && (
            <>
              <div className="backdrop" onClick={close} />
              <div className="menu">
                {code.recent.length > 0 && <div className="menu-group">{t('Recent')}</div>}
                {code.recent.map((f) => (
                  <button key={f} className="menu-item" title={f} onClick={() => { close(); code.onChoose(f); }}>
                    <span><b>{folderName(f)}</b><small>{f}</small></span>{f === code.folder && <span className="tick"><Icon d={I.check} /></span>}
                  </button>
                ))}
                <button className="menu-foot" onClick={() => { close(); code.onChoose(); }}>{t('Open folder…')}</button>
              </div>
            </>
          )}
        </div>
        <div className="picker">
          <button className="picker-btn" onClick={() => setMenu(menu === 'env' ? null : 'env')} aria-expanded={menu === 'env'}>
            <Icon d={I.laptop} size={14} />{t('Local')} <Icon d={I.chevron} size={14} />
          </button>
          {menu === 'env' && (
            <>
              <div className="backdrop" onClick={close} />
              <div className="menu">
                <button className="menu-item" onClick={close}><span><b>{t('Local')}</b><small>{t('Runs on this Mac')}</small></span><span className="tick"><Icon d={I.check} /></span></button>
              </div>
            </>
          )}
        </div>
        <span className="code-row-gap" />
        <ModelPicker {...picker} />
      </div>
      {code.onInstructions && (
        <button className="link-row" onClick={code.onInstructions}><Icon d={I.note} size={16} />{t('Add instructions')}</button>
      )}
    </div>
  );
}

export function Thread({ chat, composer, hint, onOpen, onRetry }: { chat: Chat; composer: React.ReactNode; hint: boolean; onOpen(a: Artifact): void; onRetry(): void }) {
  const scroll = useRef<HTMLDivElement>(null);
  const last = chat.messages[chat.messages.length - 1];
  const stick = useRef(true);
  useEffect(() => { stick.current = true; }, [chat.id]);
  useEffect(() => { if (stick.current) scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [chat.id, chat.messages.length, last?.text]);
  return (
    <>
      <div className="scroll" ref={scroll}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        <div className="thread">{chat.messages.map((m, i) => <Message key={i} m={m} onOpen={onOpen} onRetry={i === chat.messages.length - 1 ? onRetry : undefined} />)}</div>
      </div>
      <div className="composer-wrap">
        {composer}
        {hint && <div className="hint">{t('Clickwhisper can make mistakes. Double-check important answers.')}</div>}
      </div>
    </>
  );
}

function Message({ m, onOpen, onRetry }: { m: Msg; onOpen(a: Artifact): void; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  // Like the Claude app's "read aloud": the Mac's own voice reads the reply.
  const speak = () => {
    if (speaking) { speechSynthesis.cancel(); setSpeaking(false); return; }
    const u = new SpeechSynthesisUtterance(m.text.replace(/[#*_`>|]/g, ''));
    u.lang = document.documentElement.lang || navigator.language;
    u.onend = u.onerror = () => setSpeaking(false);
    speechSynthesis.cancel(); speechSynthesis.speak(u); setSpeaking(true);
  };
  if (m.role === 'user') {
    return (
      <div className="msg user">
        {m.attachments && <div className="atts">{m.attachments.map((a, i) => <AttachmentChip key={i} a={a} />)}</div>}
        {m.text && <div className="bubble">{m.text}</div>}
      </div>
    );
  }
  const legacyError = m.error === true;
  return (
    <div className="msg assistant">
      <Mark size={22} className={'mark' + (m.streaming ? ' pulse' : '')} />
      <div className="body">
        {m.streaming && !m.text && !m.tools?.length && <div className="typing"><i /><i /><i /></div>}
        {!legacyError && segments(m).map((seg, i, all) => typeof seg === 'string'
          ? <Markdown key={i} text={seg + (m.streaming && i === all.length - 1 ? ' ▍' : '')} cites={m.cites} />
          : <ToolBlock key={seg.id} t={seg} live={!!m.streaming} onOpen={onOpen} />)}
        {m.todos && m.todos.length > 0 && <Todos todos={m.todos} />}
        {(legacyError || typeof m.error === 'string') && <div className="problem">{legacyError ? m.text : m.error}</div>}
        {m.stopped && <div className="muted small">{t('Stopped')}</div>}
        {!m.streaming && m.text && (
          <div className="msg-actions">
            <button className="icon-btn small" title={t('Copy')} aria-label={t('Copy')}
              onClick={() => navigator.clipboard.writeText(m.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}>
              <Icon d={copied ? I.check : I.copy} size={14} />
            </button>
            <button className={'icon-btn small' + (speaking ? ' on' : '')} title={t(speaking ? 'Stop reading' : 'Read aloud')} aria-label={t(speaking ? 'Stop reading' : 'Read aloud')} onClick={speak}>
              <Icon d={I.speaker} size={14} />
            </button>
            {onRetry && <button className="icon-btn small" title={t('Retry')} aria-label={t('Retry')} onClick={onRetry}><Icon d={I.retry} size={14} /></button>}
          </div>
        )}
      </div>
    </div>
  );
}

const DIFF = '@@diff ';
/** A file change like Claude Code shows it: added lines green, removed red, hunks separated. */
function DiffView({ text }: { text: string }) {
  const [file, ...lines] = text.slice(DIFF.length).split('\n');
  return (
    <div className="diff">
      <div className="diff-file">{file}</div>
      <pre>{lines.map((l, i) => (
        <div key={i} className={l.startsWith('@@') ? 'd-hunk' : l[0] === '+' ? 'd-add' : l[0] === '-' ? 'd-del' : 'd-ctx'}>{l.startsWith('@@') ? '⋯' : l.slice(1) || ' '}</div>
      ))}</pre>
    </div>
  );
}
const stepLine = (s: string) => (s.startsWith(DIFF) ? t('Changed {name}', { name: s.slice(DIFF.length).split('\n')[0] }) : step(s));

/** Like Claude Code's todo list: what is done, being done and left, kept up to date while it works. */
function Todos({ todos }: { todos: Todo[] }) {
  const done = todos.filter((x) => x.status === 'completed').length;
  return (
    <div className="todos">
      <div className="todos-head">{t('Tasks')} · {done}/{todos.length}</div>
      {todos.map((x, i) => (
        <div key={i} className={'todo ' + x.status}><span className="todo-box">{x.status === 'completed' ? '✓' : x.status === 'in_progress' ? '◐' : ''}</span>{x.content}</div>
      ))}
    </div>
  );
}

function ToolBlock({ t: r, live, onOpen }: { t: ToolRun; live: boolean; onOpen(a: Artifact): void }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState('');
  // A group stays live while the reply runs, even between its tool calls.
  const running = live && (r.group || !r.done);
  const last = r.steps[r.steps.length - 1];
  // Like the Claude app: while it works, the line ticks the time it has taken.
  const [, tick] = useState(0);
  useEffect(() => { if (!running || !r.t0) return; const i = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(i); }, [running, r.t0]);
  const secs = r.t0 ? Math.max(0, Math.round((Date.now() - r.t0) / 1000)) : 0;
  const took = secs >= 60 ? t('{n} min', { n: Math.floor(secs / 60) }) + ' ' + t('{n} s', { n: secs % 60 }) : t('{n} s', { n: secs });
  const done = summary(r.titles ?? (r.title ? [r.title] : []));
  const answer = (a: 'once' | 'always' | 'deny') => { if (!r.ask) return; setSent(r.ask.tok); window.api.answer(r.ask.tok, a); };
  if (r.kind === 'artifact' && r.artifact) {
    const a = r.artifact;
    return (
      <button className="artifact-card" onClick={() => onOpen(a)}>
        <span className="artifact-icon"><Icon d={I.file} size={18} /></span>
        <span><b>{a.title}</b><small>{t(ARTIFACT_KIND[a.type])}{a.language ? ` · ${a.language}` : ''} · {t('Click to open')}</small></span>
      </button>
    );
  }
  return (
    <>
      <div className={'tool' + (r.done && !r.done.ok ? ' failed' : '')}>
        <button className="tool-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className={'tool-dot' + (running ? ' pulse' : r.done && !r.done.ok ? ' bad' : r.done ? ' good' : '')} />
          {r.kind === 'search' ? (
            <>
              <b>{t(running ? 'Searching the web…' : 'Searched the web')}</b>
              {r.steps[0] && <span className="muted">· {r.steps[0]}</span>}
              {r.done && !r.done.ok && <span className="muted">· {t('didn’t finish')}</span>}
            </>
          ) : (
            <>
              {/* Like the Claude app: while working, the step running now and the time; afterwards, what was done ("Ran 2 commands, read 1 file"). */}
              {running ? (
                <><b>{last ? stepLine(last) : label(r.title) || t('Use Chrome')}</b>{r.t0 && <span className="muted tool-sub">{took}</span>}</>
              ) : (
                <><b>{done || label(r.title) || t('Use Chrome')}</b>
                  <span className="muted tool-sub">{!done && r.task && !r.group ? '· ' + step(r.task) : ''}{r.done && !r.done.ok ? ' · ' + t('didn’t finish') : ''}</span></>
              )}
            </>
          )}
          <Icon d={I.chevron} size={14} />
        </button>
        {open && r.kind === 'search' ? (
          <div className="tool-body">
            <ol>{(r.done?.links ?? []).map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.title}</a></li>)}</ol>
            {r.done?.text && <div className="tool-result">{r.done.text}</div>}
          </div>
        ) : open ? (
          <div className="tool-body">
            {r.task && <div className="tool-task">{step(r.task)}</div>}
            <ol>{r.steps.map((s, i) => <li key={i}>{s.startsWith(DIFF) ? <DiffView text={s} /> : step(s)}</li>)}</ol>
            {r.done && <div className="tool-result">{r.done.text}</div>}
          </div>
        ) : null}
      </div>
      {live && r.ask && (
        <div className="ask" role="group" aria-label={t('Permission')}>
          <b>{label(r.ask.title)}</b>
          {r.ask.text && (r.ask.text.startsWith(DIFF) ? <DiffView text={r.ask.text} /> : r.ask.title.t === 'Carry out this plan?' ? <div className="ask-plan"><Markdown text={r.ask.text} /></div> : <p>{step(r.ask.text)}</p>)}
          <div className="ask-btns">
            <button className="btn primary" disabled={sent === r.ask.tok} onClick={() => answer('once')}>{t('Allow')}</button>
            {r.ask.always && <button className="btn" disabled={sent === r.ask.tok} onClick={() => answer('always')}>{label(r.ask.always)}</button>}
            <button className="btn" disabled={sent === r.ask.tok} onClick={() => answer('deny')}>{t('Deny')}</button>
          </div>
        </div>
      )}
    </>
  );
}

export function History({ chats, names, models, onOpen, onNew, onDelete }: { chats: Chat[]; names: Record<string, string>; models: Model[]; onOpen(id: string): void; onNew(): void; onDelete(id: string): void }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = [...chats]
    .filter((c) => !needle || c.title.toLowerCase().includes(needle) || c.messages.some((m) => m.text.toLowerCase().includes(needle)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const modelName = (v: string) => models.find((m) => modelKey(m) === v)?.name ?? v.slice(v.indexOf(':') + 1);
  return (
    <div className="scroll">
      <div className="history">
        <div className="history-head">
          <h1>{t('Your chats')}</h1>
          <button className="btn primary" onClick={onNew}><Icon d={I.plus} size={14} />{t('New chat')}</button>
        </div>
        <label className="search-big"><Icon d={I.search} /><input autoFocus placeholder={t('Search your chats…')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="count">{count(list.length, '1 chat', '{n} chats')}{needle && t(' matching “{name}”', { name: q.trim() })}</div>
        {list.map((c) => (
          <div key={c.id} className="history-row" role="button" tabIndex={0} onClick={() => onOpen(c.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(c.id)}>
            <div>
              <div className="h-title">{c.title}</div>
              <div className="h-sub">{c.model.startsWith('demo:') ? names.demo : modelName(c.model)} · {t('Last message {name}', { name: ago(c.updatedAt) })}</div>
            </div>
            <button className="icon-btn" title={t('Delete')} aria-label={t('Delete')} onClick={(e) => { e.stopPropagation(); onDelete(c.id); }}><Icon d={I.trash} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
