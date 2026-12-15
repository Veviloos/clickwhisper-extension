import { useEffect, useState } from 'react';
import { cleanError, confirmIt } from './ui';
import { count, t } from './i18n';

type Row = {
  id: string; name: string; plugin: string; enabled: boolean; url: string; command: string; args: string[];
  headerNames: string[]; envNames: string[]; status: 'connecting' | 'connected' | 'error' | 'off'; error: string; tools: number;
};
const call = (ch: string, ...a: unknown[]) => window.api.invoke('connectors:' + ch, ...a);

function ConnectorRow({ c, run }: { c: Row; run(ch: string, ...a: unknown[]): Promise<void> }) {
  const status = c.status === 'off' ? t('Off') : c.status === 'connecting' ? t('Connecting…') : c.status === 'error' ? t('Can’t connect')
    : count(c.tools, 'Connected · 1 tool', 'Connected · {n} tools');
  const saved = [...c.headerNames, ...c.envNames];
  return (
    <div className={'provider' + (c.status === 'connected' ? ' on' : '')}>
      <div className="provider-head">
        <b>{c.name}</b>
        <span className="status">{status}</span>
      </div>
      <p className="muted">{c.plugin ? t('from plugin {name}', { name: c.plugin }) + ' · ' : ''}{c.url || [c.command, ...c.args].join(' ')}{saved.length ? ' · ' + t('{name} saved', { name: saved.join(', ') }) : ''}</p>
      {c.status === 'error' && <p className="problem">{c.error}</p>}
      <div className="key-row">
        <button className="btn" onClick={() => run('toggle', c.id, !c.enabled)}>{t(c.enabled ? 'Turn off' : 'Turn on')}</button>
        {c.enabled && <button className="btn" onClick={() => run('reconnect', c.id)}>{t('Reconnect')}</button>}
        <button className="btn" onClick={() => confirmIt(t('Remove the connector “{name}”?', { name: c.name }), t('Remove')) && run('remove', c.id)}>{t('Remove')}</button>
      </div>
    </div>
  );
}

export function ConnectorsTab() {
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<'url' | 'command'>('url');
  const [adding, setAdding] = useState(false);
  const empty = { name: '', url: '', headers: '', command: '', args: '', env: '' };
  const [f, setF] = useState(empty);
  const load = () => call('list').then(setRows, () => {});
  useEffect(() => {
    load();
    const timer = setInterval(load, 2000); // connecting happens in the background
    window.addEventListener('cw-capabilities', load);
    return () => { clearInterval(timer); window.removeEventListener('cw-capabilities', load); };
  }, []);
  const run = async (ch: string, ...a: unknown[]) => {
    setBusy(true);
    try { await call(ch, ...a); setMsg(''); return true; } catch (e) { setMsg(cleanError(e)); return false; } finally { setBusy(false); load(); }
  };
  const add = async () => {
    const input = kind === 'url' ? { name: f.name, url: f.url, headers: f.headers } : { name: f.name, command: f.command, args: f.args, env: f.env };
    if (await run('add', input)) { setF(empty); setAdding(false); }
  };
  const field = (k: keyof typeof empty, label: string, placeholder: string, multi = false) => (
    <label className="field">
      <span>{label}</span>
      {multi
        ? <textarea rows={2} placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
        : <input placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
    </label>
  );
  return (
    <>
      <div className="section-head"><h3>{t('Connectors')}</h3></div>
      <p className="muted">{t('Connectors are MCP servers that give Clickwhisper more tools. You’re asked before a connector tool runs. Header and environment values are encrypted in your Mac’s keychain.')}</p>
      {rows.map((c) => <ConnectorRow key={c.id} c={c} run={async (ch, ...a) => { await run(ch, ...a); }} />)}
      {!adding ? <button className="btn" onClick={() => setAdding(true)}>+ {t('Add a connector')}</button> : <>
      <h3>{t('Add a connector')}</h3>
      {field('name', t('Name'), 'GitHub')}
      <label className="field">
        <span>{t('Type')}</span>
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value === 'command' ? 'command' : 'url')}>
          <option value="url">{t('Remote server (URL)')}</option>
          <option value="command">{t('Local command')}</option>
        </select>
      </label>
      {kind === 'url' ? (
        <>
          {field('url', t('Server address'), 'https://example.com/mcp')}
          {field('headers', t('Headers (optional, one per line)'), 'Authorization: Bearer …', true)}
        </>
      ) : (
        <>
          {field('command', t('Command'), 'npx')}
          {field('args', t('Arguments'), '-y @modelcontextprotocol/server-filesystem /Users/you/Documents')}
          {field('env', t('Environment (optional, one per line)'), 'API_KEY=…', true)}
        </>
      )}
      <div className="key-row">
        <button className="btn primary" disabled={busy || !f.name.trim() || !(kind === 'url' ? f.url : f.command).trim()} onClick={add}>{t('Add')}</button>
        <button className="btn" onClick={() => { setAdding(false); setF(empty); }}>{t('Cancel')}</button>
      </div>
      </>}
      {msg && <p className="problem">{msg}</p>}
    </>
  );
}
