'use strict'
const { parseFragment } = require('parse5')
const { clean, hash, doi, webURL, refFor } = require('./library.cjs')

// The original fields and all creator roles stay in .zotero.json. Only known
// bibliographic fields belong in the editable Papis record.
function plain(value, limit = 1000) {
  const raw = clean(value, limit * 8)
  // Titles often contain inequalities like x<y and y>z. Only parse actual
  // paired tags, line breaks and encoded entities as markup.
  if (!/<\/[a-z][\w:-]*\s*>|<br\s*\/?>|&(?:[a-z]+|#\d+|#x[\da-f]+);/i.test(raw))
    return raw.slice(0, limit).toWellFormed()
  const pieces = []
  function visit(node, depth) {
    if (depth > 90 || ['style', 'script', 'template', 'iframe', 'noscript'].includes(node.nodeName))
      return
    if (node.nodeName === '#text') pieces.push(node.value)
    const block = ['br', 'p', 'li', 'div', 'blockquote', 'tr', 'hr'].includes(node.nodeName)
    if (block) pieces.push(' ')
    for (const child of node.childNodes || []) visit(child, depth + 1)
    if (block) pieces.push(' ')
  }
  visit(parseFragment(raw), 0)
  return clean(pieces.join(''), limit).toWellFormed()
}

function publicationType(record) {
  switch (record.type) {
    case 'journalArticle':
    case 'magazineArticle':
    case 'newspaperArticle':
    case 'preprint':
      return 'article'
    case 'attachment':
      return record.attachment?.contentType === 'application/pdf' ? 'article' : 'misc'
    case 'book':
      return 'book'
    case 'bookSection':
      return 'incollection'
    case 'conferencePaper':
      return 'inproceedings'
    case 'report':
      return 'techreport'
    case 'thesis':
      if (/\b(master['’]?s?|m\.?s\.?c|m\.?a)\b/i.test(record.fields?.thesisType)) return 'mastersthesis'
      if (/\b(ph\.?d|doctor\w*|d\.?phil)\b/i.test(record.fields?.thesisType)) return 'phdthesis'
      return 'misc'
    case 'manuscript':
      return 'unpublished'
    default:
      return 'misc'
  }
}

function names(records) {
  const byRole = new Map()
  for (const c of [...records].sort((a, b) => a.orderIndex - b.orderIndex)) {
    const name = plain(
      c.name || (c.fieldMode ? c.lastName : [c.firstName, c.lastName].filter(Boolean).join(' ')),
    )
    if (!name) continue
    if (!byRole.has(c.creatorType)) byRole.set(c.creatorType, [])
    byRole.get(c.creatorType).push(name)
  }
  const authors = [
    'author',
    'creator',
    'inventor',
    'programmer',
    'presenter',
    'interviewee',
    'artist',
    'director',
    'composer',
    'cartographer',
    'podcaster',
    'host',
    'performer',
    'sponsor',
  ]
  const list = (role) => byRole.get(role)?.join(' and ')
  return {
    author: list(authors.find((role) => byRole.has(role))),
    editor: list('editor'),
    translator: list('translator'),
  }
}

// Zotero prefixes its original date strings with a sortable date, filling
// unknown components with zeros. Keep just the precision that is known.
function datePart(value) {
  const date = clean(value)
  const iso = date.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(?:\b|T)/)
  if (!iso || iso[1] === '0000') return date.match(/\b(?!0000)\d{4}\b/)?.[0]
  if (!(iso[2] >= 1 && iso[2] <= 12)) return iso[1]
  if (!(iso[3] >= 1 && iso[3] <= 31)) return iso[1] + '-' + iso[2]
  return date.slice(0, 10)
}
function added(timestamp) {
  const time = clean(timestamp)
  if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?Z?$/.test(time)) return
  const date = new Date(time.replace(' ', 'T').replace(/Z?$/, 'Z'))
  if (Number.isFinite(date.valueOf())) return date.toISOString().replace('.000Z', 'Z')
}
function eprint(f, url, id, extra) {
  const archive = clean(f.archiveID)
  const arxiv = [
    archive.match(/^arxiv:\s*(\S+)/i)?.[1],
    /^arxiv$/i.test(clean(f.repository)) && archive,
    url.match(/^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/([^?#]+)/i)?.[1],
    id.match(/^10\.48550\/arxiv\.(.+)$/i)?.[1],
    extra.match(/^\s*arxiv:\s*(\S+)/im)?.[1],
  ]
  for (const candidate of arxiv) {
    if (!candidate) continue
    const match = candidate.match(/^(\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(v\d+)?(?:\.pdf)?\/?$/i)
    if (match)
      return {
        eprint: match[1] + (match[2] || ''),
        archiveprefix: 'arXiv',
        primaryclass: extra.match(/^\s*arxiv:\s*\S+\s+\[([a-z.-]+)\]/im)?.[1],
      }
  }
  return {}
}
function sourceURL(item, records) {
  const url = webURL(item.fields?.url)
  if (url) return url
  // A linked URL has no file to copy. Surface a single unambiguous link,
  // without guessing which of several distinct destinations was intended.
  const linked = new Set(
    records
      .filter((r) => r.attachment?.linkMode === 3)
      .map((r) => webURL(r.fields?.url))
      .filter(Boolean),
  )
  return linked.size === 1 ? [...linked][0] : ''
}
function itemKey(key) {
  if (typeof key !== 'string' || !/^[a-z0-9]{1,32}$/i.test(key)) throw Error('Invalid Zotero item key.')
  return key
}
function metadata(source, records, folders = []) {
  const item = records[0]
  const key = itemKey(item.key)
  const group = source.groupID == null ? '' : String(source.groupID)
  const identity = clean(source.identity)
  if (!identity || (group && !/^\d+$/.test(group))) throw Error('Invalid Zotero library identity.')
  const f = item.fields || {}
  const extra = typeof f.extra === 'string' ? f.extra : ''
  const filename = item.attachment?.path?.match(/^storage:([^/\\]+)$/i)?.[1]
  const title = plain(
    f.title || f.caseName || f.nameOfAct || f.subject || item.note?.title || f.shortTitle || filename,
  )
  const date = datePart(f.date || f.dateDecided || f.issueDate || f.dateEnacted)
  const url = sourceURL(item, records)
  const id = doi(f.DOI) || doi(extra.match(/^[ \t]*DOI:[ \t]*(\S+)/im)?.[1]) || doi(url.split(/[?#]/)[0])
  const tags = item.tags || []
  const tagList = (rows) => [...new Set(rows.map((t) => clean(t.name)).filter(Boolean))]
  const data = {
    title: title || (item.type === 'note' ? 'Zotero note ' : 'Untitled item ') + key,
    ...names(item.creators || []),
    year: date?.slice(0, 4),
    type: publicationType(item),
    journal: plain(
      f.publicationTitle ||
        f.blogTitle ||
        f.websiteTitle ||
        f.forumTitle ||
        f.encyclopediaTitle ||
        f.dictionaryTitle ||
        f.repository ||
        f.journalAbbreviation,
    ),
    booktitle: plain(f.proceedingsTitle || f.bookTitle || f.conferenceName),
    doi: id,
    url,
    abstract: plain(f.abstractNote, 20000),
    publisher: plain(f.publisher || f.company),
    date,
    urldate: datePart(f.accessDate),
    language: plain(f.language),
    address: plain(f.place),
    volume: plain(f.volume),
    number: plain(f.issue || f.reportNumber || f.patentNumber || f.number),
    pages: plain(f.pages),
    edition: plain(f.edition),
    series: plain(f.series || f.seriesTitle),
    isbn: plain(f.ISBN),
    issn: plain(f.ISSN),
    institution: plain(f.institution),
    school: plain(f.university),
    organization: plain(f.organization),
    ...eprint(f, url, id, extra),
    tags: tagList(tags),
    keywords: tagList(tags.filter((t) => t.type === 1)).join(', '),
    papis_id: hash('zotero\0' + identity + '\0' + key).slice(0, 32),
    shelf_added: added(item.dateAdded),
    shelf_added_by: clean(item.createdBy),
    zotero_key: key,
    zotero_group: group,
    zotero_library: identity,
    zotero_type: clean(item.type),
    zotero_collections: [...new Set(folders)],
    zotero_link:
      source.type === 'group' && !group
        ? undefined
        : 'zotero://select/' + (group ? 'groups/' + group : 'library') + '/items/' + key,
  }
  // Native Zotero citation keys take precedence over keys stored by older
  // Better BibTeX versions in Extra. Never treat arbitrary Extra fields as YAML.
  const preferred = [f.citationKey, extra.match(/^[ \t]*citation[ \t]*key:[ \t]*(\S+)[ \t]*$/im)?.[1]]
    .map((v) => clean(v))
    .find((k) => /^[\w.:/+~-]{1,128}$/.test(k))
  data.ref = preferred || refFor(data)
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value?.length))
}

// Finder may present a composed name as decomposed Unicode. Count bytes on
// that longer form and keep the key even for very long or identical titles.
const segments = new Intl.Segmenter('en', { granularity: 'grapheme' })
function entryName(data) {
  const suffix = ' [' + itemKey(data.zotero_key) + ']'
  const first = (data.author || data.editor || '').split(' and ')[0].trim()
  const family = first.includes(',') ? first.split(',')[0] : first.split(' ').at(-1)
  const name = [family, data.year, data.title]
    .filter(Boolean)
    .join(' - ')
    .normalize('NFD')
    .replace(/[/\\:*?"<>|\p{Cc}\p{Bidi_Control}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+/, '')
  const limit = 150 - Buffer.byteLength(suffix)
  let out = '',
    size = 0
  for (const { segment } of segments.segment(name)) {
    size += Buffer.byteLength(segment)
    if (size > limit) break
    out += segment
  }
  return (out.normalize('NFC').replace(/[.\s-]+$/, '') || 'Reference') + suffix
}
module.exports = { metadata, entryName }
