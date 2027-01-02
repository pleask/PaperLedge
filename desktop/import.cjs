'use strict'
const https = require('node:https')
const dns = require('node:dns').promises
const net = require('node:net')
const { maxCapture, maxEnvelope } = require('./archive.cjs')
const { parse } = require('parse5')
const { describePage } = require('../safari/metadata.js')
const { webURL, doi, clean, pdfCheck } = require('./library.cjs')
const disallowed = new net.BlockList()
for (const [addr, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['192.88.99.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
])
  disallowed.addSubnet(addr, bits)
function publicURL(value) {
  const link = webURL(value)
  if (!link) throw Error('Enter a DOI, arXiv ID or web address.')
  const u = new URL(link)
  if (
    u.protocol !== 'https:' ||
    u.port ||
    !u.hostname.includes('.') ||
    net.isIP(u.hostname) ||
    u.hostname.startsWith('[') ||
    /\.(local|internal|localhost)\.?$/i.test(u.hostname)
  )
    throw Error('Use a public HTTPS address or attach a file from disk.')
  return u
}
async function download(value, limit = 4000000, signal = AbortSignal.timeout(22000), redirects = 0) {
  const u = publicURL(value)
  const found = await dns.lookup(u.hostname, { family: 4 })
  if (disallowed.check(found.address)) throw Error('Private network downloads are disabled.')
  signal.throwIfAborted()
  const res = await new Promise((resolve, reject) => {
    const req = https.get(
      u,
      {
        agent: false,
        family: 4,
        signal,
        lookup: (_host, _opts, cb) => cb(null, found.address, 4),
        headers: {
          'Accept-Encoding': 'identity',
          'User-Agent': 'PaperLedge/0.5 (research library)',
          Accept: '*/*',
        },
      },
      resolve,
    )
    req.on('error', reject)
  })
  if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
    res.destroy()
    return download(new URL(res.headers.location, u).href, limit, signal, redirects + 1)
  }
  if (res.statusCode !== 200) {
    res.destroy()
    throw Error(
      'The site returned HTTP ' + res.statusCode + '. Try the browser extension or attach a PDF.',
    )
  }
  const parts = []
  let size = 0
  for await (const b of res) {
    size += b.length
    if (size > limit)
      throw Error('The download was too large. Choose a local PDF or save just the reference.')
    parts.push(b)
  }
  return { data: Buffer.concat(parts), url: u.href }
}
async function fetchPDF(value, get = download) {
  const { data } = await get(value, 200 * 1024 * 1024, AbortSignal.timeout(90000))
  try {
    pdfCheck(data)
  } catch {
    throw Error(
      'The site didn’t return a readable PDF. Untick the download to save the reference or attach a local copy.',
    )
  }
  return data
}
function htmlPage(data, url) {
  const tree = parse(data)
  const meta = [],
    json = [],
    article = []
  let canonical = '',
    title = ''
  const content = (node) => (node.childNodes || []).map((c) => c.value || content(c)).join(' ')
  const walk = (node, depth) => {
    if (depth > 90) return
    const a = Object.fromEntries((node.attrs || []).map((a) => [a.name, a.value]))
    if (node.nodeName === 'meta' && a.content) meta.push([a.name || a.property || '', a.content])
    if (node.nodeName === 'link' && a.rel === 'canonical') canonical = a.href
    if (node.nodeName === 'title' && !title) title = content(node)
    if (node.nodeName === 'script' && a.type === 'application/ld+json') json.push(content(node))
    if (['script', 'style', 'nav', 'footer', 'form', 'aside', 'noscript'].includes(node.nodeName)) return
    if (['p', 'h1', 'h2', 'h3'].includes(node.nodeName)) article.push(clean(content(node), 5000))
    else for (const kid of node.childNodes || []) walk(kid, depth + 1)
  }
  walk(tree, 0)
  return describePage({
    url,
    title,
    meta,
    json,
    canonical,
    article: article.filter(Boolean).join('\n\n'),
  })
}
function identifier(value) {
  const s = value.trim()
  const d = doi(s)
  if (d) return { doi: d, url: 'https://doi.org/' + d }
  const id = s.match(
    /^(?:(?:https?:\/\/(?:(?:www|export)\.)?arxiv\.org\/(?:abs|pdf)\/)|arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?)(?:\.pdf)?(?:[?#].*)?$/i,
  )?.[1]
  if (id) return { url: 'https://arxiv.org/abs/' + id, pdf: 'https://arxiv.org/pdf/' + id }
  return { url: publicURL(s).href }
}
async function lookup(value, get = download, { requireDoi = false } = {}) {
  const target = identifier(value)
  if (target.doi) {
    const { data } = await get('https://api.crossref.org/works/' + encodeURIComponent(target.doi))
    const d = JSON.parse(data.toString()).message
    // The target below repeats the requested DOI. When it is our only
    // evidence for a new title, require confirmation in the response itself.
    if ((requireDoi || d.DOI != null) && doi(d.DOI).toLowerCase() !== target.doi.toLowerCase())
      throw Error('Crossref did not confirm the requested DOI.')
    const pdf = webURL(d.link?.find((l) => l['content-type'] === 'application/pdf')?.URL).replace(
      /^http:/,
      'https:',
    )
    return {
      ...target,
      pdf,
      title: Array.isArray(d.title) ? clean(d.title[0]) : '',
      type: d.type === 'proceedings-article' ? 'inproceedings' : 'article',
      author: (d.author || [])
        .map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name)
        .join(' and '),
      year: String((d.published || d.issued)?.['date-parts']?.[0]?.[0] || ''),
      journal: clean(d['container-title']?.[0]),
      abstract: clean(d.abstract?.replace(/<[^>]+>/g, ' '), 15000),
    }
  }
  if (/\.pdf(\?|#|$)/i.test(target.url))
    return {
      ...target,
      pdf: target.url,
      // Keep the extension so a downloaded PDF can supply its actual title.
      title: new URL(target.url).pathname.split('/').at(-1),
      type: 'article',
    }
  const { data, url } = await get(target.url)
  if (data.subarray(0, 1024).includes('%PDF-'))
    return { url, pdf: url, title: new URL(url).pathname.split('/').at(-1), type: 'article' }
  const parsed = htmlPage(data.toString(), url)
  // Some blogs provide citation_title but still publish an HTML-only article.
  if (parsed.clip && !target.pdf && !parsed.pdf && !parsed.doi)
    parsed.snapshot = { html: data.toString('utf8'), captured: new Date().toISOString() }
  if (target.pdf) Object.assign(parsed, target)
  return parsed
}
function parseClipFile(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > maxEnvelope) throw Error('Invalid clip file.')
  if (!raw.startsWith('{')) return parseCapture(raw)
  const info = JSON.parse(raw)
  if (info.format !== 'paperledge/1') throw Error('Unknown clip file.')
  const item = parseCapture(info.address)
  if (typeof info.snapshot?.html !== 'string' || Buffer.byteLength(info.snapshot.html) > maxCapture)
    throw Error('Invalid snapshot.')
  item.snapshot = {
    html: info.snapshot.html,
    captured: info.snapshot.captured,
    missed: Number.isInteger(info.snapshot.missed) ? Math.max(0, info.snapshot.missed) : 0,
  }
  return item
}
function parseCapture(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 500000)
    throw Error('Invalid shared address.')
  const link = new URL(value)
  if (
    link.protocol !== 'elvet-paperledge:' ||
    link.hostname !== 'capture' ||
    link.username ||
    link.password ||
    link.port ||
    link.search ||
    link.pathname.length > 1
  )
    throw Error('Invalid shared address.')
  let obj
  try {
    obj = JSON.parse(Buffer.from(link.hash.slice(1), 'base64url').toString())
  } catch {
    throw Error('Invalid clip.')
  }
  if (!webURL(obj?.url)) throw Error('Clips must have a web address.')
  const result = {
    // Display label only. Legacy captures come from Safari.
    fromBrowser: obj.browser === 'chrome' ? 'Chrome' : 'Safari',
    url: webURL(obj.url),
    title: clean(obj.title) || obj.url,
    author: clean(obj.author, 5000),
    type: obj.type === 'article' ? 'article' : 'misc',
    year: clean(obj.year, 8),
    doi: doi(obj.doi),
    journal: clean(obj.journal),
    abstract: clean(obj.abstract, 15000),
    clip: typeof obj.clip === 'string' ? obj.clip.slice(0, 40000) : '',
    selection: obj.selection === true,
    pdf: webURL(obj.pdf),
  }
  if (result.pdf)
    try {
      publicURL(result.pdf)
    } catch {
      result.pdf = ''
    }
  return result
}
module.exports = {
  download,
  htmlPage,
  identifier,
  lookup,
  fetchPDF,
  parseCapture,
  parseClipFile,
  publicURL,
}
