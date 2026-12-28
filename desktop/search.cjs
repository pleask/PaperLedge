'use strict'
// Used in both the main process and the suggestions worker. Local search never
// fetches a URL or sends library data to a service.
const fold = (s = '') =>
  String(s)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[’']s\b/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const stop = new Set(
  'a an the of in to and for on or by is it this about was with paper papers work study studies article articles references library find get me please show my that which wrote who from where i they we their all using use related looking some remember something one what do did can could would will you called titled named read published written'.split(
    ' ',
  ),
)
// Keep a word like "report" if it is the entire query. It is usually a
// description of the medium in "the recent blog post about ...".
const media = new Set(
  'report reports research review web website webpage page blog blogpost post posts entry new latest recent recently saved link piece'.split(
    ' ',
  ),
)
const words = (text) => fold(text).split(' ').filter(Boolean)
const lookup =
  /^(?:(?:hey\s+)?(?:can|could|would|will)\s+you\s+)?(?:please\s+)?\/?(?:find(?:\s+me)?|search(?:\s+(?:my\s+)?library)?(?:\s+for)?|show(?:\s+me)?|look for|look up|pull up|locate|open|add)(?:\s+|[.…]*$)/i
const titleQuestion =
  /^(?:what(?:['’]s| is| was)|which is) (?:the )?(?:name|title|link|url) (?:of|for|to) /i
function titleQuery(text) {
  let q = text.trim()
  if (lookup.test(q)) {
    q = q
      .replace(lookup, '')
      .replace(/^(?:online|(?:on )?(?:the )?(?:web|internet))(?: for)?\s*:?\s+/i, '')
      .replace(/ (?:online|on (?:the )?(?:web|internet))[.!?]*$/i, '')
  }
  return q
    .replace(titleQuestion, '')
    .replace(/\s+(?:please|for me)[?!.]*$/i, '')
    .trim()
}

// Treat a pasted address as an identifier. Similar-looking blog paths often
// share the domain, publication date and a number of generic words.
function address(text) {
  if (!/^(?:https?:\/\/|(?:[\w-]+\.)+[a-z]{2,}\/)\S+$/i.test(text)) return
  try {
    const link = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
    const host = link.hostname.replace(/^www\./, '')
    const pathname = link.pathname.replace(/\/+$/, '')
    const decoded = decodeURIComponent(pathname)
    const slug = fold(
      decoded
        .split('/')
        .at(-1)
        .replace(/^\d{4}[-_]\d\d[-_]\d\d[-_]/, '')
        .replace(/\.(?:html?|php|pdf)$/i, ''),
    )
    for (const k of [...link.searchParams.keys()])
      if (/^utm_|^(?:fbclid|gclid)$/i.test(k)) link.searchParams.delete(k)
    link.searchParams.sort()
    const arxiv =
      /^(?:export\.)?arxiv\.org$/.test(host) && pathname.match(/^\/(?:abs|pdf)\/(.+?)(?:\.pdf)?$/i)
    const key = arxiv
      ? 'arxiv:' + arxiv[1].replace(/v\d+$/i, '').toLowerCase()
      : host + (link.port ? ':' + link.port : '') + pathname + link.search
    return { host, pathname: decoded, slug, key }
  } catch {
    return
  }
}
const initials = (terms) => terms.map((w) => w[0]).join('')
const cache = new WeakMap()
function index(item) {
  if (cache.has(item)) return cache.get(item)
  const title = fold(item.title)
  const titleWords = words(title)
  const url = address(item.url || '')
  const organisations = new Set()
  // Use the identity of the site even when a named byline replaces it.
  // A source can be recorded under its short name or under its full name.
  const source = [item.author, item.journal, item.organization]
  for (const name of source.filter(Boolean)) {
    const tokens = words(name).filter((t) => !stop.has(t))
    if (tokens.length >= 3 && tokens.length <= 8) organisations.add(initials(tokens))
    else if (/^[A-Z]{3,8}$/.test(name)) organisations.add(fold(name))
  }
  const host = url?.host.split('.') || []
  if (host.length > 1)
    organisations.add(
      host.at(host.length >= 3 && /\.(?:co|ac|gov|org)\.[a-z]{2}$/.test(url.host) ? -3 : -2),
    )
  const aliases = [
    item.repaired?.original,
    url?.slug,
    ...(Array.isArray(item.aliases) ? item.aliases : []),
  ]
    .filter(Boolean)
    .map(fold)
  const heading = [
    ...source,
    ...organisations,
    ...aliases,
    item.year,
    item.ref,
    item.doi,
    url?.host,
    url?.pathname,
    ...(item.tags || []),
    ...(item.folders || []),
  ]
    .filter(Boolean)
    .map(fold)
    .join(' ')
  const result = {
    title,
    heading,
    organisations,
    aliases,
    url: url?.key,
    acronym: initials(titleWords.filter((w) => !stop.has(w) && w !== 'research')),
    fullAcronym: initials(titleWords),
    abstract: fold(item.abstract),
    titleWords,
    metaWords: words(heading),
  }
  cache.set(item, result)
  return result
}
// Bounded optimal string alignment distance. A swapped pair counts as one typo.
function similar(a, b) {
  const k = a.length >= 8 ? 2 : 1
  if (a.length < 4 || b.length < 4 || a.length > 44 || Math.abs(a.length - b.length) > k) return false
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i),
    prev2
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        n = Math.min(n, prev2[j - 2] + 1)
      row.push(n)
      best = Math.min(best, n)
    }
    if (best > k) return false
    prev2 = prev
    prev = row
  }
  return prev[b.length] <= k
}
function termScore(d, t) {
  if (d.organisations.has(t)) return 15
  if (d.titleWords.includes(t)) return 12
  if (d.metaWords.includes(t)) return 10
  if (t.length >= 2 && (d.acronym === t || d.fullAcronym === t)) return 10
  if (d.title.includes(t)) return 8
  if (d.heading.includes(t)) return 7
  if (t.length < 3) return 0
  if (/^\d+$/.test(t)) return d.abstract.includes(t) ? 4 : 0
  if (d.titleWords.some((w) => similar(t, w))) return 6
  if (d.metaWords.some((w) => similar(t, w))) return 5
  return d.abstract.includes(t) ? 4 : 0
}
// An organisation written out in the request can match the initials used
// in the byline or hostname, even if only the short form was saved.
function queryAliases(terms) {
  const spans = new Map()
  for (let i = 0; i < terms.length; i++) {
    for (let n = 3; n <= 8 && i + n <= terms.length; n++) {
      const part = terms.slice(i, i + n)
      spans.set(initials(part), new Set(part))
    }
  }
  return spans
}
function rankedMatches(list, query, { loose = false } = {}) {
  const text = String(query || '').trim()
  const phrase = fold(text)
  if (!phrase) return list.map((item) => ({ item, score: 0, confident: false }))
  const identifier = address(text)
  const terms = [...new Set(words(phrase))].slice(0, 24)
  const key = terms.filter((t) => !stop.has(t))
  const main = key.filter((t) => !media.has(t))
  const tokens = main.length ? main : key.length ? key : terms
  const aliases = queryAliases(key)
  const results = []
  const years = tokens.filter((t) => /^(?:18|19|20)\d\d$/.test(t))
  for (const item of list) {
    const d = index(item)
    if (identifier && (identifier.pathname || /^https?:/i.test(text))) {
      if (
        identifier.key === d.url ||
        (/^(?:dx\.)?doi\.org$/.test(identifier.host) &&
          identifier.pathname.slice(1).toLowerCase() === item.doi?.toLowerCase())
      )
        results.push({ item, score: 2000, confident: true, exact: true })
      continue
    }
    if (
      !loose &&
      years.length &&
      item.year &&
      !years.some(
        (y) =>
          item.year === y ||
          d.title.includes(y) ||
          item.doi?.includes(y) ||
          item.url?.includes(y) ||
          item.ref?.includes(y),
      )
    )
      continue
    let hits = 0,
      score = 0,
      strong = 0,
      reliable = 0
    let expansion
    for (const org of d.organisations)
      if (aliases.has(org)) {
        expansion = aliases.get(org)
        break
      }
    // A full organisation name is one clue, however many words it contains.
    // Its initials alone mustn't outweigh the subject of the user's query.
    const relevant = expansion ? tokens.filter((token) => !expansion.has(token)) : tokens
    const count = relevant.length + (expansion ? 1 : 0)
    if (expansion) {
      hits = strong = 1
      reliable = 1
      score = 15
    }
    for (const token of relevant) {
      const n = termScore(d, token)
      if (n) {
        hits++
        score += n
        if (n >= 10) strong++
        if (n >= 10 || (n >= 5 && token.length >= 5)) reliable++
      }
    }
    const exact = d.title === phrase || d.aliases.includes(phrase)
    const whole = d.title.includes(phrase) || d.heading.includes(phrase) || d.abstract.includes(phrase)
    if (!whole && (!hits || (!loose && hits < Math.ceil(count * 0.6)))) continue
    if (d.title === phrase) score += 1000
    else if (exact) score += 500
    else if (d.organisations.has(phrase)) score += 115
    else if (d.title.includes(phrase)) score += 85
    else if (d.heading.includes(phrase)) score += 60
    else if (whole) score += 20
    const confident = exact || (reliable === count && (strong > 0 || count >= 2))
    results.push({ item, score: score + hits * 6, confident, exact })
  }
  return results.sort((a, b) => b.score - a.score)
}
function rank(list, query, options) {
  return rankedMatches(list, query, options).map((r) => r.item)
}
// Only the preview drops a leading command. Keep punctuation for URLs,
// identifiers and apostrophes. Send the original prompt on Enter.
function suggestionQuery(text) {
  if (/[\r\n]/.test(text) || text.length > 240) return ''
  const query = titleQuery(text)
  return fold(query).length >= 2 ? query : ''
}

// This only decides whether the UI may *offer* a separate public lookup.
function lookupPhrase(text) {
  const q = suggestionQuery(text)
  if (
    !q ||
    q.length < 8 ||
    /(?:https?:\/\/|www\.|\bdoi:|\barxiv:|\b10\.\d{4,9}\/|\b\d{4}\.\d{4,5}\b|@|(?:^|\s)(?:[~.]?\/|[A-Za-z]:\\)|file:|[?])/i.test(
      q,
    )
  )
    return ''
  if (
    /^(?:please |can you |could you |would you |how |what |which |why |where |when |who |is |do |does |did |has |are |summari[sz]e |compare |explain |tag |save |note |edit |fix |repair |import |export |ask |delete |remove |attach |copy |write |check |new chat)/i.test(
      q,
    )
  )
    return ''
  if (
    /\b(?:these|those|this|them|my|our|their|library|folder|results?|notes?|comments?|commented|annotations?|annotated|highlights?|highlighted|added|shared|selected|zotero|tags?)\b/i.test(
      q,
    )
  )
    return ''
  const tokens = words(q)
  // A person's name and the start of a verb can look like a title while
  // typing “find papers Robin com…”. Keep topic searches such as “papers on
  // high performance computing” out of this check.
  if (
    /^(?:all\s+)?(?:the\s+)?(?:papers|articles|references|reports|posts|documents)\s+(?!(?:on|about|by|for|with|related)\b)\S+\s+/i.test(
      q,
    ) &&
    ['has', 'have', 'had', 'commented', 'highlighted', 'annotated'].some((word) =>
      word.startsWith(tokens.at(-1)),
    )
  )
    return ''
  const terms = tokens.filter((t) => !stop.has(t) && !media.has(t))
  return terms.length >= 2 && terms.join('').length >= 8 ? q : ''
}
function chosenNumber(text) {
  const ordinal = text
    .trim()
    .match(
      /^(?:(?:add|save|open|show(?: me)?|import)\s+)?(?:the\s+)?(?:paper\s+|result\s+|option\s+)?(?:#?([1-8])(?:st|nd|rd|th)?|(first|second|third|fourth|fifth|sixth|seventh|eighth))(?:\s+(?:one|paper|result|option))?[.!]?$/i,
    )
  if (!ordinal) return -1
  return ordinal[1]
    ? +ordinal[1] - 1
    : 'first second third fourth fifth sixth seventh eighth'.split(' ').indexOf(ordinal[2].toLowerCase())
}
module.exports = {
  rank,
  rankedMatches,
  fold,
  similar,
  chosenNumber,
  suggestionQuery,
  lookupPhrase,
  titleQuestion,
}
