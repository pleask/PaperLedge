'use strict'
const { parentPort, workerData } = require('node:worker_threads')
const { indexRequest } = require('./full-text-index.cjs')

// Parsing large PDFs or webpages and ranking matches must never block the
// desktop event loop. Closing the dialog also stops any active OCR subprocess.
const controller = new AbortController()
parentPort.once('message', () => controller.abort())
indexRequest(workerData, controller.signal, (progress) => parentPort.postMessage({ progress }))
  .then((value) => parentPort.postMessage({ value }))
  .catch((e) => {
    let error = e.message
    if (e.code === 'ERR_SQLITE_ERROR')
      error = 'Could not use the local search index. Check free space or clear the index and try again.'
    if (controller.signal.aborted) error = 'Search stopped.'
    parentPort.postMessage({ error })
  })
  .finally(() => parentPort.close())
