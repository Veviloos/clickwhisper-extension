import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('store:load'),
  saveChats: (chats: unknown) => ipcRenderer.invoke('store:saveChats', chats),
  saveSettings: (settings: unknown) => ipcRenderer.invoke('store:saveSettings', settings),
  setKey: (key: string | null) => ipcRenderer.invoke('key:set', key),
  reply: (req: unknown) => ipcRenderer.invoke('chat:reply', req),
});
