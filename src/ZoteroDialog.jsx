import React, { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  HardDrive,
  LibraryBig,
  LockKeyhole,
  TriangleAlert,
} from 'lucide-react'
import { api, Modal, Spin } from './forms.jsx'

const count = (n, label) => n.toLocaleString() + ' ' + label + (n === 1 ? '' : 's')
const size = (bytes) =>
  bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.ceil(bytes / 1e6)) + ' MB'

function Issues({ issues, total = issues.length }) {
  if (!total) return null
  return (
    <details className="z-issues">
      <summary>
        <TriangleAlert size={14} />
        {count(total, 'file')} to review
      </summary>
      <ul>
        {issues.slice(0, 100).map((issue, i) => (
          <li key={i}>
            <strong>{issue.title}</strong>
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>
      {total > 100 && <p>Showing the first 100.</p>}
    </details>
  )
}
function Counts({ rows }) {
  return (
    <div className="z-counts">
      {rows.map(([name, n]) => (
        <div key={name}>
          <b>{n.toLocaleString()}</b>
          <span>{name}</span>
        </div>
      ))}
    </div>
  )
}

function Receipt({ response }) {
  const { result: r, path, warning } = response
  return (
    <>
      <div className="z-receipt">
        <CheckCircle2 />
        <div>
          <h3>
            {r.added || r.restored || r.newFolders
              ? 'Import complete'
              : r.issues.length
                ? 'No changes made'
                : 'Library up to date'}
          </h3>
          <p className="z-path">{path}</p>
        </div>
      </div>
      <Counts
        rows={[
          ['Added', r.added],
          ['Kept', r.retained],
          ['Files copied', r.copied],
          ['Restored', r.restored],
        ]}
      />
      <div className="z-copy">
        {r.verified > 0 && (
          <p>PaperLedge reopened {count(r.verified, 'new reference')} and verified each copied file.</p>
        )}
        {r.retained > 0 && (
          <p>
            Existing references keep their titles, notes and folder assignments. Later edits in Zotero
            stay in Zotero.
          </p>
        )}
        {r.corrected > 0 && (
          <p>Corrected {count(r.corrected, 'title')}. You can undo a correction in Details.</p>
        )}
        {r.archiveOnly > 0 && (
          <p>
            {count(r.archiveOnly, 'snapshot')} saved as original files only. These pages had no readable
            article or contained account information.
          </p>
        )}
        {warning && <p className="error">{warning}</p>}
      </div>
      <Issues issues={r.issues} />
      {r.issues.some((issue) => issue.message.includes('Missing locally')) && (
        <p className="hint">
          To recover missing attachments, make them available in Zotero and import into this folder
          again.
        </p>
      )}
    </>
  )
}
export function ZoteroDialog({ close, onState }) {
  const [db, setDb] = useState(null),
    [id, chooseId] = useState(''),
    [plan, setPlan] = useState(null),
    [busy, wait] = useState('Looking for Zotero on this computer…'),
    [progress, showProgress] = useState(null),
    [copyPrivate, setCopyPrivate] = useState(false),
    [result, setResult] = useState(null),
    [error, setError] = useState(''),
    [cancelling, cancel] = useState(false)
  const contents = useRef(),
    running = useRef(false)
  const totals = plan?.totals,
    target = plan?.target
  const recovery = (target?.recover || 0) + (copyPrivate ? target?.restricted || 0 : 0)
  const nothing = target?.existing && !target.add && !recovery && !target.newFolders
  const bytes = (target || totals)?.bytes - (copyPrivate ? 0 : (target || totals)?.privateBytes)
  async function run(op, libraryID) {
    if (running.current) return
    running.current = true
    setError('')
    showProgress(null)
    wait(
      {
        default: 'Looking for Zotero on this computer…',
        list: 'Opening the data folder…',
        preview: 'Reading references and notes…',
        linked: 'Checking linked documents…',
        destination: 'Checking the destination…',
        copy: 'Preparing the import…',
      }[op],
    )
    try {
      const reply = await api('zotero', op, {
        token: plan?.token,
        includePrivate: copyPrivate,
        libraryID,
      })
      if (!reply) return
      if (op === 'default' || op === 'list') {
        setDb(reply)
        setPlan(null)
        chooseId('')
        setCopyPrivate(false)
      } else if (op === 'copy') {
        setResult(reply)
        if (reply.state) onState(reply.state)
      } else {
        setPlan(reply)
        if (op !== 'linked') setCopyPrivate(false)
      }
    } catch (e) {
      setError(e.message)
      if (op === 'preview') chooseId('')
    } finally {
      running.current = false
      wait('')
      cancel(false)
      requestAnimationFrame(() => contents.current?.scrollTo(0, 0))
    }
  }
  useEffect(() => {
    const off = window.shelf.on('zoteroProgress', showProgress)
    run('default')
    return () => {
      off()
      api('zotero', 'close').catch(() => {})
    }
  }, [])
  function pick(id) {
    setPlan(null)
    chooseId(id)
    setCopyPrivate(false)
    if (id) run('preview', Number(id))
  }
  const canStop = busy && !progress?.finishing
  return (
    <Modal title="Import from Zotero" locked={!!busy} close={close} wide>
      <div className="editor z-dialog">
        <div className="form" ref={contents}>
          {!!error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {result ? (
            <Receipt response={result} />
          ) : busy ? (
            <div className="z-progress" role="status" aria-live="polite">
              <Spin />
              <h3>{cancelling ? 'Stopping safely…' : progress?.phase || busy}</h3>
              {progress?.total > 0 && (
                <>
                  <progress aria-label="Import progress" value={progress.done} max={progress.total} />
                  <p>
                    {progress.done.toLocaleString()} of {progress.total.toLocaleString()}
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              {db ? (
                <div className="line z-source">
                  <HardDrive />
                  <span className="truncate" title={db.folder}>
                    {db.folder}
                  </span>
                  <button className="text-button" onClick={() => run('list')}>
                    Change source
                  </button>
                </div>
              ) : (
                <div className="z-start">
                  <LibraryBig />
                  <h3>Choose your Zotero data folder</h3>
                  <p>
                    In Zotero, open Settings → Advanced and choose Show Data Directory. Select the folder
                    containing <b>zotero.sqlite</b> and <b>storage</b>.
                  </p>
                  <button className="primary" onClick={() => run('list')}>
                    <FolderOpen /> Choose Zotero folder…
                  </button>
                </div>
              )}
              {db && (
                <label>
                  <span>Zotero library</span>
                  <select aria-label="Zotero library" value={id} onChange={(e) => pick(e.target.value)}>
                    <option value="">Choose a personal or group library…</option>
                    {db.libraries.map((l) => (
                      <option key={l.libraryID} value={l.libraryID}>
                        {l.name}
                        {l.type === 'group' ? ' · Group' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {db && !plan && (
                <p>
                  PaperLedge makes a separate copy of your references, collections, notes and files.
                  Download any attachments you need in Zotero first.
                </p>
              )}
              {plan && (
                <>
                  <Counts
                    rows={[
                      ['References', totals.references],
                      ['Collections', totals.collections],
                      ['Local PDFs', totals.pdfs],
                      ['Webpages', totals.snapshots],
                      ['Notes', totals.notes],
                      ['Annotations', totals.annotations],
                    ]}
                  />
                  {(totals.linked > 0 ||
                    totals.missing > 0 ||
                    totals.private > 0 ||
                    totals.other > 0) && (
                    <div className="z-files">
                      {totals.other > 0 && <p>Also includes {count(totals.other, 'other file')}.</p>}
                      {totals.linked > 0 && (
                        <div className="line z-source">
                          <span className="truncate" title={plan.linked}>
                            {plan.linked ||
                              count(totals.linked, 'linked document') + ' outside Zotero storage'}
                          </span>
                          <button className="text-button" onClick={() => run('linked')}>
                            {plan.linked ? 'Change linked folder' : 'Choose linked folder…'}
                          </button>
                        </div>
                      )}
                      {totals.private > 0 && (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={copyPrivate}
                            onChange={(e) => setCopyPrivate(e.target.checked)}
                          />
                          <span>
                            Include {count(totals.private, 'potentially private snapshot')} as original
                            files. These may contain account information. Reference details and notes are
                            always copied.
                          </span>
                        </label>
                      )}
                      <Issues issues={plan.issues} total={totals.missing} />
                    </div>
                  )}
                  <div>
                    <div className="line between z-destination">
                      <h3>{target?.existing ? 'Previous import' : 'Save to'}</h3>
                      <button className="secondary" onClick={() => run('destination')}>
                        <FolderOpen /> {target ? 'Change folder…' : 'Choose folder…'}
                      </button>
                    </div>
                    {target && <p className="z-path">{target.path}</p>}
                    {target?.existing ? (
                      <p>
                        {nothing
                          ? 'No new references or files.'
                          : 'Add ' +
                            count(target.add, 'new reference') +
                            ' and restore ' +
                            count(recovery, 'missing file') +
                            '.'}{' '}
                        Your existing edits and notes stay as they are. Later changes to those records in
                        Zotero won’t be merged.
                      </p>
                    ) : !target ? (
                      <p>
                        Choose an empty folder or use New Folder to create “{plan.suggested}”. To add new
                        items and recover missing files, choose a previous import.
                      </p>
                    ) : null}
                  </div>
                  <div className="line z-warning">
                    <LockKeyhole />
                    <span>Anyone with access to this folder can read the imported files and notes.</span>
                  </div>
                </>
              )}
            </>
          )}
        </div>
        <footer>
          <span>
            {result
              ? 'Zotero was left unchanged.'
              : bytes > 0 && !busy
                ? 'About ' + size(bytes) + ' to copy locally.'
                : 'Runs locally. No sign-in required.'}
          </span>
          {busy ? (
            <button
              className="secondary"
              disabled={!canStop || cancelling}
              onClick={() => {
                cancel(true)
                api('stopZotero').catch(() => {})
              }}
            >
              Cancel
            </button>
          ) : result ? (
            <button className="primary" onClick={close}>
              {result.warning ? 'Done' : 'View library'}
            </button>
          ) : (
            <>
              <button className="secondary" onClick={close}>
                Cancel
              </button>
              {db && (
                <button className="primary" disabled={!target} onClick={() => run('copy')}>
                  {nothing ? 'Open library' : target?.existing ? 'Update library' : 'Import library'}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </Modal>
  )
}
