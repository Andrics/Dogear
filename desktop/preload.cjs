// The only things the page can ask the program itself for.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('dogearDeepL', {
  saved: () => ipcRenderer.invoke('deepl:saved'),
  save: (/** @type {string} */ key) => ipcRenderer.invoke('deepl:save', key),
  remove: () => ipcRenderer.invoke('deepl:remove'),
  translate: (/** @type {object} */ what) => ipcRenderer.invoke('deepl:translate', what),
})

contextBridge.exposeInMainWorld('dogearUpdates', {
  current: () => ipcRenderer.invoke('updates:current'),
  check: () => ipcRenderer.invoke('updates:check'),
  async download(/** @type {(received: number) => void} */ onProgress) {
    const listen = (/** @type {unknown} */ _event, /** @type {number} */ received) =>
      onProgress(received)
    ipcRenderer.on('updates:progress', listen)
    try {
      return await ipcRenderer.invoke('updates:download')
    } finally {
      ipcRenderer.off('updates:progress', listen)
    }
  },
  cancel: () => ipcRenderer.invoke('updates:cancel'),
  install: () => ipcRenderer.invoke('updates:install'),
})

contextBridge.exposeInMainWorld('dogearYouTube', {
  has: () => ipcRenderer.invoke('youtube:has'),
  cancel: () => ipcRenderer.invoke('youtube:cancel'),
  async run(
    /** @type {string} */ action,
    /** @type {object} */ what,
    /** @type {(progress: object) => void} */ onProgress,
  ) {
    const listen = (/** @type {unknown} */ _event, /** @type {object} */ progress) =>
      onProgress(progress)
    ipcRenderer.on('youtube:progress', listen)
    try {
      return await ipcRenderer.invoke(`youtube:${action}`, what)
    } finally {
      ipcRenderer.off('youtube:progress', listen)
    }
  },
})

contextBridge.exposeInMainWorld('dogearListening', {
  async run(
    /** @type {string} */ action,
    /** @type {object} */ what,
    /** @type {((progress: object) => void) | undefined} */ onProgress,
  ) {
    const listen = (/** @type {unknown} */ _event, /** @type {object} */ progress) =>
      onProgress?.(progress)
    ipcRenderer.on('listening:progress', listen)
    try {
      return await ipcRenderer.invoke(`listening:${action}`, what)
    } finally {
      ipcRenderer.off('listening:progress', listen)
    }
  },
})

contextBridge.exposeInMainWorld('dogearNotifications', {
  set: (/** @type {object} */ plan) => ipcRenderer.invoke('notifications:set', plan),
  example: () => ipcRenderer.invoke('notifications:example'),
  clicked: () => ipcRenderer.invoke('notifications:clicked'),
  onClick(/** @type {() => void} */ listener) {
    ipcRenderer.on('notifications:click', () => listener())
  },
})
