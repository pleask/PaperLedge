'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { hash } = require('./library.cjs')
const {
  inspect,
  extract,
  recognize,
  recognition,
  plain,
  maxCharacters,
} = require('./full-text-input.cjs')

// Keep the text in the application profile, never beside shared attachments.
// Creating the file first enforces a private mode irrespective of the umask.
async function cachePath(home, root, create = false) {
  const dir = path.join(await fs.realpath(home), 'FullText')
  if (dir === root || dir.startsWith(root + path.sep)) {
    if (!create) return null
    throw Error('Choose a library that does not contain PaperLedge’s application data folder.')
  }
  const file = path.join(dir, hash(root) + '.sqlite')
  if (create) await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const check = async (target, directory) => {
    const stat = await fs.lstat(target)
    if (
      (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
      stat.mode & 0o077 ||
      stat.uid !== process.getuid()
    )
      throw Error('Full-text search needs a private cache in the PaperLedge data folder.')
  }
  try {
    await check(dir, true)
    if (create)
      try {
        await fs.writeFile(file, '', { flag: 'wx', mode: 0o600 })
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
      }
    await check(file, false)
    return file
  } catch (e) {
    if (!create && e.code === 'ENOENT') return null
    throw e
  }
}

function prepare(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA temp_store = MEMORY;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY, ref TEXT, document TEXT, kind TEXT, stamp TEXT,
      sha256 TEXT, clipped INTEGER, pages INTEGER, UNIQUE(ref, document)
    );
    CREATE TABLE IF NOT EXISTS pages (
      id INTEGER PRIMARY KEY, file INTEGER REFERENCES files(id) ON DELETE CASCADE,
      page INTEGER, body TEXT, sparse INTEGER, language TEXT, UNIQUE(file, page)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(
      body, content='pages', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
    );
    INSERT INTO words(words,rank) VALUES('secure-delete',1);
    CREATE TRIGGER IF NOT EXISTS add_page AFTER INSERT ON pages BEGIN
      INSERT INTO words(rowid,body) VALUES(new.id,new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS remove_page AFTER DELETE ON pages BEGIN
      INSERT INTO words(words,rowid,body) VALUES('delete',old.id,old.body);
    END;
    CREATE TEMP TABLE checked (id INTEGER PRIMARY KEY);
  `)
}

function write(db, fn) {
  db.exec('BEGIN')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// Accept words, literal phrases and explicit prefix matches. User-supplied
// text is never interpolated into SQL or interpreted as FTS operators.
function tokens(text) {
  return plain(text).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) || []
}
function queryFor(raw) {
  if (typeof raw !== 'string' || raw.length > 300) throw Error('Search for up to 300 characters.')
  const query = plain(raw).replace(/[“”]/g, '"')
  const terms = []
  for (const [part, quoted, bare] of query.matchAll(
    /"([^"]*)"\*?|([\p{L}\p{N}][\p{L}\p{M}\p{N}]*)\*?/gu,
  )) {
    const value = tokens(quoted ?? bare).join(' ')
    if (value) terms.push('"' + value + '"' + (part.endsWith('*') ? '*' : ''))
  }
  if (!terms.length) throw Error('Enter a word or phrase to find.')
  if (query.split('"').length % 2 !== 1) throw Error('Close the quotation marks to search for a phrase.')
  if (terms.length > 24) throw Error('Try fewer search terms or group words in quotation marks.')
  return terms.join(' AND ')
}

function hits(db, query, offset, limit, passages = false) {
  const from = ` FROM words JOIN pages p ON p.id=words.rowid
    JOIN files f ON f.id=p.file JOIN checked c ON c.id=f.id WHERE words MATCH ?`
  const total = db.prepare('SELECT count(*) AS n' + from).get(query).n
  if (offset >= total) {
    if (passages) return { results: [], total, offset, limit }
    offset = 0
  }
  const rows = db
    .prepare(
      `SELECT f.ref AS id, f.document, f.kind, f.sha256, p.page, p.language,
    snippet(words,0,char(1),char(2),char(3),40) AS excerpt` +
        (passages ? ',p.body' : '') +
        from +
        ' ORDER BY rank, f.id, p.page LIMIT ? OFFSET ?',
    )
    .all(query, limit, offset)
  const results = rows.map(({ excerpt, language, body, ...hit }) => {
    const first = excerpt.indexOf('\u0001')
    const start = Math.max(0, first - 500)
    const marked = excerpt.slice(start, start + 1400)
    const quote = marked.replace(/[\u0001-\u0003]/g, '').trim()
    const where = body?.indexOf(quote)
    const begin = Math.max(0, where - 800)
    return {
      ...hit,
      ...(where >= 0 &&
        body.indexOf(quote, where + 1) < 0 && { context: body.slice(begin, begin + 2400) }),
      ocr: !!language,
      snippet: marked.replaceAll('\u0003', '…'),
      quote,
    }
  })
  return { results, total, offset, limit }
}

function documents(entries) {
  const files = []
  for (const entry of entries) {
    const add = (kind, names) => {
      for (const name of new Set(names)) files.push({ entry, document: name, kind })
    }
    add('pdf', entry.pdfs)
    add('web', entry.snapshots)
    add('clip', entry.clips)
  }
  return files
}

function indexer(db) {
  const find = db.prepare('SELECT * FROM files WHERE ref=? AND document=?')
  const insertFile = db.prepare(
    'INSERT INTO files(ref,document,kind,stamp,sha256,clipped,pages) VALUES(?,?,?,?,?,?,?)',
  )
  const insertPage = db.prepare('INSERT INTO pages(file,page,body,sparse,language) VALUES(?,?,?,?,?)')
  const checked = db.prepare('INSERT INTO checked(id) VALUES(?)')
  const needed = db.prepare(
    'SELECT page,body FROM pages WHERE file=? AND sparse=1 AND language IS NOT ? ORDER BY page',
  )
  const size = db.prepare('SELECT coalesce(sum(length(body)), 0) AS n FROM pages WHERE file=?')
  const dropPage = db.prepare('DELETE FROM pages WHERE file=? AND page=?')
  const dropFile = db.prepare('DELETE FROM files WHERE id=?')
  return {
    find,
    needed,
    checked,
    size,
    replace(input, previous, result) {
      const { entry, document, kind, stamp } = input
      return write(db, () => {
        if (previous) dropFile.run(previous.id)
        const { pages, sha256, clipped } = result
        const { lastInsertRowid: id } = insertFile.run(
          entry.id,
          document,
          kind,
          stamp,
          sha256,
          +clipped,
          pages.length,
        )
        pages.forEach((text, page) => {
          // A printed page number alone is not a useful text layer.
          const sparse = kind === 'pdf' && text.replace(/[^\p{L}\p{N}]+/gu, '').length < 12
          insertPage.run(id, page, text, +sparse, null)
        })
        return { id, clipped, pages: pages.length }
      })
    },
    replaceScan(id, page, text, language) {
      write(db, () => {
        dropPage.run(id, page)
        insertPage.run(id, page, text, 1, language)
      })
    },
  }
}

async function update(db, options, query, signal, report) {
  const { root, entries, helper, ocr } = options
  let language = options.language
  if (ocr) {
    const languages = await recognition(helper)
    language ||= languages.includes('eng') ? 'eng' : languages[0]
    if (!languages.includes(language))
      throw Error('Text recognition is unavailable. Check your OCR language or search without OCR.')
  }
  const docs = documents(entries)
  const stats = {
    files: docs.length,
    done: 0,
    refreshed: 0,
    skipped: 0,
    issueCount: 0,
    issues: [],
    pendingOCR: 0,
    recognised: 0,
  }
  const issue = (source, message) => {
    stats.issueCount++
    if (stats.issues.length < 20)
      stats.issues.push({ id: source.entry.id, document: source.document, message })
  }
  const rows = indexer(db)
  let lastSent = -Infinity,
    lastPreview = 0,
    previewed = 0
  const progress = (page) => {
    if (!report || Date.now() - lastSent < 130) return
    lastSent = Date.now()
    const preview = query && stats.done > previewed && lastSent - lastPreview > 1000
    if (preview) {
      previewed = stats.done
      lastPreview = lastSent
    }
    report({
      files: docs.length,
      done: stats.done,
      page,
      ...(preview && { preview: hits(db, query, 0, 12) }),
    })
  }
  for (const source of docs) {
    if (signal.aborted) break
    progress()
    const { entry, document, kind } = source
    const check = () => inspect(root, entry, document, kind)
    let input, row
    try {
      input = await check()
      signal.throwIfAborted()
      row = rows.find.get(entry.id, document)
      if (row?.stamp !== input.stamp) {
        const extracted = await extract(input, helper, signal)
        if ((await check()).stamp !== input.stamp) throw Error('Changed.')
        signal.throwIfAborted()
        row = rows.replace(input, row, extracted)
        stats.refreshed++
      }
      if (ocr && kind === 'pdf') {
        const sparse = rows.needed.all(row.id, language)
        let size = sparse.length ? rows.size.get(row.id).n : 0
        for (const { page, body } of sparse) {
          signal.throwIfAborted()
          if (size >= maxCharacters) {
            row.clipped = true
            break
          }
          progress(page + 1)
          let text
          try {
            text = await recognize(input.file, page, helper, language, signal)
          } catch {
            signal.throwIfAborted()
            issue(source, 'Couldn’t recognise page ' + (page + 1) + '.')
            continue
          }
          if ((await check()).stamp !== input.stamp) throw Error('Changed.')
          // A failed pass in a different language must not discard an
          // existing result or mislabel the original text as OCR.
          if (!text && body) continue
          rows.replaceScan(row.id, page, text, language)
          size += text.length - body.length
        }
      }
    } catch (e) {
      if (signal.aborted) break
      if (e.code === 'ERR_SQLITE_ERROR') throw e
      stats.skipped++
      issue(
        source,
        e.code === 'ESTALE'
          ? 'Refresh this library to include metadata changes.'
          : kind === 'pdf'
            ? 'Check for a missing, locked or changed PDF.'
            : 'No verified text available.',
      )
      stats.done++
      continue
    }
    if (row.clipped) issue(source, 'Only part of this document could be indexed.')
    rows.checked.run(row.id)
    stats.done++
  }
  // An interrupted search keeps completed work. Results, including previews,
  // are restricted to the files verified during this particular search.
  // A scoped read must never evict cached files outside the selection.
  if (!signal.aborted && options.op !== 'passages')
    db.exec('DELETE FROM files WHERE id NOT IN (SELECT id FROM checked)')
  const scans = db
    .prepare(
      `SELECT count(*) FILTER(WHERE language IS NULL) AS pendingOCR,
    count(*) FILTER(WHERE language IS NOT NULL AND length(body)>0) AS recognised
    FROM pages JOIN checked ON file=checked.id WHERE sparse=1`,
    )
    .get()
  const indexed = db.prepare('SELECT count(*) AS n FROM files').get().n
  return { ...stats, ...scans, indexed, cancelled: signal.aborted }
}

// Supply the local citation detector with bounded text from verified PDFs
// and web copies. No full pages cross the renderer's IPC boundary.
async function sources(db, options, signal) {
  const { root, entries, title, doi, documents: explicit } = options
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const candidates = new Map()
  const find = db.prepare('SELECT * FROM files WHERE ref=? AND document=?')
  for (const { id, document } of explicit || []) {
    const row = find.get(id, document)
    if (row && row.kind !== 'clip') candidates.set(row.id, row)
  }
  const search = [doi, title]
    .map((v) =>
      tokens(v || '')
        .slice(0, 40)
        .join(' '),
    )
    .filter(Boolean)
  const query = search.map((v) => '"' + v + '"').join(' OR ')
  let truncated = false
  if (query) {
    const rows = db
      .prepare(
        `SELECT f.*, p.page AS match FROM words
      JOIN pages p ON p.id=words.rowid JOIN files f ON f.id=p.file
      WHERE words MATCH ? AND f.kind != 'clip' ORDER BY rank LIMIT 501`,
      )
      .all(query)
    truncated = rows.length > 500
    for (const row of rows)
      if (!candidates.has(row.id) || candidates.get(row.id).match == null) candidates.set(row.id, row)
  }
  const result = []
  const allowance = Math.floor(2_000_000 / Math.min(30, Math.max(1, candidates.size)))
  const read = db.prepare('SELECT id,page,body,language FROM pages WHERE file=? ORDER BY abs(page-?)')
  const locate = db.prepare(
    'SELECT highlight(words,0,char(1),char(2)) AS marked FROM words WHERE rowid=? AND words MATCH ?',
  )
  for (const row of candidates.values()) {
    signal.throwIfAborted()
    if (result.length >= 30) break
    const entry = byId.get(row.ref)
    if (!(row.kind === 'pdf' ? entry?.pdfs : entry?.snapshots)?.includes(row.document)) continue
    const input = await inspect(root, entry, row.document, row.kind).catch(() => null)
    if (input?.stamp !== row.stamp) continue
    const pages = []
    let remaining = allowance
    for (const { id, page, body, language } of read.iterate(row.id, row.match || 0)) {
      // A single saved article may exceed this source's share of the
      // budget. Keep its matching passage, even in a long bibliography.
      let start = 0
      if (page === row.match && body.length > remaining) {
        const found = locate.get(id, query).marked.indexOf('\u0001')
        start = Math.max(0, Math.min(body.length - remaining, found - Math.floor(remaining / 2)))
      }
      pages.push({ page, text: body.slice(start, start + remaining), ocr: !!language })
      remaining -= body.length
      if (remaining <= 0) break
    }
    result.push({
      id: row.ref,
      document: row.document,
      sha256: row.sha256,
      pages: pages.sort((a, b) => a.page - b.page),
      partial: !!row.clipped || remaining < 0 || pages.length !== row.pages,
    })
  }
  return {
    sources: result,
    limited: truncated || candidates.size > result.length || result.some((s) => s.partial),
  }
}

async function indexRequest(options, signal, report) {
  const { op, home, root, helper, refresh } = options
  if (op === 'passages') {
    if (!(options.allowed instanceof Set)) throw Error('A reference scope is required.')
    options = {
      ...options,
      entries: options.entries.filter((it) => options.allowed.has(it.id)),
      ocr: false,
    }
  }
  const query = op === 'search' || op === 'passages' ? queryFor(options.query) : null
  const build = !!query || (op === 'sources' && refresh)
  const file = await cachePath(home, root, build)
  if (op === 'clear') {
    if (file)
      for (const ext of ['', '-journal', '-shm', '-wal']) await fs.rm(file + ext, { force: true })
    return
  }
  if (op === 'status') {
    const languages = await recognition(helper)
    if (!file) return { built: false, documents: 0, pages: 0, bytes: 0, updated: 0, languages }
    const stat = await fs.stat(file)
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      const summary = db
        .prepare('SELECT count(*) AS documents, coalesce(sum(pages),0) AS pages FROM files')
        .get()
      return { built: true, ...summary, bytes: stat.size, updated: stat.mtimeMs, languages }
    } finally {
      db.close()
    }
  }
  if (!file) return { sources: [], limited: false }
  const db = new DatabaseSync(file, { readOnly: !build })
  try {
    let stats
    if (build) {
      prepare(db)
      stats = await update(db, options, query, signal, report)
    }
    if (op === 'sources') {
      signal.throwIfAborted()
      const matches = await sources(db, options, signal)
      if (stats?.issueCount) matches.limited = true
      return matches
    }
    const limit = Number.isSafeInteger(options.limit) ? Math.min(100, Math.max(1, options.limit)) : 40
    const offset = Number.isSafeInteger(options.offset) && options.offset > 0 ? options.offset : 0
    return { ...hits(db, query, offset, limit, op === 'passages'), stats }
  } finally {
    db.close()
  }
}

module.exports = { indexRequest, queryFor }
