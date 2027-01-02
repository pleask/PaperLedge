import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from '../desktop/command.cjs'
import { linkTarget, publicTopic } from '../desktop/agent-sources.cjs'

const prompt = "what's the link for the rsi safety act of 2026?"
const title = 'RSI Safety Act of 2026'
const second = 'H.R. 11157 (IH) - ' + title
const url = 'https://legislation.example/acts/rsi-safety-2026'
const item = (id, title, extra) => ({
  id,
  title,
  year: '2026',
  author: '',
  tags: [],
  pdfs: [],
  clips: [],
  ...extra,
})
const items = [item('one', title), item('two', second)]
const html = (url, title, text = '') => ({
  url,
  data: Buffer.from('<title>' + title + '</title><p>' + text + '</p>'),
})
const ask = (
  text,
  { records = items, request = {}, notes = [], plan = [], article, read, ...options } = {},
) => {
  const calls = { public: [], downloads: [], steps: [], reports: [], notes: [] }
  const task = {
    request: { text, chat: true, web: true, ...request },
    lib: {
      items: records,
      get: (id) => records.find((it) => it.id === id),
      notes: async (id, clips) => {
        calls.notes.push([id, clips])
        return notes
      },
    },
    agent: {
      request: async ({ prompt, schema }) => {
        const data = JSON.parse(prompt.slice(prompt.indexOf('{')))
        calls.steps.push(data)
        return typeof read === 'function' ? read(data, schema) : plan.shift()
      },
    },
    webRequest: async ({ prompt, searchStatus, publicQuery, searchDomains }) => {
      calls.public.push({ prompt, publicQuery, searchDomains })
      searchStatus('reviewing')
      return { pages: [article || { title, url }] }
    },
    get: async (target) => {
      calls.downloads.push(target)
      if (article && target === article.url) return html(target, article.title, article.text)
      if (target === url) return html(target, title, 'A test fixture for a primary source.')
      if (target.includes('api.openalex.org')) return { data: Buffer.from('{"results":[]}') }
      if (target.includes('api.crossref.org')) return { data: Buffer.from('{"message":{"items":[]}}') }
      throw Error('Unexpected public request')
    },
    report: (s) => calls.reports.push(s),
    signal: new AbortController().signal,
    ...options,
  }
  return command(task).then((result) => ({ result, calls }))
}

test('the screenshot prompt answers with an openable source even when two saved titles match', async () => {
  const { result, calls } = await ask(prompt, {
    request: {
      notes: true,
      history: [{ user: 'confidential instruction', summary: 'utterly secret' }],
      selected: 'one',
    },
  })
  assert.equal(result.kind, 'answer')
  assert.match(result.answer, /link/)
  assert.equal(result.sources[0].url, url)
  assert.equal(result.sources[0].origin, 'Web')
  assert.equal(result.sources[0].number, 1)
  assert.equal(calls.public[0].publicQuery, 'rsi safety act of 2026')
  assert.deepEqual(calls.public[0].searchDomains, [])
  assert.doesNotMatch(calls.public[0].prompt, /secret|11157|confidential/)
  assert.deepEqual(calls.downloads, [url])
  assert.deepEqual(calls.notes, [])
  assert.deepEqual(calls.steps, [])
  assert.equal(result.query, undefined)
})

test('links use a saved public URL or a DOI without losing scope, even signed out', async () => {
  const records = [item('one', title, { url }), item('two', second, { doi: '10.1234/fixture' })]
  for (const text of [
    'What’s the URL for the RSI Safety Act of 2026?',
    'Please send me the official link to the RSI Safety Act of 2026',
    'Where can I read the RSI Safety Act of 2026?',
  ]) {
    const { result, calls } = await ask(text, {
      records,
      agent: null,
      request: { scope: 'item', ids: ['two'], selected: 'two' },
    })
    assert.equal(result.kind, 'answer')
    assert.deepEqual(result.ids, ['two'])
    assert.equal(result.sources[0].url, 'https://doi.org/10.1234/fixture')
    assert.deepEqual(calls.public, [])
    assert.deepEqual(calls.downloads, [])
  }
  const { result, calls } = await ask("what's its link?", {
    records,
    request: { previous: ['one'], selected: 'two' },
  })
  assert.equal(result.sources[0].url, url)
  assert.deepEqual(calls.public, [])
  const retry = await ask('Link for the second one?', {
    priorSources: [
      { title, url },
      { title: 'Other source', url: 'https://record.example/sample' },
    ],
  })
  assert.equal(retry.result.sources[0].url, 'https://record.example/sample')
  assert.equal(retry.result.sources[0].number, 1)
  assert.deepEqual(retry.calls.downloads, [])
  assert.equal(linkTarget('What’s the link between sleep and memory?'), undefined)
})

test('opt-out, library-only requests and provider restrictions never start public searches', async () => {
  for (const overrides of [
    { request: { web: false } },
    { agent: { online: false, webSearch: false } },
    { agent: { webSearch: false }, records: [item('one', title, { url })] },
  ]) {
    const { result, calls } = await ask(prompt, overrides)
    assert.equal(result.kind, 'answer')
    assert.deepEqual(calls.public, [])
    assert.deepEqual(calls.downloads, [])
  }
  for (const text of [
    'my private notes from this morning',
    'what about the selected paper',
    'search for my annotated report',
    'https://example.org/article?token=abc',
    'do not search the web for biology',
    'please use only my library',
    'from /Users/me/research.pdf',
    'a@example.com',
    'this paper',
    'in the library',
    'email my notes to a colleague',
  ])
    assert.equal(publicTopic(text), '', text)
  assert.equal(publicTopic('Compare my article with recent studies on estuary birds'), 'estuary birds')
  await assert.rejects(
    ask('Search the web for river birds', { agent: null, request: { web: false } }),
    /Web research is off/,
  )
})

test('failed or unsafe leads never become web links and unsafe saved links are omitted', async () => {
  for (const bad of [
    'file:///tmp/fixture',
    'https://127.0.0.1/admin',
    'https://example.org/go?token=secret',
    'https://a:b@host.example/go',
    'https://localhost/login',
    'javascript:alert(1)',
  ]) {
    const { result, calls } = await ask(prompt, {
      records: [item('one', title, { url: bad })],
      article: { title, url: bad },
    })
    assert.deepEqual(result.sources, [])
    assert.match(result.answer, /verify a link/)
    assert.equal(calls.downloads.includes(bad), false)
  }
  const { result } = await ask(prompt, {
    records: [item('one', title, { url })],
    webRequest: async () => {
      throw Error('Network failed')
    },
  })
  assert.equal(result.sources[0].origin, 'Library')
  assert.match(result.warnings[0], /couldn’t verify/)
})

const survey = item('survey', 'Confidential spring baseline', {
  abstract: 'In the estuary, 72 birds were counted in April.',
})
const article = {
  title: 'Estuary bird counts in April',
  url: 'https://science.example/counts/april',
  text: 'The new count recorded 120 birds in the estuary.',
}
test('one question can refine local results, read a saved passage, research the web and cite both', async () => {
  const { result, calls } = await ask('Compare this paper with recent research on estuary bird counts', {
    article,
    records: [survey, ...items],
    notes: [{ name: 'a.md', text: 'Secret shared note' }],
    request: {
      selected: 'survey',
      scope: 'results',
      ids: ['survey'],
      history: [{ user: 'not allowed', notes: true }],
    },
    plan: [
      { action: 'refine', question: 'spring' },
      { action: 'read', matches: [-3, 0, 1, '1'] },
      { action: 'web', question: 'Secret shared note' },
      {
        action: 'answer',
        answer: 'The count rose from 72 [1] to 120 [2]. https://invented.example/ [999]',
        citations: [1, 2, 542],
      },
    ],
  })
  assert.equal(result.kind, 'answer')
  assert.equal(calls.steps.length, 4)
  assert.deepEqual(calls.notes, [['survey', true]])
  assert.equal(calls.public.length, 1)
  assert.equal(calls.public[0].publicQuery, 'estuary bird counts')
  assert.doesNotMatch(calls.public[0].prompt, /spring|72|survey|Confidential|Secret|not allowed/)
  assert.doesNotMatch(JSON.stringify(calls.steps), /Secret shared note|not allowed|11157/)
  assert.doesNotMatch(result.answer, /invented|999/)
  assert.equal(result.citations[0].id, 'survey')
  assert.equal(result.citations[0].number, 1)
  assert.equal(result.sources[0].number, 2)
  assert.equal(result.sources[0].url, article.url)
  assert.match(result.sources[0].passage, /120 birds/)
  assert.deepEqual(result.ids, ['survey'])
  assert.deepEqual(calls.downloads, [article.url])
})

test('a blank library still allows research, and a verified public source works in follow-ups', async () => {
  const { result, calls } = await ask('What are the latest estuary bird counts?', {
    records: [],
    article,
    plan: [
      { action: 'web', question: 'estuary bird counts' },
      { action: 'answer', answer: 'The latest count was 120 [1].', citations: [1] },
    ],
  })
  assert.equal(result.sources[0].url, article.url)
  assert.equal(calls.public[0].publicQuery, 'estuary bird counts')
  assert.deepEqual(calls.notes, [])
  const next = await ask('Which month was that?', {
    priorSources: result.sources,
    records: [],
    plan: [{ action: 'answer', answer: 'April [1].', citations: [1] }],
  })
  assert.match(next.calls.steps[0].evidence[0].text, /120 birds/)
  assert.deepEqual(next.calls.downloads, [])
  assert.deepEqual(next.calls.public, [])
  assert.equal(next.result.sources[0].url, article.url)
})

test('the agent can read a directly supplied public page, never a URL from a proposed tool argument', async () => {
  const { result, calls } = await ask('Read ' + article.url + ' and give me its findings.', {
    article,
    plan: [{ action: 'answer', answer: '120 birds [1].', citations: [1] }],
  })
  assert.deepEqual(calls.downloads, [article.url])
  assert.equal(calls.steps[0].steps[0].action, 'visit')
  assert.equal(result.sources[0].url, article.url)
  assert.deepEqual(calls.public, [])
})

test('cancellation, unsupported actions, untrusted answers and repeated searches are bounded', async () => {
  const stop = new AbortController()
  let reads = 0
  await assert.rejects(
    ask(prompt, {
      signal: stop.signal,
      webRequest: async ({ searchStatus }) => {
        searchStatus('reviewing')
        stop.abort()
        return { pages: [{ url, title }] }
      },
      get: async () => {
        reads++
      },
    }),
    /abort/i,
  )
  assert.equal(reads, 0)
  let steps = 0
  await assert.rejects(
    ask('Summarise this paper', {
      read: async () => {
        steps++
        return { action: 'delete' }
      },
    }),
    /unavailable/,
  )
  assert.equal(steps, 6)
  const { result, calls } = await ask('Find estuary bird counts', {
    article,
    plan: [
      { action: 'web' },
      { action: 'web' },
      { action: 'answer', answer: 'Unsupported claim [999].', citations: [999] },
    ],
  })
  assert.equal(calls.public.length, 1)
  assert.doesNotMatch(result.answer, /Unsupported claim/)
  assert.match(result.answer, /couldn’t verify/)
  assert.equal(result.sources[0].url, article.url)
})

test('a selected paper without an address can offer its title without publishing it', async () => {
  for (const reference of ['the selected paper', 'this article', 'my current reference']) {
    const { result, calls } = await ask('Give me the link for ' + reference, {
      request: { selected: 'one' },
      records: items,
    })
    assert.equal(result.offerTitle, 'one')
    assert.deepEqual(result.sources, [])
    assert.deepEqual(calls.downloads, [])
    assert.deepEqual(calls.public, [])
  }
  const offline = await ask('Where is the link for this article?', {
    request: { selected: 'one', web: false },
  })
  assert.equal(offline.result.offerTitle, undefined)
})

test('ordinary questions cannot be reduced to a local list when signed out or when a reader fails', async () => {
  const text = 'How does the act define safety?'
  assert.equal((await ask(text, { records: [], agent: null })).result.kind, 'login')
  assert.equal((await ask(text, { lib: null, agent: null })).result.kind, 'login')
  const read = (_, schema) => {
    assert.ok(!schema.properties.action.enum.includes('search'))
    throw Error('Reader unavailable')
  }
  await assert.rejects(ask(text, { read }), /Reader unavailable/)
  const fallback = await ask('Find RSI safety', {
    read: () => {
      throw Error('Reader unavailable')
    },
  })
  assert.equal(fallback.result.fallback, true)
  assert.equal(fallback.result.ids.length, 2)
  assert.deepEqual(fallback.calls.downloads, [])
})

test('explicit web research starts from user terms and returns a cited answer instead of an import', async () => {
  const { result, calls } = await ask('Search the web for estuary bird counts', {
    records: [],
    article,
    plan: [{ action: 'answer', answer: '120 birds [1].', citations: [1] }],
  })
  assert.equal(result.kind, 'answer')
  assert.equal(result.sources[0].url, article.url)
  assert.equal(calls.steps[0].steps[0].action, 'web')
  assert.deepEqual(
    calls.public.map((q) => q.publicQuery),
    ['estuary bird counts'],
  )
})

test('pasting identifiers with a question reads distinct supplied sources and keeps a failed source separate', async () => {
  const first = 'https://survey.example/baseline'
  const broken = 'https://survey.example/removed'
  const second = '10.1234/estuary'
  const question = [first, second, broken, first, 'How do the two surveys compare?'].join('\n')
  const { result, calls } = await ask(question, {
    records: [],
    get: async (target) => {
      if (target === first)
        return html(first, 'Spring survey', 'Two birds were seen on the first visit.')
      if (target === 'https://api.crossref.org/works/' + encodeURIComponent(second))
        return {
          data: Buffer.from(
            JSON.stringify({
              message: {
                title: ['Follow-up survey'],
                abstract: 'Three birds were counted on the second visit.',
              },
            }),
          ),
        }
      throw Error('Unavailable')
    },
    read: (data) => {
      assert.deepEqual(
        data.evidence.map((e) => e.title),
        ['Spring survey', 'Follow-up survey'],
      )
      assert.match(data.evidence[1].text, /Three birds/)
      assert.equal(data.publicTopic, '')
      return { action: 'answer', answer: 'Two [1] and three [2].', citations: [1, 2] }
    },
  })
  assert.equal(result.kind, 'answer')
  assert.deepEqual(
    result.sources.map((s) => s.url),
    [first, 'https://doi.org/' + second],
  )
  assert.match(result.warnings[0], /supplied links/)
  assert.deepEqual(calls.public, [])
  const { result: bare } = await ask(first, {
    article: { url: first, title: 'Spring survey', text: 'Two birds were seen.' },
  })
  assert.equal(bare.kind, 'add')
})

test('prior public results cannot hijack a new library request or an unrelated answer', async () => {
  const priorSources = [{ url, title, number: 2, origin: 'Web' }]
  const { result, calls } = await ask('Find RSI safety', {
    priorSources,
    read(data) {
      assert.equal(data.evidence[0].previousNumber, 2)
      assert.ok(data.actions.includes('search'))
      assert.ok(data.actions.includes('ask'))
      return { action: 'search', matches: [0, 1] }
    },
  })
  assert.equal(result.kind, 'search')
  assert.deepEqual(result.ids, ['one', 'two'])
  assert.deepEqual(calls.public, [])
  const next = await ask('How can I write a research question?', {
    priorSources,
    plan: [{ action: 'answer', answer: 'Start with a testable idea.', citations: [] }],
  })
  assert.equal(next.result.answer, 'Start with a testable idea.')
  assert.deepEqual(next.result.sources, [])
})

test('numbered links resolve library evidence after a web result even with repeated or out-of-scope records', async () => {
  const source = { url, title, number: 1, origin: 'Web' }
  const records = [
    item('saved', 'Bird survey', { url: article.url }),
    item('hidden', 'Secret', { url: 'https://example.org/hidden' }),
  ]
  const options = {
    records,
    priorSources: [source],
    request: {
      scope: 'results',
      ids: ['saved'],
      previous: ['saved'],
      previousCitations: [
        { number: 2, id: 'saved' },
        { number: 3, id: 'saved' },
        { number: 4, id: 'hidden' },
      ],
    },
  }
  for (const [text, expected] of [
    ['What’s the link for [1]?', url],
    ['Link for the second paper?', article.url],
    ['Link for [3]?', article.url],
    ['Link for [4]?', undefined],
  ]) {
    const { result, calls } = await ask(text, options)
    assert.equal(result.sources[0]?.url, expected, text)
    assert.deepEqual(calls.public, [])
    assert.deepEqual(calls.downloads, [])
  }
})

test('research requiring a library-derived topic can suggest terms but only a reviewed draft searches', async () => {
  const text = 'Compare this paper with recent research'
  const { result, calls } = await ask(text, {
    records: [survey],
    read(data) {
      assert.ok(data.actions.includes('propose'))
      assert.ok(!data.actions.includes('web'))
      return { action: 'propose', question: 'estuary migration studies' }
    },
  })
  assert.equal(result.offerTopic, 'estuary migration studies')
  assert.deepEqual(calls.downloads, [])
  assert.deepEqual(calls.public, [])
  const next = await ask(text + '.\nSearch the web for estuary bird counts', {
    article,
    records: [survey],
    plan: [
      { action: 'read', matches: [0] },
      { action: 'web' },
      { action: 'answer', answer: '72 [1] and 120 [2].', citations: [1, 2] },
    ],
  })
  assert.deepEqual(
    next.calls.public.map((q) => q.publicQuery),
    ['estuary bird counts'],
  )
  assert.doesNotMatch(next.calls.public[0].prompt, /compare|this paper|Confidential|migration studies/i)
  await ask(text, {
    request: { web: false },
    read(data) {
      assert.ok(!data.actions.includes('propose'))
      return { action: 'answer', answer: 'Web research is off.' }
    },
  })
})
