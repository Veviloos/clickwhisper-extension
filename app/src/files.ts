import { useEffect, useRef, useState } from 'react';
import { t } from './i18n';
import type { Attachment } from './types';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_TEXT = 1024 * 1024;

/** Reads a dropped or picked file: images as base64, anything else must be readable text. */
export async function readAttachment(file: File, imagesAllowed = true): Promise<Attachment> {
  if (IMAGE_TYPES.includes(file.type)) {
    if (!imagesAllowed) throw new Error(t('{name}: only text files can be added here.', { name: file.name }));
    if (file.size > MAX_IMAGE) throw new Error(t('{name} is larger than 5 MB.', { name: file.name }));
    const url = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
    return { name: file.name, kind: 'image', mime: file.type, data: url.slice(url.indexOf(',') + 1) };
  }
  if (file.size > MAX_TEXT) throw new Error(t('{name} is larger than 1 MB.', { name: file.name }));
  const text = await file.text();
  if (text.includes('\u0000')) throw new Error(t('{name} isn’t an image or a text file.', { name: file.name }));
  return { name: file.name, kind: 'text', mime: file.type || 'text/plain', data: text };
}

/** Reads every file, collecting readable ones and a message for the rest. */
export async function readAll(files: FileList | File[], imagesAllowed = true) {
  const ok: Attachment[] = [];
  const problems: string[] = [];
  for (const f of Array.from(files)) {
    try { ok.push(await readAttachment(f, imagesAllowed)); } catch (e) { problems.push((e as Error).message); }
  }
  return { ok, problem: problems.join(' ') };
}

/** Files dragged anywhere onto the window; returns whether a drag is over it now. */
export function useFileDrop(onFiles: (files: FileList) => void) {
  const [over, setOver] = useState(false);
  const cb = useRef(onFiles);
  cb.current = onFiles;
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setOver(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setOver(false);
      if (e.dataTransfer?.files.length) cb.current(e.dataTransfer.files);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    return () => { removeEventListener('dragenter', enter); removeEventListener('dragleave', leave); removeEventListener('drop', drop); };
  }, []);
  return over;
}
