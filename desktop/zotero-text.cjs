'use strict'
// The HTML is an untrusted archive. Parse it as data, with no browser, network
// requests or access to the filesystem. Never change the original document:
// PaperPane needs its exact bytes and DOM to position Zotero annotations.
const { parse, parseFragment } = require('parse5')

const inline = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value
const skip = new Set(
  'head nav footer aside style link script noscript meta base template iframe embed object input button form select textarea option label audio video track source canvas map applet frame frameset svg annotation-xml dialog'.split(
    ' ',
  ),
)
const blocks = new Set(
  'article section main header div p hr dl dt dd ul ol li pre blockquote table caption thead tbody tfoot tr figure figcaption h1 h2 h3 h4 h5 h6'.split(
    ' ',
  ),
)

function sensitiveURL(raw) {
  if (!raw) return false
  try {
    const u = new URL(raw, 'https://example.invalid')
    if (u.username || u.password) return true
    if (/^(?:mail|webmail|login|signin)\./i.test(u.hostname)) return true
    let path = u.pathname + '/' + u.hash.slice(1)
    try {
      path = decodeURIComponent(path)
    } catch {}
    if (
      /(?:^|\/)(?:settings|account-settings|my-account|billing|sign-?in|log-?in|reset-password|checkout|oauth2?|inbox|credentials|payments)(?:\/|$)/i.test(
        path,
      )
    )
      return true
    if (/^\/(?:account|admin|dashboard|password)(?:\/|$)/i.test(path)) return true
    return [...u.searchParams.keys()].some((k) =>
      /^(?:access_token|id_token|token|password|sessionid|auth_token)$/i.test(k),
    )
  } catch {
    return false
  }
}

const sensitiveTitle = (s) =>
  /^(?:(?:my |personal |user |account |organisation |organization |profile )?(?:settings|billing)|domain portfolio|manage (?:my |your )?account|reset (?:my |your )?password|sign in|log in)(?:\s*[-–—:|·•]|$)/i.test(
    inline(s),
  )

// Zotero's item can point at a public homepage even when SingleFile captured
// account settings. Check the saved URL as well as the supplied metadata.
function privatePage(page, { title, url }) {
  if (sensitiveURL(url) || sensitiveTitle(title)) return true
  function inspect(node, depth) {
    if (depth > 100) return false
    const tag = node.nodeName
    if (tag === '#comment') {
      const saved = node.data.match(/\burl:[ \t]*(https?:\/\/\S+)/i)
      return sensitiveURL(saved?.[1])
    }
    if (
      ((tag === 'title' && node.parentNode?.nodeName === 'head') || tag === 'h1') &&
      sensitiveTitle(node.childNodes.map((n) => n.value).join(''))
    )
      return true
    if (tag === 'link' && /\bcanonical\b/i.test(attr(node, 'rel')) && sensitiveURL(attr(node, 'href')))
      return true
    if (
      tag === 'meta' &&
      /^(?:og:url|twitter:url|paperledge-source)$/i.test(attr(node, 'property') || attr(node, 'name')) &&
      sensitiveURL(attr(node, 'content'))
    )
      return true
    // SingleFile metadata is sometimes inside <body>, before the article.
    return node.childNodes?.some((child) => inspect(child, depth + 1)) || false
  }
  return inspect(page, 0)
}

function privateSnapshot(html, item = {}) {
  return privatePage(parse(html.slice(0, 256 * 1024)), item)
}

function hidden(node) {
  return (
    skip.has(node.nodeName) ||
    attr(node, 'hidden') !== undefined ||
    attr(node, 'inert') !== undefined ||
    /^true$/i.test(attr(node, 'aria-hidden')) ||
    /^(?:true|plaintext-only|)$/i.test(attr(node, 'contenteditable')) ||
    /^(?:navigation|complementary|menu|dialog|button|toolbar|form|search)$/i.test(attr(node, 'role')) ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attr(node, 'style'))
  )
}

// Prefer the article to surrounding site furniture, but keep whole discussions
// when a page consists of many small posts.
function readingRoot(page) {
  let body, article, main
  function visit(node, depth) {
    if (depth > 160 || hidden(node)) return 0
    if (node.nodeName === '#text') return node.value.trim().length
    if (node.nodeName === 'body') body = node
    let size = 0
    for (const child of node.childNodes || []) size += visit(child, depth + 1)
    if (
      node.nodeName === 'main' ||
      attr(node, 'role') === 'main' ||
      attr(node, 'id') === 'main-content'
    ) {
      if (size > (main?.size || 0)) main = { size, node }
    }
    if (
      node.nodeName === 'article' ||
      /\b(?:post-content|entry-content|article-body)\b/.test(attr(node, 'class'))
    ) {
      if (size > (article?.size || 0)) article = { size, node }
    }
    return size
  }
  visit(page, 0)
  return article && article.size >= (main ? 0.55 * main.size : 250) ? article.node : main?.node || body
}

// Keep the portable Markdown useful in a plain text reader, too. Never emit
// raw HTML or embed remote images in the generated files.
const escapeText = (s) =>
  String(s)
    .replace(/<(?=[!/?a-z])/gi, '&lt;')
    .replace(/!\[/g, '!\\[')
function markdown(root, note = false, pdfLink) {
  const out = []
  function visit(node, depth, pre = false, number) {
    if (!node || depth > 160 || hidden(node)) return
    const tag = node.nodeName
    if (tag === '#text') {
      const text = note || pre ? node.value : node.value.replace(/\s+/g, ' ')
      out.push(escapeText(pre ? text.replace(/\n/g, '\n    ') : text))
      return
    }
    if (tag === 'br') return out.push('\n')
    if (tag === 'img') {
      const alt = inline(attr(node, 'alt'))
      if (alt) out.push(' ' + escapeText(alt) + ' ')
      else if (note) out.push('[Image]')
      return
    }
    const block = blocks.has(tag) && !(tag === 'p' && node.parentNode?.nodeName === 'li')
    const heading = /^h[1-6]$/.test(tag)
    const delimiter = tag === 'li' || tag === 'tr' || tag === 'div' ? '\n' : '\n\n'
    if (block && !out.at(-1)?.endsWith('\n')) out.push(delimiter)

    if (heading) out.push('#'.repeat(Math.min(6, Number(tag[1]) + 1)) + ' ')
    if (tag === 'li') out.push(number == null ? '- ' : number + '. ')
    if (tag === 'pre') out.push('    ')
    const emph =
      note && (tag === 'b' || tag === 'strong') ? '**' : note && (tag === 'em' || tag === 'i') ? '*' : ''
    if (emph) out.push(emph)
    let order = Number(attr(node, 'start')) || 1
    const anchorStart = out.length
    let previousTag
    for (const child of node.childNodes || []) {
      if (previousTag === 'a' && child.nodeName === 'a') out.push(' ')
      previousTag = child.nodeName
      const next = tag === 'ol' && child.nodeName === 'li' ? order++ : undefined
      visit(child, depth + 1, pre || tag === 'pre', next)
    }
    if (emph) out.push(emph)
    if (note && tag === 'a') {
      const href = attr(node, 'href')
      const destination = pdfLink?.(href)
      if (destination) {
        const linkText = out
          .splice(anchorStart)
          .join('')
          .replace(/[\\[\]]/g, '\\$&')
        out.push('[' + (linkText || 'Open in PaperPane') + '](' + destination + ')')
      } else
        try {
          const u = new URL(href)
          if (
            /^https?:$/.test(u.protocol) &&
            !sensitiveURL(href) &&
            u.href.length <= 4096 &&
            out.at(-1) !== href
          )
            out.push(' (' + u.href + ')')
        } catch {}
    }
    if (tag === 'th' || tag === 'td') out.push(' | ')
    if (tag === 'tr' && out.at(-1) === ' | ') out.pop()
    if (block) out.push(delimiter)
  }
  visit(root, 0)
  return out
    .join('')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line.startsWith('    ') ? line.trimEnd() : line.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function snapshotText(html, item = {}) {
  const page = parse(html)
  if (privatePage(page, item))
    return { text: '', textStatus: 'Account settings snapshot. Original file kept offline only.' }
  const text = markdown(readingRoot(page))
  if (!/[\p{L}\p{N}]/u.test(text))
    return { text: '', textStatus: 'The saved webpage contained no readable article text.' }
  return { text }
}

function byline(record) {
  const author = inline(record.annotation?.authorName) || inline(record.createdBy)
  const date = inline(record.dateAdded).match(/^\d{4}-\d\d-\d\d/)?.[0]
  return [author, date].filter(Boolean).map(escapeText).join(' · ')
}

function tags(record) {
  const labels = (record.tags || [])
    .map((t) => inline(typeof t === 'string' ? t : t?.name))
    .filter(Boolean)
  return labels.length ? 'Tags · ' + labels.map(escapeText).join(', ') : ''
}

function notesMarkdown(records, pdfLink) {
  const notes = []
  for (const record of records) {
    if (!record.note || !['note', 'attachment'].includes(record.type)) continue
    const body = markdown(parseFragment(String(record.note.note || '')), true, pdfLink)
    const title = escapeText(inline(record.note.title))
    const text = body || title
    if (!text && record.type !== 'note') continue
    notes.push(
      ['# ' + (byline(record) || 'Zotero note'), text, tags(record)].filter(Boolean).join('\n\n'),
    )
  }
  return notes.length ? notes.join('\n\n') + '\n' : ''
}

function pageLabel(a) {
  const printed = inline(a.pageLabel)
  if (printed) return 'Page ' + escapeText(printed)
  try {
    const pos = typeof a.position === 'string' ? JSON.parse(a.position) : a.position
    if (Number.isSafeInteger(pos?.pageIndex) && pos.pageIndex >= 0) return 'Page ' + (pos.pageIndex + 1)
  } catch {}
  return ''
}

function annotationsMarkdown(records) {
  const groups = new Map()
  for (const record of records) {
    if (record.type !== 'annotation' || !record.annotation) continue
    const id = record.annotation.parentItemID ?? record.parent
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(record)
  }
  if (!groups.size) return ''
  const out = ['# Zotero annotations']
  const attachments = new Map(records.filter((r) => r.type === 'attachment').map((r) => [r.itemID, r]))
  for (const [id, rows] of groups) {
    const attachment = attachments.get(id)
    if (groups.size > 1 && attachment)
      out.push('## ' + escapeText(inline(attachment.fields?.title) || attachment.key || 'Attachment'))
    rows.sort((a, b) => inline(a.annotation.sortIndex).localeCompare(inline(b.annotation.sortIndex)))
    for (const r of rows) {
      const a = r.annotation
      const heading = [pageLabel(a), byline(r)].filter(Boolean).join(' · ') || 'Annotation'
      const quote = String(a.text || '').trim()
      const comment = String(a.comment || '').trim()
      const colour = /^#[a-f0-9]{6}$/i.test(a.color) ? a.color : ''
      out.push(
        [
          (groups.size > 1 ? '### ' : '## ') + heading,
          quote && '> ' + escapeText(quote).replace(/\r?\n/g, '\n> '),
          escapeText(comment),
          [colour, tags(r)].filter(Boolean).join(' · '),
        ]
          .filter(Boolean)
          .join('\n\n'),
      )
    }
  }
  return out.join('\n\n') + '\n'
}

module.exports = { snapshotText, privateSnapshot, notesMarkdown, annotationsMarkdown }
