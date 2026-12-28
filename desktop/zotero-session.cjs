'use strict'
const path = require('node:path')
const { Worker } = require('node:worker_threads')
const f = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { safe } = require('./library.cjs')

// The renderer can ask for a picker, but can neither supply a filesystem
// path nor obtain a general-purpose IPC handle to the worker.
function importer({ home, pick, report, helper, locations }) {
  let worker, pending
  const stop = () => worker?.postMessage({ op: 'cancel' })
  function close() {
    const thread = worker
    worker = undefined
    if (thread) void thread.terminate()
  }
  function create() {
    const thread = new Worker(path.join(__dirname, 'zotero-worker.cjs'), {
      workerData: { helper, locations: locations() },
    })
    thread.on('message', (message) => {
      if (thread !== worker || !pending) return
      if (message.progress) {
        report(message.progress)
        return
      }
      const current = pending
      pending = null
      if (message.error) current.reject(Error(message.error))
      else current.resolve(message.value)
    })
    const error = (e) => {
      if (thread !== worker) return
      worker = undefined
      pending?.reject(e)
      pending = null
    }
    thread.once('error', error)
    thread.once('exit', () =>
      error(Error('Zotero import was interrupted. Choose the data folder again.')),
    )
    return thread
  }
  async function request(op, options = {}) {
    if (pending) throw Error('Wait for the current operation to finish.')
    if (op === 'close') {
      close()
      return
    }
    const { libraryID, token: ticket, includePrivate } = options
    if (!['default', 'list', 'preview', 'destination', 'linked', 'copy'].includes(op))
      throw Error('Unknown import request.')
    let folder
    if (op === 'default') {
      folder = path.join(home, 'Zotero')
      if (!existsSync(path.join(folder, 'zotero.sqlite'))) return null
      await safe(home, 'Zotero', true)
      op = 'list'
    } else if (['list', 'destination', 'linked'].includes(op)) {
      const config = {
        list: ['Choose the Zotero data folder containing zotero.sqlite', 'Read Zotero folder'],
        linked: ['Choose the base folder for linked Zotero documents', 'Use linked files'],
        destination: ['Choose an empty folder or an earlier import of this library', 'Use this folder'],
      }[op]
      const chosen = await pick({
        title: config[0],
        buttonLabel: config[1],
        defaultPath:
          op === 'destination' && existsSync(path.join(home, 'PaperLedge'))
            ? path.join(home, 'PaperLedge')
            : home,
        properties: op === 'destination' ? ['openDirectory', 'createDirectory'] : ['openDirectory'],
      })
      if (chosen.canceled) return null
      folder = await f.realpath(chosen.filePaths[0])
      if (folder === '/' || folder === home || ['/Applications', '/System', '/Users'].includes(folder))
        throw Error('Choose a dedicated folder inside this location.')
      if (op === 'destination') {
        const connected = locations()
        if (
          connected.some((dir) => folder.startsWith(dir + path.sep) || dir.startsWith(folder + path.sep))
        )
          throw Error('Choose a folder outside your other PaperLedge libraries.')
      }
    }
    if (pending) throw Error('Wait for the current operation to finish.')
    worker ||= create()
    return new Promise((resolve, reject) => {
      pending = { resolve, reject }
      worker.postMessage({ op, folder, ticket, libraryID, includePrivate })
    })
  }
  return {
    request,
    stop,
    close,
    get busy() {
      return !!pending
    },
  }
}
module.exports = { importer }
