import { contextBridge, ipcRenderer } from 'electron';

// Panel (server sahifasi) uchun: `window.clubpassDesktop`. Main jarayon origin'ni qayta tekshiradi.
if (location.protocol === 'http:' || location.protocol === 'https:') {
  contextBridge.exposeInMainWorld('clubpassDesktop', {
    isDesktop: true,
    wake: (mac: string) => ipcRenderer.invoke('desktop:wake', mac),
    notify: (title: string, body: string) => ipcRenderer.send('desktop:notify', { title, body }),
  });
}

// Lokal sozlash sahifasi uchun
if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('clubpassSetup', {
    get: () => ipcRenderer.invoke('setup:get'),
    test: (url: string) => ipcRenderer.invoke('setup:test', url),
    save: (url: string) => ipcRenderer.invoke('setup:save', url),
    retry: () => ipcRenderer.invoke('setup:retry'),
  });
}
