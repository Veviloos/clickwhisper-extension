import { useEffect, useState } from 'react';
import type { Model, Provider, Settings, Theme } from './types';
import { cleanError, Icon, I, confirmIt } from './ui';
import { count, t } from './i18n';
import { MemoryTab } from './MemoryTab';
import { SyncTab } from './SyncTab';

export type Tab = 'general' | 'appearance' | 'providers' | 'code' | 'memory' | 'sync' | 'data';
export const modelKey = (m: Model) => `${m.provider}:${m.id}`;

function ProviderRow({ p, error, count: n, onSave }: { p: Provider; error?: string; count: number; onSave(patch: { key?: string | null; url?: string | null }): Promise<void> }) {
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
        <span className="status">{!p.configured ? t('Not set up') : error ? t('Can’t load models') : count(n, 'Connected · 1 model', 'Connected · {n} models')}</span>
      </div>
      <div className="key-row">
        {p.needsUrl && <input aria-label={t('{name} address', { name: p.name })} placeholder={p.id === 'compat' ? 'https://your-server.example/v1' : 'http://localhost:11434'} value={url} onChange={(e) => setUrl(e.target.value)} />}
        {(p.needsKey || p.id === 'compat') && (
          <input type="password" aria-label={t('{name} API key', { name: p.name })} value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={t(p.hasKey ? 'Key saved · paste to replace' : p.needsKey ? 'API key' : 'API key (optional)')} />
        )}
        <button className="btn primary" disabled={!canSave} onClick={() => save({ ...(p.needsUrl ? { url } : {}), ...(key.trim() ? { key } : {}) })}>{t('Save')}</button>
        {(p.hasKey || !!p.url) && <button className="btn" onClick={() => { setUrl(p.id === 'ollama' ? p.base : ''); save({ key: null, url: null }); }}>{t('Remove')}</button>}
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
  const [version, setVersion] = useState('');
  useEffect(() => { window.api.invoke('app:version').then((v) => setVersion(String(v)), () => {}); }, []);
  const set = (patch: Partial<Settings>) => p.setSettings({ ...p.settings, ...patch });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });
  const themes: [Theme, string][] = [['light', t('Light')], ['dark', t('Dark')], ['system', t('Match system')]];
  const name = (id: string) => p.providers.find((x) => x.id === id)?.name ?? t('Sample replies');
  const byProvider = [...new Set(p.models.map((m) => m.provider))].map((id) => [id, p.models.filter((m) => m.provider === id)] as const);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal" role="dialog" aria-label={t('Settings')}>
        <nav className="modal-nav">
          <h2>{t('Settings')}</h2>
          {(['general', 'appearance', 'providers', 'code', 'memory', 'sync', 'data'] as const).filter((x) => x !== 'code' || window.api.platform === 'mac').map((x) => (
            <button key={x} className={'nav-item' + (tab === x ? ' active' : '')} onClick={() => setTab(x)}>{t(x[0].toUpperCase() + x.slice(1))}</button>
          ))}
          <div className="version">Clickwhisper {version}</div>
        </nav>
        <section className="modal-body">
          <button className="icon-btn close" onClick={p.onClose} aria-label={t('Close')}><Icon d={I.x} size={18} /></button>
          {tab === 'general' && (
            <>
              <h3>{t('General')}</h3>
              <label className="field">
                <span>{t('What should Clickwhisper call you?')}</span>
                <input value={p.settings.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label className="field">
                <span>{t('Language')}</span>
                <select className="select" value={p.settings.language} onChange={(e) => set({ language: e.target.value === 'el' ? 'el' : 'en' })}>
                  <option value="en">English</option>
                  <option value="el">Ελληνικά</option>
                </select>
              </label>
              <p className="muted">{t('Shortcuts: ⌘N new chat · ⌘, settings · ⌘\\ show or hide the sidebar · Shift+Return new line · Esc stop a reply')}</p>
            </>
          )}
          {tab === 'appearance' && (
            <>
              <h3>{t('Appearance')}</h3>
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
              <h3>{t('Providers')}</h3>
              <p className="muted">{t('Add the services you use. Keys are encrypted in your Mac’s keychain and only sent to their own service. Without any provider, Clickwhisper gives sample replies.')}</p>
              {p.providers.map((x) => (
                <ProviderRow key={x.id + x.url + x.hasKey} p={x} error={p.modelErrors[x.id]} count={p.models.filter((m) => m.provider === x.id).length}
                  onSave={(patch) => p.onSetProvider(x.id, patch)} />
              ))}
              <h3>{t('Default model for new chats')}</h3>
              <select className="select" value={p.settings.defaultModel} onChange={(e) => set({ defaultModel: e.target.value })}>
                {!p.models.some((m) => modelKey(m) === p.settings.defaultModel) && <option value={p.settings.defaultModel}>{t('Choose a model…')}</option>}
                {byProvider.map(([id, ms]) => (
                  <optgroup key={id} label={name(id)}>{ms.map((m) => <option key={modelKey(m)} value={modelKey(m)}>{m.name}</option>)}</optgroup>
                ))}
              </select>
            </>
          )}
          {tab === 'code' && (
            <>
              <h3>{t('Code')}</h3>
              <label className="toggle-row">
                <input type="checkbox" checked={!!p.settings.allowBypass} onChange={(e) => set({ allowBypass: e.target.checked })} />
                <span><b>{t('Allow “Bypass permissions”')}</b><br /><span className="muted">{t('Adds “Bypass permissions” to the permission modes. In that mode Clickwhisper changes files and runs commands without asking (dangerous commands still ask). Use it only in folders you can restore.')}</span></span>
              </label>
              <h3>{t('Trusted folders')}</h3>
              {(p.settings.trustedFolders ?? []).length ? (
                <div className="folder-list">
                  {(p.settings.trustedFolders ?? []).map((f) => (
                    <div key={f}><span>{f}</span><button className="btn" onClick={() => set({ trustedFolders: (p.settings.trustedFolders ?? []).filter((x) => x !== f) })}>{t('Remove')}</button></div>
                  ))}
                </div>
              ) : <p className="muted">{t('No folders yet. Clickwhisper asks before it works in a folder for the first time.')}</p>}
            </>
          )}
          {tab === 'memory' && <MemoryTab />}
          {tab === 'sync' && <SyncTab />}
          {tab === 'data' && (
            <>
              <h3>{t('Data')}</h3>
              <p className="muted">{t(window.api.platform === 'mac' ? 'Your chats and projects are stored on this Mac (and on your sync server, encrypted, if Sync is on). You have {name}.' : 'Your chats and projects are stored on this phone (and on your sync server, encrypted, if Sync is on). You have {name}.', { name: count(p.chatCount, '1 chat', '{n} chats') + t(' and ') + count(p.projectCount, '1 project', '{n} projects') })}</p>
              <button className="btn danger" disabled={!p.chatCount}
                onClick={() => confirmIt(t('Delete all chats? Projects stay. This can’t be undone.'), t('Delete')) && p.onClearAll()}>{t('Delete all chats')}</button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
