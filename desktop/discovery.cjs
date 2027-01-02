'use strict'
const { download, lookup, publicURL } = require('./import.cjs')
const { clean, doi, webURL, duplicate } = require('./library.cjs')
const { rankedMatches } = require('./search.cjs')
const { findWebPages } = require('./web-discovery.cjs')

const referencePattern =
  /https?:\/\/[^\s<>"‘’“”]+|(?:doi:\s*)?10\.\d{4,9}\/[^\s<>"‘’“”]+|(?:arxiv:\s*)?(?:\b\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v\d+)?\b|\b[a-z-]+(?:\.[a-z]+)?\/\d{7}(?:v\d+)?)/gi
// A bare URL or a list of identifiers is an import. A URL followed by a
// question is reading material for chat, even if it starts the message.
function referenceList(text) {
  const prose = text.replace(referencePattern, ' ')
  if (prose === text) return false
  const rest = prose.replace(/[\s,;|().]+/g, ' ').trim()
  return /^(?:and )*(?:tag(?:ged)?\b.*|under (?:the )?tag\b.*|and)?$/i.test(rest)
}
function links(text) {
  // A decimal inside a sentence is not an identifier. A prefix, URL or
  // standalone list gives an unambiguous import context.
  const explicit = referenceList(text.replace(/^\/?(?:add|import)\s+/i, ''))
  const tokens = (text.match(referencePattern) || []).filter(
    (t) => explicit || !/^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(t),
  )
  return [
    ...new Set(
      tokens
        .map((s) =>
          s
            .replace(/[.,;!?]+$/, '')
            .replace(/^doi:\s*/i, '')
            .replace(/^arxiv:\s*/i, '')
            .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/)?10\.48550\/arxiv\./i, ''),
        )
        .map((s) => (s.endsWith(')') && !s.includes('(') ? s.slice(0, -1) : s)),
    ),
  ]
}
function allowedPDF(value) {
  try {
    return publicURL(webURL(value).replace(/^http:/, 'https:')).href
  } catch {
    return ''
  }
}
function abstractFrom(inverted) {
  if (!inverted || typeof inverted !== 'object') return ''
  const out = []
  for (const [word, positions] of Object.entries(inverted))
    if (Array.isArray(positions))
      for (const i of positions) if (Number.isInteger(i) && i >= 0 && i < 4000) out[i] = word
  return clean(out.join(' '), 15000)
}
function openAlex(d) {
  const key = doi(d.doi),
    preprint = key.match(/^10\.48550\/arxiv\.((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?)$/i)?.[1]
  const files = [d.best_oa_location, d.primary_location, ...(d.locations || [])]
  const pdf = preprint
    ? 'https://arxiv.org/pdf/' + preprint
    : files.map((v) => allowedPDF(v?.pdf_url)).find(Boolean) || ''
  return {
    title: clean(d.title || d.display_name),
    author: clean(
      (d.authorships || [])
        .map((a) => a.author?.display_name)
        .filter(Boolean)
        .join(' and '),
      5000,
    ),
    year: clean(d.publication_year),
    journal: clean(d.primary_location?.source?.display_name),
    doi: key,
    url: preprint
      ? 'https://arxiv.org/abs/' + preprint
      : webURL(key ? 'https://doi.org/' + key : d.primary_location?.landing_page_url) || webURL(d.id),
    pdf,
    abstract: abstractFrom(d.abstract_inverted_index),
    type: d.type === 'book' ? 'book' : 'article',
    provider: 'OpenAlex',
  }
}
function crossref(d) {
  const key = doi(d.DOI)
  return {
    title: clean(d.title?.[0]),
    author: clean(
      (d.author || [])
        .map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name)
        .filter(Boolean)
        .join(' and '),
      5000,
    ),
    year: clean((d.published || d.issued)?.['date-parts']?.[0]?.[0]),
    journal: clean(d['container-title']?.[0]),
    doi: key,
    url: webURL(key ? 'https://doi.org/' + key : d.URL),
    abstract: clean(d.abstract?.replace(/<[^>]+>/g, ' '), 15000),
    type: d.type === 'proceedings-article' ? 'inproceedings' : 'article',
    pdf: allowedPDF(d.link?.find((l) => l['content-type'] === 'application/pdf')?.URL),
    provider: 'Crossref',
  }
}
async function findTitle(query, get, signal, report, { research = false } = {}) {
  const q = encodeURIComponent(query)
  const endpoints = [
    [
      'OpenAlex',
      'https://api.openalex.org/works?search=' + q + '&per_page=8',
      (data) => data.results.map(openAlex),
    ],
    [
      'Crossref',
      'https://api.crossref.org/works?query.bibliographic=' + q + '&rows=8',
      (data) => data.message.items.map(crossref),
    ],
  ]
  let ok = false
  for (const [name, url, decode] of endpoints) {
    signal.throwIfAborted()
    report('Searching ' + name + ' · ' + query.slice(0, 80))
    try {
      const { data } = await get(url, 6000000, AbortSignal.any([signal, AbortSignal.timeout(10000)]))
      const list = decode(JSON.parse(data.toString())).filter((r) => r.title && r.url)
      ok = true
      // In research, give the reader the actual catalogue hits, including
      // paraphrases. The stricter matcher is for a direct import.
      if (research && list.length) return list
      // Providers can return several unrelated hits for a very specific
      // request. Require title or bibliographic support, not abstract mentions.
      const matches = rankedMatches(
        list.map((item) => ({ ...item, abstract: '', original: item })),
        query,
      )
        .filter((r) => r.confident)
        .map((r) => r.item.original)
      if (matches.length) return matches
    } catch {
      signal.throwIfAborted()
    }
  }
  if (!ok) throw Error('Couldn’t reach OpenAlex or Crossref. Try a DOI, a link or a local PDF.')
  return []
}
async function discover({
  query,
  lookups = [],
  tags = [],
  list,
  report,
  signal,
  get = download,
  signedIn = false,
  allowWeb = true,
  webFirst = false,
  webRequest,
}) {
  const fromText = links(query)
  const requests = fromText.length ? fromText : lookups.map((q) => clean(q, 340)).filter(Boolean)
  if (!requests.length) throw Error('Enter a title, DOI, arXiv ID or web address.')
  if (requests.length > 8) throw Error('Add up to eight papers at a time.')
  const candidates = [],
    warnings = []
  let webSignIn = false
  // Only the original typed phrase may enter the web helper, never an
  // inferred title. Avoid doing multiple live searches for a batch import.
  const web = !fromText.length && signedIn && allowWeb && requests.length === 1
  for (const name of requests) {
    signal.throwIfAborted()
    try {
      let results
      if (fromText.length) {
        report('Looking up ' + name.slice(0, 85) + '…')
        const draft = await lookup(name, (url, max) =>
          get(url, max, AbortSignal.any([signal, AbortSignal.timeout(18000)])),
        )
        results = [
          {
            ...draft,
            provider: draft.doi && !draft.clip ? 'Crossref' : new URL(draft.url).hostname,
          },
        ]
      } else {
        const catalogue = () => findTitle(name, get, signal, report)
        const online = () => findWebPages({ query, signal, report, get, run: webRequest })
        const attempts = web ? (webFirst ? [online, catalogue] : [catalogue, online]) : [catalogue]
        const errors = []
        results = []
        for (const attempt of attempts) {
          signal.throwIfAborted()
          try {
            results = await attempt()
            if (results.length) break
          } catch (err) {
            signal.throwIfAborted()
            errors.push(err.message)
          }
        }
        if (!results.length) {
          warnings.push(...errors)
          if (!errors.length) warnings.push('No publication matched “' + name + '”.')
          if (!signedIn) webSignIn = true
        }
      }
      for (const item of results.slice(0, requests.length > 1 ? 1 : 4)) {
        if (duplicate(candidates, item)) continue
        const existing = duplicate(list, item)
        candidates.push({
          ...item,
          pdf: allowedPDF(item.pdf),
          publicRecord: !item.clip && !item.token,
          tags,
          existing: existing?.id,
          hasPDF: !!existing?.pdfs?.length,
        })
      }
    } catch (e) {
      signal.throwIfAborted()
      warnings.push(name.slice(0, 85) + ' — ' + e.message)
    }
  }
  if (webSignIn) warnings.push('Sign in with ChatGPT to search the wider web, or paste a link.')
  if (signedIn && !allowWeb && !fromText.length && !candidates.length)
    warnings.push('Choose a search service in AI providers for wider web searches, or paste a link.')
  return { kind: 'add', candidates, warnings, webSignIn }
}
module.exports = { discover, findTitle, links, referenceList, openAlex, crossref }
