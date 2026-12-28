import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import YAML from 'yaml'
import { Library, bib, scan } from '../desktop/library.cjs'
import { ask } from '../desktop/research.cjs'
const paper = Buffer.from('%PDF-1.4\nA test attachment')
const alice = { id: 'alice', name: 'Alice' }
const bob = { id: 'bob', name: 'Bob' }
async function start(t) {
  const base = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'test-ledge-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = path.join(base, 'Notes & research')
  await fs.mkdir(root)
  return new Library(root, alice)
}
test('per-entry YAML, quoted words, matching PDF hashes and portable paths', async (t) => {
  const a = await start(t)
  const it = await a.add(
    { title: 'Yes', author: 'Test, K', year: '2020', tags: ['off', '2020-02-02', 'α'] },
    paper,
  )
  const dir = await a.dir(a.get(it.id))
  const text = await fs.readFile(path.join(dir, 'info.yaml'), 'utf8')
  assert.ok(!text.includes(a.root))
  assert.match(text, /"off"/)
  const doc = YAML.parse(text)
  assert.deepEqual(doc.files, ['paper.pdf'])
  assert.deepEqual(await fs.readFile(await a.pdf(it.id)), paper)
  const other = path.join(path.dirname(a.root), 'Different path')
  await fs.cp(a.root, other, { recursive: true })
  const b = new Library(other, bob)
  await b.load()
  assert.equal(b.items[0].title, 'Yes')
  assert.deepEqual(await fs.readFile(await b.pdf(b.items[0].id)), paper)
  assert.equal((await b.add({ title: 'New' }, paper)).duplicate, true)
})
test('repeated Safari clips keep distinct selections in one record', async (t) => {
  const a = await start(t)
  const record = { title: 'Report', url: 'https://example.org/report?utm_source=test' }
  const first = await a.add(record, null, 'First passage')
  const second = await a.add({ ...record, url: 'https://example.org/report' }, paper, 'Another section')
  assert.equal(first.id, second.id)
  assert.ok(second.attached && second.clipped)
  assert.equal((await a.add(record, paper, 'Another section')).clipped, false)
  assert.equal(a.items.length, 1)
  assert.equal(a.items[0].clips.length, 2)
  assert.equal((await a.notes(first.id, true)).length, 2)
  assert.equal(a.items[0].pdfs.length, 1)
})
test('same arXiv paper in PDF and abstract URLs resolves to one entry', async (t) => {
  const a = await start(t)
  const r = await a.add({ title: 'Preprint', url: 'https://arxiv.org/abs/2010.11929' })
  const r2 = await a.add({ title: 'Preprint', url: 'https://arxiv.org/pdf/2010.11929.pdf' }, paper)
  assert.equal(r.id, r2.id)
  assert.equal(a.items.length, 1)
})
test('multiple collaborators, stale metadata and stale note revisions', async (t) => {
  const a = await start(t),
    b = new Library(a.root, bob)
  const { id } = await a.add({ title: 'Original' })
  await b.load()
  const base = b.get(id)
  await a.saveNote(id, null, 'First user')
  await b.saveNote(id, null, 'Second user')
  await a.load()
  const notes = await a.notes(id)
  assert.equal(notes.length, 2)
  const yaml = YAML.parse(await fs.readFile(path.join(await a.dir(a.get(id)), 'info.yaml'), 'utf8'))
  assert.deepEqual(yaml.notes.sort(), ['shelf-alice.md', 'shelf-bob.md'])
  assert.match(notes.find((n) => !n.mine).text, /Bob\n\nSecond user/)
  await assert.rejects(b.update(id, base.revision, { ...base, title: 'Stale' }), /Another edit/)
  const prev = notes.find((n) => n.mine)
  await a.saveNote(id, prev.revision, 'New')
  await assert.rejects(a.saveNote(id, prev.revision, 'Old'), /Another edit/)
  assert.equal((await a.notes(id)).find((n) => n.mine).text, 'New')
})
test('editing a native Papis reference preserves other fields and comments', async (t) => {
  const a = await start(t)
  const meta = path.join(a.root, 'info.yaml')
  await fs.writeFile(
    meta,
    '# native entry\ntitle: Original\nauthor_list:\n  - {family: Shah, given: Tara}\nyear: 2025\nvolume: 5\npages: 45-64\ninstitution: Research\nfiles: [paper.pdf, data.csv]\ncustom:\n  owner: testing\n',
  )
  await a.load()
  const it = a.items[0]
  assert.equal(it.author, 'Tara Shah')
  await a.update(it.id, it.revision, { ...it, title: 'A & B', tags: 'On, Needs work' })
  const text = await fs.readFile(meta, 'utf8')
  assert.match(text, /native entry/)
  const d = YAML.parse(text)
  assert.equal(d.volume, 5)
  assert.deepEqual(d.files, ['paper.pdf', 'data.csv'])
  assert.equal(d.author_list[0].family, 'Shah')
  assert.equal(d.custom.owner, 'testing')
  assert.match(bib(a.items), /pages = \{45-64\}/)
  assert.match(bib(a.items), /A \\& B/)
})
test('skips bad metadata, symlinks and files outside the paper directory', async (t) => {
  const a = await start(t)
  const out = path.join(path.dirname(a.root), 'outside.pdf')
  await fs.writeFile(out, paper)
  await fs.writeFile(
    path.join(a.root, 'info.yaml'),
    'title: Escapes\nfiles: [../outside.pdf, alias.pdf, /tmp/no.pdf]\nnotes: [../anything.md]',
  )
  await fs.symlink(out, path.join(a.root, 'alias.pdf'))
  await fs.mkdir(path.join(a.root, 'bad'))
  await fs.writeFile(path.join(a.root, 'bad/info.yaml'), 'title: [malformed')
  await a.load()
  assert.equal(a.items.length, 1)
  assert.equal(a.warnings.length, 1)
  for (const i of [0, 1, 2]) await assert.rejects(a.pdf(a.items[0].id, i))
  assert.ok((await a.notes(a.items[0].id)).some((n) => n.failed))
  await assert.rejects(a.add({ title: 'Broken' }, Buffer.from('<html>')))
})
test('evidence reads saved web passages while keeping shared notes opt-in', async (t) => {
  const lib = await start(t)
  const { id } = await lib.add(
    { title: 'Measurements', url: 'https://example.org' },
    null,
    'Observed flux',
  )
  await lib.saveNote(id, null, 'Internal thought')
  let last
  const agent = {
    request: async ({ prompt }) => {
      last = prompt
      return { answer: 'flux [1]', citations: [1, 0, 10, '3', 1] }
    },
  }
  const opts = {
    lib,
    ids: [id],
    question: 'What happened to flux?',
    agent,
    report: () => {},
    signal: new AbortController().signal,
  }
  const result = await ask(opts)
  assert.match(last, /Observed flux/)
  assert.doesNotMatch(last, /Internal thought/)
  assert.equal(result.citations.length, 1)
  assert.equal(result.citations[0].page, 'Saved page')
  await ask({ ...opts, includeNotes: true })
  assert.match(last, /Internal thought/)
})
test('retrieval bounds planner picks to the user’s scope and cites actual PDF pages', async (t) => {
  const lib = await start(t)
  for (let i = 0; i < 8; i++)
    await lib.add({ title: 'Item ' + i }, Buffer.concat([paper, Buffer.from(String(i))]))
  const ids = lib.items.map((i) => i.id)
  const agent = {
    request: async ({ prompt }) =>
      prompt.includes('zero-based')
        ? { sources: [3, 3, -1, 22], keywords: 'consistency' }
        : { answer: 'Matched [1]', citations: [1] },
  }
  const res = await ask({
    lib,
    ids,
    question: 'Consistency?',
    agent,
    extract: async () => ({ pages: ['Preface', 'Consistency improves.'], count: 2 }),
    report: () => {},
    signal: new AbortController().signal,
  })
  assert.equal(res.read, 1)
  assert.equal(res.citations[0].id, ids[3])
  assert.equal(res.citations[0].page, 2)
})
