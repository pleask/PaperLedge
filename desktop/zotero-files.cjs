'use strict'
// Only the Zotero data directory and an optional user-selected linked files
// directory are capabilities. A database record alone never grants file access.
const fs = require('node:fs')
const f = fs.promises
const path = require('node:path')
const { createHash } = require('node:crypto')
const { safe, clean } = require('./library.cjs')
const { privateSnapshot, snapshotText } = require('./zotero-text.cjs')
const MB = 1024 * 1024
const keyPattern = /^[A-Z0-9]{8}$/
const readFlags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK

function segment(value, fallback, bytes = 92) {
  let name = clean(value)
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
  let part = ''
  for (const ch of name) {
    if (Buffer.byteLength((part + ch).normalize('NFD')) > bytes) break
    part += ch
  }
  name = part.replace(/[. ]+$/g, '')
  if (!name) return fallback
  return /^(?:node_modules|info\.yaml)$|\.(?:app|shelf-lock)$/i.test(name) ? name + ' folder' : name
}
function collectionPaths(collections, previous = []) {
  const index = new Map(collections.map((c) => [c.collectionID, c]))
  const byKey = new Map(previous.map((c) => [c.key, c.folder]))
  const folders = new Map()
  const normalize = (p) => p.normalize('NFD').toLowerCase()
  const used = new Set(['unfiled'])
  for (const path of byKey.values()) if (typeof path === 'string') used.add(normalize(path))
  function locate(c, depth = 0) {
    if (folders.has(c.collectionID)) return folders.get(c.collectionID)
    if (depth > 33) throw Error('A Zotero collection is nested too deeply or has a circular parent.')
    const parent = index.get(c.parentCollectionID)
    const base = parent ? locate(parent, depth + 1) + '/' : ''
    if (!keyPattern.test(c.key)) throw Error('Invalid Zotero collection ID.')
    let leaf = segment(c.collectionName, 'Collection')
    let name = base + leaf
    // Preserve previous folder choices for a collection even if it has since been renamed.
    const existing = byKey.get(c.key)
    if (existing) {
      if (
        typeof existing !== 'string' ||
        existing.split('/').some((s) => !s || s.startsWith('.') || s.includes('\\') || s.includes('\0'))
      )
        throw Error('Invalid collection in the previous import.')
      name = existing
    } else {
      let n = 1
      while (used.has(normalize(name))) name = base + leaf + ' (' + ++n + ')'
    }
    if (name.split('/').length > 34 || Buffer.byteLength(name.normalize('NFD')) > 680)
      throw Error('A collection path is too long. Shorten its name or move it up in Zotero.')
    folders.set(c.collectionID, name)
    used.add(normalize(name))
    return name
  }
  // Numeric IDs are stable within a database and disambiguate identically named siblings.
  for (const c of [...collections].sort((a, b) => a.collectionID - b.collectionID)) locate(c)
  return folders
}
function format(row) {
  const a = row.attachment
  const ext = path.extname(a.path || '').toLowerCase()
  if (a.contentType === 'application/pdf' || ext === '.pdf') return 'pdf'
  if (['text/html', 'application/xhtml+xml'].includes(a.contentType) || /^\.x?html?$/.test(ext))
    return 'html'
  return 'other'
}
const filename = (kind, key, original, count) => {
  const suffix = count ? '-' + key : ''
  if (kind === 'pdf') return 'paper' + suffix + '.pdf'
  if (kind === 'html') return 'snapshot' + suffix + '.html'
  const ext = path.extname(original || '').toLowerCase()
  return (
    'attachment-' +
    key +
    (/^\.(?:epub|png|jpe?g|tiff?|gif|webp|txt|md|csv|tsv|docx?|xlsx?|pptx?|odt|rtf|zip|json|bib|ris)$/.test(
      ext,
    )
      ? ext
      : '.bin')
  )
}
function stamp(st) {
  return [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':')
}
async function openFile({ base, relative, stamp: expected }) {
  const file = await safe(base, relative)
  const handle = await f.open(file, readFlags)
  try {
    const st = await handle.stat()
    if (!st.isFile() || st.nlink !== 1 || (expected && stamp(st) !== expected))
      throw Error('File changed or linked.')
    return { handle, st }
  } catch (e) {
    await handle.close()
    throw e
  }
}
function snapshotMeta(row) {
  return { title: row.fields.title, url: row.fields.url }
}
async function inspect(root, linked, row, counts) {
  const a = row.attachment,
    key = row.key,
    loc = a.path || ''
  const kind = format(row)
  const file = filename(kind, key, loc, counts[kind]++)
  const item = { key, kind, file, meta: snapshotMeta(row) }
  // For PDFs Zotero's optional storageHash covers the file itself. For
  // snapshots it can describe an archive rather than the HTML document.
  if (kind === 'pdf' && /^[a-f0-9]{32}$/i.test(a.storageHash)) item.pdfHash = a.storageHash.toLowerCase()
  if (!keyPattern.test(key)) throw Error('Invalid Zotero attachment ID.')
  if (a.linkMode === 3) return { key, urlOnly: true }
  if (a.linkMode === 2) {
    item.linked = true
    if (!linked) return { ...item, problem: 'Linked file. Choose its base folder to include it.' }
    item.base = linked
    if (loc.startsWith('attachments:'))
      item.relative = loc.slice('attachments:'.length).replaceAll('\\', '/')
    else if (path.isAbsolute(loc) && loc.startsWith(linked + path.sep))
      item.relative = path.relative(linked, loc)
    else return { ...item, problem: 'Linked file outside the chosen folder.' }
    if (kind === 'other' && !/\.(epub|txt|md|docx?|odt|rtf|pptx?)$/i.test(loc))
      return { ...item, problem: 'Unsupported linked attachment. Only linked documents are copied.' }
  } else if (loc.startsWith('storage:') && [0, 1, 4].includes(a.linkMode)) {
    const part = loc.slice(8)
    if (part.includes('/') || part.includes('\\') || part.startsWith('.') || !part)
      return { ...item, problem: 'Invalid storage filename.' }
    item.base = root
    item.relative = 'storage/' + key + '/' + part
  } else return { ...item, problem: 'No local file path in Zotero.' }
  if (!item.relative || item.relative.split('/').some((s) => !s || s.startsWith('.')))
    return { ...item, problem: 'Invalid or hidden attachment path.' }
  try {
    const { handle, st } = await openFile(item)
    try {
      if (!st.size) return { ...item, problem: 'The local file is empty.' }
      if (kind === 'html' || kind === 'pdf') {
        const buf = Buffer.alloc(Math.min(st.size, kind === 'html' ? 256 * 1024 : 1024))
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
        if (kind === 'pdf' && !buf.subarray(0, bytesRead).includes('%PDF-'))
          return { ...item, problem: 'The local file is not a PDF.' }
        if (kind === 'html')
          item.private =
            st.size > 48 * MB || privateSnapshot(buf.toString('utf8', 0, bytesRead), item.meta)
      }
      return { ...item, bytes: st.size, stamp: stamp(st) }
    } finally {
      await handle.close()
    }
  } catch (e) {
    const missing = e.code === 'ENOENT'
    return {
      ...item,
      problem: missing
        ? 'Missing locally. Download the file in Zotero and repeat the import.'
        : 'The file is unreadable or points outside its folder.',
    }
  }
}
async function prepare(root, data, { linked, signal, report = () => {} } = {}) {
  const { source, collections, entries } = data
  const totals = {
    references: entries.length,
    collections: collections.length,
    notes: 0,
    annotations: 0,
    pdfs: 0,
    snapshots: 0,
    other: 0,
    missing: 0,
    linked: 0,
    private: 0,
    bytes: 0,
    privateBytes: 0,
    objects: 0,
    links: 0,
  }
  const rows = [],
    issues = []
  const keys = new Set()
  for (const { key, records } of entries) {
    signal?.throwIfAborted()
    if (!keyPattern.test(key) || key !== records[0].key || keys.has(key))
      throw Error('Duplicate or invalid Zotero reference ID.')
    keys.add(key)
    const title = clean(records[0].fields.title || records[0].note?.title, 140) || key
    const row = { key, title, records, files: [] }
    const counts = { pdf: 0, html: 0, other: 0 }
    totals.objects += records.length
    for (const r of records) {
      if (r.type === 'note') totals.notes++
      if (r.type === 'annotation') totals.annotations++
      if (!r.attachment) continue
      const item = await inspect(root, linked, r, counts)
      if (item.urlOnly) {
        totals.links++
        continue
      }
      row.files.push(item)
      if (item.linked) totals.linked++
      if (item.problem) {
        totals.missing++
        issues.push({ key, title, message: item.problem })
        continue
      }
      totals.bytes += item.bytes
      if (item.private) {
        totals.private++
        totals.privateBytes += item.bytes
      }
      if (item.kind === 'html') totals.snapshots++
      else if (item.kind === 'pdf') totals.pdfs++
      else totals.other++
    }
    rows.push(row)
    report({ phase: 'Inspecting attachments', done: rows.length, total: entries.length })
  }
  return { source, collections, rows, totals, issues }
}
async function digest(file, signal) {
  const h = createHash('sha256')
  const stream = fs.createReadStream(file, { flags: readFlags, signal })
  for await (const chunk of stream) h.update(chunk)
  return h.digest('hex')
}
async function copyChecked(item, dir, { signal, includePrivate = false } = {}) {
  signal?.throwIfAborted()
  const { key, file, bytes, kind } = item
  if (item.problem) return { problem: item.problem }
  const restricted = {
    problem: 'Account page excluded. Choose to include private snapshots to copy the original.',
  }
  if (item.private && !includePrivate) return restricted
  let source
  try {
    source = (await openFile(item)).handle
  } catch {
    return { problem: 'The original changed or became unavailable after the preview.' }
  }
  const dest = path.join(dir, file)
  try {
    let saved, html
    if (kind === 'html') {
      // Inspect the complete HTML before creating any file in a synced destination.
      if (bytes > 48 * MB && !includePrivate)
        return { problem: 'Snapshot over 48 MB could not be checked for private content.' }
      if (bytes <= 48 * MB) {
        html = Buffer.alloc(bytes)
        let read = 0
        while (read < bytes) {
          signal?.throwIfAborted()
          const { bytesRead } = await source.read(html, read, bytes - read, read)
          if (!bytesRead) throw Error('A snapshot changed during import. Try again.')
          read += bytesRead
        }
        saved = snapshotText(html.toString('utf8'), item.meta)
        if (!includePrivate && /^Account settings snapshot/i.test(saved.textStatus || ''))
          return restricted
      }
    }
    const h = createHash('sha256')
    const legacy = item.pdfHash && createHash('md5')
    const stream = html ? [html] : source.createReadStream({ autoClose: false, signal })
    const target = await f.open(dest, 'wx', 0o600)
    let n = 0
    try {
      for await (const chunk of stream) {
        signal?.throwIfAborted()
        h.update(chunk)
        if (legacy) legacy.update(chunk)
        await target.writeFile(chunk)
        n += chunk.length
      }
    } finally {
      await target.close()
    }
    const sha256 = h.digest('hex')
    if (
      n !== bytes ||
      stamp(await source.stat()) !== item.stamp ||
      (await digest(dest, signal)) !== sha256
    )
      throw Error(
        'An attachment changed during copying or failed verification. Please retry the import.',
      )
    if (legacy && legacy.digest('hex') !== item.pdfHash) {
      await f.unlink(dest)
      return {
        problem:
          'The PDF differs from the copy recorded in Zotero. Check it before attaching annotations.',
      }
    }
    const attachment = { key, file, bytes, sha256 }
    let text = ''
    if (kind === 'html') {
      if (!saved) attachment.textStatus = 'This snapshot exceeds PaperPane’s size limit.'
      else if (item.private || /^Account settings snapshot/i.test(saved.textStatus || ''))
        attachment.textStatus = 'Account settings snapshot. Original file kept offline only.'
      else if (saved.textStatus) attachment.textStatus = saved.textStatus
      else text = saved.text
    }
    return { attachment, text }
  } finally {
    await source.close()
  }
}
module.exports = { segment, collectionPaths, prepare, copyChecked, digest, keyPattern }
