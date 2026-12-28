import { command } from '../desktop/command.cjs'
import { createReader } from '../desktop/terra-session.cjs'
import assert from 'node:assert/strict'
const agent = createReader()
const items = [
  [
    'An Image Is Worth 16x16 Words: Transformers for Image Recognition at Scale',
    'A. Dosovitskiy',
    'Images are split into patches.',
  ],
  ['Fictional sensor calibration', 'T. Example', 'Sensor K read 37 degrees and L read 29.'],
  ['Correlation data in plants', 'J. Smith', 'Plants were observed in January.'],
].map(([title, author, abstract], i) => ({
  id: String(i),
  title,
  author,
  abstract,
  tags: [],
  year: '2020',
  pdfs: [],
  clips: [],
  doi: '',
  url: '',
}))
const lib = { get: (id) => items.find((it) => it.id === id), items, notes: async () => [] }
async function run(text, opts = {}) {
  const response = await command({
    lib,
    request: { text, selected: '0', ...opts },
    agent,
    report: console.log,
    signal: AbortSignal.timeout(90000),
  })
  console.log(
    response.kind,
    response.ids,
    response.answer || response.candidates?.map((c) => [c.title, c.pdf]).slice(0, 2),
    response.warnings,
  )
  return response
}
try {
  const search = await run(
    'Find the one that chopped pictures into little squares and fed them to a language-style network',
  )
  const answer = await run('What was the difference between the two temperature readings?')
  const follow = await run('Which was warmer?', {
    history: [
      { user: 'What was the difference between the two temperature readings?', summary: answer.answer },
    ],
    previous: answer.ids,
  })
  const added = await run('Add the original transformer paper by Vaswani et al and tag it NLP')
  assert.deepEqual(search.ids, ['0'])
  assert.match(answer.answer, /8|eight/i)
  assert.match(follow.answer, /K\b/)
  assert.match(added.candidates[0]?.title, /Attention Is All You Need/i)
  assert.match(added.candidates[0]?.pdf, /1706.03762/)
  assert.deepEqual(added.candidates[0].tags, ['NLP'])
  items.unshift(
    ...Array.from({ length: 400 }, (_, i) => ({
      ...items[2],
      id: 'plant' + i,
      title: 'Fictional data on tree growth in region ' + i,
    })),
  )
  const large = await run(
    'a paper where you chop photos into little squares before feeding them to a language-style network',
    { mode: 'search', selected: 'plant0' },
  )
  assert.equal(large.considered, 120)
  assert.equal(large.scopeSize, 403)
  assert.deepEqual(large.ids, ['0'])
} finally {
  agent.close()
}
