import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import { hash } from '../desktop/library.cjs'
import { metadataProposal } from '../desktop/metadata.cjs'
import { repairReferences } from '../desktop/repair.cjs'

const url = 'https://meru.example/assessment-and-results-2025.pdf'
const title = 'Longitudinal Assessment of Bird Populations'
const item = { id: 'entry', revision: 'v1', pdfs: ['paper.pdf'], type: 'article', url, title: url }
const request = {
  text: 'Fix metadata',
  selected: item.id,
  ids: [item.id],
  scope: 'item',
  revision: item.revision,
  fixMetadata: true,
}
const first =
  title +
  '\nDate: December 22, 2025\nAuthors: , ,\nAnn Reed Ian Lee Mei Tan\nResearch report by MERU\nExecutive summary\nPRIVATE BODY'
const byline = 'Ann Reed, Ian Lee, Mei Tan'
const pdf = { pages: [first, 'PRIVATE APPENDIX'], title, byline }
const reader = (page = pdf) => ({ pdf: async () => '/private/path', readPage: async () => page })
const expected = {
  title,
  author: 'Ann Reed and Ian Lee and Mei Tan',
  year: '2025',
  type: 'techreport',
  institution: 'MERU',
}
test('an explicit Fix checks only the selected PDF credits and limits the agent to supported values', async () => {
  const calls = []
  const progress = []
  const agent = {
    request: async (opts) => {
      calls.push(opts)
      return {
        title,
        authors: byline.split(', '),
        year: '2025',
        report: true,
        institution: 'Invented',
        doi: '10.0000/fake',
        ref: 'hijack',
        notes: 'hijack',
      }
    },
  }
  const record = {
    ...item,
    url: url + '?secret=token',
    notes: ['PRIVATE NOTES'],
    abstract: 'PRIVATE ABSTRACT',
    pdfs: ['a.pdf', 'b.pdf'],
  }
  const lib = {
    ...reader(),
    pdf: (id, i) => {
      assert.equal(id, item.id)
      assert.equal(i, 1)
      return '/private/path'
    },
  }
  const result = await metadataProposal(lib, record, {
    request: { ...request, pdfIndex: 1 },
    agent,
    report: (v) => progress.push(v),
    get: () => assert.fail('no public lookup needed'),
  })
  assert.deepEqual(result.fields, expected)
  assert.match(result.source, /ChatGPT/)
  assert.equal(calls.length, 1)
  assert.match(calls[0].prompt, /Ann Reed/)
  assert.doesNotMatch(calls[0].prompt, /PRIVATE|private\/path|secret|token/)
  assert.equal(calls[0].schema.additionalProperties, false)
  assert.ok(progress.some((s) => s.includes('ChatGPT')))
})
test('an unlabelled byline requires a real agent match, and the model cannot invent missing fields', async () => {
  const plain = reader({
    pages: [
      title + '\nAnne Taylor, Ko Garcia\nCurrent Ornithology • July 2024\nAbstract\nPrivate data.',
    ],
  })
  const fix = (answer) =>
    metadataProposal(plain, item, { request, agent: { request: async () => answer } })
  assert.equal(await metadataProposal(plain, item, { request }), undefined)
  const good = await fix({
    title,
    authors: ['Anne Taylor', 'Ko Garcia'],
    year: '2024',
    journal: 'Current Ornithology',
  })
  assert.deepEqual(good.fields, {
    title,
    author: 'Anne Taylor and Ko Garcia',
    year: '2024',
    journal: 'Current Ornithology',
  })
  const partial = await fix({
    title,
    authors: ['Anne Taylor', 'Another Author'],
    year: '2013',
    journal: 'Not a listed journal',
    report: true,
    institution: 'Wrong publisher',
    doi: '10.1234/context',
  })
  assert.deepEqual(partial.fields, { title })
  assert.equal(await fix({ title: 'An invented title', authors: ['Made Up'], year: '2002' }), undefined)
  assert.equal(
    await metadataProposal(
      reader(),
      { ...item, title: 'Different, manually curated work' },
      { request },
    ),
    undefined,
  )
})
const doi = '10.1234/fieldwork'
const journal = 'Journal of Field Studies'
const author = 'Anne Taylor and Ko Garcia and Pat Hill'
const catalogue =
  (changes = {}) =>
  async () => ({
    data: Buffer.from(
      JSON.stringify({
        message: {
          DOI: doi,
          title: [title],
          author: author.split(' and ').map((name) => ({ name })),
          published: { 'date-parts': [[2024]] },
          'container-title': [journal],
          abstract: 'PRIVATE ABSTRACT',
          ...changes,
        },
      }),
    ),
  })
test('Fix asks the agent to identify an unfamiliar download and accept or reject a full DOI record', async () => {
  const saved = { ...item, title: 'export_19C11.r2', doi, pdfs: [], url: url + '?secret=token' }
  const calls = []
  const fix = (answer, record = saved) =>
    metadataProposal({}, record, {
      request,
      get: catalogue(),
      agent: {
        request: async (options) => {
          calls.push(options)
          return { title, placeholderTitle: true, useRecord: true, ...answer }
        },
      },
    })
  const result = await fix()
  assert.equal(calls.length, 1)
  assert.match(calls[0].prompt, /export_19C11.r2/)
  assert.match(calls[0].prompt, /Journal of Field Studies/)
  assert.doesNotMatch(calls[0].prompt, /PRIVATE|secret|token/)
  assert.deepEqual(result.fields, { title, author, year: '2024', journal })
  assert.equal(result.source, 'Crossref with ChatGPT')
  assert.equal(await fix({ useRecord: false }), undefined)
  assert.equal(await fix({ placeholderTitle: false }), undefined)
  assert.equal(await fix({ title: 'Different publication' }), undefined)
  assert.equal(await fix({}, { ...saved, manualTitle: true }), undefined)
})
test('a complete DOI match still goes to the reader, which can reject the catalogue credits', async () => {
  const saved = { ...item, title: 'Anywhere-' + hash(url).slice(0, 24), doi }
  const doc = reader({ title, pages: [title + '\nAnne Taylor'] })
  const calls = []
  const agent = {
    request: async ({ prompt }) => {
      calls.push(JSON.parse(prompt.split('\n').at(-1)))
      return { title, authors: ['Anne Taylor'], placeholderTitle: true, useRecord: false }
    },
  }
  const result = await metadataProposal(doc, saved, { request, get: catalogue(), agent })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].citation.author, author)
  assert.equal(calls[0].lines[0], title)
  assert.deepEqual(result.fields, { title, author: 'Anne Taylor' })
  assert.equal(result.source, 'PDF first page with ChatGPT')
})
test('the agent can read across author columns, with each complete name verified on the page', async () => {
  const lines = [
    title,
    'Anne Taylor',
    'West College',
    'Pat Hill',
    'South College',
    'Ko Garcia',
    'East College',
    'Abstract',
    'PRIVATE BODY',
  ]
  const tops = [0.1, 0.2, 0.22, 0.3, 0.32, 0.2, 0.22, 0.4, 0.45]
  const doc = reader({
    pages: [lines.join('\n')],
    opening: lines.map((text, i) => ({ text, top: tops[i] })),
  })
  let prompt
  const fix = (authors) =>
    metadataProposal(
      doc,
      { ...item, title: 'export_19C11.r2' },
      {
        request,
        agent: {
          request: async (options) => {
            prompt = options.prompt
            return { title, placeholderTitle: true, authors, year: '2001', journal }
          },
        },
      },
    )
  const result = await fix(author.split(' and '))
  assert.deepEqual(result.fields, { title, author })
  assert.match(prompt, /\[200,"Anne Taylor"\]/)
  assert.match(prompt, /\[200,"Ko Garcia"\]/)
  assert.doesNotMatch(prompt, /PRIVATE/)
  for (const names of [
    ['Anne Taylor', 'Ko Gar'],
    ['Anne Taylor', 'Absent Name'],
    ['Pat Hill', 'Pat Hill'],
  ])
    assert.deepEqual((await fix(names)).fields, { title })
})
test('signed-out recovery verifies the source URL and DOI without knowing the publisher', async () => {
  const saved = { ...item, title: 'Anywhere-' + hash(url).slice(0, 24), doi, pdfs: [] }
  const recover = (changes, record = saved) =>
    metadataProposal({}, record, { request, get: catalogue(changes) })
  assert.deepEqual((await recover()).fields, { title, author, year: '2024', journal })
  assert.equal(await recover({}, { ...saved, url: url + '?different' }), undefined)
  for (const changes of [
    { DOI: undefined },
    { DOI: '10.8888/other' },
    { title: 'Malformed' },
    { title: ['Untitled'] },
  ])
    assert.equal(await recover(changes), undefined)
})
test('lookup failure falls back to locally checked metadata and preserves populated fields', async () => {
  const agent = {
    request: async () => {
      throw Error('offline')
    },
  }
  const result = await metadataProposal(reader(), item, { request, agent })
  assert.deepEqual(result.fields, expected)
  assert.doesNotMatch(result.source, /ChatGPT/)
  const curated = { ...item, title, author: 'J. Researcher', year: '2022', type: 'book', ref: 'custom' }
  assert.equal(await metadataProposal(reader(), curated, { request, agent }), undefined)
})
test('cancelling, stale edits and scope mistakes cannot cause an update', async () => {
  const c = new AbortController()
  const calls = []
  const lib = {
    ...reader(),
    items: [item],
    repair: async () => {
      calls.push('write')
      return true
    },
  }
  const agent = {
    request: async () => {
      calls.push('agent')
      c.abort()
      return { title }
    },
  }
  for (const bad of [
    { revision: 'stale' },
    { revision: undefined },
    { ids: [] },
    { selected: 'other' },
    { ids: ['entry', 'other'] },
    { scope: 'library' },
    { text: 'Fix all titles' },
  ])
    await assert.rejects(repairReferences({ lib, request: { ...request, ...bad }, agent }), /Refresh/)
  assert.deepEqual(calls, [])
  await assert.rejects(repairReferences({ lib, request, agent, signal: c.signal }), /abort/i)
  assert.deepEqual(calls, ['agent'])
})
test('an unattached PDF is checked in a disposable folder, with no permanent download', async () => {
  const data = Buffer.from('%PDF-1.4\nsample')
  const link = { ...item, pdfs: [] }
  let temp, visited
  const lib = {
    readPage: async (path) => {
      temp = path
      assert.deepEqual(await readFile(path), data)
      return pdf
    },
  }
  const get = async (target) => {
    visited = target
    return { data, url }
  }
  const result = await metadataProposal(lib, link, { request, get })
  assert.deepEqual(result.fields, expected)
  assert.equal(visited, url)
  await assert.rejects(access(temp), /ENOENT/)
  visited = undefined
  for (const address of [
    'http://example.org/document',
    'https://localhost/doc',
    'https://127.0.0.1/paper.pdf',
    url + '?signature=private',
  ]) {
    assert.equal(await metadataProposal(lib, { ...link, url: address }, { request, get }), undefined)
  }
  assert.equal(visited, undefined)
})
test('source HTML must match the selected paper and cannot replace a curated byline', async () => {
  const link = { ...item, url: 'https://example.org/paper', pdfs: [], author: 'Curated Byline' }
  const get = async (url) => ({
    url,
    data: Buffer.from(
      '<meta name="citation_title" content="' +
        title +
        '"><meta name="citation_author" content="A. Reader"><meta name="citation_publication_date" content="2025"><meta name="citation_doi" content="10.1234/paper">',
    ),
  })
  const result = await metadataProposal({}, link, { request, get })
  assert.deepEqual(result.fields, { title, year: '2025', doi: '10.1234/paper' })
  assert.equal(
    await metadataProposal({}, { ...link, title: 'A different publication' }, { request, get }),
    undefined,
  )
})

test('a title containing a year or organisation is not evidence for the publication credits', async () => {
  const subject = 'Mortality in 2022 according to the Global Survey'
  const local = reader({ pages: [subject + '\nAbstract\n2025 is not a publication date either.'] })
  const result = await metadataProposal(local, item, {
    request,
    agent: {
      request: async () => ({
        title: subject,
        year: '2022',
        journal: 'Global Survey',
        authors: ['Global Survey'],
      }),
    },
  })
  assert.deepEqual(result.fields, { title: subject })
})
test('group and ordinary title repairs do not send pages to the agent', async () => {
  const calls = []
  const lib = { ...reader(), items: [item], repair: async () => false }
  const agent = {
    request: async ({ prompt }) => {
      calls.push(prompt)
      return { title }
    },
  }
  for (const text of ['Fix this title', 'Fix these references', 'Fix this reference']) {
    await repairReferences({
      lib,
      request: { text, scope: 'item', ids: [item.id], selected: item.id },
      agent,
    })
  }
  assert.deepEqual(calls, [])
})
test('a saved snapshot is checked without refetching a page or reading any notes', async () => {
  const calls = []
  const web = {
    ...item,
    url: 'https://example.org/fieldwork',
    title,
    pdfs: [],
    snapshots: ['a.html', 'b.html'],
    type: 'misc',
  }
  const lib = {
    savedText: async (id, n) => {
      calls.push([id, n])
      return title + ' Anne Taylor and Ko Garcia July 2024'
    },
  }
  const result = await metadataProposal(lib, web, {
    request: { ...request, snapshotIndex: 1 },
    agent: { request: async () => ({ title, authors: ['Anne Taylor', 'Ko Garcia'], year: '2024' }) },
    get: async () => {
      calls.push('network')
    },
  })
  assert.deepEqual(result.fields, { author: 'Anne Taylor and Ko Garcia', year: '2024' })
  assert.deepEqual(calls, [[item.id, 1]])
  assert.match(result.source, /Saved webpage/)
})

test('disabling chat web research keeps metadata requests off public catalogues', async () => {
  const contacted = []
  const record = { ...item, doi: '10.1234/fixture' }
  const result = await metadataProposal(reader(), record, {
    request: { web: false },
    get: async (url) => {
      contacted.push(url)
      throw Error('Network disabled')
    },
  })
  assert.equal(result.fields.title, title)
  assert.deepEqual(contacted, [])
})

test('short printed titles, a Ming-era date and a Chinese byline survive verification', async () => {
  const recover = async (author, year) =>
    metadataProposal(reader({ pages: ['海上贸易\n李明\n刊行 1480 年'] }), item, {
      request,
      agent: {
        request: async () => ({ title: '海上贸易', placeholderTitle: true, authors: [author], year }),
      },
    })
  const proposal = await recover('李明', '1480')
  assert.deepEqual(proposal.fields, { title: '海上贸易', author: '李明', year: '1480' })
  assert.equal(proposal.evidence.year, '刊行 1480 年')
  assert.deepEqual((await recover('虚构', '1499')).fields, { title: '海上贸易' })
})

test('a reviewed correction is a one-use proposal bound to the exact library, revision and model', async () => {
  const { repairReview } = await import('../desktop/repair.cjs')
  const queue = repairReview()
  const saved = []
  const record = { ...item }
  const lib = {
    get: () => record,
    repair(...args) {
      saved.push(args)
      return true
    },
  }
  const offer = () =>
    queue.stage(lib, 'reader', record, { fields: { title, year: '2025' }, source: 'First page' })
  const pending = offer()
  assert.equal(pending.changes[0].before, url)
  assert.equal(saved.length, 0)
  pending.changes[0].after = 'Forged'
  await queue.confirm(lib, 'reader', pending.ticket)
  assert.equal(saved[0][2].title, title)
  await assert.rejects(queue.confirm(lib, 'reader', pending.ticket), /expired/)
  await assert.rejects(queue.confirm(lib, 'other', offer().ticket), /expired/)
  await assert.rejects(queue.confirm({ ...lib }, 'reader', offer().ticket), /expired/)
  const stale = offer()
  record.revision = 'v2'
  await assert.rejects(queue.confirm(lib, 'reader', stale.ticket), /changed/)
  assert.equal(saved.length, 1)
})
