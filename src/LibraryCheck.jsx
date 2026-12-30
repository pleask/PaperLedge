import React, { useEffect, useMemo, useState } from 'react'
import { CircleCheck, FolderOpen, TriangleAlert } from 'lucide-react'
import { api, Modal, Spin } from './forms.jsx'

const count = (n, noun) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's')

export function LibraryCheck({ state, close }) {
  const [run, repeat] = useState(0)
  const [progress, setProgress] = useState()
  const [report, setReport] = useState()
  const [error, setError] = useState('')
  const name = state.locations.find((item) => item.root === state.active)?.name || 'Library'
  const ids = useMemo(() => new Set(state.items.map((item) => item.id)), [state.items])

  useEffect(() => {
    let pending = true
    const off = window.shelf.on('checkProgress', setProgress)
    setProgress(null)
    setReport(null)
    setError('')
    api('checkLibrary', state.libraryId)
      .then((result) => {
        if (pending) setReport(result)
      })
      .catch((e) => {
        if (pending) setError(e.message)
      })
      .finally(() => {
        pending = false
        off()
      })
    return () => {
      if (!pending) return
      pending = false
      off()
      api('stopCheck').catch(() => {})
    }
  }, [state.libraryId, run])

  const busy = !error && !report
  const Status = report?.issueCount ? TriangleAlert : CircleCheck
  return (
    <Modal title="Check library" close={close}>
      <div className="editor">
        <div className="form">
          <div>
            <h3 className="line">
              <FolderOpen size={16} />
              <span className="truncate" title={state.active}>
                {name}
              </span>
            </h3>
            {busy && (
              <p role="status" className="line">
                <Spin />
                {progress?.total
                  ? 'Checking reference ' +
                    Math.min(progress.done + 1, progress.total).toLocaleString() +
                    ' of ' +
                    progress.total.toLocaleString() +
                    '…'
                  : 'Reading the library…'}
              </p>
            )}
            {report && (
              <p>
                Checked {count(report.references, 'reference')} and {count(report.files, 'file')}.{' '}
                {report.checksums
                  ? count(report.checksums, 'file') +
                    (report.checksums === 1
                      ? ' matched its saved checksum.'
                      : ' matched their saved checksums.')
                  : ''}
              </p>
            )}
            {report?.pending > 0 && (
              <p className="hint">
                The Zotero import skipped {count(report.pending, 'attachment')}. Run the import again to
                check for available copies.
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {report && (
            <div>
              <h3 role="status" className="line">
                <Status size={16} />
                {report.issueCount
                  ? count(report.issueCount, 'issue') + ' to review'
                  : 'No issues found'}
              </h3>
              {report.issues.map(({ id, title, message }, i) => (
                <div className="lookup attachment" key={i}>
                  <p>
                    <strong>{title}</strong>
                  </p>
                  <p>{message}</p>
                  {ids.has(id) && (
                    <button
                      className="text-button"
                      onClick={() =>
                        api('reveal', state.libraryId, id).catch((e) => setError(e.message))
                      }
                    >
                      {window.shelf.platform === 'darwin' ? 'Show in Finder' : 'Show in folder'}
                    </button>
                  )}
                </div>
              ))}
              {report.issueCount > report.issues.length && (
                <p>
                  Showing the first {report.issues.length} issues. Check again after resolving these.
                </p>
              )}
            </div>
          )}
        </div>
        <footer>
          <span>Checks run locally and leave your files unchanged.</span>
          {!busy && (
            <button className="secondary" onClick={() => repeat(run + 1)}>
              Check again
            </button>
          )}
          <button className={busy ? 'secondary' : 'primary'} onClick={close}>
            {busy ? 'Cancel' : 'Done'}
          </button>
        </footer>
      </div>
    </Modal>
  )
}
