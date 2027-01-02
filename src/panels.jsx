import React, { useState, useEffect, useRef } from 'react'
import { NoteMarkdown } from './NoteMarkdown.jsx'
import { SavedNotes, PageLink } from './ReadingNotes.jsx'
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Copy,
  ExternalLink,
  FolderOpen,
  Paperclip,
  Pencil,
  Plus,
  WandSparkles,
} from 'lucide-react'
import { api, Spin, readerName } from './forms.jsx'
import { progressLabel } from './Reading.jsx'
export function Record({
  it,
  state,
  perform,
  edit,
  fix,
  fixStatus,
  onState,
  notify,
  filter,
  session,
  resume,
}) {
  const [file, setFile] = useState(0)
  const [snapshot, setSnapshot] = useState(0)
  const status = fixStatus?.id === it.id && fixStatus.revision === it.revision ? fixStatus : null
  const fixing = status?.kind === 'pending'
  const type = it.type === 'misc' && it.url ? 'Web page' : it.type === 'techreport' ? 'Report' : it.type
  const publication = [...new Set([it.journal, it.institution, it.year].filter(Boolean))]
  const openSnapshot = () => perform(() => api('snapshot', state.libraryId, it.id, snapshot))
  const copy = async (mode) =>
    perform(async () => {
      const str = mode === 'key' ? it.ref : await api('bib', state.libraryId, [it.id], false)
      await navigator.clipboard.writeText(str)
      notify(mode === 'key' ? 'Citation key copied' : 'BibTeX copied')
    })
  return (
    <div className="record section">
      <div className="line between">
        <span className="eyebrow">{type}</span>
        <div className="line record-actions">
          <button
            className="text-button fix-metadata"
            title="Fix metadata while keeping the citation key. When signed in, ChatGPT can check excerpts from the PDF’s first page or source details."
            onClick={() => fix(file, snapshot)}
            disabled={fixStatus?.kind === 'pending'}
            aria-busy={fixing}
          >
            {fixing ? <Spin /> : <WandSparkles />} Fix
          </button>
          <button className="text-button" onClick={edit} disabled={fixing}>
            <Pencil /> Edit
          </button>
        </div>
      </div>
      {status && (
        <div className="repair-status" role={status.kind === 'error' ? 'alert' : 'status'}>
          <span>{status.message}</span>
          {fixing && (
            <button
              className="text-button"
              aria-label="Stop metadata fix"
              onClick={() => perform(() => api('cancel'))}
            >
              Stop
            </button>
          )}
        </div>
      )}
      <h2>{it.title}</h2>
      {it.author && <p className="byline">{it.author.replaceAll(' and ', ', ')}</p>}
      <p className="muted">{publication.join(' · ')}</p>
      {!!it.tags.length && (
        <div className="tags">
          {it.tags.map((t) => (
            <button className="pill" key={t} onClick={() => filter(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {it.pdfs.length > 1 && (
        <select
          aria-label="Choose PDF"
          disabled={fixing}
          value={file}
          onChange={(e) => setFile(+e.target.value)}
        >
          {it.pdfs.map((pdf, i) => (
            <option key={i} value={i}>
              {pdf}
            </option>
          ))}
        </select>
      )}
      {it.snapshots.length > 1 && (
        <select
          aria-label="Choose snapshot"
          disabled={fixing}
          value={snapshot}
          onChange={(e) => setSnapshot(+e.target.value)}
        >
          {it.snapshots.map((name, index) => (
            <option key={name} value={index}>
              {!index
                ? 'Latest snapshot'
                : index === it.snapshots.length - 1
                  ? 'Original snapshot'
                  : 'Snapshot ' + (it.snapshots.length - index)}
            </option>
          ))}
        </select>
      )}
      <div className="line">
        {!it.pdfs.length && !!it.snapshots.length && (
          <button className="primary grow" onClick={openSnapshot}>
            <ArrowUpRight /> Open snapshot
          </button>
        )}
        {!!it.pdfs.length && (
          <div className="split-reader grow">
            <button
              className="primary grow"
              onClick={() => perform(() => api('open', state.libraryId, it.id, file))}
            >
              <ArrowUpRight /> <span className="truncate">Open in {readerName(state)}</span>
            </button>
            <label
              className="pick-reader"
              title="Open the original PDF once in another reader. PaperPane notes stay separate."
            >
              <ChevronDown />
              <select
                aria-label="Open with"
                value=""
                onChange={(event) => {
                  const once = event.target.value
                  if (once) perform(() => api('open', state.libraryId, it.id, file, once))
                }}
              >
                <option value="" hidden disabled>
                  Open with
                </option>
                <optgroup label="Open original PDF once with">
                  {window.shelf.platform === 'darwin' && <option value="preview">Preview</option>}
                  {state.hasPaperPane && <option value="paperpane">PaperPane</option>}
                  <option value="system">System default</option>
                  <option value="choose">
                    {window.shelf.platform === 'darwin' ? 'Choose another app…' : 'Choose executable…'}
                  </option>
                </optgroup>
              </select>
            </label>
          </div>
        )}
        {(it.url || it.doi) && (
          <button
            className={!it.pdfs.length && !it.snapshots.length ? 'primary grow' : 'secondary'}
            title={it.url || it.doi}
            onClick={() => perform(() => api('url', state.libraryId, it.id))}
          >
            <ExternalLink /> Source
          </button>
        )}
      </div>
      {!!it.pdfs.length && !!it.snapshots.length && (
        <button className="text-button" onClick={openSnapshot}>
          <ArrowUpRight /> Open snapshot
        </button>
      )}
      {session && (
        <button className="text-button resume-line" onClick={() => resume(session)}>
          <BookOpen /> Continue reading · {progressLabel(session)}
        </button>
      )}
      <div className="line files">
        <button
          className="text-button"
          disabled={fixing}
          onClick={() =>
            perform(async () => onState(await api('attach', state.libraryId, it.id, it.revision)))
          }
        >
          <Paperclip /> Attach PDF
        </button>
        <button
          className="text-button"
          onClick={() => perform(() => api('reveal', state.libraryId, it.id))}
        >
          <FolderOpen /> {window.shelf.platform === 'darwin' ? 'Show in Finder' : 'Show in folder'}
        </button>
      </div>
      {it.repaired && (
        <div className="repair-info" role="status">
          <span>
            Updated{' '}
            {it.repaired.fields
              .map((key) => (key === 'ref' ? 'citation key' : key === 'doi' ? 'DOI' : key))
              .join(', ')}{' '}
            · {it.repaired.source}
            {!it.repaired.fields.includes('ref') && ' · Kept citation key'}
          </span>
          <button
            className="text-button"
            disabled={fixing}
            title={
              it.repaired.original ? 'Restore “' + it.repaired.original + '”' : 'Restore previous fields'
            }
            onClick={() =>
              perform(async () => {
                onState(await api('undoRepair', state.libraryId, it.id, it.revision))
                notify('Restored the original reference')
              })
            }
          >
            Undo correction
          </button>
        </div>
      )}
      <div className="block citation">
        <span className="eyebrow">Citation</span>
        <div className="line between">
          <button className="code" title="Copy citation key" onClick={() => copy('key')}>
            {it.ref}
            <Copy />
          </button>
          <button className="text-button" onClick={() => copy('bib')}>
            <Copy /> BibTeX
          </button>
        </div>
      </div>
      {it.abstract && (
        <div className="block">
          <span className="eyebrow">Abstract</span>
          <p className="abstract">{it.abstract}</p>
        </div>
      )}
      <div className="block metadata">
        {it.doi && (
          <p>
            <b>DOI</b>
            {it.doi}
          </p>
        )}
        {it.url && (
          <p>
            <b>Source</b>
            {it.url}
          </p>
        )}
        <p>
          <b>Folder</b>
          {it.relative}
        </p>
      </div>
    </div>
  )
}
export function Notes({ it, state, onState, notify, setDirty, revision, draftNote, consume }) {
  const editor = useRef(null)
  const [editing, setEditing] = useState(false)
  const [notes, setNotes] = useState([]),
    [draft, setDraft] = useState(''),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('')
  const mine = notes.find((n) => n.mine),
    changed = !!mine && mine.text !== draft
  useEffect(() => {
    setDirty(changed)
    return () => setDirty(false)
  }, [changed])
  useEffect(() => {
    if (changed) return
    let mounted = true
    api('notes', state.libraryId, it.id)
      .then((n) => {
        if (mounted) {
          setNotes(n)
          setDraft(n.find((r) => r.mine)?.text || '')
          setBusy(false)
        }
      })
      .catch((e) => {
        if (mounted) {
          setError(e.message)
          setBusy(false)
        }
      })
    return () => {
      mounted = false
    }
  }, [it.id, it.revision, revision, changed])
  useEffect(() => {
    if (!draftNote || busy || !mine) return
    if (draftNote.text) setDraft((prev) => [prev, draftNote.text].filter(Boolean).join('\n\n'))
    consume()
    edit()
  }, [draftNote, busy, mine])
  async function save() {
    setError('')
    setBusy(true)
    try {
      const result = await api('saveNote', state.libraryId, it.id, mine.revision, draft)
      setNotes(notes.map((n) => (n.mine ? { ...n, revision: result.revision, text: draft } : n)))
      setEditing(false)
      onState(result.state)
      notify(result.warning || 'Note saved')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  function edit() {
    setEditing(true)
    requestAnimationFrame(() => editor.current?.focus())
  }
  async function open(link) {
    try {
      await api('noteLink', state.libraryId, it.id, link)
    } catch (e) {
      notify(e.message)
    }
  }
  const sources = notes
    .filter((n) => !n.mine)
    .sort((a, b) => Number(it.clips.includes(a.name)) - Number(it.clips.includes(b.name)))
  const hasText = !!mine?.text.trim()
  const writing = editing || (!hasText && !sources.length)
  return (
    <div className="section notes">
      <h2>{it.title}</h2>
      {busy && !notes.length && <Spin />}
      {mine &&
        (writing ? (
          <div className="note-editor">
            <div className="line between">
              <b>{state.profile.name}</b>
              {state.hasPaperPane && !!it.pdfs.length && (
                <PageLink pdfs={it.pdfs} editor={editor} draft={draft} update={setDraft} />
              )}
            </div>
            <textarea
              ref={editor}
              placeholder="What would you like to remember?"
              aria-label="Your note"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((window.shelf.platform === 'darwin' ? e.metaKey : e.ctrlKey) && e.key === 's') {
                  e.preventDefault()
                  if (changed && !busy) save()
                }
              }}
            />
            <small>Visible to everyone with access to this folder.</small>
            <div className="line note-actions">
              {(hasText || sources.length > 0) && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    if (changed && !window.confirm('Discard your unsaved note?')) return
                    setError('')
                    setDraft(mine.text)
                    setEditing(false)
                  }}
                >
                  Cancel
                </button>
              )}
              <button className="primary" disabled={!changed || busy} onClick={save}>
                {busy ? <Spin /> : 'Save note'}
              </button>
            </div>
          </div>
        ) : hasText ? (
          <section className="own-note">
            <div className="line between">
              <b>{state.profile.name}</b>
              <button className="text-button" onClick={edit}>
                <Pencil /> Edit note
              </button>
            </div>
            <NoteMarkdown text={mine.text} onLink={open} documentLinks={state.hasPaperPane} />
          </section>
        ) : (
          <button className="text-button new-note" onClick={edit}>
            <Plus /> Add note
          </button>
        ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {sources.map((n) => (
        <SavedNotes key={n.name} note={n} item={it} hasPane={state.hasPaperPane} open={open} />
      ))}
    </div>
  )
}
