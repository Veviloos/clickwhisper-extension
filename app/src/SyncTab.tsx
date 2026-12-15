import { useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';
import { t } from './i18n';
import { confirmIt } from './ui';

type Status = { on: boolean; url: string; ok: boolean; error?: string };

/** Draws a QR code as SVG (no network, no canvas). */
function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M');
  q.addData(text, 'Byte');
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return (
    <svg className="qr" viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label={t('Sync code')}>
      <rect width={n + 8} height={n + 8} fill="#fff" /><path d={d} fill="#000" />
    </svg>
  );
}

/** Settings → Sync: the server address, connect, and the QR code the Android app scans. */
export function SyncTab() {
  const [st, setSt] = useState<Status | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [show, setShow] = useState(false);

  const refresh = () => window.api.invoke('sync:status').then((s) => {
    setSt(s as Status);
    if ((s as Status).url) setUrl((s as Status).url);
    window.api.invoke('sync:code').then((c) => setCode(c as string | null));
  });
  useEffect(() => { refresh(); return window.api.onSync((ch, p) => { if (ch === 'sync:status') setSt(p); }); }, []);

  const connect = async () => {
    setBusy(true); setError('');
    try { await window.api.invoke('sync:connect', url); await refresh(); setShow(true); }
    catch (e: any) { setError(t(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))); }
    finally { setBusy(false); }
  };
  if (!st) return null;
  return (
    <>
      <h3>{t('Sync')}</h3>
      <p className="muted">{t('Keeps your chats, projects, memory, settings and API keys the same on this Mac and in Clickwhisper for Android, through your own sync server. Everything is encrypted on your devices; the server cannot read it.')}</p>
      {!st.on ? (
        <>
          <div className="key-row">
            <input aria-label={t('Sync server address')} placeholder="https://sync.example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn primary" disabled={busy || !url.trim()} onClick={connect}>{busy ? t('Connecting…') : t('Connect')}</button>
          </div>
          {error && <p className="problem">{error}</p>}
        </>
      ) : (
        <>
          <p><b>{st.ok ? t('Synced with {name}', { name: st.url }) : t('Not syncing right now')}</b>{!st.ok && st.error && <><br /><span className="problem">{t(st.error)}</span></>}</p>
          <h3>{t('Add your phone')}</h3>
          <p className="muted">{t('In Clickwhisper for Android, tap “Scan code” and point the camera here. Anyone with this code can read your synced data: don’t share it.')}</p>
          {code && (show ? <Qr text={code} /> : <button className="btn" onClick={() => setShow(true)}>{t('Show code')}</button>)}
          <div className="sync-actions">
            <button className="btn" onClick={() => confirmIt(t('Stop syncing on this Mac? Nothing is deleted; you can connect again.'), t('Stop syncing')) && window.api.invoke('sync:disconnect').then(refresh)}>{t('Stop syncing')}</button>
          </div>
        </>
      )}
    </>
  );
}
