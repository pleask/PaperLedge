'use strict'

const { annotationsMarkdown, notesMarkdown } = require('./zotero-text.cjs')
const label = (s) => (typeof s === 'string' || typeof s === 'number' ? String(s).trim() : '')
const day = (s) => label(s).match(/^\d{4}-\d\d-\d\d/)?.[0]
const pageIndex = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 100000
const zoteroKey = (k) => typeof k === 'string' && /^[A-Z0-9]{8}$/.test(k)
const colours = new Map([
  ['Honey', '#f2c35c'],
  ['Lilac', '#c2a4eb'],
  ['Sage', '#91cfaa'],
  ['Sky', '#90c7eb'],
  ['Rose', '#f2a8b3'],
])

function readerEntries({ rows, author, owner, document, sha256 }) {
  // Keep the original location for identity checks and legacy notes. A web
  // snapshot reflows, so the old print page is never a display label.
  const snapshot = /\.html?$/i.test(document)
  return rows.map((n) => {
    const page = n.to.page
    const entry = {
      author,
      document,
      quote: n.quote,
      text: n.text || (snapshot || n.quote ? '' : label(n.to.label)),
      pageLabel: snapshot ? '' : String(page + 1),
      colour: colours.get(n.colour),
    }
    if (Number.isSafeInteger(n.created) && n.created > 0 && n.created < 8640000000000000)
      entry.date = day(new Date(n.created).toISOString())
    if (
      pageIndex(page) &&
      typeof n.id === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(n.id)
    )
      entry.target = {
        document,
        sha256,
        page,
        annotation: { kind: 'folder', owner, key: n.id },
      }
    return entry
  })
}

function position(a) {
  try {
    return typeof a.position === 'string' ? JSON.parse(a.position) : a.position
  } catch {
    return null
  }
}

// Use the same grouping and reading order as the portable Markdown export.
// Plain item notes and edits in a text editor remain the source of truth.
async function zoteroEntries(item, data, markdown, digest) {
  if (
    !Array.isArray(data?.records) ||
    !Array.isArray(data.attachments) ||
    (item.zoteroKey && data.entry !== item.zoteroKey) ||
    annotationsMarkdown(data.records).trimEnd() !== markdown.replace(/\r\n/g, '\n').trimEnd()
  )
    return
  const root = data.records.find((r) => r.key === data.entry)
  if (!Number.isSafeInteger(root?.itemID)) return
  const groups = new Map()
  const documents = new Map()
  const files = new Map(data.attachments.map((a) => [a.key, a]))
  if (
    files.size !== data.attachments.length ||
    new Set(data.attachments.map((a) => a.file).filter(Boolean)).size !==
      data.attachments.filter((a) => a.file).length
  )
    return
  const seen = new Set()
  for (const r of data.records) {
    if (seen.has(r.key) || r.trashed || r.deleted) return
    seen.add(r.key)
    if (r.type === 'attachment' && (r === root || r.parent === root.itemID)) {
      if (!Number.isSafeInteger(r.itemID) || documents.has(r.itemID)) return
      documents.set(r.itemID, r)
    }
    if (r.type !== 'annotation' || !r.annotation) continue
    const id = r.annotation.parentItemID ?? r.parent
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(r)
  }
  const result = []
  for (const [id, rows] of groups) {
    const attachment = documents.get(id)
    const file = files.get(attachment?.key)
    const listed =
      file &&
      typeof file.file === 'string' &&
      !file.file.includes('/') &&
      [...item.pdfs, ...item.snapshots].includes(file.file)
    const web = listed && item.snapshots.includes(file.file)
    // Never treat a path found in .zotero.json as permission to open a file.
    // A failed or pending attachment must not hide comments on other papers.
    const available =
      listed &&
      !file.textStatus &&
      typeof file.sha256 === 'string' &&
      zoteroKey(attachment?.key) &&
      /^[a-f0-9]{64}$/.test(file.sha256) &&
      (await digest(file.file).catch(() => null)) === file.sha256
    rows.sort((a, b) => label(a.annotation.sortIndex).localeCompare(label(b.annotation.sortIndex)))
    for (const r of rows) {
      const a = r.annotation,
        pos = position(a)
      const page = pos?.pageIndex
      const entry = {
        author: label(a.authorName) || label(r.createdBy),
        date: day(r.dateAdded),
        text: label(a.comment),
        quote: label(a.text),
        tags: (r.tags || []).map((t) => label(t?.name || t)).filter(Boolean),
        colour: /^#[a-f0-9]{6}$/i.test(a.color) ? a.color : undefined,
        pageLabel: label(a.pageLabel) || (pageIndex(page) ? String(page + 1) : ''),
        document: listed ? file.file : undefined,
        attachmentKey: attachment?.key,
      }
      result.push(entry)
      if (!available || (r.parent != null && id !== r.parent)) continue
      // The printed page label can be Roman or offset by a front cover.
      // On a webpage only the annotation ID can identify a printed location.
      const selector =
        pos?.type === 'CssSelector' &&
        typeof pos.value === 'string' &&
        pos.value.length > 0 &&
        pos.value.length <= 2048
      if (web ? !selector : !pageIndex(page)) continue
      const target = { document: file.file, sha256: file.sha256, page: web ? 0 : page }
      if (
        a.parentItemID === id &&
        [1, 2].includes(a.type) &&
        zoteroKey(r.key) &&
        (web || (Array.isArray(pos.rects) && pos.rects.length))
      )
        target.annotation = { kind: 'zotero', key: r.key }
      if (!web || target.annotation) entry.target = target
    }
  }
  return result.length ? result : undefined
}

// The original Zotero HTML can carry open-pdf anchors which the portable
// Markdown strips. Restore those links only for the in-app view of an
// unchanged export. The click is checked again by markdownLocation.
async function linkedZoteroNote(item, data, markdown, digest) {
  if (
    !Array.isArray(data?.records) ||
    !Array.isArray(data.attachments) ||
    (item.zoteroKey && data.entry !== item.zoteroKey) ||
    !data.records.some((r) => r.note?.note?.includes('zotero://open-pdf/'))
  )
    return
  const candidates = new Set()
  const original = notesMarkdown(data.records, (href) => {
    if (href?.startsWith('zotero://open-pdf/') && href.length <= 4096) candidates.add(href)
  })
  if (original.trimEnd() !== markdown.replace(/\r\n/g, '\n').trimEnd()) return
  const accepted = new Set()
  const resolve = zoteroLinkResolver(item, data)
  if (!resolve) return
  for (const href of candidates) {
    const doc = resolve(href)
    if (doc && (await digest(doc.document).catch(() => null)) === doc.sha256) accepted.add(href)
  }
  if (accepted.size) return notesMarkdown(data.records, (href) => accepted.has(href) && href)
}

function zoteroLinkResolver(item, data) {
  if (
    !Array.isArray(data?.records) ||
    !Array.isArray(data.attachments) ||
    (item.zoteroKey && data.entry !== item.zoteroKey)
  )
    return
  const rows = new Map(data.records.map((r) => [r.key, r]))
  const files = new Map(data.attachments.map((f) => [f.key, f]))
  const root = rows.get(data.entry)
  if (
    !Number.isSafeInteger(root?.itemID) ||
    rows.size !== data.records.length ||
    files.size !== data.attachments.length
  )
    return

  return (href) => {
    const match = href.match(
      /^zotero:\/\/open-pdf\/(?:library|groups\/(\d+))\/items\/([A-Z0-9]{8})\?([a-zA-Z0-9=&]+)$/,
    )
    if (!match || (match[1] || '') !== String(data.group || '')) return
    const attachment = rows.get(match[2]),
      file = files.get(match[2])
    if (
      attachment?.type !== 'attachment' ||
      (attachment !== root && attachment.parent !== root.itemID) ||
      !file ||
      !item.pdfs.includes(file.file) ||
      !/^[0-9a-f]{64}$/.test(file.sha256)
    )
      return
    const query = new URLSearchParams(match[3])
    if (
      (!query.has('annotation') && !query.has('page')) ||
      query.getAll('annotation').length > 1 ||
      query.getAll('page').length > 1 ||
      [...query.keys()].some((k) => !['page', 'annotation'].includes(k))
    )
      return
    if (
      query.has('page') &&
      (!/^[1-9]\d{0,5}$/.test(query.get('page')) || !pageIndex(Number(query.get('page')) - 1))
    )
      return
    if (query.has('annotation')) {
      const note = rows.get(query.get('annotation'))
      if (
        note?.type !== 'annotation' ||
        !zoteroKey(note.key) ||
        note.deleted ||
        note.trashed ||
        note.annotation?.parentItemID !== attachment.itemID ||
        !pageIndex(position(note.annotation)?.pageIndex)
      )
        return
    }

    const key = query.get('annotation')
    const target = {
      document: file.file,
      sha256: file.sha256,
      page: key ? position(rows.get(key).annotation).pageIndex : Number(query.get('page')) - 1,
    }
    if (key) target.annotation = { kind: 'zotero', key }
    return target
  }
}

module.exports = { readerEntries, zoteroEntries, linkedZoteroNote, pageIndex, zoteroLinkResolver }
