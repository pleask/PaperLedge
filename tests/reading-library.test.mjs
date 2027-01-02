import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Library, hash, bib } from '../desktop/library.cjs'
import { readingFiles, fileId } from '../desktop/reading-files.cjs'
import { readingLibrary, discovery } from '../desktop/reading.cjs'

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), 'library-links-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const home = join(parent, 'user')
  const root = join(parent, 'shared')
  const dir = join(root, 'First paper')
  await mkdir(dir, { recursive: true })
  const meta = join(dir, 'info.yaml')
  const body =
    'title: Sample surveys and income estimates\nfiles: [a.pdf, b.pdf]\nabstract: Personal abstract\nurl: "https://openreview.net/forum?id=paper1&private=hidden"\n'
  await writeFile(meta, body)
  const a = join(dir, 'a.pdf')
  const b = join(dir, 'b.pdf')
  const text = '%PDF-1.6\nSample estimates'
  await writeFile(a, text)
  await writeFile(b, text + ' revised')
  const lib = new Library(root, { id: 'tester', name: 'Reader' })
  await lib.load()
  const item = lib.items[0]
  assert.equal(item.pdfs.length, 2)
  const reading = readingLibrary(home)
  const files = readingFiles(home)
  return { home, root, dir, meta, a, b, sha256: hash(text), body, lib, item, files, reading }
}
test('publishes the bibliographic catalogue locally, without credentials, abstracts or a shared sidecar', async (t) => {
  const { root, dir, item, lib, files, reading } = await fixture(t)
  const key = 'catalogue-' + hash(root)
  await reading.publish(lib)
  const [record] = await files.read(key)
  assert.equal(record.title, item.title)
  assert.deepEqual(record.pdfs, ['a.pdf', 'b.pdf'])
  assert.equal(record.revision, item.revision)
  assert.equal(record.url, 'https://openreview.net/forum?id=paper1')
  assert.equal(record.addressKey, hash(item.url))
  assert.ok(
    !JSON.stringify(record).includes('hidden') && !JSON.stringify(record).includes('Personal abstract'),
  )
  assert.equal((await stat(files.dir)).mode & 0o077, 0)
  assert.equal((await stat(files.fileFor(key))).mode & 0o077, 0)
  assert.deepEqual((await readdir(dir)).sort(), ['a.pdf', 'b.pdf', 'info.yaml'])
  await files.write('sessions-' + hash(root), [])
  await reading.disconnect(root)
  assert.equal(await files.read(key), undefined)
  assert.equal(await files.read('sessions-' + hash(root)), undefined)
  await reading.publish(lib)
  assert.equal((await files.read(key)).length, 1)
})
test('keeps discovery details, short reasons and source links separate from library metadata, notes and BibTeX', async (t) => {
  const { root, item, files, reading, lib, body, meta, a, sha256 } = await fixture(t)
  const added = await lib.add({ title: 'Different content', doi: '10.1234/abcde' })
  const via = discovery({ fromBrowser: 'Chrome' })
  const reason = 'Check the weighting assumptions.'
  await reading.remember(lib, added.id, via, reason)
  const source = {
    id: fileId(a),
    sha256,
    title: item.title,
    quote: 'This is a private quote.',
    page: 2,
    ignored: '/tmp',
  }
  for (let n = 0; n < 3; n++) await reading.remember(lib, added.id, { source })
  const found = await reading.origin(lib, added.id)
  assert.equal(found.via, 'Chrome')
  assert.equal(found.reason, reason)
  assert.equal(found.sources.length, 1)
  assert.equal(found.sources[0].link.id, item.id)
  assert.equal(found.sources[0].link.document, 'a.pdf')
  assert.equal(found.sources[0].link.page, 2)
  const data = await files.read('origin-' + added.id)
  assert.ok(!JSON.stringify(data).includes('/tmp'))
  assert.equal(await readFile(meta, 'utf8'), body)
  const record = lib.get(added.id)
  const yaml = await readFile(join(root, record.relative, 'info.yaml'), 'utf8')
  for (const output of [yaml, bib(lib.items)]) {
    assert.ok(!output.includes(reason))
    assert.ok(!output.includes(source.quote))
  }
  assert.deepEqual(record.notes, [])
  await reading.remember(lib, added.id, undefined, '')
  assert.equal((await reading.origin(lib, added.id)).reason, '')
  assert.equal(discovery({}, null, true).via, 'Local PDF')
  assert.equal(discovery({ fromBrowser: 'Safari' }).via, 'Safari')
  assert.equal(discovery({ url: 'https://example.org/ref' }).via, 'example.org')
  assert.equal(discovery({}, { source }).via, 'PaperPane')
})
test('verified reading history selects the latest attachment and excludes unrelated files and arbitrary questions', async (t) => {
  const { root, item, files, reading, lib, a, b, sha256 } = await fixture(t)
  const uid = randomUUID(),
    foreign = fileId('/elsewhere.pdf')
  const base = {
    id: fileId(a),
    page: 2,
    count: 10,
    progress: 30,
    y: 0.31,
    sha256,
    time: 8,
    tabs: [fileId(b), foreign],
    questions: [
      { uid, text: 'How did weighting change?', draft: true },
      { uid: 'invalid', text: 'not a question' },
    ],
  }
  const key = 'sessions-' + hash(root)
  await files.write(key, [
    { ...base, id: foreign, time: 21 },
    { ...base, page: 20, time: 44 },
    base,
    { ...base, id: fileId(b), time: 1 },
  ])
  const { revision, data: summaries } = await reading.history(lib)
  assert.equal(await reading.history(lib, revision), null)
  await files.write(key, [base])
  const refreshed = await reading.history(lib, revision)
  assert.ok(refreshed && refreshed.revision !== revision)
  await files.write(key, [{ ...base, page: 20, time: 44 }, base])
  assert.deepEqual(Object.keys(summaries), [item.id])
  assert.equal(summaries[item.id].time, 8)
  assert.equal(summaries[item.id].document, 'a.pdf')
  assert.equal(summaries[item.id].questions.length, 1)
  assert.equal(summaries[item.id].questions[0].draft, true)
  let seen
  await reading.resume(lib, item.id, 'a.pdf', uid, (path) => {
    seen = files.take('pane', path)
  })
  assert.equal(seen.mode, 'resume')
  assert.equal(seen.page, 2)
  assert.equal(seen.uid, uid)
  assert.deepEqual(seen.tabs, [fileId(b)])
  assert.equal(seen.library, hash(root))
  assert.ok(!JSON.stringify(seen).includes('weighting'))
  await assert.rejects(
    reading.resume(lib, item.id, 'a.pdf', randomUUID(), () => {}),
    /no longer marked/,
  )
  await assert.rejects(
    reading.resume(lib, item.id, '../a.pdf', undefined, () => {}),
    /no longer attached/,
  )
  await writeFile(a, '%PDF-1.6 changed')
  await assert.rejects(
    reading.resume(lib, item.id, 'a.pdf', undefined, () => {}),
    /source has changed/,
  )
})
test('comparison binds the two PDF hashes, rejects equal bytes and refuses metadata edited after selection', async (t) => {
  const { root, item, files, reading, lib, a, b, sha256, meta } = await fixture(t)
  const first = { id: item.id, document: 'a.pdf' }
  const second = { id: item.id, document: 'b.pdf' }
  let received
  await reading.compare(lib, first, second, (path) => {
    assert.equal(path, a)
    received = files.take('pane', path)
  })
  assert.equal(received.sha256, sha256)
  assert.equal(received.library, hash(root))
  assert.deepEqual(received.other, { id: fileId(b), sha256: hash(await readFile(b)) })
  assert.equal(JSON.stringify(received).includes(root), false)
  await writeFile(b, await readFile(a))
  await assert.rejects(
    reading.compare(lib, first, second, () => {}),
    /identical/,
  )
  await writeFile(meta, 'title: A replacement\nfiles: [a.pdf, b.pdf]\n')
  await assert.rejects(
    reading.compare(lib, first, second, () => {}),
    /does not match/,
  )
})
test('an incoming save is bound to the file supplied by the OS, with fields and origin validated', async (t) => {
  const { files, reading, a, b, sha256 } = await fixture(t)
  let received
  const hint = {
    mode: 'save',
    title: 'Title',
    sha256,
    url: 'file:///etc/locked',
    doi: 'x',
    path: b,
    source: { title: 'Title!', quote: 'x'.repeat(1500), page: -1, sha256, id: 'bad' },
  }
  await files.send('ledge', a, hint, (file) => {
    assert.equal(reading.incoming(b), undefined)
    received = reading.incoming(file)
  })
  assert.equal(received.mode, 'save')
  assert.ok(!received.url && !received.doi && !received.path)
  assert.equal(received.source.quote.length, 1200)
  assert.equal(received.source.id, undefined)
  assert.equal(received.source.page, undefined)
  assert.equal(reading.incoming(a), undefined)
})
