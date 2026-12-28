// One parser for Safari's active tab and pasted, non-executed HTML.
function describePage({
  url,
  title,
  meta = [],
  canonical = '',
  selection = '',
  article = '',
  json = [],
}) {
  const trim = (s, n = 1200) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')
  const all = (name) =>
    meta
      .filter(([k]) => k.toLowerCase() === name)
      .map(([, v]) => trim(v, 15000))
      .filter(Boolean)
  const get = (...names) => names.map((k) => all(k)[0]).find(Boolean) || ''
  const address = (s, same = false) => {
    try {
      if (!s) return ''
      const v = new URL(s, url)
      if (
        !['http:', 'https:'].includes(v.protocol) ||
        v.username ||
        v.password ||
        (same && v.origin !== new URL(url).origin)
      )
        return ''
      return v.href
    } catch {
      return ''
    }
  }
  const ld =
    json
      .flatMap((raw) => {
        try {
          const x = JSON.parse(raw)
          return x?.['@graph'] || x
        } catch {
          return []
        }
      })
      .find((obj) => /Article|Posting|Book/i.test(obj?.['@type'])) || {}
  const by = [ld.author]
    .flat()
    .map((a) => (typeof a === 'string' ? a : a?.name))
    .filter(Boolean)
  const source = address(canonical, true) || address(url)
  const aid = source.match(
    /^https?:\/\/(?:(?:www|export)\.)?arxiv\.org\/(?:abs|pdf)\/((?:[a-z.-]+\/)?\d{4,7}(?:\.\d{4,5})?(?:v\d+)?)(?=\.pdf|$|[?#])/i,
  )?.[1]
  const pdf =
    address(get('citation_pdf_url', 'eprints.document_url')) ||
    (aid ? 'https://arxiv.org/pdf/' + aid : /\.pdf($|[?#])/i.test(source) ? source : '')
  const dc = get('citation_doi', 'dc.identifier', 'prism.doi', 'doi', 'bepress_citation_doi')
  const doi =
    dc
      .replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, '')
      .match(/^10\.\d{4,9}\/[^\s?#]+$/i)?.[0] || ''
  const journal = get('citation_journal_title', 'citation_conference_title', 'prism.publicationname')
  const author =
    all('citation_author').join(' and ') ||
    all('dc.creator').join(' and ') ||
    get('author', 'citation_authors') ||
    by.join(' and ')
  const year =
    (
      get(
        'citation_publication_date',
        'citation_date',
        'article:published_time',
        'dc.date',
        'dc.date.issued',
      ) || trim(ld.datePublished)
    ).match(/\b(?:1[4-9]|20)\d\d\b/)?.[0] || ''
  return {
    title: trim(
      get('citation_title', 'og:title', 'dc.title') || ld.headline || ld.name || title || source,
    ),
    author: trim(author, 5000),
    year,
    url: source,
    doi,
    journal,
    abstract: trim(
      get('citation_abstract', 'description', 'og:description', 'dc.description') || ld.description,
      14000,
    ),
    type: pdf || doi || get('citation_title') ? 'article' : 'misc',
    pdf,
    clip: (selection.trim() || article.trim()).slice(0, 40000),
    selection: !!selection.trim(),
  }
}
if (typeof module !== 'undefined') module.exports = { describePage }
