import React, { useState } from 'react'
import { ArrowUpRight, Link2 } from 'lucide-react'
import { NoteMarkdown } from './NoteMarkdown.jsx'

const annotationDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
function dateLabel(input) {
  if (!input) return ''
  const value = new Date(input)
  return Number.isFinite(+value) ? annotationDate.format(value) : ''
}

function Mark({ entry, source, index, showDocument, hasPane, open }) {
  const { target, author, date, quote, text, tags, colour, pageLabel, document } = entry
  const web = /\.html?$/i.test(document)
  const page = web ? 'Snapshot' : pageLabel ? 'p. ' + pageLabel : target ? 'p. ' + (target.page + 1) : ''
  const hint = target
    ? [
        web ? 'Open this passage in PaperPane' : 'Open PDF page ' + (target.page + 1) + ' in PaperPane',
        document,
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  return (
    <article className="reading-mark">
      <header>
        <span className="mark-byline">
          <span
            aria-hidden="true"
            className="mark-colour"
            style={colour ? { backgroundColor: colour } : undefined}
          />
          <strong>{author || 'Annotation'}</strong>
          {date && <time dateTime={date}>{dateLabel(date)}</time>}
        </span>
        {target && hasPane ? (
          <button
            type="button"
            role="link"
            className="mark-link"
            title={hint}
            onClick={() => open({ name: source, index, target })}
          >
            {page} <ArrowUpRight aria-hidden="true" />
          </button>
        ) : (
          page && (
            <span
              className="mark-page"
              title={
                target
                  ? 'Open the document in PaperPane to see annotations.'
                  : 'The original position is unavailable.'
              }
            >
              {page}
            </span>
          )
        )}
      </header>
      {showDocument && document && (
        <span className="mark-file truncate" title={document}>
          {document}
        </span>
      )}
      {quote && <blockquote>{quote}</blockquote>}
      {text && <NoteMarkdown text={text} onLink={open} documentLinks={hasPane} />}
      {!text && !quote && <p className="muted">Note marker</p>}
      {!!tags?.length && (
        <div className="mark-tags">
          {tags.map((tag, i) => (
            <span key={i}>{tag}</span>
          ))}
        </div>
      )}
    </article>
  )
}

export function SavedNotes({ note: n, item, hasPane, open }) {
  const isClip = item.clips.includes(n.name)
  if (n.entries?.length) {
    const label = n.name === 'Zotero annotations.md' ? 'Zotero' : 'PaperPane'
    return (
      <section className="reading-notes">
        <div className="note-group-title">
          <h3>{label}</h3>
          <span>{n.entries.length === 1 ? '1 annotation' : n.entries.length + ' annotations'}</span>
        </div>
        {n.entries.map((entry, i) => (
          <Mark
            key={i}
            entry={entry}
            source={n.name}
            index={i}
            showDocument={item.pdfs.length + item.snapshots.length > 1}
            hasPane={hasPane}
            open={open}
          />
        ))}
      </section>
    )
  }
  const md = n.displayText || n.text
  const owner = n.name.startsWith('shelf-') && md.match(/^# Notes by (.+)\r?\n\r?\n/)
  const label = isClip
    ? 'Saved page'
    : owner
      ? owner[1]
      : n.label || n.name.replace(/\.(md|txt|markdown|org)$/i, '')
  return (
    <section className="reading-notes">
      <div className="note-group-title">
        <h3>{label}</h3>
      </div>
      {n.failed || /\.(txt|org)$/i.test(n.name) ? (
        <p className="note">{md}</p>
      ) : (
        <NoteMarkdown
          text={owner ? md.slice(owner[0].length) : md}
          onLink={open}
          documentLinks={hasPane}
        />
      )}
    </section>
  )
}

// A page link stays useful in plain Markdown editors, even when the library
// moves or a collaborator has a different local path to the same folder.
export function PageLink({ pdfs, editor, draft, update }) {
  const [selection, setSelection] = useState(null)
  const [file, setFile] = useState(pdfs[0])
  if (!pdfs.length) return null
  function insert(e) {
    e.preventDefault()
    if (!pdfs.includes(file)) return
    const number = Number(e.currentTarget.elements.page.value)
    const [a, b] = selection
    const label =
      draft
        .slice(a, b)
        .trim()
        .replace(/([\\\[\]])/g, '\\$1') || 'p. ' + number
    const href = file
      .split('/')
      .map((part) => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29'))
      .join('/')
    const snippet = '[' + label + '](' + href + '#page=' + number + ')'
    const at = a + snippet.length
    update(draft.slice(0, a) + snippet + draft.slice(b))
    setSelection(null)
    requestAnimationFrame(() => {
      editor.current?.focus()
      editor.current?.setSelectionRange(at, at)
    })
  }
  return selection ? (
    <form
      className="link-page"
      onSubmit={insert}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          setSelection(null)
          editor.current?.focus()
        }
      }}
    >
      {pdfs.length > 1 && (
        <select aria-label="PDF to link" value={file} onChange={(e) => setFile(e.target.value)}>
          {pdfs.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      )}
      <div className="line">
        <label>
          PDF page{' '}
          <input
            aria-label="PDF page"
            autoFocus
            type="number"
            name="page"
            min="1"
            max="100001"
            step="1"
            required
          />
        </label>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setSelection(null)
            editor.current?.focus()
          }}
        >
          Cancel
        </button>
        <button className="secondary" type="submit">
          Insert
        </button>
      </div>
    </form>
  ) : (
    <button
      type="button"
      className="text-button link-picker"
      onClick={() => setSelection([editor.current.selectionStart, editor.current.selectionEnd])}
    >
      <Link2 /> Link page
    </button>
  )
}
