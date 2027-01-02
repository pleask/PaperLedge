import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDownWideNarrow,
  BookOpen,
  BookMarked,
  Check,
  Cloud,
  Compass,
  Download,
  File,
  FileText,
  Folder,
  FolderOpen,
  Globe2,
  Hash,
  LibraryBig,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react'
import {
  api,
  ChromeHelp,
  Editor,
  Locations,
  LocationDialog,
  Mark,
  Preferences,
  ProviderDialog,
  SafariHelp,
  Spin,
} from './forms.jsx'
import { Record, Notes } from './panels.jsx'
import { Folders } from './Folders.jsx'
import { NoteBadge } from './NoteBadge.jsx'
import { tree, matchesFolder } from '../desktop/folders.cjs'
import { useLibrarySearch } from './useLibrarySearch.js'
import AgentBar from './AgentBar.jsx'
import { ZoteroDialog } from './ZoteroDialog.jsx'
import { LibraryCheck } from './LibraryCheck.jsx'
import { FullText } from './FullText.jsx'
import { useReadingHistory, Reading, ReasonDialog, progressLabel, questionCount } from './Reading.jsx'
const readingCategory = 'Continue reading'
const categories = [
  ['All references', LibraryBig, () => true],
  ['With PDFs', FileText, (i) => i.pdfs.length],
  ['Web pages', Globe2, (i) => i.snapshots.length || (i.type === 'misc' && i.url)],
  ['With notes', NotebookPen, (i) => i.readerNotes.length || i.notes.some((n) => !i.clips.includes(n))],
  [readingCategory, BookMarked, (i, history) => !!history[i.id]],
]
function ActivityCount({ result, id }) {
  const n = result?.counts?.[id]
  const type = result?.activityFilter?.type
  if (!n || !type || type === 'added') return null
  return (
    <span className="activity-count">
      {n} {type}
      {n === 1 ? '' : 's'}
    </span>
  )
}
function App() {
  const [s, set] = useState(null),
    [sel, select] = useState(''),
    [local, setLocal] = useState(''),
    [result, setResult] = useState(null),
    [cat, setCat] = useState(0),
    [tag, setTag] = useState(''),
    [folder, setFolder] = useState(''),
    [sort, order] = useState('recent'),
    [modal, show] = useState(null),
    [panel, tab] = useState('Details'),
    [fixStatus, setFixStatus] = useState(null),
    [savedModels, setSavedModels] = useState(null),
    [pendingModel, setPendingModel] = useState(''),
    [toast, tell] = useState(''),
    [busy, wait] = useState(''),
    [dirty, setDirty] = useState(false),
    [drag, setDrag] = useState(false),
    [rev, bump] = useState(0),
    [draftNote, setDraftNote] = useState(null)
  const timer = useRef(),
    searchBox = useRef(),
    assistant = useRef(),
    actions = useRef(),
    backlog = useRef([]),
    processing = useRef(false)
  const history = useReadingHistory(s)
  const continuing = categories[cat][0] === readingCategory
  const query = result?.query || ''
  const matches = result?.ids
  const viewKey = JSON.stringify([s?.active, cat, tag, folder, query, local])
  function focusSearch() {
    if (!searchBox.current) return assistant.current?.focus()
    searchBox.current.focus()
    searchBox.current.select()
  }
  function changeLocal(value) {
    if (!guard()) return
    if (dirty) {
      setDirty(false)
      setDraftNote(null)
      tab('Details')
    }
    setLocal(value)
    if (value.trim()) select('')
  }
  function notify(text) {
    clearTimeout(timer.current)
    tell(text)
    timer.current = setTimeout(() => tell(''), 5000)
  }
  async function perform(fn, label = '') {
    if (label) wait(label)
    try {
      return await fn()
    } catch (e) {
      notify(e.message)
      return null
    } finally {
      if (label) wait('')
    }
  }
  const guard = () => !dirty || window.confirm('Discard your unsaved note?')
  const update = (account) => set((old) => (old ? { ...old, account } : old))
  function clearSearch() {
    if (!guard()) return false
    if (dirty) {
      setDirty(false)
      setDraftNote(null)
      tab('Details')
    }
    tell('')
    setResult(null)
    return true
  }
  function reset(id = '') {
    setLocal('')
    select(id)
    tell('')
    setResult(null)
    setCat(0)
    setTag('')
    setFolder('')
    tab('Details')
    setDirty(false)
    setDraftNote(null)
  }
  function applyResults(result, user, originalQuery) {
    if (user !== undefined && viewKey !== originalQuery) return
    if (!guard()) return
    setTag('')
    setFolder('')
    setCat(0)
    setDirty(false)
    tab('Details')
    setLocal('')
    setResult({ ...result, query: result.query || user || '' })
    select(result.ids[0] || '')
    order('recent')
  }
  function navigate(id, open = false, inNotes = false) {
    const item = all.find((i) => i.id === id)
    if (!item) {
      notify('This reference is no longer available.')
      return false
    }
    if (!guard()) return false
    if (!items.some((i) => i.id === id)) reset(id)
    else {
      select(id)
      setDirty(false)
      tab('Details')
    }
    if (inNotes) tab('Notes')
    if (open && (item.pdfs.length || item.snapshots.length || item.url || item.doi)) openItem(item)
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'nearest' }))
    return true
  }
  const receive = (state) => {
    if (state.active !== s?.active || (continuing && !state.readerLinks)) reset()
    set(state)
  }
  async function refresh(manual = false) {
    if (!s?.libraryId || processing.current || busy || modal || dirty) return
    processing.current = true
    try {
      await perform(
        async () => {
          const next = await api('refresh', s.libraryId)
          set((old) => (old?.libraryId === next.libraryId ? next : old))
          bump((n) => n + 1)
        },
        manual ? 'Refreshing…' : '',
      )
    } finally {
      processing.current = false
    }
  }
  const openLocation = (root) => {
    if (guard())
      perform(async () => {
        const data = await api('select', root)
        reset()
        set(data)
      }, 'Reading library…')
  }
  const forget = (root) => {
    if (
      guard() &&
      window.confirm('Disconnect this folder from PaperLedge? The files will stay where they are.')
    )
      perform(async () => {
        receive(await api('forget', root))
        show(null)
      })
  }
  function filter(next, topic = '', path = '') {
    if (!guard()) return
    setLocal('')
    select('')
    setCat(next)
    setTag(topic)
    setFolder(path)
    tell('')
    setResult(null)
    if (categories[next][0] === readingCategory) {
      tab('Reading')
      order('recent')
    } else if (panel === 'Notes' || continuing) tab('Details')
  }
  function choose(id) {
    if (id === sel || guard()) {
      select(id)
    }
  }
  function showEditor(initial = {}) {
    if (!guard()) return
    if (!s?.active) {
      if (Object.keys(initial).length) backlog.current.push(initial)
      show('folder')
      return
    }
    if (dirty) {
      setDirty(false)
      tab('Details')
    }
    show({ editor: initial })
  }
  async function incoming({ fromDrop = false } = {}) {
    if (!s || modal || busy || dirty) return
    if (!s.active && backlog.current.length) {
      // Offer the chooser on a new drop, without reopening it on every poll after Cancel.
      if (fromDrop) show('folder')
      return
    }
    if (processing.current) return
    processing.current = true
    try {
      const clip = backlog.current.shift() || (await api('pop'))
      if (!clip) return
      if (clip.error) {
        notify(clip.error)
        return
      }
      if (clip.readerTicket) {
        const next = await perform(() => api('fromReader', clip.readerTicket))
        if (next) {
          set(next.state)
          reset(next.id)
          tab('Reading')
          requestAnimationFrame(() =>
            document.getElementById(next.id)?.scrollIntoView({ block: 'nearest' }),
          )
        }
        return
      }
      if (!s.active) {
        backlog.current.unshift(clip)
        show('folder')
        return
      }
      show({ editor: clip })
    } finally {
      processing.current = false
    }
  }
  actions.current = {
    libraryId: s?.libraryId,
    incoming,
    refresh,
    applyResults,
    navigate,
    review: showEditor,
    note(id, text) {
      if (!navigate(id)) return false
      tab('Notes')
      setDraftNote({ id, text })
      return true
    },
    complete(result) {
      if (s.libraryId !== result.state.libraryId) return
      if (dirty || modal) {
        set(result.state)
        notify('Saved the reference. Your current work is still open.')
      } else addComplete(result, false)
    },
    shortcut: (key) => {
      if (modal || busy) return
      if (key === 'search') focusSearch()
      if (key === 'add') assistant.current?.compose('Add ')
      if (key === 'manual') showEditor()
      if (key === 'refresh') refresh(true)
      if (key === 'ask') assistant.current?.focus()
      if (key === 'check') checkLibrary()
      if (key === 'fullText') show(s?.active ? 'fullText' : 'folder')
      if (['folder', 'settings', 'zotero'].includes(key) && guard()) show(key)
    },
  }
  useEffect(() => {
    const on = window.shelf.on
    const un = [
      on('incoming', () => actions.current.incoming()),
      on('dirty', () => actions.current.refresh()),
      on('shortcut', (key) => actions.current.shortcut(key)),
      on('account', update),
    ]
    perform(async () => set(await api('start')))
    const check = setInterval(() => actions.current.incoming(), 2200)
    const quit = (e) => {
      if (document.querySelector('[data-dirty="true"]')) {
        e.preventDefault()
        e.returnValue = false
      }
    }
    window.addEventListener('beforeunload', quit)
    return () => {
      un.forEach((fn) => fn())
      clearInterval(check)
      window.removeEventListener('beforeunload', quit)
    }
  }, [])
  useEffect(() => setFixStatus(null), [s?.libraryId])
  useEffect(() => {
    if (s && !modal && s.active && !dirty) incoming()
  }, [s?.active, modal, dirty])
  const all = s?.items || []
  const folders = useMemo(() => tree(all, s?.collectionFolders), [all, s?.collectionFolders])
  const tags = useMemo(() => {
    const counts = new Map()
    for (const item of all) for (const name of item.tags) counts.set(name, (counts.get(name) || 0) + 1)
    return [...counts].sort((a, b) => a[0].localeCompare(b[0]))
  }, [all])
  const base = useMemo(
    () =>
      all.filter(
        (i) =>
          categories[cat][2](i, history) && matchesFolder(i, folder) && (!tag || i.tags.includes(tag)),
      ),
    [all, cat, tag, folder, history],
  )
  const visible = useMemo(() => {
    if (!matches) return base
    const index = new Map(base.map((i) => [i.id, i]))
    return matches.map((id) => index.get(id)).filter(Boolean)
  }, [base, matches])
  const { items: localResults, pending } = useLibrarySearch(visible, local)
  const items = useMemo(() => {
    if ((matches || local.trim()) && sort === 'recent') return localResults
    const found = [...localResults]
    if (continuing && sort === 'recent')
      return found.sort((a, b) => history[b.id].time - history[a.id].time)
    return found.sort((a, b) =>
      sort === 'title'
        ? a.title.localeCompare(b.title)
        : sort === 'year'
          ? b.year.localeCompare(a.year)
          : sort === 'author'
            ? a.author.localeCompare(b.author)
            : (Date.parse(b.added) || b.modified) - (Date.parse(a.added) || a.modified),
    )
  }, [localResults, matches, local, sort, continuing, history])
  const listRef = useRef()
  useEffect(() => {
    if (!pending && listRef.current) listRef.current.scrollTop = 0
  }, [local, pending])
  const it = items.find((i) => i.id === sel) || items[0]
  useEffect(() => {
    if (!pending && it && it.id !== sel) select(it.id)
  }, [it?.id, sel, pending])
  if (!s)
    return (
      <div className="loading">
        <Spin />
        {toast || 'Opening PaperLedge…'}
      </div>
    )
  // A late library refresh can predate a model change. Keep the approved
  // profile list and selection together, independent of the open library.
  const providers = savedModels || s.providers
  const activeModel = providers.selected
  function selectModels(next) {
    setSavedModels((old) => {
      const previous = old || s.providers
      const external = previous.selected.startsWith('provider:')
      const switched =
        previous.selected !== next.selected && (external || next.selected.startsWith('provider:'))
      return {
        ...next,
        codexId: external ? previous.codexId : previous.selected,
        generation: (previous.generation || 0) + Number(switched),
      }
    })
  }
  const model = {
    value: pendingModel || activeModel,
    pending: !!pendingModel,
    providers,
    profile: providers.profiles.find((p) => p.id === activeModel),
    generation: providers.generation || 0,
    open: () => guard() && show('providers'),
    async manage(action) {
      const next = await api('providers', action)
      selectModels(next)
      return next
    },
    async change(id, report) {
      if (pendingModel || id === activeModel) return
      report?.('')
      setPendingModel(id)
      try {
        selectModels({ ...providers, selected: await api('model', id) })
      } catch (e) {
        const showError = report || notify
        showError(e.message || 'Couldn’t change the AI model.')
      } finally {
        setPendingModel('')
      }
    },
  }
  const active = s.locations.find((l) => l.root === s.active)
  const close = () => show(null)
  const importZotero = () => guard() && show('zotero')
  function checkLibrary() {
    show(s.active ? 'check' : 'folder')
  }
  function addComplete(result, editing) {
    set(result.state)
    reset(result.id)
    if (modal?.editor?.fromPaperPane) tab('Reading')
    close()
    if (result.readingWarning) return notify(result.readingWarning)
    notify(
      result.missingImages
        ? 'Saved the page. ' +
            result.missingImages +
            ' image' +
            (result.missingImages === 1 ? ' was' : 's were') +
            ' unavailable offline.'
        : result.archived
          ? 'Saved a snapshot with the existing reference'
          : result.clipped
            ? 'Added this passage to the existing reference'
            : result.attached
              ? 'Attached the PDF to the existing reference'
              : result.duplicate
                ? 'Already in this library. Opened the existing reference.'
                : editing
                  ? 'Changes saved'
                  : 'Saved to ' +
                    result.state.locations.find((l) => l.root === result.state.active)?.name,
    )
  }
  async function drop(e) {
    e.preventDefault()
    setDrag(false)
    if (modal || busy) return
    // The file list is only available during the drop event. Keep the
    // individual files and the destination while we read their metadata.
    const files = Array.from(e.dataTransfer.files)
    const { libraryId } = s
    const errors = []
    let copied = 0,
      existing = 0
    for (const file of files) {
      try {
        const { value, error } = await window.shelf.drop(file)
        if (error) throw Error(error)
        if (!value.token || !libraryId) {
          // Browser clips and PDFs without a destination still need review.
          backlog.current.push(value)
          continue
        }
        // The chat bar's handle changes on redraw. Only the library ID
        // identifies the destination, and the main process checks it again.
        if (actions.current.libraryId !== libraryId) {
          errors.push('Library changed. Drop the remaining PDFs into the intended library.')
          break
        }
        const saved = await api('add', libraryId, value, value.token)
        if (saved.duplicate && !saved.attached) existing++
        else copied++
        actions.current.complete(saved)
      } catch (error) {
        errors.push(file.name + ' — ' + error.message)
      }
    }
    if (copied + existing > 1 || errors.length) {
      const summary = []
      if (copied)
        summary.push('Copied ' + copied + (copied === 1 ? ' PDF' : ' PDFs') + ' to ' + active.name)
      if (existing) summary.push(existing + ' already in the library')
      if (errors.length) summary.push(errors[0])
      if (errors.length > 1) summary.push(errors.length - 1 + ' more failed')
      notify(summary.join(' · '))
    }
    actions.current.incoming({ fromDrop: true })
  }
  const resume = (session, uid) =>
    perform(() => api('resumeReading', s.libraryId, session.id, session.document, uid))
  const openItem = (item) =>
    continuing && history[item.id]
      ? resume(history[item.id])
      : perform(() =>
          api(
            item.pdfs.length ? 'open' : item.snapshots.length ? 'snapshot' : 'url',
            s.libraryId,
            item.id,
          ),
        )
  return (
    <div
      className="layout"
      data-dirty={dirty}
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files')) {
          const ready = !modal && !busy
          e.dataTransfer.dropEffect = ready ? 'copy' : 'none'
          setDrag(ready)
        }
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDrag(false)
      }}
      onDrop={drop}
    >
      <nav>
        {window.shelf.platform === 'darwin' && <div className="mac" />}
        <div className="brand">
          <Mark />
          PaperLedge
        </div>
        <div className="navscroll">
          <div className="group">
            <div className="heading">
              Libraries
              <button
                title="Connect a library"
                aria-label="Connect a library"
                className="icon"
                onClick={() => guard() && show('folder')}
              >
                <Plus />
              </button>
            </div>
            {s.locations.map((l) => (
              <button
                key={l.root}
                title={l.root}
                className={'nav-item ' + (s.active === l.root ? 'current' : '')}
                onClick={() => openLocation(l.root)}
              >
                {l.drive ? <Cloud /> : <Folder />}
                <span>{l.name}</span>
                {s.active === l.root && <Check />}
              </button>
            ))}
            {!s.locations.length && (
              <button className="nav-item" onClick={() => show('folder')}>
                <FolderOpen />
                Connect a folder
              </button>
            )}
          </div>
          {active && (
            <>
              <div className="group">
                <div className="heading">Browse</div>
                {categories.map(([title, Icon, include], i) =>
                  title === readingCategory && !s.readerLinks ? null : (
                    <button
                      className={'nav-item ' + (i === cat && !tag && !folder ? 'selected' : '')}
                      key={i}
                      onClick={() => filter(i)}
                    >
                      <Icon />
                      <span>{title}</span>
                      <small>{all.filter((item) => include(item, history)).length}</small>
                    </button>
                  ),
                )}
              </div>
              <Folders
                key={s.libraryId}
                folders={folders}
                current={folder}
                choose={(path) => filter(0, '', path)}
              />
              <div className="group">
                <div className="heading">Tags</div>
                {tags.length ? (
                  tags.map(([t, n]) => (
                    <button
                      key={t}
                      className={'nav-item ' + (tag === t ? 'selected' : '')}
                      onClick={() => filter(0, t)}
                    >
                      <Hash />
                      <span>{t}</span>
                      <small>{n}</small>
                    </button>
                  ))
                ) : (
                  <p>Tag papers to group them here.</p>
                )}
              </div>
            </>
          )}
        </div>
        <div className="bottom">
          <button className="nav-item" onClick={() => show('chrome')}>
            <Globe2 />
            Chrome extension
          </button>
          {window.shelf.platform === 'darwin' && (
            <button className="nav-item" onClick={() => show('safari')}>
              <Compass />
              Safari extension
            </button>
          )}
          <button className="nav-item" onClick={() => guard() && show('settings')}>
            <Settings />
            Settings
          </button>
        </div>
      </nav>
      <div className="workspace">
        {!active ? (
          <main className="welcome">
            <div className="top" />
            <section>
              <div className="illustration">
                <Mark />
              </div>
              <h1>Your research library</h1>
              <p>
                Keep PDFs, notes and references together in a folder you control. Open an existing Papis
                library or start with an empty folder.
              </p>
              <Locations
                state={s}
                onZotero={importZotero}
                choose={(which) =>
                  perform(async () => receive(await api('folder', which)), 'Reading library…')
                }
              />
              <p className="hint">
                For a team library, share the folder using your storage provider. Everyone with access
                can read the files and notes.
              </p>
            </section>
          </main>
        ) : (
          <main>
            <header className="top toolbar">
              <div className="library-path">
                <button
                  title={s.active}
                  aria-label={
                    window.shelf.platform === 'darwin'
                      ? 'Show library in Finder'
                      : 'Show library in file manager'
                  }
                  className="path"
                  onClick={() => perform(() => api('reveal', s.libraryId))}
                >
                  {active.drive ? <Cloud /> : <FolderOpen />}
                  <span className="truncate">
                    {[active.name, ...(folder ? folder.split('/') : [])].join('  ›  ')}
                  </span>
                </button>
                {query && (
                  <div className="active-filter" title={query}>
                    <button
                      className="edit-filter"
                      title="Edit in local search"
                      aria-label="Edit filter"
                      onClick={() => {
                        if (!clearSearch()) return
                        setLocal(query)
                        requestAnimationFrame(focusSearch)
                      }}
                    >
                      <Search />
                      <span className="truncate">{query}</span>
                    </button>
                    <button onClick={clearSearch} className="icon" aria-label="Clear search">
                      <X />
                    </button>
                  </div>
                )}
              </div>
              <div className="library-search" role="search">
                <Search aria-hidden="true" />
                <input
                  ref={searchBox}
                  type="search"
                  placeholder={
                    matches
                      ? 'Filter results'
                      : tag || folder || cat
                        ? 'Filter references'
                        : 'Search library'
                  }
                  aria-label="Search library"
                  title="Search the visible references by title, author, tag, year, DOI or keywords. This stays on your device."
                  maxLength={500}
                  autoComplete="off"
                  spellCheck={false}
                  value={local}
                  onChange={(e) => changeLocal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      if (local) changeLocal('')
                      else e.currentTarget.blur()
                    } else if (['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
                      e.preventDefault()
                      if (pending || !items.length) return
                      const next = e.key === 'ArrowUp' ? items.at(-1) : items[0]
                      choose(next.id)
                      document.getElementById(next.id)?.focus()
                    }
                  }}
                />
                {local ? (
                  <button
                    className="icon"
                    aria-label="Clear library search"
                    onClick={() => {
                      changeLocal('')
                      searchBox.current.focus()
                    }}
                  >
                    <X />
                  </button>
                ) : (
                  <kbd aria-hidden="true">{window.shelf.platform === 'darwin' ? '⌘F' : 'Ctrl+F'}</kbd>
                )}
              </div>
              <div className="line tools">
                <button
                  title={
                    'Search full text · ' + (window.shelf.platform === 'darwin' ? '⇧⌘F' : 'Ctrl+Shift+F')
                  }
                  aria-label="Search full text"
                  className="secondary"
                  onClick={() => show('fullText')}
                >
                  <Search /> Full text
                </button>
                <button
                  title="Refresh library"
                  aria-label="Refresh library"
                  className="icon"
                  onClick={() => refresh(true)}
                >
                  <RefreshCw />
                </button>
                <button
                  title="Export results as BibTeX"
                  className="secondary"
                  disabled={pending || !items.length}
                  onClick={() =>
                    perform(async () => {
                      if (
                        await api(
                          'bib',
                          s.libraryId,
                          items.map((i) => i.id),
                          true,
                        )
                      )
                        notify('BibTeX exported')
                    })
                  }
                >
                  <Download /> Export
                </button>
              </div>
            </header>
            <div className="body">
              <section className="list">
                <div className="list-head">
                  <div className="line between">
                    <h1>
                      {query || local.trim()
                        ? 'Search results'
                        : folder
                          ? folder.split('/').at(-1)
                          : tag
                            ? '# ' + tag
                            : categories[cat][0]}{' '}
                      <small aria-live="polite" aria-busy={pending}>
                        {pending ? '…' : items.length}
                      </small>
                    </h1>
                    <div className="sort">
                      <ArrowDownWideNarrow />
                      <select
                        aria-label="Sort"
                        value={sort}
                        onChange={(e) => {
                          if (guard()) order(e.target.value)
                        }}
                      >
                        <option value="recent">
                          {query || matches || local.trim()
                            ? 'Relevance'
                            : continuing
                              ? 'Last read'
                              : 'Recent'}
                        </option>
                        <option value="title">Title</option>
                        <option value="author">Author</option>
                        <option value="year">Year</option>
                      </select>
                    </div>
                  </div>
                  {s.warnings.length > 0 && (
                    <details className="warning">
                      <summary>{s.warnings.length} library issues</summary>
                      {s.warnings.map((v, i) => (
                        <p key={i}>{v}</p>
                      ))}
                    </details>
                  )}
                </div>
                {items.length ? (
                  <div
                    className="rows"
                    ref={listRef}
                    key={JSON.stringify([folder, tag, cat, query, s.active])}
                    onKeyDown={(e) => {
                      if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
                        e.preventDefault()
                        const next = items[items.indexOf(it) + (e.key === 'ArrowUp' ? -1 : 1)]
                        if (next) {
                          choose(next.id)
                          document.getElementById(next.id)?.focus()
                        }
                      }
                      if (e.key === 'Enter' && it && !e.target.closest('.note-badge')) {
                        e.preventDefault()
                        openItem(it)
                      }
                    }}
                  >
                    {items.map((item) => (
                      <div className="row-wrap" key={item.id}>
                        <button
                          id={item.id}
                          className={'row ' + (item === it ? 'active' : '')}
                          aria-pressed={item === it}
                          onClick={() => choose(item.id)}
                          onDoubleClick={() => openItem(item)}
                        >
                          <span className={'kind ' + (!item.pdfs.length ? 'web' : '')}>
                            {item.pdfs.length ? <FileText /> : item.url ? <Globe2 /> : <File />}
                          </span>
                          <div>
                            <strong>{item.title}</strong>
                            <div className="authors">
                              {item.author?.replaceAll(' and ', ', ') || item.journal || item.ref}
                            </div>
                            <div className="tags">
                              {continuing && (
                                <span className="reading-status">
                                  {progressLabel(history[item.id])}
                                  {!!history[item.id].questions.length &&
                                    ' · ' + questionCount(history[item.id].questions)}
                                </span>
                              )}
                              <ActivityCount id={item.id} result={result} />
                              {!continuing &&
                                item.tags.slice(0, 3).map((t) => (
                                  <span className="pill" key={t}>
                                    {t}
                                  </span>
                                ))}
                              {!continuing && item.tags.length > 3 && (
                                <small>+{item.tags.length - 3}</small>
                              )}
                            </div>
                          </div>
                          <div className="year">{item.year}</div>
                        </button>
                        {(item.notes.length > 0 || item.readerNotes.length > 0) && (
                          <NoteBadge
                            item={item}
                            libraryId={s.libraryId}
                            open={() => {
                              if (!guard()) return
                              if (it?.id !== item.id) setDirty(false)
                              select(item.id)
                              tab('Notes')
                            }}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="empty">
                    <div className="large">
                      <BookOpen />
                    </div>
                    <h2>
                      {continuing
                        ? 'No reading history yet'
                        : all.length
                          ? 'No matches'
                          : 'Add your first reference'}
                    </h2>
                    <p>
                      {continuing
                        ? 'Open a document from this library in PaperPane to resume it here.'
                        : all.length
                          ? 'Try a different search or remove your filters.'
                          : 'Tell PaperLedge what to add below. You can also drop a PDF here or save a page from your browser.'}
                    </p>
                    <div className="line wrap">
                      {all.length ? (
                        <button className="secondary" onClick={() => filter(0)}>
                          Clear filters
                        </button>
                      ) : (
                        <button className="primary" onClick={() => assistant.current?.compose('Add ')}>
                          <Plus />
                          Add a paper
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
              <aside>
                <div className="tabs">
                  {['Details', 'Notes', 'Reading'].map((t) => (
                    <button
                      key={t}
                      className={panel === t ? 'active' : ''}
                      onClick={() => {
                        if (panel !== t && guard()) tab(t)
                      }}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                {!it ? (
                  <div className="section blank">
                    <h2>Reference details</h2>
                    <p>Select a reference to read it, view notes or copy its citation.</p>
                    <button className="text-button" onClick={() => show('chrome')}>
                      <Globe2 /> Set up Chrome
                    </button>
                    {window.shelf.platform === 'darwin' && (
                      <button className="text-button" onClick={() => show('safari')}>
                        <Compass /> Set up Safari
                      </button>
                    )}
                  </div>
                ) : panel === 'Reading' ? (
                  <Reading
                    model={model}
                    key={it.id}
                    state={s}
                    it={it}
                    revision={rev}
                    session={history[it.id]}
                    {...{ notify, perform, navigate, show, resume }}
                  />
                ) : panel === 'Notes' ? (
                  <Notes
                    key={it.id}
                    it={it}
                    state={s}
                    onState={set}
                    notify={notify}
                    setDirty={setDirty}
                    draftNote={draftNote?.id === it.id ? draftNote : null}
                    consume={() => setDraftNote(null)}
                    revision={rev}
                  />
                ) : (
                  <Record
                    key={it.id}
                    it={it}
                    state={s}
                    perform={perform}
                    session={history[it.id]}
                    resume={resume}
                    edit={() => showEditor(it)}
                    fix={(pdf, snapshot) => assistant.current?.fixMetadata(it, pdf, snapshot)}
                    fixStatus={fixStatus?.libraryId === s.libraryId ? fixStatus : null}
                    onState={set}
                    notify={notify}
                    filter={(name) => filter(0, name)}
                  />
                )}
              </aside>
            </div>
          </main>
        )}
        <AgentBar
          ref={assistant}
          key={s.libraryId}
          state={s}
          model={model}
          items={items}
          selected={it}
          filtered={!!(query || local.trim() || tag || folder || cat || matches)}
          filtering={pending}
          update={update}
          notify={notify}
          query={viewKey}
          onZotero={importZotero}
          onCheck={checkLibrary}
          applied={() => tell('')}
          onRepaired={set}
          onFixStatus={setFixStatus}
          note={(...args) => actions.current.note(...args)}
          apply={(...args) => actions.current.applyResults(...args)}
          view={(...args) => actions.current.navigate(...args)}
          review={(draft) => actions.current.review(draft)}
          save={async (paper, withPDF) => {
            const result = await api(
              'add',
              s.libraryId,
              paper,
              paper.token,
              withPDF ? paper.pdf : null,
              !paper.snapshot && (paper.type === 'misc' || paper.previewTicket) ? paper.clip || '' : '',
              s.active,
              paper.snapshot?.ticket,
            )
            actions.current.complete(result)
            return result.id
          }}
          connect={() => show('folder')}
        />
      </div>
      {modal === 'folder' && (
        <LocationDialog state={s} onState={receive} close={close} onZotero={importZotero} />
      )}
      {modal === 'zotero' && <ZoteroDialog close={close} onState={receive} />}
      {modal === 'check' && <LibraryCheck state={s} close={close} />}
      {modal === 'fullText' && (
        <FullText
          key={s.libraryId}
          state={s}
          close={close}
          view={(id, clip) => {
            if (!navigate(id)) return
            if (clip) tab('Notes')
            close()
          }}
        />
      )}
      {modal === 'chrome' && <ChromeHelp close={close} />}
      {modal === 'safari' && <SafariHelp close={close} />}
      {modal === 'providers' && <ProviderDialog model={model} close={close} />}
      {modal === 'settings' && (
        <Preferences
          state={s}
          model={model}
          onState={receive}
          update={update}
          close={close}
          report={notify}
          forget={forget}
          onCheck={checkLibrary}
        />
      )}
      {modal?.reason && (
        <ReasonDialog
          state={s}
          {...modal.reason}
          close={close}
          saved={() => {
            bump((n) => n + 1)
            close()
          }}
        />
      )}
      {modal?.editor && <Editor state={s} initial={modal.editor} close={close} onDone={addComplete} />}
      {(toast || busy) && (
        <div className="toast" role="status">
          {busy && <Spin />}
          {busy || toast}
        </div>
      )}
      {drag && (
        <div className="drag">
          {active ? (
            <>
              Drop PDFs to copy them into {active.name}
              <small>Browser clips open for review</small>
            </>
          ) : (
            'Drop PDFs or browser clips here to choose a library'
          )}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')).render(<App />)
