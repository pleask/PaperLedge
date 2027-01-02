import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  truncate,
  unlink,
  utimes,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Library, hash } from '../desktop/library.cjs'
import { ask, passages } from '../desktop/research.cjs'
import { prepareSnapshot } from '../desktop/archive.cjs'
import { passageDestination, openLocation, pruneLocations } from '../desktop/locations.cjs'

const pdf = '%PDF-1.7\nOriginal study'
const sentence = 'We excluded the 50 unanswered questions when computing accuracy.'
const question = 'Which unanswered questions were excluded?'
const answer = 'The authors excluded unanswered questions [1].'
const extract = async () => ({ pages: ['Title page.', 'Methods. ' + sentence + ' End.'], count: 2 })
async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-evidence-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const dir = join(root, 'Reed')
  await mkdir(dir)
  await writeFile(join(dir, 'main report.pdf'), pdf)
  await writeFile(join(dir, 'supplement.pdf'), pdf + ' appendix')
  await writeFile(
    join(dir, 'info.yaml'),
    'title: Evaluation protocols\nfiles: ["main report.pdf", "supplement.pdf"]\n',
  )
  const lib = new Library(root, { id: 'alice', name: 'Alice' })
  await lib.load()
  const { id } = lib.items[0]
  return { lib, dir, id, home: join(root, 'home') }
}

function request(lib, id, agent, overrides) {
  return ask({
    lib,
    ids: [id],
    question,
    agent: { request: agent },
    extract,
    report: () => {},
    signal: AbortSignal.timeout(6000),
    ...overrides,
  })
}

test('PDF text uses the same ligature and line-break handling as PaperPane', () => {
  const raw = 'The ﬁnal efﬁ‐\nciency was 83%.\nImpro\u00ad\nvement was 10².'
  assert.equal(passages(raw, 8)[0].text, 'The final efficiency was 83%. Improvement was 10².')
  assert.equal(passages('The ﬁnal paragraph.', 'Saved page')[0].text, 'The ﬁnal paragraph.')
})

test('only local evidence can identify a PDF page and supply its highlighted sentence', async (t) => {
  const { lib, dir, id } = await fixture(t)
  const result = await request(lib, id, async ({ prompt, schema }) => {
    assert.ok(schema.properties.quotes)
    assert.ok(prompt.includes(sentence))
    for (const privateValue of [hash(pdf), dir, id, 'main report.pdf', 'supplement.pdf'])
      assert.equal(prompt.includes(privateValue), false)
    return {
      answer,
      citations: [1, 0, '2', 17],
      quotes: [{ number: 1, text: sentence, document: 'supplement.pdf', page: 0 }],
    }
  })
  assert.equal(result.citations.length, 1)
  const c = result.citations[0]
  assert.equal(c.quote, sentence)
  assert.equal(c.page, 2)
  assert.deepEqual(c.target, { document: 'main report.pdf', sha256: hash(pdf), page: 1 })
  const destination = await passageDestination(lib, id, { ...c.target, quote: c.quote, question })
  assert.equal(destination.file, join(dir, 'main report.pdf'))
  assert.equal(destination.page, 1)
  assert.deepEqual(destination.passage, { quote: sentence, question, title: 'Evaluation protocols' })
})

test('grouped references are numbered in reading order without reassigning quotes or invalid sources', async (t) => {
  const { lib, id } = await fixture(t)
  const result = await request(lib, id, async () => ({
    answer: 'First [2]. Then [1, 2]. Missing [77].',
    citations: [1, 2, 77],
    quotes: [{ number: 1, text: sentence }],
  }))
  assert.equal(result.answer, 'First [1]. Then [2] [1]. Missing [source unavailable].')
  assert.deepEqual(
    result.citations.map((c) => [c.number, c.page, c.quote]),
    [
      [1, 1, undefined],
      [2, 2, sentence],
    ],
  )
})

test('an absent, invented, repeated or mismatched quote never becomes a highlight', async (t) => {
  const { lib, id } = await fixture(t)
  for (const quotes of [
    undefined,
    {},
    [{ number: 1, text: 50 }],
    [{ number: 2, text: sentence }],
    [{ number: 1, text: 'All 50 unanswered questions were scored as errors.' }],
    [{ number: 1, text: 'a repeated sentence' }],
  ]) {
    const result = await request(lib, id, async () => ({ answer, citations: [1], quotes }), {
      extract: async () => ({
        pages: [sentence + ' a repeated sentence, a repeated sentence.'],
        count: 1,
      }),
    })
    assert.equal(result.citations[0].quote, undefined)
    assert.ok(result.citations[0].text.includes(sentence))
  }
})

test('saved pages link to the exact HTML bytes. Clips and notes have no document target', async (t) => {
  const { lib } = await fixture(t)
  const record = { title: 'Survey protocol', url: 'https://example.org/study' }
  const archive = await prepareSnapshot(
    {
      html: '<p>Methods.</p><p>We ex<em>cluded</em> the 50 unanswered questions when computing <b>accuracy</b>.</p><table><tr><td>Observed</td><td>50</td></tr></table>',
    },
    record,
  )
  const { id } = await lib.add(record, null, 'A saved text clip.', archive)
  await lib.saveNote(id, null, 'Private review comment.')
  const result = await request(
    lib,
    id,
    async () => ({
      answer,
      citations: [1, 2, 3],
      quotes: [{ number: 1, text: sentence }],
    }),
    { includeNotes: true },
  )
  const [snapshot, clip, note] = result.citations
  assert.equal(snapshot.page, 'Saved page')
  assert.equal(snapshot.quote, sentence)
  assert.equal(snapshot.text, 'Methods. ' + sentence + ' Observed 50')
  assert.equal(snapshot.target.sha256, hash(archive.html))
  assert.notEqual(snapshot.target.sha256, archive.digest)
  assert.equal(snapshot.target.page, 0)
  assert.equal(clip.target, undefined)
  assert.equal(note.target, undefined)
  const dest = await passageDestination(lib, id, { ...snapshot.target, quote: sentence })
  assert.equal(dest.file, await lib.snapshot(id))
  assert.deepEqual(dest.passage, { quote: sentence })
  await assert.rejects(passageDestination(lib, id, { ...snapshot.target, page: 1 }))
})

test('search and answer links never open another file or a replaced attachment', async (t) => {
  const { lib, id, dir } = await fixture(t)
  const target = { document: 'supplement.pdf', sha256: hash(pdf + ' appendix'), page: 5 }
  const dest = await passageDestination(lib, id, target)
  assert.equal(dest.file, join(dir, target.document))
  assert.equal(dest.page, 5)
  assert.equal(dest.passage, undefined)
  for (const patch of [
    { document: '../main report.pdf' },
    { document: 'main report.pdf' },
    { document: join(dir, target.document) },
    { sha256: 'not a checksum' },
    { quote: 'q'.repeat(1601) },
    { quote: '\u0000' },
    { page: -1 },
    { page: '0' },
    { page: 1.5 },
  ])
    await assert.rejects(passageDestination(lib, id, { ...target, ...patch }))
  await writeFile(dest.file, pdf + ' replaced')
  await assert.rejects(passageDestination(lib, id, target), /changed/)
  await writeFile(dest.file, pdf + ' appendix')
  await writeFile(join(dir, 'info.yaml'), 'title: Changed attachment\n')
  await assert.rejects(passageDestination(lib, id, target), /changed/)
})

test('an attachment swapped during extraction supplies no evidence', async (t) => {
  const { lib, id } = await fixture(t)
  const result = await request(
    lib,
    id,
    async ({ prompt }) => {
      assert.ok(!prompt.includes(sentence))
      return { answer: 'Not enough evidence.', citations: [] }
    },
    {
      extract: async (file) => {
        await writeFile(file, pdf + ' revised')
        return extract()
      },
    },
  )
  assert.equal(result.citations.length, 0)
  assert.match(result.warnings[0], /PDF text unavailable/)
})

test('a PDF above the reader limit retains the page, excerpt and reference without an unusable link', async (t) => {
  const { lib, id, dir } = await fixture(t)
  await truncate(join(dir, 'main report.pdf'), 351 * 1024 * 1024)
  const result = await request(lib, id, async () => ({ answer, citations: [1] }))
  assert.equal(result.citations[0].target, undefined)
  assert.equal(result.citations[0].page, 2)
  assert.ok(result.citations[0].text.includes(sentence))
  assert.match(result.warnings[0], /350 MB/)
})

test('the private one-use handoff includes selected passages only and is removed on failure', async (t) => {
  const { lib, id, home } = await fixture(t)
  const other = { title: 'Another scoring rule', quote: 'We counted all skipped items.', page: 3 }
  const target = {
    document: 'main report.pdf',
    sha256: hash(pdf),
    page: 1,
    quote: sentence,
    question,
    other: { ...other, file: 'arbitrary.pdf' },
    note: 'a private note',
  }
  const dest = await passageDestination(lib, id, target)
  const pending = join(home, 'NoteLocations')
  await openLocation(home, dest, async (file) => {
    assert.equal(file, dest.file)
    const names = await readdir(pending)
    assert.equal(names.length, 1)
    const hint = join(pending, names[0])
    assert.equal((await stat(hint)).mode & 0o077, 0)
    const { sent, ...packet } = JSON.parse(await readFile(hint, 'utf8'))
    assert.ok(Number.isSafeInteger(sent))
    assert.deepEqual(packet, {
      format: 'paperledge/passage-1',
      sha256: hash(pdf),
      page: 1,
      passage: { question, title: 'Evaluation protocols', quote: sentence, other },
    })
    await unlink(hint)
  })
  await assert.rejects(
    openLocation(home, dest, async () => {}, 1),
    /pick up the passage/,
  )
  assert.deepEqual(await readdir(pending), [])
})

test('startup discards expired handoffs after an interrupted launch, retaining live and unrelated files', async (t) => {
  const { home } = await fixture(t)
  const dir = join(home, 'NoteLocations')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const active = hash('fresh') + '.json'
  const files = [active, hash('old') + '.json', 'other.json', '51b9cfb8-368d-4918-b9a2-024c2a418199.tmp']
  for (const name of files) {
    const file = join(dir, name)
    await writeFile(file, '{}', { mode: 0o600 })
    if (name !== active) await utimes(file, 100000, 100000)
  }
  await pruneLocations(home)
  assert.deepEqual((await readdir(dir)).sort(), [active, 'other.json'].sort())
})
