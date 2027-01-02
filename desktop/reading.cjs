'use strict'
const path = require('node:path')
const { publicURL } = require('./public-policy.cjs')
const { passageDestination } = require('./locations.cjs')
const { hash, webURL, doi } = require('./library.cjs')
const { readingFiles, fileId, short, isHash, isId, isPage } = require('./reading-files.cjs')

function documentMap(lib) {
  const docs = new Map()
  for (const item of lib.items) {
    for (const document of [...item.pdfs, ...item.snapshots]) {
      const dir = path.resolve(lib.root, item.relative)
      if (dir !== lib.root && !dir.startsWith(lib.root + path.sep)) continue
      const file = path.resolve(dir, document)
      if (!path.isAbsolute(document) && file.startsWith(dir + path.sep))
        docs.set(fileId(file), { item, document })
    }
  }
  return docs
}

function catalogueURL(value) {
  const clean = webURL(value)
  if (!clean) return
  const url = new URL(clean)
  // OpenReview stores its public identifier in the query. Strip all other
  // parameters, including temporary credentials from publisher downloads.
  const id = url.searchParams.get('id')
  if (url.hostname === 'openreview.net' && /^[a-zA-Z0-9_-]{5,80}$/.test(id || ''))
    return 'https://openreview.net/forum?id=' + id
  return clean.split(/[?#]/)[0]
}

// A repository may distinguish records only by query string. Preserve
// exact identity for local tie breaking without publishing its parameters.
function addressKey(url) {
  const clean = publicURL(url)
  return clean && hash(clean)
}

// Publish only bibliographic identifiers and attachment names. No notes,
// abstract text, conversation or PDF bytes are copied into this catalogue.
function catalogue(lib) {
  return lib.items
    .filter((item) => item.pdfs.length || item.snapshots.length)
    .map((item) => ({
      relative: item.relative,
      revision: item.revision,
      title: short(item.title),
      author: short(item.author.split(' and ')[0], 150),
      year: short(item.year, 8),
      doi: item.doi,
      url: catalogueURL(item.url),
      addressKey: addressKey(item.url),
      annotated: item.readerNotes?.some((n) => n.document === item.pdfs[0]),
      eprint: short(item.eprint, 80),
      pdfs: item.pdfs,
      snapshots: item.snapshots,
      fingerprint: item.fingerprint,
      tags: item.tags.slice(0, 20),
    }))
}

function sourceContext(raw) {
  if (!raw || typeof raw !== 'object' || !short(raw.title)) return
  const context = { title: short(raw.title), quote: short(raw.quote, 1200) }
  if (isPage(raw.page)) context.page = raw.page
  if (isId(raw.id) && isHash(raw.sha256)) {
    context.id = raw.id
    context.sha256 = raw.sha256
  }
  return context
}

function discovery(values, pane, local) {
  let via
  if (pane) via = 'PaperPane'
  else if (values.fromBrowser === 'Chrome' || values.fromBrowser === 'Safari') via = values.fromBrowser
  else if (local) via = 'Local PDF'
  else if (short(values.provider, 100)) via = short(values.provider, 100)
  else if (webURL(values.url)) via = new URL(values.url).hostname
  else if (doi(values.doi)) via = 'DOI'
  else via = 'Manual entry'
  return { via, source: sourceContext(pane?.source) }
}

function sessionData(record, doc) {
  if (
    !doc ||
    !isHash(record?.sha256) ||
    !isPage(record.page) ||
    !Number.isSafeInteger(record.count) ||
    record.count <= record.page ||
    record.count > 1000000 ||
    !Number.isSafeInteger(record.time) ||
    !Number.isFinite(record.progress) ||
    record.progress < 0 ||
    record.progress > 100
  )
    return
  return {
    id: doc.item.id,
    document: doc.document,
    page: record.page,
    count: record.count,
    time: record.time,
    progress: Math.round(record.progress),
    questions: Array.isArray(record.questions)
      ? record.questions
          .filter((q) => typeof q?.uid === 'string' && /^[a-f0-9-]{36}$/.test(q.uid) && short(q.text))
          .slice(0, 20)
          .map((q) => ({ uid: q.uid, text: short(q.text, 1400), draft: q.draft === true }))
      : [],
  }
}

function readingLibrary(home) {
  const files = readingFiles(home)
  void files.prune().catch(() => {})
  let last,
    length,
    task = Promise.resolve()
  const scope = (lib) => hash(lib.root)
  // A refresh replaces the item list. A newly added reference appends to it.
  // Serialize publication so the last update wins, including on disconnect.
  function publish(lib) {
    if (!lib) return
    if (last !== lib.items || length !== lib.items.length) {
      last = lib.items
      length = last.length
      task = task.catch(() => {}).then(() => files.write('catalogue-' + scope(lib), catalogue(lib)))
    }
    return task
  }
  async function disconnect(root) {
    last = undefined
    const id = hash(root)
    task = task
      .catch(() => {})
      .then(async () => {
        await files.remove('catalogue-' + id)
        await files.remove('sessions-' + id)
      })
    await task
  }
  async function history(lib, since) {
    const key = 'sessions-' + scope(lib)
    const revision = (await files.revision(key)) || 'missing'
    if (revision === since) return null
    const data = revision !== 'missing' && (await files.read(key))
    const result = {}
    if (!Array.isArray(data)) return { revision, data: result }
    const docs = documentMap(lib)
    for (const entry of data) {
      const summary = sessionData(entry, docs.get(entry?.id))
      if (summary && (!result[summary.id] || result[summary.id].time < summary.time))
        result[summary.id] = summary
    }
    return { revision, data: result }
  }
  async function origin(lib, id) {
    const item = lib.get(id)
    const raw = await files.read('origin-' + id, 100000)
    const sources = []
    const entries = Array.isArray(raw?.sources) ? raw.sources.slice(0, 10) : []
    const docs = entries.length ? documentMap(lib) : new Map()
    for (const entry of entries) {
      const source = sourceContext(entry)
      if (!source) continue
      const doc = docs.get(source.id)
      if (doc && doc.item.id !== id && isPage(source.page))
        source.link = {
          id: doc.item.id,
          document: doc.document,
          page: source.page,
          sha256: source.sha256,
          quote: source.quote,
        }
      sources.push(source)
    }
    return {
      via: short(raw?.via, 100) || (item.zotero ? 'Zotero' : ''),
      reason: short(raw?.reason, 1000),
      sources,
    }
  }
  async function remember(lib, id, info, reason) {
    lib.get(id)
    const old = await files.read('origin-' + id, 100000)
    const sources = (Array.isArray(old?.sources) ? old.sources : []).map(sourceContext).filter(Boolean)
    const source = sourceContext(info?.source)
    if (
      source &&
      !sources.some(
        (s) =>
          s.id === source.id &&
          s.title === source.title &&
          s.quote === source.quote &&
          s.page === source.page,
      )
    )
      sources.unshift(source)
    await files.write('origin-' + id, {
      via: short(old?.via, 100) || short(info?.via, 100),
      reason: short(reason === undefined ? old?.reason : reason, 1000),
      sources: sources.slice(0, 10),
    })
  }
  // An incoming message can only describe the actual file received from the
  // operating system. Save still requires review in the normal add dialog.
  function incoming(file) {
    const value = files.take('ledge', file)
    if (!value) return
    const source = sourceContext(value.source)
    if (value.mode === 'reading' && isHash(value.library))
      return { mode: 'reading', library: value.library, id: fileId(file), sha256: value.sha256, source }
    if (value.mode === 'save' && /\.pdf$/i.test(file))
      return {
        mode: 'save',
        source,
        sha256: value.sha256,
        title: short(value.title),
        doi: doi(value.doi),
        url: webURL(value.url),
      }
  }
  async function compare(lib, first, second, launch) {
    if (!first || !second) throw Error('Choose two PDFs to compare.')
    const a = await lib.notePageDestination(first.id, first.document, 0)
    const b = await lib.notePageDestination(second.id, second.document, 0)
    if (a.sha256 === b.sha256) throw Error('Both copies are identical. Choose a different version.')
    await publish(lib)
    return files.send(
      'pane',
      a.file,
      {
        mode: 'compare',
        library: scope(lib),
        sha256: a.sha256,
        other: { id: fileId(b.file), sha256: b.sha256 },
      },
      launch,
    )
  }
  async function resume(lib, id, document, uid, launch) {
    const it = lib.get(id)
    if (![...it.pdfs, ...it.snapshots].includes(document))
      throw Error('This document is no longer attached.')
    const file = path.resolve(lib.root, it.relative, document)
    const data = await files.read('sessions-' + scope(lib))
    const key = fileId(file)
    const docs = documentMap(lib)
    const entry =
      Array.isArray(data) &&
      data
        .filter((e) => e?.id === key && sessionData(e, docs.get(key)))
        .sort((a, b) => b.time - a.time)[0]
    const session = sessionData(entry, docs.get(key))
    if (!session) throw Error('No reading position is available. Open this document in PaperPane first.')
    if (uid && !session.questions.some((q) => q.uid === uid))
      throw Error('This question is no longer marked for follow-up.')
    const destination = await passageDestination(lib, id, {
      document,
      sha256: entry.sha256,
      page: entry.page,
    })
    if (destination.file !== file)
      throw Error('The attachment moved. Refresh the library and try again.')
    const tabs = Array.isArray(entry.tabs) ? entry.tabs.filter((t) => docs.has(t)).slice(0, 24) : []
    await publish(lib)
    return files.send(
      'pane',
      file,
      {
        mode: 'resume',
        library: scope(lib),
        sha256: entry.sha256,
        page: entry.page,
        y: Number.isFinite(entry.y) ? entry.y : 0,
        tabs,
        uid,
      },
      launch,
    )
  }
  return { publish, disconnect, history, remember, origin, incoming, compare, resume }
}

module.exports = { readingLibrary, documentMap, discovery, catalogue, sourceContext, sessionData }
