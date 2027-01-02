const { contextBridge, ipcRenderer, webUtils } = require('electron')
const names =
  'start pop checkLibrary stopCheck zotero stopZotero folder select forget profile reader file lookup extension account model providers cancel refresh notes noteLink saveNote add edit undoRepair attach open snapshot url openCandidate reveal bib command'.split(
    ' ',
  )
contextBridge.exposeInMainWorld('shelf', {
  platform: process.platform,
  call(name, ...args) {
    if (!names.includes(name)) throw Error('Unknown command.')
    return ipcRenderer.invoke(name, ...args)
  },
  drop(file) {
    return ipcRenderer.invoke('drop', webUtils.getPathForFile(file))
  },
  on(name, callback) {
    if (
      ![
        'incoming',
        'checkProgress',
        'zoteroProgress',
        'shortcut',
        'progress',
        'account',
        'dirty',
        'opened',
      ].includes(name)
    )
      throw Error('Unknown event.')
    const receive = (_e, data) => callback(data)
    ipcRenderer.on(name, receive)
    return () => ipcRenderer.off(name, receive)
  },
})
