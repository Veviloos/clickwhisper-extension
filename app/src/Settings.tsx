import { useEffect, useState } from 'react';
import type { Model, Provider, Settings, Theme } from './types';
import { cleanError, Icon, I } from './ui';

export type Tab = 'general' | 'appearance' | 'providers' | 'data';
export const modelKey = (m: Model) => `${m.provider}:${m.id}`;

function ProviderRow({ p, error, count, onSave }: { p: Provider; error?: string; count: number; onSave(patch: { key?: string | null; url?: string | null }): Promise<void> }) {
  const [url, setUrl] = useState(p.url || (p.id === 'ollama' ? p.base : ''));
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState('');
  const save = async (patch: { key?: string | null; url?: string | null }) => {
    try { await onSave(patch); setKey(''); setMsg(''); } catch (e) { setMsg(cleanError(e)); }
  };
  const canSave = !!key.trim() || (p.needsUrl && !!url.trim() && url.trim() !== p.url);
  return (
    <div className={'provider' + (p.configured ? ' on' : '')}>
      <div className="provider-head">
        <b>{p.name}</b>
        <span className="status">{!p.configured ? 'Not set up' : error ? 'Can’t load models' : `Connected · ${count} ${count === 1 ? 'model' : 'models'}`}</span>
      </div>
      <div className="key-row">
        {p.needsUrl && <input aria-label={`${p.name} address`} placeholder={p.id === 'compat' ? 'https://your-server.example/v1' : 'http://localhost:11434'} value={url} onChange={(e) => setUrl(e.target.value)} />}
        {(p.needsKey || p.id === 'compat') && (
          <input type="password" aria-label={`${p.name} API key`} value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={p.hasKey ? 'Key saved · paste to replace' : p.needsKey ? 'API key' : 'API key (optional)'} />
        )}
        <button className="btn primary" disabled={!canSave} onClick={() => save({ ...(p.needsUrl ? { url } : {}), ...(key.trim() ? { key } : {}) })}>Save</button>
        {(p.hasKey || !!p.url) && <button className="btn" onClick={() => { setUrl(p.id === 'ollama' ? p.base : ''); save({ key: null, url: null }); }}>Remove</button>}
      </div>
      {(msg || (p.configured && error)) && <p className="problem">{msg || error}</p>}
    </div>
  );
}

export function SettingsModal(p: {
  tab: Tab; settings: Settings; setSettings(s: Settings): void;
  providers: Provider[]; models: Model[]; modelErrors: Record<string, string>; onSetProvider(id: string, patch: { key?: string | null; url?: string | null }): Promise<void>;
  chatCount: number; projectCount: number; onClose(): void; onClearAll(): void;
}) {
  const [tab, setTab] = useState<Tab>(p.tab);
  const set = (patch: Partial<Settings>) => p.setSettings({ ...p.settings, ...patch });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });
  const themes: [Theme, string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match system']];
  const name = (id: string) => p.providers.find((x) => x.id === id)?.name ?? 'Sample replies';
  const byProvider = [...new Set(p.models.map((m) => m.provider))].map((id) => [id, p.models.filter((m) => m.provider === id)] as const);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal" role="dialog" aria-label="Settings">
        <nav className="modal-nav">
          <h2>Settings</h2>
          {(['general', 'appearance', 'providers', 'data'] as const).map((t) => (
            <button key={t} className={'nav-item' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          <div className="version">Clickwhisper 0.2.0</div>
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
              <p className="muted">Shortcuts: ⌘N new chat · ⌘, settings · ⌘\ show or hide the sidebar · Shift+Return new line · Esc stop a reply</p>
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
          {tab === 'providers' && (
            <>
              <h3>Providers</h3>
              <p className="muted">Add the services you use. Keys are encrypted in your Mac’s keychain and only sent to their own service. Without any provider, Clickwhisper gives sample replies.</p>
              {p.providers.map((x) => (
                <ProviderRow key={x.id + x.url + x.hasKey} p={x} error={p.modelErrors[x.id]} count={p.models.filter((m) => m.provider === x.id).length}
                  onSave={(patch) => p.onSetProvider(x.id, patch)} />
              ))}
              <h3>Default model for new chats</h3>
              <select className="select" value={p.settings.defaultModel} onChange={(e) => set({ defaultModel: e.target.value })}>
                {!p.models.some((m) => modelKey(m) === p.settings.defaultModel) && <option value={p.settings.defaultModel}>Choose a model…</option>}
                {byProvider.map(([id, ms]) => (
                  <optgroup key={id} label={name(id)}>{ms.map((m) => <option key={modelKey(m)} value={modelKey(m)}>{m.name}</option>)}</optgroup>
                ))}
              </select>
            </>
          )}
          {tab === 'data' && (
            <>
              <h3>Data</h3>
              <p className="muted">Your chats and projects are stored only on this Mac. You have {p.chatCount} {p.chatCount === 1 ? 'chat' : 'chats'} and {p.projectCount} {p.projectCount === 1 ? 'project' : 'projects'}.</p>
              <button className="btn danger" disabled={!p.chatCount}
                onClick={() => confirm('Delete all chats? Projects stay. This can’t be undone.') && p.onClearAll()}>Delete all chats</button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
