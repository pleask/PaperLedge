import React, { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Columns2 } from 'lucide-react'
import { api, Modal, Spin } from './forms.jsx'

function location(citation) {
  if (typeof citation.page === 'number') return 'p. ' + citation.page
  if (citation.page === 'Saved page') return citation.target ? 'Snapshot' : 'Saved clip'
  return citation.page
}

function label(citation) {
  return '[' + citation.number + '] ' + citation.title + ' · ' + location(citation)
}

function openLabel(citation, other) {
  const context = other?.target ? 'the question and both excerpts' : 'the question and excerpt'
  return 'Open ' + label(citation) + ' in PaperPane with ' + context
}

function byline(citation) {
  const { number, author, year, title } = citation
  const source = [author?.replaceAll(' and ', ', '), year].filter(Boolean).join(' · ')
  return '[' + number + '] ' + (source || title) + ' · ' + location(citation)
}

function Excerpt({ citation, compact }) {
  const { text, quote } = citation
  const start = quote ? text.indexOf(quote) : -1
  const found = useRef()
  useEffect(() => {
    if (compact || !found.current?.closest('.compare-scroll')) return
    const frame = requestAnimationFrame(() => {
      found.current?.scrollIntoView({ block: 'center', container: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [citation, compact])
  if (start < 0) return <p>{text}</p>
  return (
    <p>
      {!compact && text.slice(0, start)}
      <mark ref={found}>{quote}</mark>
      {!compact && text.slice(start + quote.length)}
    </p>
  )
}

function ComparisonText({ citation }) {
  const [context, show] = useState(false)
  return (
    <div className="compare-text">
      <div className="compare-scroll">
        <Excerpt citation={citation} compact={!context} />
      </div>
      {citation.quote && citation.quote !== citation.text && (
        <button className="text-button" aria-expanded={context} onClick={() => show(!context)}>
          {context ? 'Quote only' : 'Show surrounding text'}
        </button>
      )}
    </div>
  )
}

function Comparison({ citations, question, openButton, reference, error, close }) {
  const [pair, setPair] = useState(() => [
    citations[0],
    citations.find((c) => c.id !== citations[0].id) || citations[1],
  ])
  return (
    <Modal title="Compare passages" wide close={close}>
      <div className="compare-evidence">
        <p className="evidence-question">{question}</p>
        <div className="compare-columns">
          {pair.map((c, i) => {
            const other = pair[1 - i]
            return (
              <section key={i}>
                {citations.length > 2 ? (
                  <select
                    value={c.number}
                    aria-label={i ? 'Second passage' : 'First passage'}
                    title={label(c)}
                    onChange={(e) => {
                      const next = citations.find((entry) => entry.number === +e.target.value)
                      setPair(pair.with(i, next))
                    }}
                  >
                    {citations.map((entry) => (
                      <option key={entry.number} value={entry.number} disabled={entry === other}>
                        {byline(entry)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <small>{byline(c)}</small>
                )}
                <h3>{c.title}</h3>
                <ComparisonText key={c.number} citation={c} />
                <div className="line wrap between">
                  {reference(c, close)}
                  {openButton(c, other)}
                </div>
              </section>
            )
          })}
        </div>
        {error}
      </div>
    </Modal>
  )
}

export function AnswerEvidence({ state, result, question, view, source }) {
  const { citations = [], answer } = result
  const all = [...citations, ...(result.sources || [])].sort((a, b) => a.number - b.number)
  const details = useRef(new Map())
  const errorLine = useRef()
  const [compare, setCompare] = useState(false)
  const [opening, setOpening] = useState()
  const [error, setError] = useState('')
  const canOpen = (c) => c.target && state.hasPaperPane
  const failure = error && (
    <p ref={errorLine} role="alert" className="error">
      {error}
    </p>
  )
  const toggle = (open) => {
    setCompare(open)
    setError('')
  }
  useEffect(() => {
    if (error) errorLine.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  async function reveal(c, other) {
    if (!canOpen(c)) {
      const el = details.current.get(c.number)
      el.open = true
      el.querySelector('summary').focus()
      el.scrollIntoView({ block: 'nearest' })
      return
    }
    if (opening) return
    setOpening(c.number)
    setError('')
    try {
      await api('openPassage', state.libraryId, c.id, {
        ...c.target,
        quote: c.quote || c.text,
        question,
        // Only include comparison text when explicitly opening from the
        // comparison. Shared notes and clips stay in the library view.
        ...(other?.target && {
          other: {
            title: other.title,
            quote: other.quote || other.text,
            page: typeof other.page === 'number' ? other.page - 1 : undefined,
          },
        }),
      })
    } catch (e) {
      setError(e.message)
    } finally {
      setOpening(undefined)
    }
  }
  function reference(c, close) {
    const inNotes = c.page === 'Note' || (c.page === 'Saved page' && !c.target)
    return (
      <button
        className="text-button"
        onClick={() => {
          close?.()
          view(c.id, inNotes)
        }}
      >
        {inNotes ? 'View notes' : 'View reference'} <ArrowUpRight />
      </button>
    )
  }
  function openButton(c, other) {
    if (!canOpen(c)) return null
    const title = openLabel(c, other)
    return (
      <button
        className={other ? 'secondary' : 'text-button'}
        disabled={!!opening}
        aria-label={title}
        title={title}
        onClick={() => reveal(c, other)}
      >
        {other ? 'Open in PaperPane' : location(c)}
        {opening === c.number ? <Spin /> : <ArrowUpRight />}
      </button>
    )
  }
  return (
    <>
      <p className="note">
        {answer.split(/(\[\d+\])/).map((part, i) => {
          const c = i % 2 && citations.find((item) => item.number === Number(part.slice(1, -1)))
          if (!c) return part
          const title = canOpen(c) ? openLabel(c) : 'Show ' + label(c)
          return (
            <button
              key={i}
              className="inline-evidence"
              title={title}
              aria-label={'Citation ' + c.number + '. ' + title}
              disabled={!!opening}
              onClick={() => reveal(c)}
            >
              {part}
            </button>
          )
        })}
      </p>
      {(result.read !== undefined || citations.length > 1) && (
        <div className="result-line evidence-actions">
          <div className="muted">
            {result.read !== undefined && (
              <>
                Used {result.read} {result.read === 1 ? 'reference' : 'references'}
              </>
            )}
            {result.scopeSize > result.considered
              ? ' · Shortlisted ' + result.considered + ' of ' + result.scopeSize
              : ''}
          </div>
          {citations.length > 1 && (
            <button className="text-button" onClick={() => toggle(true)}>
              <Columns2 /> Compare passages
            </button>
          )}
        </div>
      )}
      {!compare && failure}
      {all.map((c) =>
        c.origin ? (
          source(c)
        ) : (
          <div className="evidence-source" key={c.number}>
            <details
              className="source"
              onToggle={({ currentTarget }) => {
                if (!currentTarget.open) return
                const focus = currentTarget.querySelector('mark') || currentTarget.querySelector('p')
                focus?.scrollIntoView({ block: 'nearest', container: 'nearest' })
              }}
              ref={(el) => {
                if (el) details.current.set(c.number, el)
                else details.current.delete(c.number)
              }}
            >
              <summary>
                [{c.number}] {c.title}
                {!canOpen(c) && ' · ' + location(c)}
              </summary>
              <Excerpt citation={c} />
              {reference(c)}
            </details>
            {openButton(c)}
          </div>
        ),
      )}
      {compare && (
        <Comparison
          {...{ citations, question, openButton, reference }}
          error={failure}
          close={() => toggle(false)}
        />
      )}
    </>
  )
}
