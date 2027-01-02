import test from 'node:test'
import assert from 'node:assert/strict'
import { command, parseInput } from '../desktop/command.cjs'
import { findWebPages } from '../desktop/web-discovery.cjs'
import { codexFlags } from '../desktop/rank.cjs'

const title = 'Independent Assessment of Anthropic’s Agent Control and Monitoring Systems'
const short = 'METR Anthropic control assessment'
const url = 'https://metr.org/blog/2026-12-22-anthropic-control-assessment/'
const fixture = (url, headline = title) => ({
  url,
  data: Buffer.from(
    '<title>Site name</title><meta name="citation_title" content="' +
      headline +
      '"><meta name="citation_author" content="METR"><meta name="citation_publication_date" content="2026-12-22"><p>Example article text</p>',
  ),
})
const signal = new AbortController().signal
const report = () => {}
const unexpected = () => assert.fail('Unexpected external lookup')
const agent = { request: unexpected }
const pages =
  (...results) =>
  async ({ searchStatus }) => {
    searchStatus('reviewing')
    return { pages: results }
  }
const request = (text, extra) =>
  command({
    lib: { items: [] },
    request: { text },
    agent,
    report,
    signal,
    get: unexpected,
    webRequest: unexpected,
    ...extra,
  })
const catalogues = async (target) => {
  const host = new URL(target).hostname
  const record = {
    title: 'Different news',
    id: 'https://openalex.org/W1',
    abstract_inverted_index: { METR: [0], Anthropic: [1], control: [2], assessment: [3] },
  }
  if (host === 'api.openalex.org') return { data: Buffer.from(JSON.stringify({ results: [record] })) }
  if (host === 'api.crossref.org')
    return {
      data: Buffer.from(
        JSON.stringify({
          message: { items: [{ title: ['Security of operational controls'], DOI: '10.1111/fixture' }] },
        }),
      ),
    }
  return unexpected()
}
test('only explicitly public commands use the live web, separate from private agent turns', () => {
  for (const input of [
    'Find online ' + short,
    'Search the web for ' + short,
    'Can you find ' + short + ' online?',
    'Please look up online ' + short,
  ]) {
    const parsed = parseInput(input)
    assert.equal(parsed.kind, 'web', input)
    assert.equal(parsed.target, short)
  }
  assert.equal(parseInput('Find ' + title).kind, 'search')
  assert.equal(parseInput('/find online learning').kind, 'search')
  for (const local of [
    'find web pages on deployment',
    'find my notes about this online',
    'find web articles in our library',
    'search my library for articles about learning online',
    'find report drafts and do not search online',
  ])
    assert.equal(parseInput(local).kind, 'search', local)
  assert.equal(parseInput('Add a note: search the web for this article').kind, 'note')
  assert.equal(parseInput('Search the web for ' + short, 'search').kind, 'search')
  assert.ok(codexFlags().includes('web_search="disabled"'))
  assert.ok(codexFlags([]).includes('web_search="live"'))
  assert.ok(!codexFlags([]).some((flag) => flag.includes('allowed_domains')))
  assert.ok(codexFlags(['example.org']).includes('tools.web_search.allowed_domains=["example.org"]'))
})
test('a live lookup uses the typed public title only and previews verified HTML without adding it', async () => {
  const inputs = [],
    requests = []
  const lib = {
    items: [
      { id: 'private', title: 'Confidential meeting', url: 'https://example.org/private', pdfs: [] },
    ],
  }
  const result = await request('', {
    request: {
      text: short + ' and tag it Internal',
      mode: 'web',
      selected: 'private',
      notes: true,
      history: [{ user: 'private detail' }],
    },
    lib,
    webRequest: async (options) => {
      inputs.push(options.prompt)
      return pages({
        title: title + ' - METR',
        url: url + '?utm_campaign=search#results',
        author: 'Invented',
      })(options)
    },
    get: async (u) => {
      requests.push(u)
      return fixture(u)
    },
  })
  assert.equal(inputs.length, 1)
  assert.deepEqual(JSON.parse(inputs[0].split('\n').at(-1)), { query: short })
  assert.doesNotMatch(inputs[0], /Confidential meeting|private detail|example.org|Internal/i)
  assert.deepEqual(requests, [url])
  assert.equal(result.kind, 'add')
  assert.deepEqual(result.warnings, [])
  assert.equal(result.candidates.length, 1)
  const [record] = result.candidates
  assert.equal(record.title, title)
  assert.equal(record.author, 'METR')
  assert.equal(record.year, '2026')
  assert.equal(record.provider, 'metr.org')
  assert.deepEqual(record.tags, ['Internal'])
  assert.match(record.snapshot.html, /Example article text/)
  assert.equal(lib.items.length, 1)
})
test('weak catalogue hits fall through to the web with the original user terms', async () => {
  const inputs = [],
    requests = []
  const result = await request('/add METR Anthropic monitoring systems', {
    agent: { request: async () => ({ lookups: [short] }) },
    webRequest: async (options) => {
      inputs.push(JSON.parse(options.prompt.split('\n').at(-1)).query)
      return pages({ url, title })(options)
    },
    get: async (u) => {
      requests.push(new URL(u).hostname)
      return u === url ? fixture(u) : catalogues(u)
    },
  })
  assert.deepEqual(inputs, ['METR Anthropic monitoring systems'])
  assert.deepEqual(requests, ['api.openalex.org', 'api.crossref.org', 'metr.org'])
  assert.deepEqual(
    result.candidates.map((i) => i.url),
    [url],
  )
})
test('signed-out search declines weak scholarly matches and offers sign-in or a pasted link', async () => {
  const result = await request('', {
    agent: null,
    request: { text: short, mode: 'web' },
    get: catalogues,
  })
  assert.deepEqual(result.candidates, [])
  assert.equal(result.webSignIn, true)
  assert.match(result.warnings.join(' '), /Sign in.*paste a link/)
})
test('the web helper checks completed searches, public HTTPS links, duplicate results and article titles', async () => {
  const calls = []
  const opts = {
    query: short,
    signal,
    report,
    get: async (u) => {
      calls.push(u)
      return fixture(u, u === url ? title : 'Unrelated headline')
    },
  }
  const lead = { url, title }
  assert.deepEqual(await findWebPages({ ...opts, run: async () => ({ pages: [lead] }) }), [])
  for (const invalid of [
    'http://metr.org/blog',
    'https://127.0.0.1/log',
    'https://private.local/a',
    'https://example.org/report.pdf',
    'https://example.org/redirect?url=bad',
    'https://name:password@example.org/post',
  ]) {
    assert.deepEqual(await findWebPages({ ...opts, run: pages({ url: invalid, title }) }), [])
  }
  assert.deepEqual(calls, [])
  const matches = await findWebPages({
    ...opts,
    run: pages(
      lead,
      { url: url + '?utm_source=reader', title },
      { url: 'https://example.org/other', title },
    ),
  })
  assert.deepEqual(calls, [url, 'https://example.org/other'])
  assert.deepEqual(
    matches.map((i) => i.url),
    [url],
  )
})
test('a pasted address uses the library first, otherwise fetches just that page', async () => {
  const item = { id: 'saved', url, title, pdfs: [] }
  assert.deepEqual(await request(url, { lib: { items: [item] } }), { kind: 'open', ids: ['saved'] })
  const urls = []
  const result = await request(url, {
    get: async (u) => {
      urls.push(u)
      return fixture(u)
    },
  })
  assert.deepEqual(urls, [url])
  assert.equal(result.candidates[0].url, url)
  assert.ok(result.candidates[0].snapshot)
})
test('cancelling a web lookup prevents further page or catalogue requests', async () => {
  const stop = new AbortController()
  const requests = []
  await assert.rejects(
    request('', {
      request: { text: short, mode: 'web' },
      signal: stop.signal,
      webRequest: async (options) => {
        stop.abort()
        return pages({ url, title })(options)
      },
      get: async (u) => requests.push(u),
    }),
    /aborted/i,
  )
  assert.deepEqual(requests, [])
})

test('comment and annotation requests only open local drafts', async () => {
  for (const phrase of [
    'Add a comment: ',
    'Save this annotation: ',
    'Add a private note: ',
    'Add notes ',
    'Leave a comment on this paper: ',
  ]) {
    const text = phrase + 'Internal draft'
    const response = await request(text, {
      agent: null,
      request: { text, selected: 'ref' },
      lib: { items: [{ id: 'ref', title: 'An example' }] },
    })
    assert.deepEqual(response, { kind: 'note', ids: ['ref'], text: 'Internal draft' })
  }
  assert.equal(parseInput('Add "Notes on a New Approach"').kind, 'add')
  assert.equal(parseInput('Add the paper Notes on a New Approach').kind, 'add')
})

test('folder and tag editing requests stay out of publication discovery', async () => {
  for (const text of ['Add tag: Private', 'Hey will you please add a tag: Private']) {
    const response = await request('', {
      agent: null,
      request: { text, selected: 'ref' },
      lib: { items: [{ id: 'ref', title: 'Example' }] },
    })
    assert.equal(response.kind, 'tag')
    assert.deepEqual(response.tags, ['Private'])
  }
  await assert.rejects(
    request('Add a folder for confidential projects', { agent: null }),
    /Open a library folder/,
  )
})
