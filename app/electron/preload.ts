import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('store:load'),
  save: (key: string, value: unknown) => ipcRenderer.invoke('store:save', key, value),
  providers: () => ipcRenderer.invoke('providers:get'),
  setProvider: (id: string, patch: unknown) => ipcRenderer.invoke('providers:set', id, patch),
  models: () => ipcRenderer.invoke('models:list'),
  start: (reqId: string, req: unknown) => ipcRenderer.invoke('chat:start', reqId, req),
  stop: (reqId: string) => ipcRenderer.invoke('chat:stop', reqId),
  approve: (tok: string, approved: boolean, always: boolean) => ipcRenderer.invoke('chrome:approve', tok, approved, always),
  onChatEvent: (cb: (reqId: string, ev: unknown) => void) => {
    const fn = (_e: unknown, reqId: string, ev: unknown) => cb(reqId, ev);
    ipcRenderer.on('chat:event', fn);
    return () => { ipcRenderer.removeListener('chat:event', fn); };
  },
});
