const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('gitbro', {
  selectRepo: () => ipcRenderer.invoke('gitbro:selectRepo'),
  openRepo: (path) => ipcRenderer.invoke('gitbro:openRepo', path),
})
