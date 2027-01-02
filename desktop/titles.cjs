'use strict'
const { hash } = require('node:crypto')
// Keep automatic fixes narrow. A title printed in small capitals is often
// extracted without spaces. Recover boundaries from the paper before
// changing case. A replacement title needs evidence in the PDF itself.
const inline = (s) => (typeof s === 'string' ? s.replace(/\s+/gu, ' ').trim() : '')
const key = (s) => inline(s).normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
const sameTitle = (a, b) => !!key(a) && key(a) === key(b)
const upper = (s) => /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s)
const banners =
  /^(?:(?:.{1,60} )?WORKING PAPER SERIES|PREPRINT|UNTITLED|TITLE|PAPER|DOCUMENT|DOWNLOAD|FULLTEXT|ABSTRACT|MICROSOFT WORD)$/i
function placeholder(s, url) {
  if (banners.test(s) || /^(?:https?:\/\/\S+|(?:\S+\.)?pdf|\d{4}\.\d{4,5}(?:v\d+)?)$/i.test(s))
    return true
  if (!url || !s || /\s/.test(s)) return false
  // PaperPane's cache suffix is derived from the exact source URL, regardless of site.
  if (s.endsWith('-' + hash('sha256', url).slice(0, 24))) return true
  // Earlier direct PDF lookups dropped the extension. Only recognise a
  // filename-like slug when it matches the linked PDF's basename exactly.
  if (!/[-_.%].*[-_.%]/.test(s)) return false
  const link = URL.parse(url)
  const file = link?.pathname.split('/').at(-1)
  return !!file && /^https?:$/.test(link.protocol) && /\.pdf$/i.test(file) && file.slice(0, -4) === s
}
function suspect(title, url) {
  const s = inline(title)
  return (
    s.length <= 700 &&
    (placeholder(s, url) ||
      (upper(s) && s.length >= 12 && /\p{Lu}{4,}/u.test(s) && /[ ,:-]/.test(s)) ||
      /\p{L},\p{L}/u.test(s) ||
      /\p{Lu}{16,}/u.test(s))
  )
}
function paperLine(title, lines) {
  for (let a = 0; a < lines.length; a++) {
    for (let end = a + 1; end <= Math.min(lines.length, a + 5); end++) {
      const full = lines.slice(a, end).join(' ')
      if (sameTitle(full, title)) return full
      if (key(full).length > key(title).length) break
    }
  }
  return ''
}
// Only replace a missing title with a visually distinct opening heading.
// Body text, page furniture and a large "Abstract" are poor substitutes.
function prominentHeading(document) {
  const opening = (document?.opening || []).filter((l) => l.top >= 0 && l.height > 0 && l.text)
  if (opening.length < 5) return
  const heights = opening.map((l) => l.height).sort((x, y) => x - y)
  const body = heights[Math.floor(heights.length / 2)]
  const candidates = opening
    .slice(0, 7)
    .filter((l) => l.top < 0.34 && !placeholder(l.text) && l.text.length >= 5)
  const tallest = Math.max(...candidates.map((l) => l.height))
  if (tallest < 1.24 * body) return
  const start = opening.findIndex((l) => candidates.includes(l) && l.height >= tallest * 0.91)
  if (start < 0 || start > 4) return
  const first = opening[start]
  let end = start + 1
  while (
    end < opening.length &&
    end - start < 5 &&
    opening[end].height >= tallest * 0.91 &&
    opening[end].height <= tallest * 1.1 &&
    opening[end].top - opening[end - 1].top < 0.055 &&
    opening[end].top >= first.top &&
    opening[end].top < 0.4
  )
    end++
  const text = inline(
    opening
      .slice(start, end)
      .map((l) => l.text)
      .join(' '),
  )
  if (
    !opening[end] ||
    opening[end].height > tallest * 0.88 ||
    text.length < 15 ||
    text.length > 350 ||
    (!/\s/u.test(text) && /^[\p{Script=Latin}\p{M}]+$/u.test(text)) ||
    /(?:https?:|www\.|@|arxiv:|^abstract\b|working paper series|[.;,]$)/i.test(text)
  )
    return
  if (!key((document.pages?.[0] || '').slice(0, 2000)).includes(key(text))) return
  return text
}
function paperTitle(item, document = {}) {
  const original = inline(item.title)
  const lines = (document.pages?.[0] || '')
    .slice(0, 2400)
    .split(/[\r\n]+/)
    .map(inline)
    .filter(Boolean)
    .slice(0, 16)
  const pdf = inline(document.title)
  if (placeholder(original, item.url) && sameTitle(lines[0], original) && item.author) {
    // A series header is not a title. Require a matching byline and the same
    // document number printed in the issue line and the following URL.
    const by = lines.findIndex(
      (l, i) => i > 1 && i <= 6 && key(l).replace(/\./g, '') === key(item.author).replace(/\./g, ''),
    )
    const issue = lines[by + 1]?.match(/^[^\d\n]{1,60}(\d{3,10})$/u)?.[1]
    const link = URL.parse(lines[by + 2] || '')
    const candidate = lines.slice(1, by).join(' ')
    if (
      by > 1 &&
      issue &&
      link &&
      /^https?:$/.test(link.protocol) &&
      link.pathname.match(/\d+/g)?.includes(issue) &&
      !placeholder(candidate) &&
      candidate.length >= 12 &&
      candidate.length <= 450
    )
      return { title: candidate, source: 'PDF title and byline' }
  }
  if (placeholder(original, item.url)) {
    const heading = prominentHeading(document)
    // An embedded title can be a byline or a section name printed further
    // down the page. Prefer the opening heading when the two conflict.
    if (
      pdf.length >= 12 &&
      pdf.length <= 360 &&
      !placeholder(pdf, item.url) &&
      (!heading || key(pdf).includes(key(heading))) &&
      paperLine(pdf, lines)
    )
      return { title: pdf, source: 'PDF title and first page' }
    if (heading && heading !== original) return { title: heading, source: 'PDF heading' }
    return
  }
  const printed = paperLine(original, lines)
  const embedded = sameTitle(original, pdf) ? pdf : ''
  const better = [embedded, printed].filter(Boolean).sort((a, b) => {
    const score = (t) => (upper(t) ? 0 : 100) + t.split(' ').length
    return score(b) - score(a)
  })[0]
  // Capitalisation, punctuation and spacing are evidence too. Keep them
  // verbatim unless another representation of the same title is available.
  if (!better || better === original || (upper(better) && !upper(original))) return
  if (upper(better) && better.split(' ').length <= original.split(' ').length) return
  return { title: better, source: better === printed ? 'PDF first page' : 'PDF title' }
}
async function localTitle(item, file, readPage, signal) {
  if (!suspect(item.title, item.url)) return
  let doc
  if (file && readPage) {
    try {
      doc = await readPage(file, signal)
    } catch {
      signal?.throwIfAborted()
    }
  }
  return paperTitle(item, doc)
}
module.exports = { prominentHeading, sameTitle, suspect, paperTitle, placeholder, localTitle }
