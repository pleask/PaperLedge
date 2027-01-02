import test from 'node:test'
import assert from 'node:assert/strict'
import { rank, rankedMatches, suggestionQuery, lookupPhrase } from '../desktop/search.cjs'
import { command } from '../desktop/command.cjs'

// Only the public title and address of the actual blog post. No live requests.
const title = 'Independent Assessment of Anthropic’s Agent Control and Monitoring Systems'
const url = 'https://metr.org/blog/2026-12-22-anthropic-control-assessment/'
const article = { id: 'a', title, url, author: 'METR', journal: 'METR Blog', year: '2026', tags: [] }
const other = {
  ...article,
  id: 'b',
  title: 'Control assessment of another lab',
  url: 'https://metr.org/blog/2026-12-22-other-control-assessment/',
}
const substring = { id: 'c', title: 'Metrics at Anthropic', author: 'J. Sample', year: '2026', tags: [] }
const items = [other, substring, article]
function run(text, { request = {}, agent, entries = items } = {}) {
  return command({
    lib: { items: entries },
    request: { text, ...request },
    agent,
    report: () => {},
    signal: new AbortController().signal,
    get: async () => {
      throw Error('Unexpected public request')
    },
  })
}
function first(text, records = items) {
  return rankedMatches(records, suggestionQuery(text))[0]
}
test('titles, publisher names, informal wording and misspellings match locally while typing and after Enter', async () => {
  for (const q of [
    title,
    title + ' - METR',
    title.replace('’', "'"),
    'independent asessment of anthropics controls',
    'METR Anthropic control assessment',
    'METR’s assessment of Anthropic',
    'METR Anthropic control assessment?',
    'Where is the METR report on Anthropic?',
    'show me METR’s latest blogpost on Anthropics controls',
    'Can you find the METR report on Anthropic for me?',
    'find me the recent blog post published by METR about Anthropic',
    'What is the name of the METR report about agent control?',
    'anthropic-control-assessment',
    'METR’s Anthropic monitoring',
    'Find the article from Model Evaluation & Threat Research on Anthropic',
  ]) {
    assert.equal(first(q)?.item.id, article.id, q)
    const r = await run(q)
    assert.equal(r.kind, 'search', q)
    assert.equal(r.ids[0], article.id, q)
    assert.equal(r.confident, true, q)
  }
  assert.equal(first('METR')?.item.author, 'METR')
  assert.equal(first('METR Anthropic control assessment', [other])?.confident, false)
  assert.equal(first('METR Anthropic', [substring])?.confident, false)
  assert.deepEqual(rank(items, 'METR 2019'), [])
})

test('publishing site and byline remain searchable independently without a hardcoded organisation list', () => {
  const byline = { ...article, title: 'An update', journal: '', author: 'S. Example' }
  for (const q of [
    'METR Anthropic',
    'model evaluation and threat research on anthropic',
    'S. Example',
    'anthropic control assessment',
  ]) {
    assert.equal(first(q, [byline])?.item.id, article.id, q)
  }
  const lab = {
    id: 'lab',
    title: 'Noise at sea',
    author: 'Coastal Measurement and Acoustics Laboratory',
    tags: [],
  }
  assert.equal(first('CMAL', [lab])?.item.id, 'lab')
  const aliases = [{ ...lab, repaired: { original: 'NOISEATSEA' }, aliases: ['Ocean sound experiment'] }]
  assert.equal(first('noiseatsea', aliases).exact, true)
  assert.equal(first('Ocean sound experiment', aliases).exact, true)
})

test('complete addresses match one page, ignoring tracking and fragments while respecting real query parameters', async () => {
  const canonical = url.replace('https://', 'http://www.').replace(/\/$/, '')
  for (const q of [url, canonical, url.slice(8), canonical + '?utm_source=digest#part2']) {
    assert.deepEqual(rank(items, q), [article])
    const r = await run('find ' + q)
    assert.deepEqual(r.ids, [article.id])
    assert.equal(r.confident, true)
  }
  const page = { ...article, url: 'https://example.com/?article=2' }
  assert.deepEqual(rank([page], 'https://example.com/?article=1'), [])
  assert.deepEqual(rank([page], page.url), [page])
  assert.deepEqual(rank(items, url.replace('anthropic', 'unknown')), [])
  const accented = { ...article, title: 'News', url: 'https://example.org/%C3%A9tude-de-la-for%C3%AAt' }
  assert.equal(first('étude de la forêt', [accented]).exact, true)
  assert.doesNotThrow(() => rank([{ ...article, url: 'https://invalid.org/%z' }], 'METR'))
  const arxiv = { ...article, url: 'https://arxiv.org/abs/2010.11929v2' }
  assert.deepEqual(rank([arxiv], 'https://arxiv.org/pdf/2010.11929.pdf'), [arxiv])
})

test('ordinary prompts reach the reader even on strong matches and local search stays scoped', async () => {
  const calls = []
  const agent = {
    request: async ({ prompt, schema }) => {
      calls.push(prompt)
      if (schema.properties.queries) return { queries: [] }
      return { action: 'search', matches: [] }
    },
  }
  for (const q of [title, 'Find ' + url, 'What is the name of the METR report about agent control?']) {
    const r = await run(q, { agent })
    assert.equal(r.ids[0], article.id, q)
  }
  assert.equal(calls.length, 3)
  for (const prompt of calls) assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).catalogue, [])
  const filler = Array.from({ length: 150 }, (_, i) => ({ id: 's' + i, title: 'Other ' + i, tags: [] }))
  const r = await run('find the METR report on Anthropic', { entries: [...filler, ...items], agent })
  assert.equal(r.ids[0], article.id)
  assert.equal(r.semantic, true)
  assert.equal(r.confident, true)
  const local = await run('/find ' + title, { agent })
  assert.equal(local.ids[0], article.id)
  assert.equal(calls.length, 4)
  const restricted = await run('find ' + title, {
    request: { scope: 'results', ids: [other.id] },
    agent,
  })
  assert.ok(!restricted.ids.includes(article.id))
  assert.equal((await run('What does the METR report conclude?')).kind, 'login')
})

test('public lookup suggestions keep only deliberately entered publication text', () => {
  const phrase = 'METR Anthropic control assessment'
  for (const prefix of [
    '',
    'find online ',
    'Search the web for ',
    'Please look up online ',
    'Find me ',
    '/find ',
  ])
    assert.equal(lookupPhrase(prefix + phrase), phrase)
  for (const q of [
    'add a note on Anthropic assessments',
    'which papers Alice commented on',
    'papers annotated by Myra',
    'how many results',
    'tell me about this paper',
    'filter my reading folder',
    'fix these titles',
    'tag this as read',
    'hello',
    'open /Users/me/Desktop/tmp.pdf',
    'find text in /Users/example/Documents/test file',
    'https://example.org/private?doc=x',
    'new chat',
    'share @person metadata',
    'search for 10.1234/catalogue',
    'two\nlines',
    'What is the evidence?',
  ])
    assert.equal(lookupPhrase(q), '', q)
})

test('partial activity requests do not offer a public search while typing', () => {
  for (const [start, rest] of [
    ['Find papers Robin ', 'commented on'],
    ['Find papers Robin ', 'highlighted'],
    ['Please find all the papers that alexwriter ', 'has commented on'],
    ['Show articles Alex Smith ', 'highlighted'],
    ['Find references Dana ', 'has annotated'],
  ]) {
    for (let i = 1; i <= rest.length; i++) {
      const draft = start + rest.slice(0, i)
      assert.equal(lookupPhrase(draft), '', draft)
    }
  }
  for (const query of [
    'computer vision',
    'high performance',
    'papers computer vision',
    'papers on high performance computing',
    'papers about computer vision',
    'papers Robin high performance',
    'papers on privacy high',
    'papers on climate change com',
  ])
    assert.equal(lookupPhrase('Find ' + query), query)
})
