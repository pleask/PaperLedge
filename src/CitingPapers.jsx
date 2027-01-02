import React, { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Search } from 'lucide-react'
import { api, Spin } from './forms.jsx'

function pageLabel(item) {
  return /\.pdf$/i.test(item.document) ? 'p. ' + (item.page + 1) : 'Saved page'
}

export function CitingPapers({ state, model, it, navigate, perform }) {
  const [pending, setPending] = useState(false)
  const [matches, set] = useState()
  const [error, fail] = useState('')
  const ref = useRef()
  const firstResult = useRef()
  const count = matches?.results.length || 0
  const sources = new Set(matches?.results.map((match) => match.id)).size
  useEffect(() => {
    if (matches || error) firstResult.current?.scrollIntoView({ block: 'nearest' })
  }, [matches, error])
  function stop() {
    if (ref.current) void api('citedBy', state.libraryId, it.id, ref.current, true).catch(() => {})
    ref.current = null
  }
  useEffect(() => () => stop(), [])
  async function check(assisted = false) {
    if (pending) {
      stop()
      setPending(false)
      return
    }
    setPending(true)
    fail('')
    if (!assisted) set(undefined)
    const ticket = crypto.randomUUID()
    ref.current = ticket
    try {
      const result = await api(
        'citedBy',
        state.libraryId,
        it.id,
        ticket,
        false,
        assisted ? { model: model.value } : undefined,
      )
      if (ticket === ref.current) set(result)
    } catch (e) {
      if (ticket === ref.current) fail(e.message)
    } finally {
      if (ticket === ref.current) {
        ref.current = null
        setPending(false)
      }
    }
  }
  return (
    <section className="reading-citations">
      <h3>Cited by</h3>
      <p className="muted">
        Check the local full-text index for citations and possible mentions in other papers.
      </p>
      <button className="text-button" onClick={() => check()}>
        {pending ? (
          <>
            <Spin /> Stop checking
          </>
        ) : (
          <>
            <Search /> {matches ? 'Check again' : 'Find citing papers'}
          </>
        )}
      </button>
      {!!error && (
        <p role="alert" ref={firstResult}>
          {error}
        </p>
      )}
      {matches && (
        <>
          <p className="muted" role="status" ref={count ? undefined : firstResult}>
            {count
              ? count +
                (count === 1 ? ' passage in ' : ' passages in ') +
                sources +
                (sources === 1 ? ' reference.' : ' references.') +
                ' Check the original to confirm each citation.'
              : 'No matching passages found in the indexed text.'}
            {matches.limited && ' Only some documents or pages could be checked.'}
          </p>
          {!pending &&
            matches.results.some((m) => ['Possible mention', 'Bibliography'].includes(m.kind)) && (
              <div>
                <button className="text-button" disabled={model.pending} onClick={() => check(true)}>
                  Check ambiguous citations with {model.profile?.name || 'ChatGPT'}
                </button>
                <p className="muted">
                  Shares the reference and short excerpts from up to three matching documents with your
                  reader.
                </p>
              </div>
            )}
          {matches.results.map((match, i) => (
            <div className="reading-source" key={i} ref={i === 0 ? firstResult : undefined}>
              <small>
                {match.kind} · {pageLabel(match)}
                {match.ocr && ' · OCR'}
              </small>
              <button className="reading-link" onClick={() => navigate(match.id)}>
                {match.title}
              </button>
              <blockquote>{match.quote}</blockquote>
              {match.entry && (
                <details>
                  <summary>Reference entry · {pageLabel({ ...match, page: match.entryPage })}</summary>
                  <blockquote>{match.entry}</blockquote>
                </details>
              )}
              {state.hasPaperPane && (
                <button
                  className="text-button"
                  onClick={() => perform(() => api('openPassage', state.libraryId, match.id, match))}
                >
                  <ArrowUpRight /> Open passage
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  )
}
