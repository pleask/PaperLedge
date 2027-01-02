import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  FileText,
  Globe2,
  HardDrive,
  Search,
} from 'lucide-react'
import { api, Modal, Spin } from './forms.jsx'

const count = (n, name, suffix = 's') => n.toLocaleString() + ' ' + name + (n === 1 ? '' : suffix)
const matchKey = (hit) => JSON.stringify([hit.id, hit.document, hit.page])

function Match({ hit, item, view, open, hasPane, opening }) {
  const { kind, document, page, snippet, ocr } = hit
  const pdf = kind === 'pdf'
  const Icon = pdf ? FileText : Globe2
  const place = pdf ? 'p. ' + (page + 1) : kind === 'clip' ? 'Saved passage' : 'Snapshot'
  return (
    <li className="ft-match">
      <div className="line between">
        <button
          className="ft-title"
          onClick={() => view(item.id, kind === 'clip')}
          title={kind === 'clip' ? 'View in Notes' : 'View reference'}
        >
          <Icon />
          <span className="truncate">{item.title}</span>
        </button>
        {kind !== 'clip' && (hasPane || pdf) && (
          <button className="text-button" disabled={!!opening} onClick={() => open(hit, item)}>
            {opening === matchKey(hit) ? <Spin /> : <ArrowUpRight />}
            {hasPane ? 'Open in PaperPane' : 'Open PDF'}
          </button>
        )}
      </div>
      <small>{[place, ocr && 'OCR', document, item.year].filter(Boolean).join(' · ')}</small>
      <p>
        {snippet.split('\u0001').map((part, i) => {
          const [word, rest] = part.split('\u0002')
          return i === 0 ? (
            word
          ) : (
            <React.Fragment key={i}>
              <mark>{word}</mark>
              {rest}
            </React.Fragment>
          )
        })}
      </p>
    </li>
  )
}

export function FullText({ state, close, view }) {
  const { libraryId, hasPaperPane } = state
  const entries = useMemo(() => new Map(state.items.map((it) => [it.id, it])), [state.items])
  const name = state.locations.find((l) => l.root === state.active)?.name || 'Library'
  const input = useRef(),
    running = useRef(false),
    list = useRef()
  const [query, setQuery] = useState('')
  const [ocr, setOcr] = useState(false)
  const [language, setLanguage] = useState('')
  const [info, setInfo] = useState()
  const [answer, setAnswer] = useState()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState()
  const [opening, setOpening] = useState('')
  const [error, setError] = useState('')
  const [searched, setSearched] = useState('')
  const action = (op, args) => api('fullText', libraryId, op, args)
  const languages = info?.languages || []
  const current = languages.includes(language)
    ? language
    : languages.includes('eng')
      ? 'eng'
      : languages[0]
  const updateInfo = () =>
    action('status')
      .then(setInfo)
      .catch((e) => {
        setError(e.message)
        setInfo({ unavailable: true })
      })
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus())
    const off = window.shelf.on('fullTextProgress', (data) => {
      if (!running.current) return
      setProgress(data)
      if (data.preview) setAnswer(data.preview)
    })
    updateInfo()
    return () => {
      cancelAnimationFrame(frame)
      off()
      if (running.current) action('cancel').catch(() => {})
      running.current = false
    }
  }, [libraryId])
  async function search(text, offset = 0) {
    if (!text.trim() || running.current) return
    running.current = true
    setBusy(true)
    setError('')
    setAnswer(null)
    setProgress(null)
    setSearched(text)
    try {
      const result = await action('search', { query: text, offset, ocr, language: current })
      if (!running.current) return
      setAnswer(result)
      setInfo((old) => ({ ...old, built: true, documents: result.stats.indexed }))
    } catch (e) {
      setAnswer(null)
      setError(e.message)
    } finally {
      running.current = false
      setBusy(false)
      requestAnimationFrame(() => {
        list.current?.scrollTo(0, 0)
        input.current?.focus()
      })
    }
  }
  async function clear() {
    setError('')
    try {
      await action('clear')
      setAnswer(null)
      setInfo(null)
      await updateInfo()
      input.current?.focus()
    } catch (e) {
      setError(e.message)
    }
  }
  async function open(hit, item) {
    const { document, sha256, page, quote } = hit
    setOpening(matchKey(hit))
    setError('')
    try {
      if (hasPaperPane)
        await api('openPassage', libraryId, item.id, {
          document,
          sha256,
          page,
          quote: hit.ocr ? undefined : quote,
        })
      else await api('open', libraryId, item.id, item.pdfs.indexOf(document))
    } catch (e) {
      setError(e.message)
    } finally {
      setOpening('')
    }
  }
  const stats = answer?.stats
  const end = answer && answer.offset + answer.results.length
  const status = busy
    ? !progress
      ? 'Preparing search…'
      : (progress.page ? 'Recognising page ' + progress.page + ' · ' : '') +
        progress.done.toLocaleString() +
        ' of ' +
        count(progress.files, 'file') +
        ' checked'
    : stats &&
      (stats.cancelled ? 'Stopped · ' : '') +
        count(answer.total, 'match', 'es') +
        ' · ' +
        count(stats.done - stats.skipped, 'file') +
        ' searched'
  return (
    <Modal title="Search full text" close={close} wide>
      <section className="ft-dialog">
        <form
          className="ft-form"
          onSubmit={(e) => {
            e.preventDefault()
            search(query)
          }}
        >
          <div className="line">
            <input
              ref={input}
              aria-label="Words or phrase"
              type="search"
              maxLength={300}
              placeholder="Find words on one page or an “exact phrase”"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {busy ? (
              <button
                type="button"
                className="secondary"
                onClick={() => action('cancel').catch((e) => setError(e.message))}
              >
                Stop
              </button>
            ) : (
              <button className="primary" type="submit" disabled={!query.trim()}>
                <Search /> Search
              </button>
            )}
          </div>
          <div className="line ft-settings">
            <label className="line">
              <input
                type="checkbox"
                checked={ocr}
                disabled={busy || !current}
                onChange={(e) => setOcr(e.target.checked)}
              />
              Recognise scanned pages (OCR)
            </label>
            {ocr && languages.length > 1 && (
              <select
                aria-label="OCR language"
                value={current}
                disabled={busy}
                onChange={(e) => setLanguage(e.target.value)}
              >
                {languages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            )}
            {info?.languages && !languages.length && (
              <small>
                {window.shelf.platform === 'linux'
                  ? 'Install tesseract-ocr and a language pack to enable OCR.'
                  : 'OCR requires the PDF helper.'}
              </small>
            )}
            {ocr && current && <small>First pass may take a while.</small>}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </form>
        {(busy || answer) && (
          <div className="ft-status line between">
            <span className="line" role="status">
              {busy && <Spin />}
              {status}
            </span>
            {!busy && stats && !stats.cancelled && (answer.offset > 0 || end < answer.total) && (
              <div className="line">
                {answer.offset + 1}–{end}
                <button
                  className="icon"
                  aria-label="Previous matches"
                  disabled={!answer.offset}
                  onClick={() => search(searched, Math.max(0, answer.offset - answer.limit))}
                >
                  <ChevronLeft />
                </button>
                <button
                  className="icon"
                  aria-label="Next matches"
                  disabled={end >= answer.total}
                  onClick={() => search(searched, end)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </div>
        )}
        {answer && (
          <div className="ft-results" ref={list}>
            {stats?.cancelled && (
              <p className="hint">Only checked files are shown. Search again to finish.</p>
            )}
            {stats?.pendingOCR > 0 && (
              <p className="hint">
                {count(stats.pendingOCR, 'PDF page')} with little or no text.
                {!current
                  ? ' OCR is unavailable.'
                  : ocr
                    ? ' Search again to retry OCR.'
                    : ' Turn on OCR and search again.'}
              </p>
            )}
            {stats?.issueCount > 0 && (
              <details className="ft-issues">
                <summary>{count(stats.issueCount, 'issue')} to review</summary>
                {stats.issues.map((issue, i) => (
                  <p key={i}>
                    {entries.get(issue.id)?.title} · {issue.document} — {issue.message}
                  </p>
                ))}
                {stats.issueCount > stats.issues.length && (
                  <p>Showing the first {stats.issues.length} issues.</p>
                )}
              </details>
            )}
            {!busy && !answer.total && stats && !stats.cancelled && (
              <p className="hint">
                {stats.files
                  ? 'Try fewer words, or add * to the end of a word to match its beginning.'
                  : 'Add PDFs, saved pages or clipped passages to search the text.'}
              </p>
            )}
            <ul>
              {answer.results.map(
                (hit) =>
                  entries.has(hit.id) && (
                    <Match
                      key={matchKey(hit)}
                      hit={hit}
                      item={entries.get(hit.id)}
                      view={view}
                      hasPane={hasPaperPane}
                      open={open}
                      opening={opening}
                    />
                  ),
              )}
            </ul>
          </div>
        )}
        <div className="ft-local">
          <div className="line between">
            <span className="line">
              <HardDrive />
              <span className="truncate">{name} · On this computer</span>
            </span>
            {(info?.built || info?.unavailable) && !busy && (
              <button className="text-button" type="button" onClick={clear}>
                Clear local index
              </button>
            )}
          </div>
          <p>
            {info?.built
              ? count(info.documents, 'file') + ' indexed. Changes are checked on each search.'
              : 'Search all PDFs, saved pages and clips in this library. The first search builds a private index.'}
          </p>
        </div>
      </section>
    </Modal>
  )
}
