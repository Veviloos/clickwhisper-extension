import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  platform: 'mac',
  load: () => ipcRenderer.invoke('store:load'),
  save: (key: string, value: unknown) => ipcRenderer.invoke('store:save', key, value),
  providers: () => ipcRenderer.invoke('providers:get'),
  setProvider: (id: string, patch: unknown) => ipcRenderer.invoke('providers:set', id, patch),
  models: () => ipcRenderer.invoke('models:list'),
  start: (reqId: string, req: unknown) => ipcRenderer.invoke('chat:start', reqId, req),
  stop: (reqId: string) => ipcRenderer.invoke('chat:stop', reqId),
  answer: (tok: string, answer: 'once' | 'always' | 'deny') => ipcRenderer.invoke('tool:answer', tok, answer),
  /** Calls a tool file's own IPC channel (electron/tools/*): only these prefixes. */
  invoke: (channel: string, ...args: unknown[]) =>
    /^(app|sync|mac|code|connectors|memory|artifacts|skills|plugins|commands):[a-zA-Z]+$/.test(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error('Unknown channel')),
  /** A yes/no question as the Mac's own sheet, with the app's words on the buttons (window.confirm always says OK/Cancel in English). */
  confirm: (message: string, ok: string, cancel: string): boolean => ipcRenderer.sendSync('ui:confirm', message, ok, cancel) === true,
  /** Changes from the other device (sync:changed) and the sync status (sync:status). */
  onSync: (cb: (channel: 'sync:changed' | 'sync:status', payload: any) => void) => {
    const a = (_e: unknown, p: unknown) => cb('sync:changed', p), b = (_e: unknown, p: unknown) => cb('sync:status', p);
    ipcRenderer.on('sync:changed', a); ipcRenderer.on('sync:status', b);
    return () => { ipcRenderer.removeListener('sync:changed', a); ipcRenderer.removeListener('sync:status', b); };
  },
  onChatEvent: (cb: (reqId: string, ev: unknown) => void) => {
    const fn = (_e: unknown, reqId: string, ev: unknown) => cb(reqId, ev);
    ipcRenderer.on('chat:event', fn);
    return () => { ipcRenderer.removeListener('chat:event', fn); };
  },
});
