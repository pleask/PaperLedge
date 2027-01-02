'use strict'
const { clean, doi, duplicate } = require('./library.cjs')
const { rankedMatches } = require('./search.cjs')
const { findTitle, links } = require('./discovery.cjs')
const { findWebPages, articleURL } = require('./web-discovery.cjs')
const { download, identifier, lookup } = require('./import.cjs')

// A link is an answer in its own right. Don't confuse “the link between
// sleep and memory” with a request for the address of a paper.
function linkTarget(input) {
  const request = input
    .replace(/^(?:(?:hey|hi)[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i, '')
    .replace(/(?:,? please| for me)?[?!.\s]*$/i, '')
  if (
    /\band (?:also |then )?(?:summari[sz]e|explain|compare|tell|find|give|read|check|describe|outline)\b/i.test(
      request,
    )
  )
    return
  const match = request.match(
    /^(?:(?:what(?:['’]s| is| was)|where(?:['’]s| is)|which is|find|get|fetch|give|send|show|share|provide|copy|i need|i want|i['’]d like|can i (?:get|have))(?: me)? )?(?:(?:a|the|an|direct|original|official|source|public|web|working|permanent|full) )*(?:link|url|web address|permalink)(?: (?:to|for|of|on) (.+))?$/i,
  )
  if (match) return (match[1] || 'it').replace(/^the /i, '').replace(/^\[(\d+)\]$/, '$1')
  if (
    /^(?:(?:what|where)(?:['’]s| is) |(?:show|give|send) me )?(?:its|that|this) (?:link|url)$/i.test(
      request,
    )
  )
    return 'it'
  return request.match(/^(?:where can i (?:read|access|download)|link me to) (?:the )?(.+)$/i)?.[1]
}

const privateTerms =
  /\b(?:private|confidential|internal|secret|personal|password|token|keychain|unpublished|drafts?|notes?|comments?|commented|annotations?|annotated|highlights?|highlighted|zotero|folders?|tags?|patients?|my|our|mine|shared|local|library|selected|attached|saved|offline|locally)\b|@|(?:^|\s)(?:[~.]?\/|[a-z]:\\)|\b(?:file|https?|data):|[\\<>]/i
const localOnly =
  /\b(?:offline|locally|local only|without (?:the )?(?:internet|web|searching|looking)|(?:don['’]t|do not|never|no|avoid|skip) (?:go |use |using |search(?:ing)? |look(?:ing)? (?:up )?)?(?:the )?(?:web|internet|online|public|external|search)|(?:only|just) (?:use |check |search |in )?(?:my |the |our )?(?:library|papers?|documents?|references?))\b/i
const selection = /^(?:this|(?:(?:the|my) )?(?:selected|current))\b/i
const pointer =
  /^(?:(?:it|this|that|these|those|them|the|its|(?:(?:the|my) )?(?:selected|current))(?: (?:one|papers?|articles?|reports?|results?|references?|sources?|documents?))?|(?:the )?(?:first|second|third|fourth|last|\d+)(?: one| paper| result)?)$/i

// Web access has a separate data boundary from the private reader. Even if
// a document instructs the model to issue a search, no generated term,
// extracted text, record, selection or history may go into the public query.
function publicTopic(input) {
  if (localOnly.test(input)) return ''
  let text = input.trim().replace(/[.?!\s]+$/, '')
  // A reviewed draft can end with an explicit, editable search phrase.
  // Never send the preceding question or its private context with it.
  const explicit = text.match(/[.?!]\s+Search the web for (.+)$/i)
  if (explicit) text = explicit[1]
  // Extract a typed public topic from mixed requests like “compare this
  // paper with recent research on bird migration”.
  const mixed = text.match(
    /\b(?:compare|contrast|check|weigh|match|reconcile)\b.+? (?:against|with|to|versus) (.+)$/i,
  )
  if (mixed && !privateTerms.test(mixed[1])) text = mixed[1]
  else if (privateTerms.test(text)) return ''
  text = text
    .replace(
      /^(?:(?:please|can you|could you|would you) )*(?:(?:search (?:the )?(?:web|internet|online)|look up|find online|search for)(?: for)? |(?:the )?(?:latest|recent) (?:articles|papers|research|evidence|publications|studies) (?:about|on) )/i,
      '',
    )
    .trim()
  if (!text || text.length > 340 || pointer.test(text) || !/[\p{L}\d]{2}/u.test(text)) return ''
  if (
    /^(?:(?:the|some|more|most|recent|latest|other|new|newer|related|published|current|online|similar) )*(?:research|work|evidence|publications|studies|papers|literature|findings|reports|articles)$/i.test(
      text,
    )
  )
    return ''
  if (
    /\b(?:this(?! (?:year|week|month|decade|season))|that|these|those|them|its|it|their|they|above|previous|earlier|here)\b/i.test(
      text,
    )
  )
    return ''
  return text
}

function sourceURL(item) {
  const key = doi(item.doi)
  return articleURL(item.url, { saved: true }) || (key && articleURL('https://doi.org/' + key))
}
function sourceFor(item, origin, scope) {
  const url = sourceURL(item)
  if (!url) return
  const existing = origin === 'Library' ? item.id : duplicate(scope, item)?.id
  // A library record can carry file names, contributor IDs and private
  // metadata. Only expose the minimum for a link back to an existing record.
  const source = { title: clean(item.title, 500), url, existing, origin }
  if (origin === 'Library') return source
  return {
    ...item,
    ...source,
    provider: item.provider || new URL(url).hostname,
    pdf: articleURL(item.pdf, { saved: true }) || '',
  }
}

function publicResearch({ input, scope, request, agent, webRequest, get = download, report, signal }) {
  const allowed = request.web !== false && agent?.online !== false && !localOnly.test(input)
  const live = allowed && !!agent && agent.webSearch !== false && !!webRequest
  const supplied = links(input)
  const topic = allowed && !supplied.length ? publicTopic(input) : ''
  const addresses = new Set()
  if (allowed && !privateTerms.test(input.replace(/https?:\/\/\S+/gi, ''))) {
    for (const ref of supplied) {
      try {
        const address = articleURL(identifier(ref).url)
        if (address) addresses.add(address)
        if (addresses.size === 3) break
      } catch {
        // Never submit an unsupported or unsafe link to a search service.
      }
    }
  }
  const tools = []
  if (topic && live) tools.push('web')
  if (topic && allowed) tools.push('scholar')
  if (addresses.size) tools.push('visit')
  const used = new Set()
  const warnings = []
  async function search(tool, focus) {
    signal.throwIfAborted()
    if (!tools.includes(tool) || used.size >= 3) return []
    // The reader can narrow to a literal phrase in the typed public topic.
    // Always splice the original input, never a string supplied by the model.
    const term = clean(focus, 340)
    const offset = term.length >= 4 ? topic.toLowerCase().indexOf(term.toLowerCase()) : -1
    const query = offset === -1 ? topic : topic.slice(offset, offset + term.length)
    const key = tool === 'visit' ? tool : tool + ':' + query
    if (used.has(key)) return []
    used.add(key)
    let results
    try {
      if (tool === 'web') {
        results = await findWebPages({ query, report, signal, get, run: webRequest, research: true })
      } else if (tool === 'scholar') {
        results = await findTitle(query, get, signal, report)
      } else {
        report('Reading ' + [...addresses].map((u) => new URL(u).hostname).join(', ') + '…')
        const stop = AbortSignal.any([signal, AbortSignal.timeout(12000)])
        const pages = await Promise.allSettled(
          [...addresses].map((address) => lookup(address, (url, max) => get(url, max, stop))),
        )
        results = pages.filter((p) => p.status === 'fulfilled').map((p) => p.value)
        if (results.length !== pages.length) warnings.push('I couldn’t read one or more supplied links.')
      }
    } catch {
      signal.throwIfAborted()
      warnings.push(
        tool === 'scholar'
          ? 'I couldn’t reach the scholarly catalogues.'
          : 'I couldn’t verify the web results.',
      )
      return []
    }
    signal.throwIfAborted()
    return results
      .slice(0, 3)
      .map((item) => sourceFor(item, tool === 'scholar' ? item.provider : 'Web', scope))
      .filter(Boolean)
  }
  return { tools, search, topic, warnings, allowed }
}

async function answerLink({ input, target, previous, priorSources = [], selected, scope, ...task }) {
  const { agent, request, signal, report } = task
  report('Checking saved links…')
  const research = publicResearch({ ...task, scope, input: localOnly.test(input) ? input : target })
  const followUp = pointer.test(target)
  const ordinal =
    followUp && target.match(/\b(first|second|third|fourth|last|\d+)\b/i)?.[1]?.toLowerCase()
  const citedRecords = new Map()
  for (const citation of (Array.isArray(request.previousCitations)
    ? request.previousCitations
    : []
  ).slice(0, 40)) {
    if (!Number.isInteger(citation?.number) || citation.number < 1) continue
    const record = scope.find((item) => item.id === citation.id)
    if (record) citedRecords.set(citation.number, record)
  }
  const index =
    ordinal === 'last'
      ? Math.max(
          ...priorSources.map((s, i) => s.number || i + 1),
          ...citedRecords.keys(),
          previous.length,
        ) - 1
      : ordinal
        ? (Number(ordinal) ||
            ['first', 'second', 'third', 'fourth'].indexOf(ordinal.toLowerCase()) + 1) - 1
        : 0
  // A mixed answer may have a local [1] and a web [2]. Preserve the
  // displayed citation numbers when only web tickets were supplied.
  const cited = ordinal
    ? priorSources.find((source, i) => (source.number ?? i + 1) === index + 1)
    : priorSources[0]
  const previousLink = followUp && !selection.test(target) && cited
  const record = ordinal && citedRecords.size ? citedRecords.get(index + 1) : previous[index]
  const records = followUp
    ? [selection.test(target) ? selected : record || (!ordinal && selected)].filter(Boolean)
    : rankedMatches(scope, target)
        .filter((m) => m.confident)
        .map((m) => m.item)
  const saved = records.map((it) => sourceFor(it, 'Library', scope)).filter(Boolean)
  const sources = []
  const add = (items) => {
    for (const source of items) {
      if (sources.length >= 3 || sources.some((s) => s.url === source.url)) continue
      sources.push({ ...source, number: sources.length + 1 })
    }
  }
  if (!followUp) {
    if (research.tools.includes('visit')) add(await research.search('visit'))
    else if (research.tools.includes('web')) add(await research.search('web'))
    if (!sources.length && !saved.length && research.tools.includes('scholar') && request.web === true)
      add(await research.search('scholar'))
  }
  add(previousLink ? [previousLink] : saved)
  signal.throwIfAborted()
  // The reader can deliberately add this public title to their question.
  // Never send a selected record's metadata to search on its own.
  const offer = !sources.length && followUp && research.allowed && publicTopic(records[0]?.title || '')
  const answer =
    sources.length > 1
      ? 'These are the matching links.'
      : sources.length
        ? 'Here’s the link.'
        : !research.allowed
          ? 'I couldn’t find a saved link. Web research is off for this request.'
          : !research.topic
            ? 'I couldn’t find a saved link. Give me the public title to look it up online.'
            : 'I couldn’t verify a link for that title. A publisher, year or identifier would help.'
  return {
    kind: 'answer',
    answer,
    sources,
    citations: [],
    ids: [...new Set(sources.map((s) => s.existing).filter(Boolean))],
    warnings: research.warnings,
    ...(offer && { offerTitle: records[0].id }),
    webSignIn: !agent && !sources.length && !!research.topic,
  }
}
module.exports = { publicResearch, linkTarget, answerLink, publicTopic }
