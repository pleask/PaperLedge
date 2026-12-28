import React, { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, File, FileText, Globe, Globe2 } from 'lucide-react'
import { suggestionQuery, lookupPhrase } from '../desktop/search.cjs'

// Keep one copy of the searchable metadata off the UI thread. A new catalogue
// invalidates both the worker's index and any pending replies from the old one.
function useMatches(records, term) {
  const worker = useRef()
  const [reply, setReply] = useState(null)
  useEffect(() => {
    if (!records.length) return
    const engine = new Worker('./suggestions.js')
    worker.current = engine
    engine.onmessage = ({ data }) => setReply({ records, ...data })
    engine.postMessage({
      records: records.map(
        (
          {
            title,
            author,
            year,
            journal,
            ref,
            doi,
            url,
            tags,
            folders,
            abstract,
            organization,
            repaired,
            aliases,
          },
          i,
        ) => ({
          title,
          author,
          year,
          journal,
          ref,
          doi,
          url,
          tags,
          folders,
          abstract,
          organization,
          repaired: repaired?.original ? { original: repaired.original } : undefined,
          aliases,
          i,
        }),
      ),
    })
    return () => {
      engine.terminate()
      worker.current = null
    }
  }, [records])
  useEffect(() => {
    if (!term || !worker.current) return
    const request = () => worker.current.postMessage({ term })
    if (records.length < 1000) return request()
    // Coalesce fast typing so slow fuzzy matches cannot queue up on large imports.
    const timer = setTimeout(request, 45)
    return () => clearTimeout(timer)
  }, [records, term])
  return term && reply?.records === records && reply.term === term ? reply : null
}

export function Prompt({
  field,
  value,
  onChange,
  onFocus,
  records,
  scope,
  onChoose,
  onSend,
  onOnline,
  busy,
}) {
  const [visible, show] = useState(false)
  const [cursor, highlight] = useState(null)
  const term = visible ? suggestionQuery(value) : ''
  const reply = useMatches(records, term)
  const matches = reply?.indices.map((i) => records[i]) || []
  // A pending worker lookup isn't a miss. Avoid flashing the online option
  // before local matches arrive, and never start a public search on typing.
  const canOffer = term && !busy && (!records.length || reply?.confident === false)
  const online = canOffer ? lookupPhrase(value) : ''
  const onlineButton = useRef()
  const current = matches.findIndex((item) => item.id === cursor)
  const label =
    scope === 'results' ? 'Current results' : scope === 'item' ? 'Selected paper' : 'In your library'
  function toggle(open) {
    highlight(null)
    show(open)
  }
  function keyDown(e) {
    if (e.nativeEvent.isComposing || e.shiftKey) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (current >= 0) onChoose(matches[current].id)
      else onSend()
      return
    }
    if (e.altKey || e.metaKey || e.ctrlKey) return
    if (e.key === 'Escape' && term) {
      e.preventDefault()
      e.stopPropagation()
      toggle(false)
    } else if (matches.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? current + 1 : current < 0 ? matches.length - 1 : current - 1
      // Moving past either end returns Enter to its normal send action.
      highlight(matches[next]?.id ?? null)
    }
  }
  return (
    <>
      <textarea
        ref={field}
        rows={1}
        aria-label="Message PaperLedge"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls={matches.length ? 'prompt-matches' : undefined}
        aria-activedescendant={current >= 0 ? 'prompt-match-' + current : undefined}
        value={value}
        onChange={(e) => {
          toggle(!e.nativeEvent.isComposing)
          onChange(e.target.value)
        }}
        maxLength={2000}
        placeholder="Find a paper, add a title or link, or ask PaperLedge…"
        onFocus={() => {
          onFocus()
          toggle(true)
        }}
        onBlur={(e) => {
          if (!onlineButton.current || e.relatedTarget !== onlineButton.current) toggle(false)
        }}
        onClick={() => toggle(true)}
        onCompositionStart={() => toggle(false)}
        onCompositionEnd={() => toggle(true)}
        onKeyDown={keyDown}
      />
      {(!!matches.length || online) && (
        <div className="suggestions">
          {!!matches.length && (
            <>
              <div className="suggestion-head">
                <span>{label}</span>
                <span>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> Select <kbd>↵</kbd> {current >= 0 ? 'View reference' : 'Ask PaperLedge'}
                </span>
              </div>
              <div role="listbox" id="prompt-matches" aria-label={label}>
                {matches.map((item, i) => (
                  <button
                    type="button"
                    role="option"
                    key={item.id}
                    id={'prompt-match-' + i}
                    aria-selected={current === i}
                    tabIndex={-1}
                    title={item.title}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onChoose(item.id)}
                  >
                    {item.pdfs.length ? <FileText /> : item.url ? <Globe2 /> : <File />}
                    <span className="match-text">
                      <strong className="truncate">{item.title}</strong>
                      <span className="truncate">
                        {item.author?.replaceAll(' and ', ', ') || item.journal || item.ref}
                      </span>
                    </span>
                    <span className="match-year">{item.year}</span>
                    <ArrowUpRight />
                  </button>
                ))}
              </div>
            </>
          )}
          {online && (
            <button
              type="button"
              ref={onlineButton}
              className="web-suggestion"
              aria-label="Search online"
              title={'Search online for “' + online + '”'}
              onMouseDown={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                e.preventDefault()
                e.stopPropagation()
                field.current?.focus()
                toggle(false)
              }}
              onBlur={(e) => {
                if (e.relatedTarget !== field.current) toggle(false)
              }}
              onClick={() => {
                toggle(false)
                onOnline(online)
              }}
            >
              <Globe />
              Search online
              <span className="truncate">{online}</span>
              <ArrowUpRight />
            </button>
          )}
        </div>
      )}
    </>
  )
}
