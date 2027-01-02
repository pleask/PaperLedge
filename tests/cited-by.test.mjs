import test from 'node:test'
import assert from 'node:assert/strict'
import { citations, citedBy } from '../desktop/cited-by.cjs'

const target = {
  id: 'A',
  title: 'A study of missing answers',
  author: 'Reed, Lia and Shah, Noor',
  year: '2024',
  doi: '10.1234/denominator.3',
  revision: 'abc',
}
const pages = (...texts) => ({ pages: texts.map((text, page) => ({ page, text, ocr: false })) })
const refs =
  'References [2] Smith 2019. Independent research. [3] L. Reed. A study of missing answers. 2024. [4] A. Brown. Other work. 2021.'
test('a numbered bibliography leads back to only the sentences citing this paper', () => {
  const input = pages(
    'A study design. We changed a scoring rule [3]. This is related work [4].',
    'We checked the existing metrics [1, 2–5]. Neither [13] nor [30] applies.',
    refs,
  )
  const hits = citations(target, input)
  assert.deepEqual(
    hits.map(({ page, kind, quote }) => [page, kind, quote]),
    [
      [0, 'Citation', 'We changed a scoring rule [3].'],
      [1, 'Citation', 'We checked the existing metrics [1, 2–5].'],
    ],
  )
})
test('author-year mentions require a matching entry, skip ambiguous suffixes, and support parentheses', () => {
  const entry = 'Bibliography Reed, L. (2024). A Study of Missing Answers. New Journal.'
  const body =
    'We followed Reed et al. (2024) closely. This was reported before (Reed, 2024). Other estimates (Reed, 2024a) differ.'
  const hits = citations(target, pages(body, entry))
  assert.equal(hits.length, 2)
  assert.match(hits[0].quote, /Reed et al. \(2024\)/)
  assert.equal(hits[1].quote, 'This was reported before (Reed, 2024).')
  assert.deepEqual(
    citations(target, pages(body, 'References Reed, L. (2024). Some different publication.')),
    [],
  )
  assert.equal(
    citations(target, pages(body, entry + ' Reed, L. (2024). Fourth report.'))[0].kind,
    'Bibliography',
  )
})
test('a DOI match is exact and a title without supporting metadata is explicitly tentative', () => {
  assert.deepEqual(citations(target, pages('No. https://doi.org/10.1234/denominator.35')), [])
  assert.deepEqual(citations(target, pages('No. https://doi.org/10.1234/denominator.3.ude')), [])
  assert.equal(
    citations(target, pages('This is a study of missing answers in practice.'))[0].kind,
    'Possible mention',
  )
  assert.equal(
    citations(
      target,
      pages('References Reed (2024) Available at https://doi.org/10.1234/DENOMINATOR.3.'),
    )[0].kind,
    'Bibliography',
  )
})
test('do not conflate an in-text number with the metadata in the next numbered entry', () => {
  const body = 'The comparison uses another sample [12].'
  const entries =
    'References [12] M. Gray. Other work. 2021. [13] L. Reed (2024). A study of missing answers.'
  assert.deepEqual(
    citations(target, pages(body, entries)).map((hit) => hit.kind),
    ['Bibliography'],
  )
})
test('a saved article can give the title in prose and list its numbered reference on the same page', () => {
  const sentence = 'We adapted A study of missing answers [3].'
  const hits = citations(target, pages(sentence + ' ' + refs))
  assert.deepEqual(
    hits.map((hit) => [hit.kind, hit.quote]),
    [['Citation', sentence]],
  )
})
test('a different work with the same title cannot borrow an author and year from the next citation', () => {
  const text = 'We adapted a different method [2].'
  const list =
    'References [2] N. Lane. A study of missing answers. 2019. [3] Reed, L. (2024). Data quality.'
  const hits = citations(target, pages(text, list))
  assert.deepEqual(
    hits.map((hit) => hit.kind),
    ['Bibliography'],
  )
})
test('search excludes the selected record, duplicate bytes, and arbitrary input fields', async () => {
  const item = { ...target, fingerprint: 'exact' }
  const lib = {
    get: () => item,
    items: [item, { id: 'B', title: 'Review' }, { id: 'C', title: 'Copy' }],
  }
  const index = {
    sources: async (old, o) => {
      assert.equal(old, lib)
      assert.equal(o.title, target.title)
      assert.equal(o.doi, target.doi)
      assert.equal(o.refresh, true)
      return {
        limited: true,
        sources: ['A', 'B', 'C'].map((id) => ({
          id,
          document: 'article.pdf',
          sha256: id === 'C' ? 'exact' : 'source',
          ...pages('The method was published previously [3].', refs),
        })),
      }
    },
  }
  const ac = new AbortController()
  const result = await citedBy(lib, 'A', index, ac.signal)
  assert.equal(result.limited, true)
  assert.deepEqual(
    result.results.map((h) => h.id),
    ['B'],
  )
  assert.deepEqual(result.results[0], {
    id: 'B',
    title: 'Review',
    document: 'article.pdf',
    sha256: 'source',
    page: 0,
    ocr: false,
    quote: 'The method was published previously [3].',
    kind: 'Citation',
  })
  ac.abort()
  await assert.rejects(citedBy(lib, 'A', index, ac.signal), { name: 'AbortError' })
})

test('a historical year allows the same verified citation as a recent year', () => {
  const hits = citations(
    { ...target, year: '1894' },
    pages('A historical observation (Reed, 1894).', refs.replace('2024', '1894')),
  )
  assert.equal(hits[0].kind, 'Citation')
})
test('unfamiliar markers need exact, unique entry and body offsets', async () => {
  const { assistedCitations } = await import('../desktop/cited-by.cjs')
  const entry = '〔XIV〕L. Reed. A study of missing answers. 2024.'
  const quote = 'Véase también 〔XIV〕.'
  const find = async (text, first = { entry, marker: 'XIV' }) => {
    const model = {
      request: async ({ prompt }) => (prompt.startsWith('Locate') ? first : { matches: [0, 999, 0] }),
    }
    return assistedCitations(target, pages(text, entry), model, new AbortController().signal)
  }
  const [hit] = await find(quote)
  assert.equal(hit.entry, entry)
  assert.equal(hit.quote, quote)
  assert.equal(hit.page, 0)
  assert.equal(hit.entryPage, 1)
  assert.equal(hit.kind, 'Possible citation')
  assert.deepEqual(await find(quote, { entry: 'Made up ' + entry, marker: 'XIV' }), [])
  assert.deepEqual(await find('See [XIVa].'), [])
  assert.deepEqual(await find('No evidence here.'), [])
})
