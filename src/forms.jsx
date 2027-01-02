import React, { useState, useRef, useEffect } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudUpload,
  Download,
  FileText,
  FolderOpen,
  LibraryBig,
  LoaderCircle,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import models from '../desktop/models.json'
import { ProviderSettings } from './ProviderSettings.tsx'
export const api = async (name, ...args) => {
  const res = await window.shelf.call(name, ...args)
  if (res.error) throw Error(res.error)
  return res.value
}
export const readerName = (s) =>
  s.hasPaperPane && s.activeReader.endsWith('/paperpane')
    ? 'PaperPane'
    : s.activeReader === 'system'
      ? 'System default'
      : s.activeReader
          .split('/')
          .pop()
          .replace(/\.app$/, '')
export const Spin = () => <LoaderCircle className="spin" size={16} />
export function Mark() {
  return (
    <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
      <rect x="2" y="5" width="6" height="22" rx="1.5" fill="#faf3ed" />
      <rect x="10" y="2" width="6" height="25" rx="1.5" fill="#d6bada" />
      <path
        fill="#ffb37d"
        d="M17 7Q16.5 5.5 18 5L21.5 4Q23 3.5 23.5 5L30 24Q30.5 25.5 29 26L25.5 27Q24 27.5 23.5 26Z"
      />
    </svg>
  )
}
export function Modal({ title, children, close, locked, wide = false }) {
  const dlg = useRef()
  useEffect(() => {
    dlg.current.showModal()
    return () => dlg.current?.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={dlg}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) close()
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button aria-label="Close" className="icon" disabled={locked} onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Locations({ state, choose, onZotero }) {
  return (
    <div className="locations">
      {window.shelf.platform === 'darwin' && (
        <button onClick={() => choose('drive')}>
          <Cloud />
          <span>
            <b>Google Drive</b>
            <small>
              {state.drive
                ? 'Choose a folder in My Drive or a shared drive'
                : 'Choose a synced Google Drive folder'}
            </small>
          </span>
          <ChevronRight />
        </button>
      )}
      <button onClick={() => choose('cloud')}>
        <CloudUpload />
        <span>
          <b>{window.shelf.platform === 'darwin' ? 'Other cloud storage' : 'Synced folder'}</b>
          <small>
            {window.shelf.platform === 'darwin'
              ? 'iCloud Drive, Dropbox or any synced folder'
              : 'Dropbox, Nextcloud or another locally synced folder'}
          </small>
        </span>
        <ChevronRight />
      </button>
      <button onClick={onZotero}>
        <LibraryBig />
        <span>
          <b>Import from Zotero</b>
          <small>Copy a personal or group library with its notes and files</small>
        </span>
        <ChevronRight />
      </button>
      <button onClick={() => choose('local')}>
        <FolderOpen />
        <span>
          <b>Open or create a library</b>
          <small>Use a local folder or an existing Papis library</small>
        </span>
        <ChevronRight />
      </button>
    </div>
  )
}
export function LocationDialog({ state, close, onState, onZotero }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const choose = async (which) => {
    setBusy(true)
    setError('')
    try {
      const s = await api('folder', which)
      onState(s)
      if (s.active) close()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Connect a library" close={close} locked={busy}>
      <div className="form">
        <p>
          Pick a dedicated folder, or use New Folder in the next window. Each reference gets its own
          folder with a PDF, metadata and any notes.
        </p>
        <Locations state={state} choose={choose} onZotero={onZotero} />
        <p className="hint">
          To work together, share the folder in your storage app. Everyone opens the same folder in
          PaperLedge. Anyone with folder access can read the files, including saved notes.
        </p>
        {busy && (
          <p>
            <Spin /> Reading library…
          </p>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  )
}
export function ModelPicker({ model, report }) {
  const choices = [...models, ...model.providers.profiles]
  const current = choices.find((m) => m.id === model.value)
  return (
    <span className="model-picker">
      <span aria-hidden="true">
        {current.name}
        {current.locked ? ' · Locked' : ''}
      </span>
      <ChevronDown aria-hidden="true" />
      <select
        aria-label="AI model"
        title={
          'AI model · ' +
          current.name +
          ' ' +
          current.version +
          (current.locked ? ' · Unlock in AI providers' : '')
        }
        value={current.id}
        aria-busy={model.pending}
        aria-disabled={model.pending}
        onChange={(e) => model.change(e.target.value, report)}
      >
        {choices.map(({ id, name, version, locked }) => (
          <option key={id} value={id}>
            {name} {version}
            {locked ? ' · Locked' : ''}
          </option>
        ))}
      </select>
    </span>
  )
}
export function Account({ account, update, report, children, profile }) {
  const status = account.status
  const signed = status === 'signedIn',
    pending = status === 'pending',
    wait = ['checking', 'signingOut'].includes(status)
  const change = async () => {
    try {
      update(await api('account', signed ? 'logout' : pending ? 'cancel' : 'login'))
    } catch (e) {
      report(e.message)
    }
  }
  return (
    <div className="account">
      <div className="line">
        <Sparkles />
        <b>
          {signed
            ? 'ChatGPT connected'
            : pending
              ? 'Finish in your browser'
              : wait
                ? 'Checking sign-in…'
                : profile
                  ? 'ChatGPT account'
                  : 'Ask with ChatGPT'}
        </b>
      </div>
      <p>
        {profile
          ? 'Your selected model uses its own connection. ChatGPT sign-in is optional.'
          : signed
            ? 'Questions use your ChatGPT plan.'
            : 'Sign in or configure another provider for questions and search by description. Local search and paper lookups also work when signed out.'}
      </p>
      <button className={signed ? 'secondary' : 'primary'} disabled={wait} onClick={change}>
        {wait ? <Spin /> : signed ? 'Sign out' : pending ? 'Cancel' : 'Sign in with ChatGPT'}
      </button>
      {account.error && <p className="error">{account.error}</p>}
      {children}
    </div>
  )
}
export function ProviderDialog({ model, close }) {
  return (
    <Modal title="AI providers" close={close}>
      <ProviderSettings
        app="PaperLedge"
        state={model.providers}
        manage={model.manage}
        codexId={model.providers.codexId || models.find((m) => m.name === 'Terra').id}
      />
    </Modal>
  )
}
export function Preferences({ state, model, onState, close, report, update, forget, onCheck }) {
  const [providers, showProviders] = useState(false)
  const [name, setName] = useState(state.profile.name),
    [error, setError] = useState('')
  async function set(command, value) {
    try {
      onState(await api(command, value))
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }
  if (providers) return <ProviderDialog model={model} close={() => showProviders(false)} />
  return (
    <Modal title="Settings" close={close}>
      <div className="form">
        <div>
          <h3>PDF reader</h3>
          <p>
            Open PDFs with <b>{readerName(state)}</b>. This setting applies only to PaperLedge.
          </p>
          <div className="line wrap">
            <button
              className={state.reader === 'auto' ? 'primary' : 'secondary'}
              onClick={() => set('reader', 'auto')}
            >
              PaperPane if installed
            </button>
            <button
              className={state.reader === 'system' ? 'primary' : 'secondary'}
              onClick={() => set('reader', 'system')}
            >
              System default
            </button>
            <button className="secondary" onClick={() => set('reader', 'choose')}>
              {window.shelf.platform === 'darwin' ? 'Choose app…' : 'Choose executable…'}
            </button>
          </div>
        </div>
        <div>
          <h3>PaperPane library links</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={!!state.readerLinks}
              onChange={(e) => set('readerLinks', e.target.checked)}
            />
            Match references and remember reading sessions
          </label>
          <p>
            Your position and unfinished questions stay on this computer. Turning this off clears the
            local list of matches and any saved reading sessions on this computer. Notes stay saved.
          </p>
        </div>
        <div>
          <h3>Note author</h3>
          <p>
            Shown on new references and shared notes in PaperLedge. Each installation writes its own
            notes.
          </p>
          <form
            className="line"
            onSubmit={(e) => {
              e.preventDefault()
              set('profile', name)
            }}
          >
            <input
              aria-label="Note author"
              value={name}
              maxLength={70}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="secondary" disabled={name === state.profile.name}>
              Save
            </button>
          </form>
        </div>
        <div>
          <div className="line between">
            <h3>Connected folders</h3>
            {state.active && (
              <button className="text-button" onClick={onCheck}>
                Check library…
              </button>
            )}
          </div>
          {state.locations.length === 0 && <p>No folders connected yet.</p>}
          {state.locations.map((l) => (
            <div className="line location" key={l.root}>
              <FolderOpen />
              <span>{l.root}</span>
              <button className="text-button" onClick={() => forget(l.root)}>
                Disconnect
              </button>
            </div>
          ))}
          <p className="hint">Disconnecting leaves the folder and its contents in place.</p>
        </div>
        <Account account={state.account} update={update} report={report} profile={model.profile}>
          <div className="line between model-setting">
            <div>
              <b>AI model</b>
              <p>
                {model.profile?.locked
                  ? 'Unlock this model to use it.'
                  : 'Used for new requests, including metadata fixes.'}
              </p>
              <button
                type="button"
                className="text-button"
                disabled={model.pending}
                onClick={() => showProviders(true)}
              >
                AI providers…
              </button>
            </div>
            <ModelPicker model={model} report={setError} />
          </div>
        </Account>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
export function ChromeHelp({ close }) {
  return (
    <Modal title="Save from Chrome" close={close}>
      <div className="form">
        <ol className="steps">
          <li>
            In Chrome, open <b>chrome://extensions</b>. Turn on <b>Developer mode</b> and click{' '}
            <b>Load unpacked</b>.
          </li>
          <li>
            Select the <b>Chrome</b> folder shown by the button below. Pin <b>Save to PaperLedge</b> in
            Chrome’s Extensions menu.
          </li>
          <li>
            Open an article and select any passage you want to keep. Click PaperLedge in the toolbar.
            Choose <b>Review in PaperLedge</b> for a short reference or <b>Download clip</b> for text and
            snapshots.
          </li>
        </ol>
        <p className="hint">
          Open the downloaded .shelfclip file or drag it to PaperLedge. Choose a library and review the
          details before saving. Delete the download when you no longer need it.
        </p>
        <button className="secondary" onClick={() => api('extension', 'chrome')}>
          <FolderOpen /> Show extension folder
        </button>
      </div>
    </Modal>
  )
}
export function SafariHelp({ close }) {
  return (
    <Modal title="Save from Safari" close={close}>
      <div className="form">
        <p>
          Use the PaperLedge button in Safari to collect papers, articles or a passage you’ve selected.
        </p>
        <ol className="steps">
          <li>
            In <b>Safari → Settings → Advanced</b>, enable features for web developers.
          </li>
          <li>
            In <b>Safari → Settings → Developer</b>, select <b>Allow unsigned extensions</b> for this
            local build, then enable <b>Save to PaperLedge</b> in Safari’s Extensions settings.
          </li>
          <li>
            Click PaperLedge in Safari’s toolbar. Choose whether to keep an offline snapshot. Click{' '}
            <b>Review in PaperLedge</b>, check the destination and save.
          </li>
        </ol>
        <p className="hint">
          Safari resets this permission when you quit. If the extension isn’t listed, you can load the
          folder below with Add Temporary Extension. If the native connection is unavailable, download
          the clip and open it with PaperLedge to keep the snapshot.
        </p>
        <button className="secondary" onClick={() => api('extension')}>
          <FolderOpen /> Show extension folder
        </button>
      </div>
    </Modal>
  )
}
export function Editor({ initial, onDone, close, state }) {
  const editing = !!initial.id
  const [draft, setDraft] = useState({
    ...initial,
    tags: Array.isArray(initial.tags) ? initial.tags.join(', ') : initial.tags || '',
  })
  const report = draft.type === 'techreport'
  const [reason, setReason] = useState('')
  const [identifier, setIdentifier] = useState(initial.doi || initial.url || '')
  const [dl, setDL] = useState(!!initial.pdf && !initial.token),
    [keep, setKeep] = useState(
      !!initial.clip && (!initial.snapshot || !!initial.fromBrowser || !!initial.selection),
    ),
    [archive, setArchive] = useState(!!initial.snapshot)
  const [working, setWorking] = useState(''),
    [error, setError] = useState('')
  const [destination, setDestination] = useState(state.active)
  const set = (k, v) =>
    setDraft((d) => ({ ...d, [k]: v, ...(k === 'title' ? { manualTitle: true } : {}) }))
  async function run(label, fn) {
    setError('')
    setWorking(label)
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    } finally {
      setWorking('')
    }
  }
  function lookup() {
    if (!identifier.trim()) return
    run('Looking up the reference…', async () => {
      const data = await api('lookup', identifier.trim())
      setDraft((d) => ({
        ...d,
        ...data,
        manualTitle: false,
        snapshot: d.url === data.url && d.snapshot ? d.snapshot : data.snapshot,
        clip: d.selection ? d.clip : data.clip,
        selection: d.selection || false,
      }))
      setDL(!!data.pdf && !draft.token)
      setArchive(!!data.snapshot || !!(draft.url === data.url && draft.snapshot))
      setKeep(!!draft.selection || (!!data.clip && data.type !== 'article' && !data.snapshot))
    })
  }
  async function local() {
    run('Reading the PDF…', async () => {
      const data = await api('file')
      if (!data) return
      setDraft((d) => ({
        ...data,
        ...Object.fromEntries(Object.entries(d).filter(([k, v]) => v && k !== 'token' && k !== 'name')),
        token: data.token,
        name: data.name,
      }))
      setIdentifier((value) => value || data.doi || data.url || '')
      setDL(false)
    })
  }
  function save(e) {
    e.preventDefault()
    run(dl ? 'Downloading and checking the PDF…' : 'Saving changes…', async () => {
      let s = state

      if (editing)
        onDone(
          { id: initial.id, state: await api('edit', s.libraryId, initial.id, initial.revision, draft) },
          true,
        )
      else
        onDone(
          await api(
            'add',
            s.libraryId,
            draft,
            draft.token,
            dl ? draft.pdf : null,
            keep ? draft.clip : '',
            destination,
            archive ? draft.snapshot?.ticket : undefined,
            reason,
          ),
          false,
        )
    })
  }
  function field(label, k, props = {}) {
    return (
      <label>
        <span>{label}</span>
        <input
          type="text"
          name={k}
          value={draft[k] || ''}
          onChange={(e) => set(k, e.target.value)}
          {...props}
        />
      </label>
    )
  }
  return (
    <Modal
      title={
        editing
          ? 'Edit reference'
          : initial.fromPaperPane
            ? 'Save from PaperPane'
            : initial.fromBrowser
              ? 'Save from ' + initial.fromBrowser
              : 'Add reference'
      }
      close={close}
      locked={!!working}
      wide
    >
      <form onSubmit={save} className="editor">
        <div className="editor-scroll">
          <fieldset className="form" disabled={!!working}>
            {initial.fromPaperPane && initial.discovered && draft.token === initial.token && (
              <div className="reading-draft">
                <strong>Found in {initial.discovered.title}</strong>
                {initial.discovered.quote && <blockquote>{initial.discovered.quote}</blockquote>}
                <small>This context stays in Reading on this computer.</small>
              </div>
            )}
            {!editing && (
              <>
                <label>
                  <span>Library</span>
                  <select value={destination} onChange={(e) => setDestination(e.target.value)}>
                    {state.locations.map((l) => (
                      <option key={l.root} value={l.root}>
                        {state.locations.filter((o) => o.name === l.name).length > 1 ? l.root : l.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="lookup">
                  <label htmlFor="lookup">DOI, arXiv ID or web address</label>
                  <div className="line">
                    <input
                      id="lookup"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          lookup()
                        }
                      }}
                      placeholder="10.1038/nature14539, 2010.11929 or https://…"
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={!identifier.trim()}
                      onClick={lookup}
                    >
                      <Search /> Look up
                    </button>
                    <button type="button" className="secondary" onClick={local}>
                      <Upload /> {draft.token ? 'Replace' : 'Choose'} PDF
                    </button>
                  </div>
                  {draft.token && (
                    <div className="line attachment">
                      <FileText />
                      <span>{draft.name}</span>
                      <button
                        type="button"
                        className="icon"
                        aria-label="Remove attachment"
                        onClick={() => set('token', null)}
                      >
                        <X />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
            {field('Title', 'title', { required: true, placeholder: 'Reference title' })}
            {!editing && (
              <label>
                <span>Why save this? · Private to this computer</span>
                <input
                  type="text"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Optional reminder for your next reading session"
                  maxLength={1000}
                />
              </label>
            )}
            {field('Authors', 'author', { placeholder: 'Separate names with “and”' })}
            <div className="fields">
              <label>
                <span>Type</span>
                <select
                  name="type"
                  value={draft.type || 'article'}
                  onChange={(e) => set('type', e.target.value)}
                >
                  {[
                    ...new Set(
                      [
                        'article',
                        'inproceedings',
                        'book',
                        'techreport',
                        'phdthesis',
                        'misc',
                        draft.type,
                      ].filter(Boolean),
                    ),
                  ].map((t) => (
                    <option key={t} value={t}>
                      {{
                        article: 'Article',
                        inproceedings: 'Conference',
                        book: 'Book',
                        techreport: 'Report',
                        phdthesis: 'Thesis',
                        misc: 'Web / other',
                      }[t] || t}
                    </option>
                  ))}
                </select>
              </label>
              {field('Year', 'year', { maxLength: 8 })}
              {field('Citation key', 'ref', { placeholder: 'Automatic' })}
            </div>
            {editing && draft.ref?.trim() && draft.ref.trim() !== initial.ref && (
              <span className="warning" role="status">
                Changing the citation key will break existing citations to {initial.ref}. Update those
                citations if you save this change.
              </span>
            )}
            {field('Tags', 'tags', { placeholder: 'Comma-separated, e.g. Methods, To read' })}
            <div className="fields two">
              {field('DOI', 'doi')}
              {report ? field('Institution', 'institution') : field('Journal or venue', 'journal')}
            </div>
            {report && (initial.journal || draft.journal) && field('Journal or venue', 'journal')}
            {!report &&
              (initial.institution || draft.institution) &&
              field('Institution', 'institution')}
            {field('Source URL', 'url', { placeholder: 'https://…' })}
            {!editing && draft.pdf && !draft.token && (
              <label className="check">
                <input type="checkbox" checked={dl} onChange={(e) => setDL(e.target.checked)} />
                <span>
                  Download PDF from <b>{draft.pdf}</b>
                </span>
              </label>
            )}
            {!editing && draft.snapshot && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={archive}
                  onChange={(e) => setArchive(e.target.checked)}
                />
                <span>
                  Keep an offline snapshot in this folder
                  {draft.snapshot.missed > 0 ? ' (some images unavailable)' : ''}
                </span>
              </label>
            )}
            {!editing && draft.clip && (
              <>
                <label className="check">
                  <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                  <span>
                    Save {draft.selection ? 'selected text' : 'page text'} as Markdown (
                    {draft.clip.length.toLocaleString()} characters)
                  </span>
                </label>
                {keep && (
                  <textarea
                    aria-label="Clipped text"
                    rows={4}
                    value={draft.clip}
                    onChange={(e) => set('clip', e.target.value)}
                  />
                )}
              </>
            )}
            <details open={!!draft.abstract}>
              <summary>Abstract</summary>
              <textarea
                aria-label="Abstract"
                rows={4}
                value={draft.abstract || ''}
                onChange={(e) => set('abstract', e.target.value)}
              />
            </details>
          </fieldset>
        </div>
        <footer>
          {error ? (
            <span className="error" role="alert">
              {error}
            </span>
          ) : working ? (
            <span className="line">
              <Spin />
              {working}
            </span>
          ) : (
            <span>Anyone with access to this folder can read saved files.</span>
          )}
          <button type="button" className="secondary" disabled={!!working} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!!working || !destination}>
            {editing ? 'Save changes' : 'Save reference'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
