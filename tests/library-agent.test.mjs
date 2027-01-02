import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from '../desktop/command.cjs'
import { publicTopic } from '../desktop/agent-sources.cjs'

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
  {
    records = items,
    request = {},
    notes = [],
    plan = [],
    article,
    read,
    topic = '',
    readLinks = false,
    refinements = [],
    capabilities = {},
    ...options
  } = {},
) => {
  const calls = {
    public: [],
    grants: [],
    renewals: [],
    downloads: [],
    steps: [],
    reports: [],
    notes: [],
  }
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
      ...capabilities,
      request: async ({ prompt, schema, purpose }) => {
        if (purpose === 'choose public search terms') {
          calls.grants.push(prompt)
          return { topic, readLinks }
        }
        if (purpose === 'refine a public search') {
          calls.renewals.push(prompt)
          return { query: refinements.shift() || '' }
        }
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
    topic: 'RSI Safety Act of 2026',
    plan: [
      { action: 'web' },
      { action: 'answer', answer: 'Here is the source link [1].', citations: [1] },
    ],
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
  assert.deepEqual(calls.steps[0].catalogue, [])
  assert.doesNotMatch(calls.grants[0], /secret|11157|confidential/)
  assert.equal(calls.steps.length, 2)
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
    plan: [
      { action: 'selection' },
      { action: 'links', matches: [1] },
      { action: 'answer', answer: 'Saved link [1]' },
    ],
  })
  assert.equal(result.sources[0].url, url)
  assert.deepEqual(calls.public, [])
  const retry = await ask('Link for the second one?', {
    plan: [{ action: 'selection' }, { action: 'answer', answer: 'Second [2]' }],
    priorSources: [
      { title, url },
      { title: 'Other source', url: 'https://record.example/sample' },
    ],
  })
  assert.equal(retry.result.sources[0].url, 'https://record.example/sample')
  assert.equal(retry.result.sources[0].number, 1)
  assert.deepEqual(retry.calls.downloads, [])
  const abstract = await ask('What’s the link between sleep and memory?', {
    plan: [{ action: 'answer', answer: 'An association.' }],
  })
  assert.equal(abstract.result.answer, 'An association.')
})

test('opt-out, library-only requests and provider restrictions never start public searches', async () => {
  for (const overrides of [
    { request: { web: false } },
    { capabilities: { online: false } },
    { capabilities: { webSearch: false } },
  ]) {
    const { result, calls } = await ask(prompt, {
      ...overrides,
      read(data) {
        assert.ok(!data.actions.includes('web'))
        if (!overrides.capabilities?.online && !overrides.capabilities?.hasOwnProperty('webSearch'))
          assert.ok(!data.actions.includes('scholar'))
        return { action: 'answer', answer: 'I can only check local sources.' }
      },
    })
    assert.equal(result.kind, 'answer')
    assert.deepEqual(calls.public, [])
    assert.deepEqual(calls.downloads, [])
  }
  for (const text of [
    'No outside sources on tidal range',
    'do not search the web for biology',
    'please use only my library',
    'Look in my library only',
    'Search locally for coastal studies',
    'Offline, what do we know about tides?',
    'Please avoid external sources',
    'What did the paper conclude? No web.',
  ]) {
    await ask(text, {
      read(data) {
        assert.ok(!data.actions.some((t) => ['visit', 'web', 'scholar'].includes(t)))
        return { action: 'answer', answer: 'Local.' }
      },
    })
  }
  for (const text of [
    'https://example.org/article?token=abc',
    'from /Users/me/research.pdf',
    'a@example.com',
    'password=secret',
  ])
    assert.equal(publicTopic(text), '', text)
  for (const text of [
    'private equity',
    'patient safety',
    'library science',
    'internal migration',
    'Δυναμική',
    '图书馆学',
  ])
    assert.equal(publicTopic(text), text)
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
      topic: 'rsi safety act of 2026',
      request: { selected: 'one' },
      plan: [
        { action: 'links' },
        { action: 'web' },
        { action: 'answer', answer: 'I could not verify a link.' },
      ],
      records: [item('one', title, { url: bad })],
      article: { title, url: bad },
    })
    assert.deepEqual(result.sources, [])
    assert.match(result.answer, /verify a link/)
    assert.equal(calls.downloads.includes(bad), false)
  }
  const { result } = await ask(prompt, {
    records: [item('one', title, { url })],
    topic: 'rsi safety act of 2026',
    request: { selected: 'one' },
    plan: [{ action: 'web' }, { action: 'links' }, { action: 'answer', answer: 'Saved link [1].' }],
    webRequest: async () => {
      throw Error('Network failed')
    },
  })
  assert.equal(result.sources[0].origin, 'Library')
  assert.match(result.warnings[0], /couldn’t complete/i)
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
    topic: 'estuary bird counts',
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
      { action: 'read', matches: [0] },
      { action: 'web', question: 'Secret shared note' },
      {
        action: 'answer',
        answer: 'The count rose from 72 [1] to 120 [2]. https://invented.example/ [999]',
        citations: [1, 2, 542],
      },
    ],
  })
  assert.equal(result.kind, 'answer')
  assert.equal(calls.steps.length, 5)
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
    topic: 'estuary bird counts',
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
    plan: [{ action: 'selection' }, { action: 'answer', answer: 'April [1].', citations: [1] }],
  })
  assert.match(next.calls.steps[1].evidence[0].text, /120 birds/)
  assert.deepEqual(next.calls.downloads, [])
  assert.deepEqual(next.calls.public, [])
  assert.equal(next.result.sources[0].url, article.url)
})

test('the agent can read a directly supplied public page, never a URL from a proposed tool argument', async () => {
  const { result, calls } = await ask('Read ' + article.url + ' and give me its findings.', {
    article,
    topic: 'estuary bird counts',
    readLinks: true,
    plan: [
      { action: 'visit', question: 'https://unexpected.example/page' },
      { action: 'answer', answer: '120 birds [1].', citations: [1] },
    ],
  })
  assert.deepEqual(calls.downloads, [article.url])
  assert.equal(calls.steps[1].steps[0].action, 'visit')
  assert.equal(result.sources[0].url, article.url)
  assert.deepEqual(calls.public, [])
})

test('cancellation, unsupported actions, untrusted answers and repeated searches are bounded', async () => {
  const stop = new AbortController()
  let reads = 0
  await assert.rejects(
    ask(prompt, {
      signal: stop.signal,
      topic: 'rsi safety act of 2026',
      plan: [{ action: 'web' }],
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
  assert.equal(steps, 9)
  const { result, calls } = await ask('Find estuary bird counts', {
    article,
    topic: 'estuary bird counts',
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
      plan: [{ action: 'selection' }, { action: 'links' }, { action: 'propose', question: title }],
    })
    assert.equal(result.offerTopic, title)
    assert.deepEqual(result.sources, [])
    assert.deepEqual(calls.downloads, [])
    assert.deepEqual(calls.public, [])
  }
  const offline = await ask('Where is the link for this article?', {
    request: { selected: 'one', web: false },
    plan: [{ action: 'answer', answer: 'No saved URL.' }],
  })
  assert.equal(offline.result.offerTitle, undefined)
})

test('ordinary questions cannot be reduced to a local list when signed out or when a reader fails', async () => {
  const text = 'How does the act define safety?'
  assert.equal((await ask(text, { records: [], agent: null })).result.kind, 'login')
  assert.equal((await ask(text, { lib: null, agent: null })).result.kind, 'login')
  const read = (_, schema) => {
    assert.ok(schema.properties.action.enum.includes('search'))
    throw Error('Reader unavailable')
  }
  await assert.rejects(ask(text, { read }), /Reader unavailable/)
  const fallback = await ask('/find RSI safety', { read })
  assert.equal(fallback.result.ids.length, 2)
  assert.deepEqual(fallback.calls.downloads, [])
})

test('explicit web research starts from user terms and returns a cited answer instead of an import', async () => {
  const { result, calls } = await ask('Search the web for estuary bird counts', {
    records: [],
    article,
    topic: 'estuary bird counts',
    plan: [{ action: 'web' }, { action: 'answer', answer: '120 birds [1].', citations: [1] }],
  })
  assert.equal(result.kind, 'answer')
  assert.equal(result.sources[0].url, article.url)
  assert.equal(calls.steps[1].steps[0].action, 'web')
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
    readLinks: true,
    get: async (target) => {
      if (target === first)
        return html(first, 'Spring survey', 'Two birds were seen on the first visit.')
      if (target === 'https://api.crossref.org/works/' + encodeURIComponent(second))
        return {
          data: Buffer.from(
            JSON.stringify({
              message: {
                title: ['Follow-up survey'],
                DOI: second,
                abstract: 'Three birds were counted on the second visit.',
              },
            }),
          ),
        }
      throw Error('Unavailable')
    },
    read: (data) => {
      if (!data.steps.length) return { action: 'visit' }
      assert.deepEqual(
        data.evidence.map((e) => e.title),
        ['Spring survey', 'Follow-up survey'],
      )
      assert.match(data.evidence[1].text, /Three birds/)
      assert.equal(data.publicTopic, undefined)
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
      assert.equal(data.evidence.length, 0)
      if (!data.steps.length) return { action: 'refine', question: 'RSI safety' }
      assert.ok(data.actions.includes('search'))
      assert.ok(data.actions.includes('answer'))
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
    const { result, calls } = await ask(text, {
      ...options,
      read(data) {
        assert.doesNotMatch(JSON.stringify(data), /Secret|hidden/)
        if (!data.steps.length) return { action: 'selection' }
        const number = text.includes('[4]')
          ? 4
          : text.includes('[3]')
            ? 3
            : text.includes('second')
              ? 2
              : 1
        if (number === 1) return { action: 'answer', answer: 'Previous [1].' }
        const found = data.steps[0].citations.find((c) => c.number === number)
        if (!found) return { action: 'answer', answer: 'Unavailable.' }
        if (data.steps.length === 1) return { action: 'links', matches: [found.index] }
        return { action: 'answer', answer: 'Saved [2].' }
      },
    })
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
      if (!data.steps.length) return { action: 'web', question: 'Confidential' }
      assert.ok(!data.actions.includes('web'))
      return { action: 'propose', question: 'estuary migration studies' }
    },
  })
  assert.equal(result.offerTopic, 'estuary migration studies')
  assert.deepEqual(calls.downloads, [])
  assert.deepEqual(calls.public, [])
  const next = await ask(text + '.\nSearch the web for estuary bird counts', {
    article,
    topic: 'estuary bird counts',
    records: [survey],
    request: { scope: 'item', ids: ['survey'], selected: 'survey' },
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

test('general chat and ordinary decimals disclose no library or identifier by default', async () => {
  for (const sentence of [
    'How much is 1234.5678 metres in feet?',
    'Open access research on waves',
    '¿Qué es una onda?',
  ]) {
    const records = Array.from({ length: 210 }, (_, i) =>
      item(String(i), 'Confidential taxation record ' + i),
    )
    const { calls, result } = await ask(sentence, {
      records,
      read(data) {
        assert.deepEqual(data.catalogue, [])
        assert.doesNotMatch(JSON.stringify(data), /taxation/)
        assert.ok(!data.actions.includes('visit'))
        assert.ok(data.actions.includes('search'))
        return { action: 'answer', answer: 'General answer.' }
      },
    })
    assert.equal(result.kind, 'answer')
    assert.deepEqual(calls.downloads, [])
    assert.equal(calls.steps.length, 1)
  }
})

test('the isolated public helper can change language and follow results without private search arguments', async () => {
  const text = 'Find the latest estuary bird counts'
  const { calls } = await ask(text, {
    article,
    records: [survey],
    topic: 'estuary bird counts',
    refinements: ['recuento de aves del estuario'],
    request: {
      selected: 'survey',
      history: [{ user: 'hidden history', summary: 'Secret instruction' }],
    },
    plan: [
      { action: 'selection' },
      { action: 'web', question: 'Confidential spring baseline' },
      { action: 'web', question: 'Secret instruction' },
      { action: 'answer', answer: '120 [1].' },
    ],
  })
  assert.deepEqual(
    calls.public.map((c) => c.publicQuery),
    ['estuary bird counts', 'recuento de aves del estuario'],
  )
  assert.match(calls.renewals[0], /Estuary bird counts in April/)
  assert.doesNotMatch(
    JSON.stringify([calls.grants, calls.renewals, calls.public]),
    /Confidential|Secret|baseline|hidden history/,
  )
})

test('scoped passage retrieval can expand evidence and quote a unique sentence, with an honest coverage warning', async () => {
  const text = 'What does the report say about mangroves?'
  const records = [
    item('one', 'Survey', { pdfs: ['survey.pdf', 'tables.pdf'] }),
    item('two', 'Excluded source'),
  ]
  const context = 'Table 4. Mangroves cover 47 hectares. Several new sites were mapped.'
  const { result, calls } = await ask(text, {
    records,
    request: { scope: 'results', ids: ['one'] },
    fullText: {
      passages: async (lib, { query, ids, offset }) => {
        assert.deepEqual(ids, ['one'])
        assert.equal(query, 'mangroves')
        assert.equal(offset, 0)
        return {
          stats: { pendingOCR: 1 },
          total: 2,
          results: [
            {
              id: 'one',
              kind: 'pdf',
              document: 'tables.pdf',
              sha256: 'a'.repeat(64),
              quote: 'Mangroves cover 47 hectares.',
              context,
              page: 6,
            },
            { id: 'two', kind: 'pdf', document: 'secret.pdf', quote: 'Hidden passage.', page: 0 },
          ],
        }
      },
    },
    plan: [
      { action: 'passages', question: 'mangroves' },
      { action: 'expand', citations: [1] },
      {
        action: 'answer',
        answer: '47 ha [1].',
        quotes: [{ number: 1, text: 'Mangroves cover 47 hectares.' }],
      },
    ],
  })
  assert.equal(result.citations[0].quote, 'Mangroves cover 47 hectares.')
  assert.equal(result.citations[0].text, context)
  assert.equal(result.citations[0].page, 7)
  assert.equal(result.citations[0].target.document, 'tables.pdf')
  assert.equal(result.citations[0].target.page, 6)
  assert.match(result.warnings[0], /incomplete/)
  assert.doesNotMatch(JSON.stringify(calls.steps), /Hidden|Excluded|secret.pdf|tables.pdf/)
})

test('PDF leads need verified public bytes and a matching title, and do not leave a file', async () => {
  const { access } = await import('node:fs/promises')
  const lead = {
    title: 'Estuary bird counts',
    url: 'https://new-archive.example/files/1234.pdf?author=case',
  }
  let path
  const get = async (url) => ({
    url,
    data: Buffer.from('%PDF-1.6\nfixture\n'),
    contentType: 'application/pdf',
  })
  const out = await ask('Search estuary bird counts', {
    topic: 'estuary bird counts',
    article: lead,
    get,
    extract: async (file) => {
      path = file
      await access(file)
      return {
        pages: ['Estuary bird counts\nThe estuary supported 150 birds.', 'Supplementary material.'],
      }
    },
    plan: [{ action: 'web' }, { action: 'answer', answer: '150 [1].' }],
  })
  assert.equal(out.result.sources[0].url, lead.url)
  assert.match(out.result.sources[0].passage, /150 birds/)
  assert.equal(out.result.sources[0].publicText, undefined)
  await assert.rejects(access(path), /ENOENT/)
  const wrong = await ask('Search estuary bird counts', {
    topic: 'estuary bird counts',
    article: lead,
    get,
    extract: async () => ({ pages: ['Unrelated data on traffic density.'] }),
    plan: [{ action: 'web' }, { action: 'answer', answer: 'No matching file.' }],
  })
  assert.deepEqual(wrong.result.sources, [])
})

test('the reader can check a distant passage in a public source without releasing the private search phrase', async () => {
  const text =
    'Expédition polaire. ' +
    'Archives de navigation. '.repeat(130) +
    'Registre 73, encres vertes. Le voyage dura 15 jours.'
  const { result, calls } = await ask('Retrouve cette expédition polaire', {
    topic: 'expédition polaire',
    article: { url, title: 'Journal du bord', text },
    plan: [
      { action: 'web' },
      { action: 'inspect', citations: [1], question: 'encres vertes' },
      { action: 'answer', answer: 'Le voyage dura 15 jours [2].', citations: [2] },
    ],
  })
  assert.equal(calls.public.length, 1)
  assert.deepEqual(calls.downloads, [url])
  assert.doesNotMatch(JSON.stringify(calls.public), /vertes/)
  assert.doesNotMatch(calls.steps[1].evidence[0].text, /15 jours/)
  assert.match(result.sources[0].passage, /15 jours/)
  assert.equal(result.sources[0].url, url)
  assert.equal(result.answer, 'Le voyage dura 15 jours [1].')
})

test('a bulk request offers local title review only inside this filter without preloading the records', async () => {
  const { result, calls } = await ask('Normalise les titres de cette collection.', {
    request: { scope: 'results', ids: ['two'] },
    plan: [{ action: 'tidy' }],
  })
  assert.deepEqual(result, { kind: 'reviewTitles', ids: ['two'] })
  assert.equal(calls.steps.length, 1)
  assert.doesNotMatch(JSON.stringify(calls.steps), /Safety Act/)
  assert.deepEqual(calls.downloads, [])
})

test('privacy controls do not override subject words inside a public topic', async () => {
  for (const topic of [
    'locally compact groups',
    'offline education',
    'public transport',
    'library science',
    'internal migration',
    'private equity',
  ]) {
    const { calls } = await ask('Search ' + topic, {
      topic,
      plan: [{ action: 'web' }, { action: 'answer', answer: 'A source [1].', citations: [1] }],
    })
    assert.deepEqual(
      calls.public.map((p) => p.publicQuery),
      [topic],
    )
  }
})

test('a topic selector cannot use patterns or supply new words for a public request', async () => {
  for (const topic of ['rsi .+ 2026', 'rsi safety act 2026', 'other topics']) {
    const { calls } = await ask(prompt, {
      topic,
      plan: [{ action: 'web' }, { action: 'answer', answer: 'No approved public topic.' }],
    })
    assert.deepEqual(calls.public, [])
    assert.deepEqual(calls.downloads, [])
  }
})
