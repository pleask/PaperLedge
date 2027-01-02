import test from 'node:test'
import assert from 'node:assert/strict'
import { command, parseInput } from '../desktop/command.cjs'
import { rank, chosenNumber, similar, suggestionQuery } from '../desktop/search.cjs'
import { links } from '../desktop/discovery.cjs'
const entry = (id, title, more = {}) => ({
  id,
  title,
  author: 'A. Example',
  tags: [],
  year: '2019',
  url: '',
  doi: '',
  abstract: '',
  pdfs: [],
  clips: [],
  ...more,
})
const vit = entry('vit', 'An Image is Worth 16x16 Words: Transformers for Image Recognition at Scale', {
  year: '2020',
  author: 'Alexey Dosovitskiy',
  url: 'https://arxiv.org/abs/2010.11929',
  tags: ['Images'],
  abstract: 'These images are represented by patches.',
})
const att = entry('att', 'Attention Is All You Need', {
  year: '2017',
  author: 'Ashish Vaswani',
  tags: ['NLP'],
  doi: '10.48550/arXiv.1706.03762',
})
const graphs = entry('graphs', 'Graph Neural Networks', { year: '2018', author: 'María Gómez' })
const records = [vit, att, graphs]
const local = (query) => rank(records, query).map((i) => i.id)
const data = (record) => ({ data: Buffer.from(JSON.stringify(record)) })
const oa = {
  title: att.title,
  doi: 'https://doi.org/' + att.doi,
  publication_year: 2017,
  authorships: [{ author: { display_name: 'Ashish Vaswani' } }],
  abstract_inverted_index: { Self: [0], attention: [1], works: [2] },
}
const noWeb = async () => {
  throw Error('Unexpected public lookup')
}
function run(
  text,
  {
    items = records,
    agent,
    get = noWeb,
    signal = new AbortController().signal,
    request = {},
    report = () => {},
    lib,
  } = {},
) {
  return command({
    lib: lib ?? { items, notes: async () => [], get: (id) => items.find((i) => i.id === id) },
    request: { text, selected: 'vit', ...request },
    agent,
    get,
    signal,
    report,
  })
}
test('typing finds approximate names, titles, metadata, initialisms and identifiers', () => {
  assert.deepEqual(local('dosovitksiy'), ['vit'])
  assert.deepEqual(local('vasawni 2017'), ['att'])
  assert.deepEqual(local('vasawni 2018'), [])
  assert.deepEqual(local('gomez'), ['graphs'])
  assert.deepEqual(local('GNN'), ['graphs'])
  assert.deepEqual(local('the one about patches'), ['vit'])
  assert.deepEqual(local('arxiv.org/abs/2010.11929'), ['vit'])
  assert.deepEqual(local('NLP'), ['att'])
  assert.deepEqual(local('2010.11929'), ['vit'])
  assert.deepEqual(local('Attention Is All You Need'), ['att'])
  assert.deepEqual(
    local(''),
    records.map((i) => i.id),
  )
  assert.equal(similar('2020', '2021'), true)
  assert.deepEqual(local('2021'), [])
})
test('quick matches recognise search prompts and ignore empty or multiline drafts', () => {
  for (const q of ['', '  ', '…?', 'g', 'find', 'Add ', 'open…', 'two\nlines', 'x'.repeat(241)])
    assert.equal(suggestionQuery(q), '')
  for (const q of ['Gómez', 'Find Gomez', '/find Gómez', 'Please show me Gómez', 'search for Gomez'])
    assert.deepEqual(local(suggestionQuery(q)), ['graphs'])
  assert.deepEqual(local(suggestionQuery('1706.03762')), ['att'])
  assert.deepEqual(local(suggestionQuery('open vasawni')), ['att'])
})
test('explicit local search keeps exact titles first and never needs the model', async () => {
  assert.equal(rank([entry('more', 'Attention Is All You Need in Speech'), att], att.title)[0], att)
  const offline = await run('/find Attentoin', {
    agent: {
      request: async () => {
        throw Error('No network')
      },
    },
  })
  assert.deepEqual(offline.ids, ['att'])
  assert.equal(offline.considered, records.length)
  assert.equal((await run('What does this paper conclude?')).kind, 'login')
})
test('recognises DOI, arXiv, multiple direct IDs and deliberate online requests', () => {
  assert.deepEqual(links('Add 2010.11929v1, 2010.11929v1 and hep-th/9901001.'), [
    '2010.11929v1',
    'hep-th/9901001',
  ])
  assert.deepEqual(links('doi: 10.48550/arXiv.1706.03762'), ['1706.03762'])
  assert.deepEqual(links('https://arxiv.org/pdf/2010.11929.pdf'), [
    'https://arxiv.org/pdf/2010.11929.pdf',
  ])
  for (const t of [
    '2010.11929v1',
    'https://example.org/post',
    'doi:10.1300/xyz',
    'Can you add the CLIP paper',
    '/add a paper',
    'please import The GPT-3 paper',
  ])
    assert.equal(parseInput(t, 'auto').kind, 'add', t)
  assert.equal(parseInput('2010.11929', 'search').kind, 'search')
  assert.equal(parseInput('/add xyz', 'search').kind, 'search')
})
test('signed-out title search uses a public provider and returns verified details without changing the library', async () => {
  const seen = []
  const r = await run('Add Attention Is All You Need and tag it NLP, To read', {
    get: async (url) => {
      seen.push(url)
      return data({ results: [{ ...oa, title: 'Other', doi: '10.7777/other' }, oa] })
    },
  })
  assert.equal(r.kind, 'add')
  assert.deepEqual(r.warnings, [])
  assert.equal(r.candidates[0].title, att.title)
  assert.equal(r.candidates[0].pdf, 'https://arxiv.org/pdf/1706.03762')
  assert.equal(r.candidates[0].existing, att.id)
  assert.equal(r.candidates[0].abstract, 'Self attention works')
  assert.deepEqual(r.candidates[0].tags, ['NLP', 'To read'])
  assert.equal(new URL(seen[0]).searchParams.get('search'), att.title)
  assert.equal(records.length, 3)
})
test('title resolution shares only the public request, never the library, tags or chat history', async () => {
  const prompts = [],
    urls = []
  const r = await run('/add the original transformer paper and tag it Confidential', {
    request: { history: [{ user: 'sensitive' }] },
    agent: {
      request: async ({ prompt }) => {
        prompts.push(prompt)
        return { lookups: ['https://example.com/bad', att.title], tags: [] }
      },
    },
    get: async (url) => {
      urls.push(url)
      return data({ results: [oa] })
    },
  })
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /Confidential|sensitive|Gómez|Dosovitskiy/)
  assert.equal(urls.length, 1)
  assert.equal(new URL(urls[0]).searchParams.get('search'), att.title)
  assert.equal(r.candidates.length, 1)
  assert.deepEqual(r.candidates[0].tags, ['Confidential'])
})
test('direct IDs bypass ChatGPT, failures keep other matches, private PDF links are discarded', async () => {
  let agentCalls = 0
  const r = await run('/add 2010.11929 and 10.3333/thing and 10.4567/fail', {
    agent: {
      request: async () => {
        agentCalls++
      },
    },
    get: async (url) => {
      if (url.includes('arxiv.org')) return { data: Buffer.from('<title>An image</title>'), url }
      if (url.includes('fail')) throw Error('Unknown DOI')
      return data({
        message: {
          title: ['Found a reference'],
          link: [{ 'content-type': 'application/pdf', URL: 'https://127.0.0.1/article.pdf' }],
        },
      })
    },
  })
  assert.equal(agentCalls, 0)
  assert.equal(r.candidates.length, 2)
  assert.equal(r.candidates[0].existing, 'vit')
  assert.equal(r.candidates[1].pdf, '')
  assert.match(r.warnings[0], /Unknown DOI/)
})
test('falls back to Crossref if OpenAlex is unavailable', async () => {
  const r = await run('Add a paper on physics', {
    get: async (url) => {
      if (url.includes('openalex')) throw Error('503')
      return data({
        message: { items: [{ title: ['Physics'], DOI: '10.1010/physics', author: [{ family: 'Q' }] }] },
      })
    },
  })
  assert.equal(r.candidates[0].provider, 'Crossref')
  assert.equal(r.candidates[0].title, 'Physics')
})
test('agent selection handles semantic matches, invalid indices and explicit boundaries', async () => {
  const prompts = []
  const agent = {
    request: async ({ prompt }) => {
      prompts.push(prompt)
      if (prompts.length === 1) return { action: 'refine', question: 'Image' }
      if (prompts.length === 2) return { action: 'search', matches: [-9, 0, 4, '1'] }
      return { action: 'search', matches: [0, 0] }
    },
  }
  const result = await run('the one that turns photos into small squares', {
    agent,
    request: {
      ids: [vit.id],
      scope: 'results',
      history: [{ user: 'private comment', notes: true }, { user: 'public question' }],
    },
  })
  assert.deepEqual(result.ids, ['vit'])
  assert.equal(result.semantic, true)
  assert.match(prompts[0], /public question/)
  assert.doesNotMatch(prompts.join(' '), /private comment|Gómez|Vaswani/)
  assert.equal(
    (await run('/find articles', { agent, request: { scope: 'results', ids: [] } })).empty,
    true,
  )
  assert.equal(prompts.length, 3)
})
test('an automatic scope cannot silently expand beyond the selected results', async () => {
  const request = { scope: 'results', ids: [vit.id], autoSearch: true }
  assert.deepEqual((await run('Vaswani', { request })).ids, [])
  assert.deepEqual((await run('Vaswani')).ids, [att.id])
  for (const scope of ['results', 'item'])
    assert.deepEqual(
      (await run('Vaswani', { request: { ...request, scope, autoSearch: false } })).ids,
      [],
    )
  const agent = {
    request: async ({ schema }) =>
      schema.properties.answer
        ? { action: 'answer', answer: 'Test answer [1]', citations: [1] }
        : { matches: [0], action: 'search' },
  }
  for (const query of [
    'Explain the method',
    'Citations in this paper',
    'How do they compare?',
    '/ask test',
  ])
    assert.equal((await run(query, { request, agent })).scopeSize, 1)
})
test('large libraries include candidates with no literal overlap using a bounded expanded search', async () => {
  const items = [...Array.from({ length: 1000 }, (_, i) => entry('item' + i, 'Test ' + i)), vit]
  const agent = {
    request: async ({ prompt, schema }) => {
      const obj = JSON.parse(prompt.slice(prompt.indexOf('{')))
      if (!obj.steps.length) {
        assert.equal(obj.catalogue.length, 0)
        return { action: 'refine', question: 'Dosovitskiy' }
      }
      assert.equal(obj.catalogue.length, 1)
      return { action: 'search', matches: [obj.catalogue.findIndex((i) => i.title === vit.title)] }
    },
  }
  const result = await run('find the one that chopped photos into little squares', {
    agent,
    items,
    request: { selected: 'item0' },
  })
  assert.equal(result.scopeSize, 1001)
  assert.equal(result.considered, 1)
  assert.deepEqual(result.ids, ['vit'])
})
test('a private reader cannot release its own public search terms', async () => {
  let contacted = false
  const result = await run('something about elephants', {
    agent: {
      request: async ({ purpose, prompt }) => {
        if (purpose === 'choose public search terms')
          return { topic: 'previous private record', readLinks: false }
        if (!JSON.parse(prompt.split('\n').at(-1)).steps.length)
          return { action: 'scholar', question: 'previous private record' }
        return { action: 'answer', answer: 'No authorised topic.' }
      },
    },
    get: async () => {
      contacted = true
    },
  })
  assert.equal(result.kind, 'answer')
  assert.equal(contacted, false)
})
test('signed-out open, follow-up, tags and note drafts use the selected record with no public lookup', async () => {
  let network = 0
  const services = {
    get: async () => {
      network++
    },
    agent: null,
  }
  assert.equal(chosenNumber('show the second one'), 1)
  assert.equal(chosenNumber('add the first one'), 0)
  assert.deepEqual(
    (await run('show the second one', { ...services, request: { previous: ['vit', 'graphs'] } })).ids,
    ['graphs'],
  )
  assert.deepEqual((await run('open this paper', services)).ids, ['vit'])
  assert.deepEqual((await run('Tag this as Read, Conference', services)).tags, ['Read', 'Conference'])
  assert.deepEqual((await run('Add the tag Reviewed to this paper', services)).tags, ['Reviewed'])
  assert.deepEqual(await run('Add a note: mention the comparison', services), {
    kind: 'note',
    ids: ['vit'],
    text: 'mention the comparison',
  })
  assert.equal(network, 0)
})
test('stopping a command cancels discovery instead of trying other providers', async () => {
  const c = new AbortController()
  let n = 0
  await assert.rejects(
    run('Add Attention is All You Need', {
      get: async () => {
        n++
        c.abort()
        throw Error('stopped')
      },
      signal: c.signal,
    }),
    /aborted/i,
  )
  assert.equal(n, 1)
})
