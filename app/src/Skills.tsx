import { useEffect, useState } from 'react';
import { count, t } from './i18n';
import { ConnectorsTab } from './Connectors';
import { cleanError, confirmIt } from './ui';

type Skill = { key: string; name: string; description: string; source: string; enabled: boolean };
type Plugin = { name: string; description: string; version: string; enabled: boolean; skills: number; commands: number; connectors: number };

/** Hook: a list from the main process, reloaded after each change, with one message line for errors or what was added. */
function useList<T>(channel: string) {
  const [rows, setRows] = useState<T[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => window.api.invoke(channel).then((r) => setRows(r as T[]), () => {});
  useEffect(() => {
    load();
    // A plugin brings skills and connectors: every section reloads when one is added, removed or switched.
    window.addEventListener('cw-capabilities', load);
    return () => window.removeEventListener('cw-capabilities', load);
  }, []);
  const run = async (ch: string, ...a: unknown[]): Promise<unknown> => {
    setBusy(true);
    try { const r = await window.api.invoke(ch, ...a); setMsg(''); return r; } catch (e) { setMsg(cleanError(e)); return null; } finally { setBusy(false); window.dispatchEvent(new Event('cw-capabilities')); }
  };
  return { rows, msg, setMsg, busy, run };
}
const added = (names: unknown) => (Array.isArray(names) && names.length ? t('Added: {name}', { name: names.join(', ') }) : '');

function SkillRow({ s, run }: { s: Skill; run(ch: string, ...a: unknown[]): Promise<unknown> }) {
  return (
    <div className="memory-row">
      <span>{s.source ? s.name : s.key}<small>{s.description}</small></span>
      <span className="row-actions">
        <label className="toggle" title={t(s.enabled ? 'Turn off' : 'Turn on')}>
          <input type="checkbox" checked={s.enabled} onChange={(e) => run('skills:toggle', s.key, e.target.checked)} />
        </label>
        {!s.source && <button className="btn" onClick={() => confirmIt(t('Remove the skill “{name}”?', { name: s.key }), t('Remove')) && run('skills:remove', s.key)}>{t('Remove')}</button>}
      </span>
    </div>
  );
}

/** Plugins page → Skills: your own skills and the plugins' skills, each with an on/off switch. */
export function SkillsSection() {
  const { rows, msg, setMsg, busy, run } = useList<Skill>('skills:list');
  return (
    <>
      <div className="section-head">
        <h3>{t('Skills')}</h3>
        <button className="btn" disabled={busy} onClick={async () => setMsg(added(await run('skills:add')))}>+ {t('Add a skill (.skill, .zip or folder)')}</button>
      </div>
      <p className="muted">{t('Skills are folders of instructions for a kind of task. Clickwhisper reads a skill only when a task needs it.')}</p>
      {!rows.length && <p className="muted">{t('No skills yet.')}</p>}
      {rows.filter((s) => !s.source).map((s) => <SkillRow key={s.key} s={s} run={run} />)}
      {/* A plugin's skills fold under one line, so a big plugin does not push everything else away. */}
      {[...new Set(rows.filter((s) => s.source).map((s) => s.source))].map((src) => {
        const list = rows.filter((s) => s.source === src);
        return (
          <details key={src} className="skill-group">
            <summary>{t('from {name}', { name: src })} · {count(list.length, '1 skill', '{n} skills')}</summary>
            {list.map((s) => <SkillRow key={s.key} s={s} run={run} />)}
          </details>
        );
      })}
      {msg && <p className={msg.startsWith(t('Added: {name}', { name: '' })) ? 'muted' : 'problem'}>{msg}</p>}
    </>
  );
}

/** Plugins page → Plugins: bundles of skills, "/" commands and connectors. */
export function PluginsSection() {
  const { rows, msg, setMsg, busy, run } = useList<Plugin>('plugins:list');
  const [repo, setRepo] = useState('');
  return (
    <>
      <div className="section-head"><h3>{t('Plugins')}</h3></div>
      <p className="muted">{t('A plugin bundles skills, “/” commands and connectors. A plugin’s connectors are added switched off: turn each one on under Connectors after checking its command.')}</p>
      <label className="field">
        <span>{t('From GitHub')}</span>
        <input placeholder="owner/repo" value={repo} onChange={(e) => setRepo(e.target.value)} />
      </label>
      <div className="key-row">
        <button className="btn primary" disabled={busy || !repo.trim()} onClick={async () => { const r = await run('plugins:addGithub', repo.trim()); if (r) { setRepo(''); setMsg(added(r)); } }}>{t(busy ? 'Installing…' : 'Install')}</button>
        <button className="btn" disabled={busy} onClick={async () => setMsg(added(await run('plugins:addFile')))}>{t('From a file or folder')}</button>
      </div>
      {!rows.length && <p className="muted">{t('No plugins yet.')}</p>}
      {rows.map((p) => (
        <div key={p.name} className="memory-row">
          <span>{p.name}{p.version ? ` ${p.version}` : ''}
            <small>{[p.description, count(p.skills, '1 skill', '{n} skills'), count(p.commands, '1 command', '{n} commands'), count(p.connectors, '1 connector', '{n} connectors')].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="row-actions">
            <label className="toggle" title={t(p.enabled ? 'Turn off' : 'Turn on')}>
              <input type="checkbox" checked={p.enabled} onChange={(e) => run('plugins:toggle', p.name, e.target.checked)} />
            </label>
            <button className="btn" onClick={() => confirmIt(t('Remove the plugin “{name}”?', { name: p.name }), t('Remove')) && run('plugins:remove', p.name)}>{t('Remove')}</button>
          </span>
        </div>
      ))}
      {msg && <p className={msg.startsWith(t('Added: {name}', { name: '' })) ? 'muted' : 'problem'}>{msg}</p>}
    </>
  );
}

type Filter = 'all' | 'plugins' | 'skills' | 'connectors';
/** Like the Claude app's Plugins page (from the sidebar): your plugins first, then skills and connectors, with a filter on top. */
export function PluginsPage() {
  const [f, setF] = useState<Filter>('all');
  const tabs: [Filter, string][] = [['all', 'All'], ['plugins', 'Plugins'], ['skills', 'Skills'], ['connectors', 'Connectors']];
  return (
    <div className="history plugins-page">
      <div className="history-head"><h1>{t('Plugins')}</h1></div>
      <div className="filter-tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={f === k} className={'filter-tab' + (f === k ? ' active' : '')} onClick={() => setF(k)}>{t(label)}</button>
        ))}
      </div>
      {(f === 'all' || f === 'plugins') && <PluginsSection />}
      {(f === 'all' || f === 'skills') && <SkillsSection />}
      {(f === 'all' || f === 'connectors') && <ConnectorsTab />}
    </div>
  );
}
