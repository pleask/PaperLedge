import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { NotebookPen } from 'lucide-react'
import { api } from './forms.jsx'
import { NoteMarkdown } from './NoteMarkdown.jsx'

function previewText(item, records) {
  const available = records.filter((n) => !n.failed && n.text.trim())
  const notes = available.filter((n) => !item.clips.includes(n.name))
  const first = notes.find((n) => n.mine) || notes[0] || available[0]
  if (!first) return { label: 'Notes', text: 'No note text available.' }
  if (first.entries?.length) {
    const mark = first.entries.find((n) => n.text || n.quote) || first.entries[0]
    const location = /\.html?$/i.test(mark.document)
      ? 'Snapshot'
      : mark.pageLabel
        ? 'p. ' + mark.pageLabel
        : ''
    return {
      label: [mark.author || 'Annotation', location].filter(Boolean).join(' · '),
      quote: mark.quote?.slice(0, 460),
      text: (mark.text || (mark.quote ? '' : 'Note marker')).slice(0, 750),
    }
  }
  const lines = (first.displayText || first.text).trim().split('\n')
  let label = first.mine
    ? 'Your note'
    : first.label || first.name.replace(/\.(md|txt|markdown|org)$/i, '')
  if (item.clips.includes(first.name)) label = 'Saved page'
  if (lines.length > 1 && /^#\s/.test(lines[0])) {
    if (!first.mine && !item.clips.includes(first.name)) label = lines[0].replace(/^#\s+/, '')
    lines.shift()
  }
  const text = lines
    .join('\n')
    .trim()
    .replace(/\n{3,}/g, '\n\n')
  return { label, text: text.slice(0, 1100) || first.text.slice(0, 1100) }
}

export function NoteBadge({ item, libraryId, open }) {
  const [tip, set] = useState(null)
  const anchor = useRef(null),
    card = useRef(null),
    timer = useRef(),
    generation = useRef(0)
  function hide() {
    clearTimeout(timer.current)
    generation.current++
    set(null)
  }
  function preview() {
    hide()
    const current = generation.current
    timer.current = setTimeout(async () => {
      try {
        const notes = await api('notes', libraryId, item.id)
        if (current === generation.current) set(previewText(item, notes))
      } catch {
        if (current === generation.current)
          set({ label: 'Notes', text: 'Open the Notes tab to check this file.' })
      }
    }, 190)
  }
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      generation.current++
    },
    [],
  )
  useLayoutEffect(() => {
    if (!tip) return
    const el = card.current,
      box = anchor.current.getBoundingClientRect()
    const x =
      box.right + el.offsetWidth + 22 <= innerWidth
        ? box.right + 9
        : Math.max(12, box.left - el.offsetWidth - 8)
    const y = Math.max(12, Math.min(box.top - 7, innerHeight - el.offsetHeight - 12))
    el.style.left = x + 'px'
    el.style.top = y + 'px'
    const events = ['scroll', 'resize', 'blur', 'keydown', 'pointerdown']
    for (const name of events) window.addEventListener(name, hide, true)
    return () => {
      for (const name of events) window.removeEventListener(name, hide, true)
    }
  }, [tip])
  return (
    <>
      <button
        className="note-badge"
        aria-label={'View notes for ' + item.title}
        ref={anchor}
        onMouseEnter={preview}
        onMouseLeave={hide}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) preview()
        }}
        onBlur={hide}
        onClick={() => {
          hide()
          open()
        }}
      >
        <NotebookPen />
      </button>
      {tip &&
        createPortal(
          <div ref={card} role="tooltip" className="note-glance">
            <b>{tip.label}</b>
            {tip.quote && <blockquote className="preview-quote">{tip.quote}</blockquote>}
            {tip.text && <NoteMarkdown text={tip.text} compact />}
          </div>,
          document.body,
        )}
    </>
  )
}
