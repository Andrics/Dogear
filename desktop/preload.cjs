// The only things the page can ask the program itself for.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('dogearDeepL', {
  saved: () => ipcRenderer.invoke('deepl:saved'),
  save: (/** @type {string} */ key) => ipcRenderer.invoke('deepl:save', key),
  remove: () => ipcRenderer.invoke('deepl:remove'),
  translate: (/** @type {object} */ what) => ipcRenderer.invoke('deepl:translate', what),
})
