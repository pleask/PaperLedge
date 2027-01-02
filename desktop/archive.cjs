'use strict'
const { parse } = require('parse5')
const { createHash } = require('node:crypto')

const maxCapture = 24 * 1024 * 1024
const maxEnvelope = 30 * 1024 * 1024
const safeText = (s) =>
  String(s || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const tags = new Set(
  'article section main header div span h1 h2 h3 h4 h5 h6 p hr br wbr a strong b abbr em i s del ins u sup sub small mark var kbd time cite q dl dt dd ul ol li pre code samp blockquote table caption thead tbody tfoot th tr td colgroup col figure figcaption img ruby rt rp bdi bdo math mrow mi mo mn mtext mspace mfrac mroot msqrt msub msup msubsup munder mover munderover mtable mtr mtd'.split(
    ' ',
  ),
)
const skip = new Set(
  'head nav footer aside style link script noscript meta base template iframe embed object input button form select textarea audio video track source canvas map applet frame frameset svg annotation annotation-xml'.split(
    ' ',
  ),
)
const css =
  ':root{color-scheme:light dark}body{font:1.12rem/1.65 Georgia,serif;margin:3rem auto;padding:0 1.5rem;max-width:44rem;overflow-wrap:anywhere}h1,h2,h3,h4,h5,h6{line-height:1.2}figure{margin:1em 0}img{height:auto;max-width:100%}figcaption,small,caption{font-size:.9em}blockquote{border-left:.18rem solid #a082bc;margin:1em 0;padding-left:1em}pre{white-space:pre-wrap}table{border-collapse:collapse;max-width:100%;font-size:.9em}td,th{border:1px solid #aa9db0;padding:.4em}a{color:#75449f}@media(prefers-color-scheme:dark){a{color:#caabe9}}'
function link(s, base) {
  if (!s || s.length > 4096) return ''
  try {
    const u = new URL(s, base || undefined)
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return ''
    if (u.hostname === 'paperpane.invalid') return ''
    return u.href
  } catch {
    return ''
  }
}
function raster(raw) {
  const header = raw.subarray(0, 16).toString('hex')
  return header.startsWith('89504e470d0a1a0a')
    ? 'png'
    : header.startsWith('ffd8ff')
      ? 'jpeg'
      : /^474946383[79]61/.test(header)
        ? 'gif'
        : /^52494646.{8}57454250/.test(header)
          ? 'webp'
          : header.includes('6674797061766966')
            ? 'avif'
            : ''
}
const imageData = (buffer) => {
  if (!buffer || buffer.length > 6 * 1024 * 1024) return ''
  const format = raster(buffer)
  return format ? 'data:image/' + format + ';base64,' + buffer.toString('base64') : ''
}
function safeImage(src) {
  if (
    !src ||
    src.length > 9 * 1024 * 1024 ||
    !/^data:image\/(?:png|gif|jpeg|jpg|webp|avif);base64,/i.test(src)
  )
    return ''
  return imageData(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'))
}
// Never copy site-chosen IDs or names into a standalone document. Keep only
// destinations inside the saved article, assigning them stable local IDs in
// link order. This also handles forward references and old <a name> targets.
function bindAnchors(root, base) {
  const ids = new Map()
  const names = new Map()
  const links = []
  const prefix = base.split('#', 1)[0] + '#'
  function index(node) {
    if (!node.keep) return
    const anchor = node.nodeName === 'a'
    for (const { name, value } of node.attrs || []) {
      if (!value || value.length > 4096) continue
      if (name === 'id' && !ids.has(value)) ids.set(value, node)
      if (anchor && name === 'name' && !names.has(value)) names.set(value, node)
      if (anchor && name === 'href') {
        const address = link(value, base)
        node.destination = address
        const raw = value.trim()
        const hash = raw.startsWith('#')
          ? raw
          : address.startsWith(prefix)
            ? address.slice(prefix.length - 1)
            : ''
        if (hash === '#') node.destination = '#'
        else if (hash) links.push([node, hash.slice(1)])
      }
    }
    for (const child of node.childNodes || []) index(child)
  }
  index(root)
  let count = 0
  for (const [node, fragment] of links) {
    let key = fragment
    try {
      key = decodeURIComponent(fragment)
    } catch {
      // A literal percent sign is also legal in a target ID.
    }
    const target = ids.get(key) || names.get(key)
    if (target) {
      target.localId ||= 'paperledge-' + ++count
      node.destination = '#' + target.localId
    } else if (key.toLowerCase() === 'top') node.destination = '#'
  }
}
// Reconstruct HTML even for extension clips. A .shelfclip is an untrusted
// document which may have been shared by someone else. It must also be safe
// when the stored .html is opened directly with a browser.
function extract(html, base) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > maxCapture)
    throw Error('This snapshot is too large. Save the reference or a selected passage instead.')
  const page = parse(html)
  const areas = []
  let body
  const attrs = (node) => Object.fromEntries((node.attrs || []).map((a) => [a.name, a.value]))
  let count = 0
  function discover(node, depth) {
    if (++count > 180000 || depth > 160)
      throw Error('The page is too complex. Save a selection instead.')
    const name = node.nodeName
    if (name === 'body') body = node
    if (skip.has(name)) return 0
    if (name === '#text') return node.value.trim().length
    const a = attrs(node)
    if (
      a.hidden !== undefined ||
      a.inert !== undefined ||
      a['aria-hidden'] === 'true' ||
      a.contenteditable === 'true' ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(a.style || '')
    )
      return 0
    node.keep = true
    let size = 0
    for (const child of node.childNodes || []) size += discover(child, depth + 1)
    if (['article', 'main'].includes(name) || a.role === 'main') areas.push({ node, size })
    return size
  }
  discover(page, 0)
  areas.sort((a, b) => b.size - a.size)
  const best = areas.find((it) => it.node.nodeName !== 'article')
  const story = areas.find((it) => it.node.nodeName === 'article')
  const root = story && story.size >= (best ? best.size * 0.55 : 200) ? story.node : best?.node || body
  const images = []
  const out = []
  let letters = 0
  function walk(node) {
    const tag = node.nodeName
    if (tag === '#text') {
      letters += node.value.trim().length
      out.push(safeText(node.value))
      return
    }
    if (!node.keep) return
    const a = attrs(node)
    const id = node.localId ? ' id="' + node.localId + '"' : ''
    if (id && (!tags.has(tag) || tag === 'img')) out.push('<span' + id + '></span>')
    if (tag === 'img') {
      const src = a.src || ''
      const alt = safeText((a.alt || '').slice(0, 2000))
      if ((a.width && +a.width < 4) || (a.height && +a.height < 4)) return
      const img = { data: safeImage(src), url: link(src, base), alt }
      if (/^\d{1,4}$/.test(a.width)) img.width = Number(a.width)
      if (images.length < 160) {
        images.push(img)
        out.push(img)
      } else if (alt) out.push(alt)
      return
    }
    if (tags.has(tag)) {
      let start = '<' + tag + id
      if (tag === 'a' && node.destination)
        start += ' href="' + safeText(node.destination) + '" rel="noreferrer noopener"'
      if (/^[a-z][a-z\d-]{0,34}$/i.test(a.lang || '')) start += ' lang="' + a.lang + '"'
      if (/^(ltr|rtl|auto)$/i.test(a.dir || '')) start += ' dir="' + a.dir + '"'
      if (tag === 'td' || tag === 'th') {
        for (const k of ['rowspan', 'colspan'])
          if (/^\d{1,3}$/.test(a[k] || '')) start += ' ' + k + '="' + a[k] + '"'
      }
      if (tag === 'ol') {
        if (/^-?\d{1,9}$/.test(a.start || '')) start += ' start="' + a.start + '"'
        if (Object.hasOwn(a, 'reversed')) start += ' reversed'
        if (/^[1aAiI]$/.test(a.type || '')) start += ' type="' + a.type + '"'
      }
      if (tag === 'li' && /^-?\d{1,9}$/.test(a.value || '')) start += ' value="' + a.value + '"'
      if (tag === 'math' && /^(inline|block)$/.test(a.display || ''))
        start += ' display="' + a.display + '"'
      const styles = (a.style || '')
        .split(';')
        .map((v) => v.trim())
        .filter((v) =>
          /^(?:text-align|font-style|font-weight|text-decoration-line|vertical-align|white-space)\s*:\s*(?:center|right|left|justify|start|end|italic|oblique|bold|[5-9]00|underline|line-through|sub|super|top|bottom|middle|pre|pre-wrap|pre-line|break-spaces)$/i.test(
            v,
          ),
        )
      if (styles.length) start += ' style="' + styles.join(';') + '"'
      out.push(start + '>')
    }
    for (const kid of node.childNodes || []) walk(kid)
    if (tags.has(tag) && !['hr', 'br', 'wbr', 'col'].includes(tag)) out.push('</' + tag + '>')
  }
  if (root) {
    bindAnchors(root, base)
    walk(root)
  }
  return { out, images, letters }
}
function render({ out, letters, images }, title, url, when) {
  const content = out
    .map((node) => {
      if (typeof node === 'string') return node
      if (!node.data) return node.alt ? '<span>' + node.alt + '</span>' : ''
      return (
        '<img src="' +
        node.data +
        '" alt="' +
        node.alt +
        '"' +
        (node.width ? ' width="' + node.width + '"' : '') +
        '>'
      )
    })
    .join('')
  if (!letters && !images.some((i) => i.data))
    throw Error('No readable content in this snapshot. Save the reference without it.')
  const source = link(url)
  const html =
    '<!doctype html><html><head><meta charset="utf-8">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="paperledge-source" content="' +
    safeText(source) +
    '"><meta name="paperledge-captured" content="' +
    when +
    '">' +
    '<title>' +
    safeText(title) +
    '</title><style>' +
    css +
    '</style></head><body>' +
    content +
    '</body></html>\n'
  if (Buffer.byteLength(html) > maxCapture)
    throw Error('Snapshot exceeds 24 MB. Save just the text instead.')
  return {
    html,
    when,
    digest: createHash('sha256').update(content).digest('hex'),
    missed: images.filter((i) => !i.data).length,
  }
}
async function prepareSnapshot(snapshot, { title, url }, get) {
  if (!snapshot) return
  const { html, captured } = snapshot
  const when =
    typeof captured === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(captured) &&
    Number.isFinite(Date.parse(captured))
      ? captured
      : new Date().toISOString()
  const base = link(url)
  const article = extract(html, base)
  // Pasted URLs can use the existing public-HTTPS downloader at save time.
  // Never follow arbitrary resource URLs on opening a clip or a stored file.
  if (get && base) {
    const host = new URL(base).origin
    let budget = Math.max(0, 16 * 1024 * 1024 - Buffer.byteLength(html))
    const queue = article.images
      .filter((i) => !i.data && i.url && new URL(i.url).origin === host && i.url.startsWith('https:'))
      .slice(0, 24)
    const stop = AbortSignal.timeout(8000)
    async function worker() {
      while (queue.length && budget > 0 && !stop.aborted) {
        const img = queue.shift()
        try {
          const { data } = await get(img.url, Math.min(budget, 4 * 1024 * 1024), stop)
          if (data.length <= budget) {
            img.data = imageData(data)
            budget -= data.length
          }
        } catch {
          /* Missing pictures do not make a readable article unusable. */
        }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
  }
  return render(article, title, url, when)
}
// Only index the body of an archive that this app saved, never arbitrary
// local HTML or the original of an imported account or PDF-viewer page.
function savedText(html, hashes) {
  const marker = '<body>'
  const index = html.indexOf(marker)
  const end = html.lastIndexOf('</body>')
  if (index < 0 || end <= index) return ''
  const body = html.slice(index + marker.length, end)
  if (!hashes.includes(createHash('sha256').update(body).digest('hex'))) return ''
  const page = parse(body)
  const chunks = []
  // Match the reader's paragraph boundaries. Inventing a space before a
  // comma or in the middle of an emphasised word breaks exact quote links.
  const blocks = new Set(
    'div main article section header p h1 h2 h3 h4 h5 h6 hr br blockquote pre ol ul li dl dt dd figure figcaption table caption thead tbody tfoot tr th td img'.split(
      ' ',
    ),
  )
  function gather(node, depth) {
    if (depth > 170 || skip.has(node.nodeName)) return
    if (node.nodeName === '#text') {
      chunks.push(node.value)
      return
    }
    const block =
      blocks.has(node.nodeName) ||
      (node.nodeName === 'math' && node.attrs.some((a) => a.name === 'display' && a.value === 'block'))
    if (block) chunks.push('\n')
    if (node.nodeName === 'img') chunks.push(node.attrs.find((a) => a.name === 'alt')?.value || '')
    for (const child of node.childNodes || []) gather(child, depth + 1)
    if (block) chunks.push('\n')
  }
  gather(page, 0)
  return chunks.join('').replace(/\s+/g, ' ').trim().slice(0, 1500000)
}
module.exports = { prepareSnapshot, maxCapture, maxEnvelope, savedText }
