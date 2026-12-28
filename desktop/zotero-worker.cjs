'use strict'
// Keep SQLite, HTML parsing and PDF checks off Electron's main thread. No
// database rows, note contents or original file paths are sent to the view.
const { parentPort, workerData } = require('node:worker_threads')
const { randomUUID } = require('node:crypto')
const { readLibrary, listLibraries } = require('./zotero-db.cjs')
const { prepare } = require('./zotero-files.cjs')
const { matching, destinationName, destination, importLibrary } = require('./zotero-import.cjs')
const { textOf } = require('./research.cjs')
let root, linked, sourceData, plan, target, token, controller
function preview() {
  token = randomUUID()
  const { source } = plan
  let { totals, issues } = plan
  if (target?.previous) {
    const { fresh, warnings, publicInfo } = target
    const keys = new Set(fresh.map((row) => row.key))
    issues = [...issues.filter((i) => keys.has(i.key)), ...warnings]
    totals = {
      ...totals,
      missing: issues.length,
      linked: publicInfo.linked,
      private: publicInfo.private,
    }
  }
  return {
    token,
    name: source.name,
    libraryID: source.libraryID,
    totals,
    issues: issues.slice(0, 100),
    suggested: destinationName(source),
    linked,
    target: target?.publicInfo,
  }
}
async function run({ op, folder, libraryID, ticket, includePrivate }, signal, report) {
  if (op === 'list') {
    const libraries = await listLibraries(folder, signal)
    if (!libraries.length) throw Error('There are no personal or group libraries in this Zotero folder.')
    root = folder
    linked = sourceData = plan = target = token = undefined
    return {
      folder,
      libraries: libraries.map(({ libraryID, type, name }) => ({ libraryID, type, name })),
    }
  }
  if (!root) throw Error('Choose the folder containing zotero.sqlite first.')
  if (op === 'preview') {
    const data = await readLibrary(root, libraryID, signal)
    const next = await prepare(root, data, { signal, report })
    const previous = await matching(workerData.locations, data.source)
    let result
    if (previous)
      try {
        result = await destination(next, previous, { root, signal, report })
      } catch {
        signal.throwIfAborted()
      }
    sourceData = data
    linked = undefined
    plan = next
    target = result
    return preview()
  }
  if (!plan || ticket !== token) throw Error('Choose the library again to refresh this preview.')
  if (op === 'linked') {
    const next = await prepare(root, sourceData, { linked: folder, signal, report })
    const nextTarget =
      target &&
      (await destination(next, target.publicInfo.path, { root, linked: folder, signal, report }))
    linked = folder
    plan = next
    target = nextTarget
    return preview()
  }
  if (op === 'destination') {
    target = await destination(plan, folder, { root, linked, signal, report })
    return preview()
  }
  if (op === 'copy' && target) {
    const current = await destination(plan, target.publicInfo.path, { root, linked, signal, report })
    if (
      JSON.stringify(current.publicInfo) !== JSON.stringify(target.publicInfo) ||
      current.previous?.raw !== target.previous?.raw
    )
      throw Error('The destination changed. Choose it again to review the new totals.')
    const result = await importLibrary(plan, current, {
      signal,
      report,
      includePrivate: includePrivate === true,
      readPage: (file, stop) => textOf(workerData.helper, file, 1, stop),
    })
    const path = current.publicInfo.path
    plan = sourceData = target = token = undefined
    return { result, path }
  }
  throw Error('Choose where to save the library first.')
}
parentPort.on('message', async (data) => {
  if (data.op === 'cancel') {
    controller?.abort()
    return
  }
  const local = new AbortController()
  controller = local
  let sent = 0,
    phase
  const report = (progress) => {
    if (progress.phase !== phase || progress.done === progress.total || Date.now() - sent >= 85) {
      sent = Date.now()
      phase = progress.phase
      parentPort.postMessage({ progress })
    }
  }
  try {
    const value = await run(data, local.signal, report)
    parentPort.postMessage({ value })
  } catch (e) {
    const message = local.signal.aborted
      ? 'Import cancelled.'
      : e.code === 'ENOSPC'
        ? 'Not enough space for this import. Choose a different folder.'
        : e.message
    parentPort.postMessage({ error: message })
  } finally {
    controller = null
  }
})
