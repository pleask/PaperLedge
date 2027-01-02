import React, { useEffect, useState } from 'react'
import { CitingPapers } from './CitingPapers.jsx'
import { ArrowUpRight, Bookmark, BookOpen, Pencil } from 'lucide-react'
import { api, Modal } from './forms.jsx'

const empty = {}

export function useReadingHistory(state) {
  const [history, set] = useState()
  const key = state?.readerLinks && state.libraryId
  useEffect(() => {
    if (!key) {
      set(undefined)
      return
    }
    let current = true
    let busy = false
    let revision
    async function refresh() {
      if (busy) return
      busy = true
      try {
        const next = await api('readingHistory', key, revision)
        if (current && next) {
          revision = next.revision
          set({ key, data: next.data })
        }
      } catch {
        revision = undefined
        if (current) set(undefined)
      } finally {
        busy = false
      }
    }
    void refresh()
    // Focus covers switching apps. Keep a side-by-side library up to date too.
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 6000)
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [key, state?.items])
  return key && key === history?.key ? history.data : empty
}

export function progressLabel(session) {
  return /\.pdf$/i.test(session.document)
    ? 'p. ' + (session.page + 1) + ' of ' + session.count
    : session.progress + '%'
}
export function questionCount(questions) {
  return questions.length + (questions.length === 1 ? ' question' : ' questions')
}
function pageLabel(item) {
  return /\.pdf$/i.test(item.document) ? 'p. ' + (item.page + 1) : 'Saved page'
}

export function Reading({ state, it, session, perform, notify, navigate, show, revision, resume }) {
  const [origin, set] = useState()
  useEffect(() => {
    let current = true
    void api('origin', state.libraryId, it.id)
      .then((result) => {
        if (current) set(result)
      })
      .catch((e) => {
        if (current) notify(e.message)
      })
    return () => {
      current = false
    }
  }, [state.libraryId, it, revision])
  return (
    <div className="reading section">
      <div className="eyebrow">On this computer</div>
      <h2>{it.title}</h2>
      {session ? (
        <section className="reading-progress">
          <div className="line between">
            <h3>{progressLabel(session)}</h3>
            <small>
              {new Date(session.time).toLocaleDateString(undefined, { dateStyle: 'medium' })}
            </small>
          </div>
          <progress aria-label="Reading position" value={session.progress} max={100} />
          {it.pdfs.length + it.snapshots.length > 1 && <p className="muted">{session.document}</p>}
          <button className="primary" onClick={() => resume(session)}>
            <BookOpen /> Continue reading
          </button>
          {session.questions.length > 0 && (
            <>
              <h3>Questions to follow up</h3>
              {session.questions.map((q) => (
                <button key={q.uid} className="reading-link" onClick={() => resume(session, q.uid)}>
                  <Bookmark />{' '}
                  <span>
                    {q.draft && <small>Draft · </small>}
                    {q.text}
                  </span>{' '}
                  <ArrowUpRight />
                </button>
              ))}
            </>
          )}
        </section>
      ) : (
        !!(it.pdfs.length || it.snapshots.length) && (
          <p className="muted">
            {!state.readerLinks
              ? 'Turn on PaperPane library links in Settings to resume reading here.'
              : !state.hasPaperPane
                ? 'Install PaperPane to resume reading and revisit questions.'
                : 'Read this document in PaperPane to see your position and unfinished questions here.'}
          </p>
        )
      )}
      {origin && (origin.sources.length > 0 || origin.via) && (
        <section>
          <div className="line between">
            <h3>Why I saved this</h3>
            <button className="text-button" onClick={() => show({ reason: { it, origin } })}>
              <Pencil /> {origin.reason ? 'Edit reason' : 'Add reason'}
            </button>
          </div>
          {origin.reason && <p className="reading-reason">{origin.reason}</p>}
          {origin.via && <p className="muted">Found via {origin.via}</p>}
          {origin.sources.map((source, index) => (
            <div className="reading-source" key={index}>
              <small>From PaperPane{source.link && ' · ' + pageLabel(source.link)}</small>
              <strong>{source.title}</strong>
              {source.quote && <blockquote>{source.quote}</blockquote>}
              {source.link &&
                (state.hasPaperPane ? (
                  <button
                    className="text-button"
                    onClick={() =>
                      perform(() => api('openPassage', state.libraryId, source.link.id, source.link))
                    }
                  >
                    <ArrowUpRight /> Open citing passage
                  </button>
                ) : (
                  <button className="text-button" onClick={() => navigate(source.link.id)}>
                    Show citing paper
                  </button>
                ))}
            </div>
          ))}
          <p className="muted">Your reason, reading position and questions stay on this computer.</p>
        </section>
      )}
      <CitingPapers {...{ state, it, perform, navigate }} />
    </div>
  )
}

export function ReasonDialog({ state, it, origin, close, saved }) {
  const [text, set] = useState(origin.reason)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function save(e) {
    e.preventDefault()
    wait(true)
    try {
      await api('readingReason', state.libraryId, it.id, text)
      saved()
    } catch (e) {
      fail(e.message)
      wait(false)
    }
  }
  return (
    <Modal title="Why I saved this" close={close} locked={busy}>
      <form className="form" onSubmit={save}>
        <label>
          {it.title}
          <textarea
            autoFocus
            aria-label="Reason for saving"
            value={text}
            maxLength={1000}
            rows={4}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <p className="muted">Only on this computer. Clear the field to remove the reason.</p>
        {!!error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy || text === origin.reason}>
          Save reason
        </button>
      </form>
    </Modal>
  )
}
