// Optional live test using only invented content and a developer's CLI login.
// The production UI has its own isolated profile, tested separately.
import { ask } from '../desktop/research.cjs'
import { createReader } from '../desktop/terra-session.cjs'
import assert from 'node:assert/strict'
const agent = createReader()
const it = {
  id: 'fiction',
  title: 'Comparing two imaginary sensors',
  year: '2025',
  author: 'A. Example',
  tags: [],
  abstract: 'The mean reading was 37 degrees for sensor K and 29 degrees for sensor L.',
  pdfs: [],
}
const lib = { get: () => it, notes: async () => [] }
try {
  const result = await ask({
    lib,
    ids: [it.id],
    question: 'Which sensor had the higher reading and by how much?',
    includeNotes: false,
    agent,
    report: console.log,
    signal: AbortSignal.timeout(65000),
  })
  console.log(result.answer)
  assert.match(result.answer, /8|eight/i)
  assert.equal(result.citations[0]?.id, it.id)
  console.log('Synthetic question returned a valid citation.')
} finally {
  agent.close()
}
