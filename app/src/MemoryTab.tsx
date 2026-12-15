import { useEffect, useState } from 'react';
import { t } from './i18n';
import { ago, Icon, I, confirmIt } from './ui';

type Memory = { on: boolean; items: { id: string; text: string; at: number }[] };

/** Settings → Memory: what Clickwhisper remembers about the person, kept only on this Mac. */
export function MemoryTab() {
  const [m, setM] = useState<Memory | null>(null);
  const load = () => window.api.invoke('memory:get').then(setM);
  useEffect(() => { load(); }, []);
  if (!m) return null;
  const run = (channel: string, ...args: unknown[]) => window.api.invoke(channel, ...args).then(load);
  return (
    <>
      <h3>{t('Memory')}</h3>
      <p className="muted">{t('Clickwhisper can remember things you tell it, like your name, preferences and projects, and use them in new chats. It is kept only on this Mac.')}</p>
      <label className="toggle">
        <input type="checkbox" checked={m.on} onChange={(e) => run('memory:setOn', e.target.checked)} />
        <span>{t('Remember things across chats')}</span>
      </label>
      <h3>{t('What Clickwhisper remembers')}</h3>
      {!m.items.length && <p className="muted">{t('Nothing yet. Say “remember that…” in a chat.')}</p>}
      {m.items.map((i) => (
        <div key={i.id} className="memory-row">
          <span>{i.text}<small>{ago(i.at)}</small></span>
          <button className="icon-btn" title={t('Forget')} aria-label={t('Forget')} onClick={() => run('memory:delete', i.id)}><Icon d={I.trash} size={14} /></button>
        </div>
      ))}
      {m.items.length > 0 && (
        <button className="btn danger" onClick={() => confirmIt(t('Forget everything? This can’t be undone.'), t('Delete')) && run('memory:clear')}>{t('Forget everything')}</button>
      )}
    </>
  );
}
