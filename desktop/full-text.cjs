'use strict'
const path = require('node:path')
const { Worker } = require('node:worker_threads')

function run(options, signal, report) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(path.join(__dirname, 'full-text-worker.cjs'), { workerData: options })
    const cancel = () => worker.postMessage('stop')
    signal.addEventListener('abort', cancel, { once: true })
    let reply
    worker.on('message', (message) => {
      if (message.progress) report?.(message.progress)
      else reply = message
    })
    worker.once('error', reject)
    worker.once('exit', () => {
      signal.removeEventListener('abort', cancel)
      if (reply && !reply.error) resolve(reply.value)
      else reject(Error(reply?.error || 'Full-text search was interrupted. Try again.'))
    })
  })
}

function fullTextService({ home, helper, report }) {
  const jobs = new Set()
  let queue = Promise.resolve()
  // Serialize access to the private cache, independently of library edits
  // and assistant requests. The renderer never supplies roots or file paths.
  function request(lib, op, args = {}, signal) {
    const job = { op, root: lib.root, controller: new AbortController() }
    jobs.add(job)
    const abort = job.controller.signal
    const next = queue
      .then(() => {
        const entries =
          op === 'status' || op === 'clear'
            ? []
            : lib.items
                .filter((item) => !args.allowed || args.allowed.has(item.id))
                .map((item) => ({
                  id: item.id,
                  relative: item.relative,
                  pdfs: item.pdfs,
                  clips: item.clips,
                  snapshots: item.snapshots,
                  snapshotHashes: item.snapshotHashes,
                  revision: item.revision,
                  modified: item.modified,
                  zotero: item.zotero,
                  ...(item.zotero && { title: item.title, url: item.url }),
                }))
        return run(
          { ...args, op, home, helper, root: lib.root, entries },
          signal ? AbortSignal.any([signal, abort]) : abort,
          op === 'search' ? report : undefined,
        )
      })
      .finally(() => jobs.delete(job))
    queue = next.catch(() => {})
    return next
  }
  function stop(op, root) {
    for (const job of jobs)
      if (job.op !== 'clear' && (!op || op === job.op) && (!root || root === job.root))
        job.controller.abort()
  }
  return {
    stop,
    status: (lib) => request(lib, 'status'),
    search: (lib, { query, offset, limit, ocr, language, signal }) =>
      request(lib, 'search', { query, offset, limit, ocr: ocr === true, language }, signal),
    // A turn has no authority to open other files or enable OCR. Reuse verified
    // scans and keep assistant searches out of the regular search dialog.
    passages: (lib, { query, ids, offset, signal }) =>
      request(lib, 'passages', { query, allowed: new Set(ids), offset, limit: 6 }, signal),
    sources: (lib, { title, doi, documents, refresh, signal }) =>
      request(lib, 'sources', { title, doi, documents, refresh }, signal),
    clear(lib) {
      stop(null, lib.root)
      return request(lib, 'clear')
    },
  }
}

module.exports = { fullTextService }
