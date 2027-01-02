import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  FileText,
  Globe,
  Globe2,
  History,
  ListFilter,
  Paperclip,
  PenLine,
  Plus,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import { AnswerEvidence } from './AnswerEvidence.jsx'
import { AgentSource } from './AgentSource.jsx'
import { api, Account, ModelPicker, Modal, Spin } from './forms.jsx'
import { chosenNumber as chosenIndex, lookupPhrase } from '../desktop/search.cjs'

const hostname = (url) => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
const source = (it) =>
  [
    (it.author?.split(' and ')[0] || '') + (it.author?.includes(' and ') ? ' et al.' : ''),
    it.year,
    (!it.previewTicket || it.provider !== hostname(it.url)) && it.provider,
  ]
    .filter(Boolean)
    .join(' · ')
function Candidate({ paper, library, known, save, edit, view, disabled, togglePDF, number }) {
  const [error, setError] = useState(''),
    [working, setWorking] = useState(false)
  const skip = paper.skipPDF
  const url = paper.pdf && !skip ? paper.pdf : paper.url
  const attach = !!paper.token || (!!paper.pdf && !skip)
  const byline = source(paper)
  const preview = paper.clip || (paper.previewTicket && paper.abstract)
  const openSource = async () => {
    setError('')
    try {
      await api('openCandidate', paper.previewTicket)
    } catch (e) {
      setError(e.message)
    }
  }
  const saveDraft = async () => {
    setWorking(true)
    setError('')
    try {
      await save(paper, attach)
    } catch (e) {
      setError(e.message)
    } finally {
      setWorking(false)
    }
  }
  return (
    <div className="candidate">
      <span className="kind">{number || (attach ? <FileText /> : <Globe2 />)}</span>
      <div className="candidate-body">
        <strong>{paper.title}</strong>
        {byline && (
          <div className="authors" title={paper.author}>
            {byline}
          </div>
        )}
        <div className="candidate-meta">
          {paper.previewTicket && (
            <button
              type="button"
              aria-label="Open source"
              className="text-button candidate-source"
              title={paper.url}
              onClick={openSource}
            >
              <span className="truncate">{hostname(paper.url) || paper.provider}</span>
              <ArrowUpRight />
            </button>
          )}
          {known ? (
            <span>In your library</span>
          ) : (
            <>
              <span title={url}>
                {attach
                  ? 'PDF'
                  : paper.snapshot
                    ? 'Offline copy'
                    : paper.clip
                      ? 'Web text'
                      : 'Reference'}
                {paper.token
                  ? ' · ' + paper.name
                  : !paper.previewTicket && url
                    ? ' · ' + hostname(url)
                    : ''}
              </span>
              {paper.tags?.map((t) => (
                <span className="pill" key={t}>
                  {t}
                </span>
              ))}
            </>
          )}
          {preview && (
            <details
              className="candidate-preview"
              onToggle={({ currentTarget }) => {
                if (currentTarget.open) currentTarget.scrollIntoView({ block: 'start' })
                else currentTarget.closest('.candidate')?.scrollIntoView({ block: 'nearest' })
              }}
            >
              <summary>Preview</summary>
              <p>{preview.length > 900 ? preview.slice(0, 900) + '…' : preview}</p>
            </details>
          )}
        </div>
        {error && <p className="error">{error}</p>}
      </div>
      <div className="candidate-actions">
        {known ? (
          <button className="secondary" onClick={() => view(known.id)}>
            <Check /> View
          </button>
        ) : !library ? (
          <button className="secondary" onClick={() => edit(paper)}>
            Choose folder
          </button>
        ) : (
          <>
            <button className="primary" disabled={working || disabled} onClick={saveDraft}>
              {working ? (
                <>
                  <Spin />
                  Saving…
                </>
              ) : attach ? (
                'Add with PDF'
              ) : (
                'Add to library'
              )}
            </button>
            <div className="line">
              <button
                disabled={working}
                className="text-button"
                onClick={() => edit({ ...paper, pdf: skip ? '' : paper.pdf })}
              >
                Review
              </button>
              {paper.pdf && (
                <button
                  disabled={working}
                  className="text-button"
                  onClick={() => {
                    togglePDF()
                    setError('')
                  }}
                >
                  {skip ? 'Include PDF' : 'Without PDF'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
function summary(r) {
  if (r.kind === 'reviewFix') return 'Offered to check the metadata.'
  if (r.kind === 'repair' || r.activity) return r.message
  if (r.kind === 'answer') return r.answer
  if (r.kind === 'offer') return 'Choose an action.'
  if (r.kind === 'search')
    return r.empty
      ? r.emptyLibrary
        ? 'Your library is empty.'
        : 'Your current selection is empty.'
      : r.ids.length
        ? 'Found ' + r.ids.length + ' ' + (r.ids.length === 1 ? 'reference' : 'references') + '.'
        : 'No matching references.'
  if (r.kind === 'add')
    return r.candidates.length ? 'Check the match before adding it.' : 'No publication found.'
  if (r.kind === 'open') return 'Selected the reference.'
  if (r.kind === 'saved') return 'Saved “' + r.title + '” to ' + r.folder + '.'
  if (r.kind === 'login') return 'Sign in to answer questions across papers.'
  if (r.kind === 'connect') return 'Choose a library to work with.'
  if (r.kind === 'tag') return 'Review the proposed tags.'
  if (r.kind === 'suggest')
    return r.webQuery ? 'Search online for this title?' : 'Enter a title or a web address to look it up.'
  if (r.kind === 'manual') return 'Enter a title, paste a DOI or attach a PDF.'
  return r.error || 'Stopped.'
}
const AgentBar = forwardRef(function AgentBar(
  {
    state,
    model,
    selected,
    items,
    filtered,
    filtering,
    onZotero,
    onCheck,
    query,
    apply,
    view: navigate,
    applied,
    onRepaired,
    onFixStatus,
    note,
    review,
    save,
    connect,
    notify,
    update,
  },
  ref,
) {
  const [q, setQ] = useState(''),
    [turns, setTurns] = useState([]),
    [expanded, expand] = useState(false),
    [busy, wait] = useState(''),
    [options, menu] = useState(false),
    [scope, setScope] = useState('auto'),
    [notes, include] = useState(false),
    [webPreference, allowWeb] = useState(() => localStorage.getItem('paperledge.web') !== 'off'),
    [correction, preview] = useState(null),
    [saving, mark] = useState(false)
  const field = useRef(),
    thread = useRef(),
    last = useRef(),
    dock = useRef(),
    running = useRef(null),
    alive = useRef(true),
    pending = useRef('')
  const active = state.locations.find((l) => l.root === state.active)
  const profile = model.profile
  const webEnabled = !profile || (profile.online && !profile.locked)
  const web = !!webEnabled && webPreference
  const connected = profile ? !profile.locked : state.account.status === 'signedIn'
  const assistantName = profile?.name || 'ChatGPT'
  useEffect(() => include(false), [model.generation])
  const all = state.items
  const byId = useMemo(() => new Map(all.map((item) => [item.id, item])), [all])
  function view(id, collapse = true, open = false) {
    if (navigate(id, open) !== false && collapse) expand(false)
  }
  const catalogue = useMemo(() => {
    if (scope === 'results') return items
    if (scope === 'item') return selected ? [selected] : []
    return all
  }, [scope, items, selected, all])
  function compose(text, select = false) {
    menu(false)
    if (typeof text === 'string') setQ(text)
    requestAnimationFrame(() => {
      const input = field.current
      if (!input) return
      input.focus()
      if (select) input.select()
      else input.setSelectionRange(input.value.length, input.value.length)
    })
  }
  useEffect(() => {
    alive.current = true
    const off = window.shelf.on('progress', (message) => running.current?.(message))
    const leave = (e) => {
      if (!dock.current?.contains(e.target)) menu(false)
    }
    window.addEventListener('pointerdown', leave)
    return () => {
      alive.current = false
      off()
      window.removeEventListener('pointerdown', leave)
    }
  }, [])
  useEffect(() => {
    if (!selected && scope === 'item') setScope('auto')
  }, [selected?.id, scope])
  useEffect(() => {
    if (!expanded || !thread.current) return
    const region = thread.current
    requestAnimationFrame(() => {
      if (!last.current) return
      region.scrollTop = last.current.offsetTop
      // A long title should not hide the first result's review controls.
      last.current.querySelector('.candidate')?.scrollIntoView({ block: 'nearest' })
    })
  }, [expanded, turns.length, !!busy])
  // Keep old replies readable, but don't send them, their result IDs or
  // activity filters across provider changes. This also covers late replies.
  const previous = turns.at(-1)
  const prev = previous?.generation === model.generation ? previous.result : undefined
  function addTurn(user, result, prompt = user) {
    setTurns((old) => [
      ...old.slice(-19),
      { user, prompt, result, notes, assistantName, generation: model.generation },
    ])
    expand(true)
  }
  function reset() {
    setTurns([])
    expand(false)
    menu(false)
    include(false)
    setScope('auto')
    compose('')
  }
  // The inspector and composer share the same command slot and Stop button.
  async function request(payload, prompt, initial, progress) {
    if (model.pending) throw Error('Wait for the model change to finish, then try again.')
    pending.current = prompt
    running.current = (message) => {
      wait(message)
      progress?.(message)
    }
    running.current(initial)
    try {
      return await api('command', state.libraryId, payload, model.value)
    } finally {
      running.current = null
      if (alive.current) wait('')
    }
  }
  async function fixMetadata(item, pdfIndex, snapshotIndex) {
    if (running.current || saving) return notify('Finish the current request first.')
    const { libraryId } = state
    const { id, revision } = item
    const status = (message, kind = 'pending') => onFixStatus({ libraryId, id, revision, message, kind })
    const payload = {
      text: 'Fix metadata',
      mode: 'auto',
      scope: 'item',
      ids: [id],
      selected: id,
      fixMetadata: true,
      web,
      revision,
      pdfIndex,
      snapshotIndex,
    }
    try {
      const result = await request(payload, 'Fix metadata', 'Checking metadata…', status)
      if (!alive.current) return
      if (result.kind === 'repairPreview') {
        onFixStatus(null)
        preview(result)
        return
      }
      onRepaired(result.state)
      if (result.ids.includes(id)) onFixStatus(null)
      else status(result.message, 'unchanged')
    } catch (e) {
      if (alive.current) status(e.message, e.message === 'Stopped.' ? 'unchanged' : 'error')
    }
  }
  async function confirmCorrection() {
    if (!correction || running.current) return
    const { ticket } = correction
    try {
      const result = await request(
        { mode: 'confirmFix', ticket, ids: correction.batch ? correction.ids : undefined },
        'Apply corrections',
        'Updating reference…',
      )
      if (!alive.current) return
      onRepaired(result.state)
      if (correction.prompt) {
        const { state: updated, ...summary } = result
        addTurn(correction.prompt, summary)
      } else notify(result.message)
    } catch (e) {
      if (alive.current) notify(e.message)
    } finally {
      if (alive.current) preview(null)
    }
  }
  async function run(text, mode = 'auto', keepDraft = false) {
    const user = text.trim()
    if (!user) return
    if (filtering) return notify('Wait for the library filter to finish.')
    if (running.current || saving) {
      notify('Finish the current request first.')
      return
    }
    menu(false)
    if (!keepDraft) setQ('')
    applied()
    const shortcut = mode === 'auto' && (!connected || user.startsWith('/'))
    const intent = user
      .replace(/^(?:please\s+)?(?:(?:could|can|would|will)\s+you\s+)?(?:please\s+)?/i, '')
      .replace(/(?:\s+please)?[.?!]*$/i, '')
    if (shortcut) {
      if (
        /^\/?(?:import|migrate|copy)\b.*\bzotero\b/i.test(intent) ||
        /^\/?(?:add|open) (?:my |the |a )?zotero (?:library|group|collection)$/i.test(intent)
      ) {
        expand(false)
        onZotero()
        return
      }
      if (/^\/?(?:check|verify|audit) (?:my |the |this )?library$/i.test(intent)) {
        expand(false)
        onCheck()
        return
      }
    }
    const offers = prev?.candidates || prev?.sources
    if (shortcut && offers?.length) {
      const single = offers.length === 1
      const n = chosenIndex(user)
      const paper =
        single && /^(?:(?:add|import|save)(?: it| this| that)?|yes)(?: please)?[.!]?$/i.test(user)
          ? offers[0]
          : prev.sources
            ? offers.find((source) => source.number === n + 1)
            : offers[n]
      if (!paper && n >= 0 && prev.sources) {
        const citation = prev.citations.find((c) => c.number === n + 1)
        if (!citation) return notify('Choose a number from the last answer.')
        view(citation.id, false)
        addTurn(user, { kind: 'open', ids: [citation.id] })
        return
      }
      if (paper) {
        const existing = (paper.existing && byId.get(paper.existing)) || existingRecord(paper)
        if (!existing && paper.origin === 'Library')
          return notify('This reference is no longer available.')
        if (prev.sources && !existing && /^(?:add|save|import|yes)\b/i.test(user)) {
          review(paper)
          return
        }
        if (existing) {
          view(existing.id, false)
          addTurn(user, { kind: 'open', ids: [existing.id] })
          return
        }
        review(paper)
        return
      }
    }
    if (
      shortcut &&
      web &&
      prev?.kind === 'search' &&
      prev.webQuery &&
      /^(?:look (?:it |this )?up online|search online|search the web|find it online|add (?:it|that|this))$/i.test(
        intent,
      )
    )
      return run(prev.webQuery, 'web')

    if (shortcut && /^\/?(?:clear chat|new chat)$/i.test(user)) {
      reset()
      return
    }
    if (shortcut && /^(?:add|attach|import)(?: a)?(?: local)? pdf$/i.test(user)) {
      await attach()
      return
    }
    if (shortcut && /^\/?add$/i.test(user)) {
      compose('Add ')
      return
    }
    const effective = scope === 'auto' ? (filtered ? 'results' : 'library') : scope
    const list = effective === 'results' ? items : catalogue
    const allowed = new Set(list.map((item) => item.id))
    const history = turns
      .filter((t) => t.generation === model.generation)
      .filter(
        (t) =>
          !t.result.local && !['error', 'connect', 'login', 'manual', 'add'].includes(t.result.kind),
      )
      .filter((t) => !t.result.ids?.length || t.result.ids.every((id) => allowed.has(id)))
      .slice(-5)
      .map((t) => ({
        user: t.user.replace(/https?:\/\/\S+/gi, '[link]'),
        notes: t.notes,
        summary: [
          t.result.kind === 'saved' ? 'Saved a reference.' : summary(t.result),
          ...(t.result.ids || []).slice(0, 5).map((id) => byId.get(id)?.title || ''),
        ].join(' '),
      }))
    // A public lookup never needs the user's library selection or chat history.
    const payload =
      mode === 'web'
        ? { text: user, mode, web }
        : {
            text: user,
            mode,
            chat: true,
            web,
            sources: (prev?.sources || prev?.candidates || [])
              .map((s) => s.previewTicket)
              .filter(Boolean),
            previousCitations: [...(prev?.citations || []), ...(prev?.sources || [])]
              .map((c) => ({ number: c.number, id: c.id || c.existing }))
              .filter((c) => c.id && allowed.has(c.id)),
            notes,
            scope: effective,
            autoSearch: false,
            ids: effective === 'library' ? [] : [...allowed],
            selected: selected?.id,
            previous: prev?.ids || [],
            previousActivity: prev?.activityFilter,
            history,
          }
    // Label the button-initiated lookup without changing the query sent on retries.
    const prompt = mode === 'web' ? 'Search online for “' + user + '”' : user
    expand(true)
    try {
      const result = {
        ...(await request(payload, prompt, mode === 'web' ? 'Searching online…' : 'Working…')),
      }
      if (!alive.current) return
      if (result.kind === 'repairPreview') {
        preview({ ...result, prompt })
        return
      }
      if (result.kind === 'repair') {
        const { state: next, ...resultOnly } = result
        onRepaired(next)
        addTurn(user, resultOnly)
        return
      }
      // Only the original user input can supply a public search phrase. The
      // library and agent can return display labels that should stay private.
      if (
        !connected &&
        web &&
        !user.startsWith('/') &&
        ['search', 'suggest', 'connect'].includes(result.kind) &&
        !result.activity &&
        !result.confident
      )
        result.webQuery = lookupPhrase(user)
      if (result.empty) result.emptyLibrary = !all.length
      if (result.webSignIn) result.retryMode = mode
      if (result.kind === 'search' && !result.empty) apply(result, user, query)
      if (result.kind === 'open') view(result.ids[0], false, /^(?:\/?open)\b/i.test(user))
      if (result.kind === 'manual') {
        review({})
        return
      }
      if (result.kind === 'note') {
        if (note(result.ids[0], result.text)) expand(false)
        else setQ(user)
        return
      }
      addTurn(user, result, prompt)
    } catch (e) {
      if (alive.current) addTurn(user, { kind: 'error', error: e.message }, prompt)
    }
  }
  useImperativeHandle(ref, () => ({
    compose,
    fixMetadata,
    focus: () => compose(),
  }))
  function existingRecord(p) {
    return all.find(
      (it) =>
        (it.id === p.existing ||
          (p.fingerprint && it.fingerprint === p.fingerprint) ||
          (p.url && it.url === p.url) ||
          (p.doi && it.doi?.toLowerCase() === p.doi.toLowerCase())) &&
        (((!p.pdf || p.skipPDF) && !p.token) || it.pdfs.length) &&
        (!p.snapshot || it.snapshots.length),
    )
  }
  async function saveCandidate(paper, pdf) {
    if (saving) return
    mark(true)
    try {
      return await save(paper, pdf)
    } finally {
      mark(false)
    }
  }
  function showFiles(files) {
    if (!files.length) return
    applied()
    menu(false)
    addTurn(files.length === 1 ? 'Add ' + files[0].name : 'Add ' + files.length + ' local PDFs', {
      kind: 'add',
      candidates: files,
      warnings: [],
      local: true,
    })
  }
  async function attach() {
    menu(false)
    try {
      const local = await api('file')
      if (local) showFiles([local])
    } catch (e) {
      notify(e.message)
    }
  }
  function showTurn({ user, prompt, result: r, assistantName: author, generation }, i) {
    const records = (r.ids || [])
      .slice(0, 4)
      .map((id) => byId.get(id))
      .filter(Boolean)
    const tagItem = records[0]
    const titleOffer = web && byId.get(r.offerTitle)
    const suggested = web && (titleOffer?.title || r.offerTopic)
    const webButton = web && r.webQuery && (
      <button
        className="text-button"
        disabled={!!busy || saving}
        title={'Search online for “' + r.webQuery + '”'}
        onClick={() => run(r.webQuery, 'web', true)}
      >
        Search online <ArrowUpRight />
      </button>
    )
    return (
      <article key={i + '-' + user} ref={!busy && i === turns.length - 1 ? last : null} className="turn">
        <div className="prompt-line">
          <span>{prompt}</span>
        </div>
        <div className="response">
          <Sparkles />
          <div className="response-content">
            {r.kind === 'reviewFix' ? (
              tagItem && tagItem.revision === r.revision && model.generation === generation ? (
                <>
                  <p>
                    Check the metadata for “{tagItem.title}” with {author}?{' '}
                    {web && profile?.online !== false
                      ? 'This may look up a public identifier or the saved source.'
                      : ''}
                  </p>
                  <button
                    className="text-button"
                    disabled={!!busy || saving}
                    onClick={() => fixMetadata(tagItem)}
                  >
                    Check and review
                  </button>
                </>
              ) : (
                <span>The reference or model changed. Run Fix again.</span>
              )
            ) : r.kind === 'offer' ? (
              <button
                className="text-button"
                disabled={!!busy || saving}
                onClick={() => {
                  expand(false)
                  const invoke = { attach, entry: () => review({}), zotero: onZotero, check: onCheck }
                  invoke[r.operation]?.()
                }}
              >
                {
                  {
                    attach: 'Attach local PDF',
                    entry: 'Create reference',
                    zotero: 'Import from Zotero',
                    check: 'Check library',
                  }[r.operation]
                }
              </button>
            ) : r.kind === 'add' ? (
              <>
                {!!r.candidates.length && (
                  <div className="candidate-head">
                    {active ? 'Save to ' + active.name : 'Choose a library to save a paper'}
                    {active && <span> · Visible to anyone with folder access</span>}
                  </div>
                )}
                {r.candidates.map((p, j) => {
                  const known = existingRecord(p)
                  return (
                    <Candidate
                      key={j + ':' + p.url}
                      paper={p}
                      number={r.candidates.length > 1 ? j + 1 : null}
                      togglePDF={() =>
                        setTurns((old) =>
                          old.map((t) =>
                            t.result !== r
                              ? t
                              : {
                                  ...t,
                                  result: {
                                    ...r,
                                    candidates: r.candidates.map((c) =>
                                      c === p ? { ...c, skipPDF: !c.skipPDF } : c,
                                    ),
                                  },
                                },
                          ),
                        )
                      }
                      known={known}
                      library={active}
                      save={saveCandidate}
                      edit={review}
                      view={view}
                      disabled={saving || !!busy}
                    />
                  )
                })}
                {r.candidates.length > 1 && active && (
                  <p className="hint">You can also say “save the second one”.</p>
                )}
                {!r.candidates.length && (
                  <button
                    className="text-button"
                    onClick={() => review({ title: user.replace(/^add\s+/i, '') })}
                  >
                    Enter details manually
                  </button>
                )}
              </>
            ) : r.kind === 'answer' ? (
              <>
                <AnswerEvidence
                  state={state}
                  result={r}
                  question={prompt}
                  view={(id, inNotes) => {
                    if (navigate(id, false, inNotes) !== false) expand(false)
                  }}
                  source={(c) => (
                    <AgentSource
                      key={c.number}
                      source={c}
                      known={byId.get(c.existing) || existingRecord(c)}
                      view={view}
                      review={review}
                      notify={notify}
                    />
                  )}
                />
                {suggested && (
                  <button
                    className="text-button title-offer"
                    title="Put the search terms in the message box to check before sending"
                    disabled={!!q.trim() || !!busy}
                    onClick={() =>
                      compose(
                        titleOffer
                          ? 'What’s the link for ' + suggested + '?'
                          : user +
                              (/[.?!]$/.test(user) ? '' : '.') +
                              '\nSearch the web for ' +
                              suggested,
                      )
                    }
                  >
                    <PenLine /> Use “{suggested}” in a draft
                  </button>
                )}
              </>
            ) : r.kind === 'search' ? (
              <>
                <div className="result-line">
                  <span>
                    {summary(r)}
                    {!r.activity &&
                      !r.empty &&
                      (r.semantic
                        ? ' Matched with ' + author + '.'
                        : r.fallback
                          ? ' ' + author + ' was unavailable, so I used local search.'
                          : ' Searched locally.')}
                  </span>
                  {!!records.length && (
                    <button
                      className="text-button"
                      onClick={() => {
                        apply(r)
                        expand(false)
                      }}
                    >
                      Show results
                    </button>
                  )}
                  {webButton}
                </div>
                {!webButton &&
                  !r.activity &&
                  !r.empty &&
                  !connected &&
                  !profile &&
                  !records.length &&
                  !!all.length && (
                    <button className="text-button" onClick={() => menu(true)}>
                      Sign in for search by description
                    </button>
                  )}
                {r.considered < r.scopeSize && (
                  <p className="hint">
                    Checked a shortlist of {r.considered} of {r.scopeSize} references.
                  </p>
                )}
                {records.map((item, j) => (
                  <button className="record-link" key={item.id} onClick={() => view(item.id)}>
                    <span>{j + 1}</span>
                    {item.title}
                    {r.counts?.[item.id] > 0 && (
                      <small className="match-count">
                        {r.counts[item.id]} {r.counts[item.id] === 1 ? 'match' : 'matches'}
                      </small>
                    )}
                    <ArrowUpRight />
                  </button>
                ))}
              </>
            ) : r.kind === 'repair' ? (
              <>
                <p>{r.message}</p>
                {records.length > 1 &&
                  records.map((item) => (
                    <div key={item.id}>
                      <button className="text-button" onClick={() => view(item.id)}>
                        {item.title}
                      </button>
                    </div>
                  ))}
              </>
            ) : r.kind === 'tag' && tagItem ? (
              <>
                <p>
                  Add {r.tags.join(', ')} to “{tagItem.title}”?
                </p>
                <button
                  className="text-button"
                  onClick={() =>
                    review({ ...tagItem, tags: [...new Set([...tagItem.tags, ...r.tags])] })
                  }
                >
                  Review changes
                </button>
              </>
            ) : r.kind === 'login' && !connected && !profile ? (
              <Account account={state.account} update={update} report={notify} />
            ) : (
              <>
                <p className={r.kind === 'error' ? 'error' : ''}>
                  {r.kind === 'login'
                    ? profile
                      ? profile.locked
                        ? 'Unlock this model in AI providers.'
                        : assistantName + ' selected.'
                      : 'ChatGPT connected.'
                    : summary(r)}
                </p>
                {r.kind === 'connect' && (
                  <button className="text-button" onClick={connect}>
                    Connect a folder
                  </button>
                )}
                {webButton}
                {['login', 'error'].includes(r.kind) && (
                  <button className="text-button" onClick={() => compose(user)}>
                    Use this request again
                  </button>
                )}
              </>
            )}
            {r.warnings?.map((w, i) => (
              <p key={i} className="hint">
                {w}
              </p>
            ))}
            {web &&
              r.webSignIn &&
              generation === model.generation &&
              (connected ? (
                <button
                  className="text-button"
                  disabled={!!busy || saving}
                  onClick={() => run(user, r.retryMode, true)}
                >
                  Retry online search
                </button>
              ) : (
                <button
                  className="text-button"
                  onClick={() =>
                    api('account', state.account.status === 'pending' ? 'cancel' : 'login')
                      .then(update)
                      .catch((e) => notify(e.message))
                  }
                >
                  {state.account.status === 'pending' ? 'Cancel sign-in' : 'Sign in for web search'}
                </button>
              ))}
          </div>
        </div>
      </article>
    )
  }
  const label =
    scope === 'auto' && filtered
      ? 'Results (' + items.length + ')'
      : scope === 'item'
        ? 'This paper'
        : scope === 'results'
          ? 'Results (' + items.length + ')'
          : 'Library'
  return (
    <section
      ref={dock}
      className="agent-dock"
      aria-label="PaperLedge assistant"
      onKeyDown={(e) => {
        if (e.target.closest('dialog')) return
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          if (options) menu(false)
          else expand(false)
          e.stopPropagation()
        }
      }}
    >
      {correction && (
        <Modal
          title={correction.batch ? 'Review titles' : 'Review metadata'}
          close={() => preview(null)}
          locked={!!busy}
          wide
        >
          <div className="form repair-review">
            <h3>
              {correction.batch
                ? correction.ids.length + ' of ' + correction.changes.length + ' selected'
                : correction.title}
            </h3>
            <p className="hint">Checked against {correction.source}</p>
            <table>
              <thead>
                <tr>
                  <th>{correction.batch ? 'Apply' : 'Field'}</th>
                  <th>Saved</th>
                  <th>Proposed</th>
                </tr>
              </thead>
              <tbody>
                {correction.changes.map(({ id, field, before, after, evidence }) => (
                  <tr key={id || field}>
                    <th scope="row">
                      {correction.batch ? (
                        <input
                          type="checkbox"
                          checked={correction.ids.includes(id)}
                          aria-label={'Correct ' + before}
                          disabled={!!busy}
                          onChange={(event) =>
                            preview({
                              ...correction,
                              ids: event.target.checked
                                ? [...correction.ids, id]
                                : correction.ids.filter((i) => i !== id),
                            })
                          }
                        />
                      ) : (
                        field
                      )}
                    </th>
                    <td>{before || '—'}</td>
                    <td>
                      {after || '—'}
                      {evidence && (
                        <details>
                          <summary>Evidence</summary>
                          <small>{evidence}</small>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="line">
              <button onClick={() => preview(null)} disabled={!!busy}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={confirmCorrection}
                disabled={!!busy || !correction.ids.length}
              >
                Apply changes
              </button>
            </div>
          </div>
        </Modal>
      )}
      {expanded && (turns.length > 0 || busy) && (
        <div className="thread-wrap">
          <div className="thread-head">
            <span>PaperLedge</span>
            <div className="line">
              <button className="text-button" disabled={!!busy || saving} onClick={reset}>
                New chat
              </button>
              <button className="icon" aria-label="Collapse chat" onClick={() => expand(false)}>
                <ChevronDown />
              </button>
            </div>
          </div>
          <div ref={thread} className="thread" role="log">
            {turns.map(showTurn)}
            {busy && (
              <div ref={last} className="turn pending">
                <div className="prompt-line">
                  <span>{pending.current}</span>
                </div>
                <div className="activity">
                  <Spin />
                  {busy}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <div className="compose-zone">
        {options && (
          <div className="agent-options">
            <div className="quick">
              <button disabled={!web} onClick={() => compose('Add ')}>
                <Globe />
                Add by title or link
              </button>
              <button onClick={attach} disabled={!!busy || saving}>
                <Paperclip />
                Add a local PDF
              </button>
              <button
                onClick={() => {
                  menu(false)
                  review({})
                }}
              >
                <PenLine />
                Manual entry <kbd>{window.shelf.platform === 'darwin' ? '⇧⌘N' : 'Ctrl+Shift+N'}</kbd>
              </button>
            </div>
            {active && (
              <>
                <div className="scope-line">
                  <span>Look in</span>
                  <select
                    aria-label="Assistant scope"
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                  >
                    <option value="auto">Automatic</option>
                    <option value="library">Whole library</option>
                    <option value="results">Current results ({items.length})</option>
                    <option value="item" disabled={!selected}>
                      Selected paper
                    </option>
                  </select>
                </div>
                {scope === 'auto' && (
                  <p className="hint">
                    A filter limits this chat to the current results. Choose Whole library to look beyond
                    them.
                  </p>
                )}
                <label className="check">
                  <input type="checkbox" checked={notes} onChange={(e) => include(e.target.checked)} />
                  Include shared notes in answers
                </label>
              </>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={web}
                disabled={!webEnabled || !!busy}
                onChange={(e) => {
                  allowWeb(e.target.checked)
                  localStorage.setItem('paperledge.web', e.target.checked ? 'on' : 'off')
                }}
              />
              Allow web research
            </label>
            <p className="hint">
              {profile && !profile.online
                ? 'Online lookups are off in AI providers.'
                : profile && profile.search === 'none'
                  ? 'Online searches use public catalogues only.'
                  : 'Public searches use terms from your request and can try related phrases.'}{' '}
              {profile?.locked
                ? 'Unlock this model in AI providers.'
                : connected
                  ? assistantName +
                    ' can still use your request, recent turns, matching metadata and excerpts when web research is off.'
                  : 'Sign in or add a provider for meaning-based search and answers.'}
            </p>
            <button
              type="button"
              className="text-button"
              disabled={model.pending}
              onClick={() => {
                menu(false)
                model.open()
              }}
            >
              AI providers…
            </button>
            {!connected && !profile && (
              <button
                className="text-button"
                onClick={() =>
                  api('account', state.account.status === 'pending' ? 'cancel' : 'login')
                    .then(update)
                    .catch((e) => notify(e.message))
                }
              >
                {state.account.status === 'pending' ? 'Cancel sign-in' : 'Sign in with ChatGPT'}
              </button>
            )}
          </div>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            run(q)
          }}
        >
          <button
            className={'icon plus' + (options ? ' picked' : '')}
            type="button"
            aria-label="Add and chat options"
            title="Add a paper, choose a scope or include notes"
            aria-expanded={options}
            onClick={() => menu(!options)}
          >
            {options ? <X /> : <Plus />}
          </button>
          <textarea
            ref={field}
            rows={1}
            maxLength={2000}
            aria-label="Message PaperLedge"
            placeholder={web ? 'Ask about your papers or the web…' : 'Ask about your papers…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => menu(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                run(q)
              }
            }}
          />
          {active && (
            <button
              className="scope-button"
              type="button"
              aria-expanded={options}
              title={
                web
                  ? 'Web research on · Choose what the assistant can read'
                  : 'Web research off · Choose what the assistant can read'
              }
              onClick={() => menu(!options)}
            >
              <ListFilter />
              {label}
              {notes ? ' + notes' : ''}
              {web && (
                <>
                  {' '}
                  {' + Web'} <Globe aria-hidden="true" />
                </>
              )}
            </button>
          )}
          <ModelPicker model={model} />
          {!expanded && !!(turns.length || busy) && (
            <button type="button" className="icon" aria-label="Show chat" onClick={() => expand(true)}>
              {busy ? <Spin /> : <History />}
            </button>
          )}
          {busy ? (
            <button
              type="button"
              className="primary send"
              aria-label="Stop"
              onClick={() => api('cancel')}
            >
              <Square />
            </button>
          ) : (
            <button
              type="submit"
              className="primary send"
              aria-label="Send"
              title="Send to PaperLedge (Enter)"
              disabled={!q.trim() || saving || filtering}
            >
              {saving ? <Spin /> : <ArrowUp />}
            </button>
          )}
        </form>
      </div>
    </section>
  )
})
export default AgentBar
