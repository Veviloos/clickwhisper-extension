import { getLang, t } from './i18n';
import type { Attachment } from './types';

export const I = {
  plus: 'M12 5v14M5 12h14',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.2-4.2',
  sidebar: 'M4 5h16v14H4zM9.5 5v14',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  chats: 'M4 5h16v11H9l-5 4z',
  folder: 'M3 6h6l2 2h10v11H3z',
  plug: 'M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  clip: 'M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3L14.5 7',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  pencil: 'M4 20l4-1 11-11-3-3L5 16z',
  chevron: 'M7 10l5 5 5-5',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  check: 'M5 12l5 5 9-10',
  x: 'M6 6l12 12M18 6L6 18',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  slash: 'M5 4h14v16H5zM14 8l-4 8',
  upload: 'M12 20V8M7 13l5-5 5 5M5 4h14',
  brain: 'M12 5a3 3 0 0 0-6 0 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 0zM12 5a3 3 0 0 1 6 0 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 0zM12 5v15',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  library: 'M4 5h4v14H4zM10 5h4v14h-4zM16 6l3-1 3 13-3 1z',
  speaker: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
  retry: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  right: 'M10 7l5 5-5 5',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM10 12h4v4h-4zM10.5 12v-1.5a1.5 1.5 0 0 1 3 0V12',
  laptop: 'M5 6h14v9H5zM3 18h18',
  note: 'M5 4h14v11l-5 5H5zM14 20v-5h5',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  menu: 'M5 9h14M5 15h9',
  ghost: 'M6 20V11a6 6 0 0 1 12 0v9l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5zM9.5 12h.01M14.5 12h.01',
  camera: 'M4 8h4l2-2h4l2 2h4v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01',
  // A cog with teeth (Settings), not rays: the old one read as a sun. Shape after Lucide "settings" (ISC).
  gear: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  back: 'M15 5l-7 7 7 7',
  stack: 'M7 4h10M5 7h14M5 10h14v10H5z',
  cards: 'M8 4h11v13H8zM5 7v13h11',
  stop: 'M8 8h8v8H8z',
  vdots: 'M12 5h.01M12 12h.01M12 19h.01',
  research: 'M6 3h9l4 4v6M6 3v18h7M9 8h5M9 12h4M17.5 14.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM20 20l2 2',
};

export const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

export function ago(at: number) {
  const rtf = new Intl.RelativeTimeFormat(getLang(), { numeric: 'auto' });
  const s = (Date.now() - at) / 1000;
  if (s < 60) return t('just now');
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 30 * 86400) return rtf.format(-Math.round(s / 86400), 'day');
  return new Date(at).toLocaleDateString(getLang());
}

/** Electron prefixes errors thrown in the main process; people only need the message. */
export const cleanError = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');

export function AttachmentChip({ a, onRemove }: { a: Attachment | { name: string; kind?: undefined }; onRemove?: () => void }) {
  return (
    <span className={'att' + (a.kind === 'image' ? ' img' : '')} title={a.name}>
      {a.kind === 'image' ? <img src={`data:${a.mime};base64,${a.data}`} alt={a.name} /> : <><Icon d={I.file} size={14} /><span className="att-name">{a.name}</span></>}
      {onRemove && <button className="att-x" onClick={onRemove} aria-label={t('Remove {name}', { name: a.name })}><Icon d={I.x} size={12} /></button>}
    </span>
  );
}

/** The Clickwhisper mark (same shapes as assets/brand/mark-*.svg): a cut disc with the orange dot, on a near-black tile. */
export function Mark({ size, className }: { size: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="112" fill="#111214" />
      <path d="M236 276 L354.2 183.7 A150 150 0 1 1 328.3 157.8 Z" fill="#EDEAE3" />
      <circle cx="403.9" cy="108.1" r="30" fill="#FF5A1F" />
    </svg>
  );
}

/** Asks yes or no with the Mac's own sheet: the "ok" button says what happens (e.g. Delete), the other Cancel. */
export const confirmIt = (message: string, ok: string) => window.api.confirm(message, ok, t('Cancel'));
