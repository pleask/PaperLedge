import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { checkLibrary } from '../desktop/check.cjs'
import { hash, Library } from '../desktop/library.cjs'
import { prepareSnapshot } from '../desktop/archive.cjs'

const paper = Buffer.from('%PDF-1.5\noriginal')
const owner = '1'.repeat(24)
const write = (dir, file, data) =>
  fs.writeFile(
    path.join(dir, file),
    typeof data === 'object' && !Buffer.isBuffer(data) ? JSON.stringify(data) : data,
  )
async function setup(t) {
  const base = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'paperledge-check-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = path.join(base, 'Library')
  await fs.mkdir(root)
  return new Library(root, { id: 'first', name: 'Alex' })
}

test('a complete library verifies each file once, reports progress and leaves the files alone', async (t) => {
  const lib = await setup(t)
  const item = { title: 'One', url: 'https://example.org' }
  const page = await prepareSnapshot({ html: '<p>First page</p>' }, item)
  const { id } = await lib.add(item, paper, '', page)
  await lib.add(item, null, '', await prepareSnapshot({ html: '<p>A revision</p>' }, item))
  await lib.saveNote(id, null, 'Comment')
  const dir = await lib.dir(lib.get(id))
  const note = { format: 'paperpane/1', owner, sha256: hash(paper), notes: [] }
  await write(dir, 'paper.pdf.paperpane-' + owner + '.json', note)
  await write(dir, 'snapshot.html.paperpane-' + owner + '.json', { ...note, sha256: hash(page.html) })
  const before = await fs.readdir(dir)
  const snapshot = () =>
    Promise.all(
      before.map(async (name) => {
        const file = path.join(dir, name)
        return [hash(await fs.readFile(file)), (await fs.stat(file)).mtimeMs]
      }),
    )
  const files = await snapshot()
  const events = []
  const result = await checkLibrary(lib.root, { report: (event) => events.push(event) })
  assert.deepEqual(result.issues, [])
  assert.equal(result.references, 1)
  assert.equal(result.checksums, 3)
  assert.equal(result.files, 4)
  assert.equal(result.issueCount, 0)
  assert.deepEqual(events[0], { done: 0, total: 1 })
  assert.deepEqual(events.at(-1), { done: 1, total: 1 })
  assert.deepEqual(await fs.readdir(dir), before)
  assert.deepEqual(await snapshot(), files)
  await write(dir, 'paper.pdf', '%PDF-changed')
  await write(dir, 'snapshot.html', page.html.replace('First page', 'Changed page'))
  await fs.unlink(path.join(dir, lib.ownName()))
  const damaged = await checkLibrary(lib.root)
  assert.equal(damaged.checksums, 1)
  assert.equal(damaged.issueCount, 3)
  assert.ok(damaged.issues.every((r) => r.id === id))
  assert.match(damaged.issues.find((r) => r.message.includes('paper.pdf')).message, /differs/)
  assert.match(damaged.issues.find((r) => r.message.includes('snapshot.html')).message, /differs/)
  assert.match(damaged.issues.find((r) => r.message.includes('shelf-first.md')).message, /Missing/)
})

test('the check sees missing snapshots, orphaned PaperPane notes, duplicate citation keys and malformed metadata', async (t) => {
  const lib = await setup(t)
  await write(lib.root, 'info.yaml', 'title: One\nfiles: [missing.html, not.pdf]\nref: Same\n')
  await write(lib.root, 'not.pdf', 'HTML')
  await write(lib.root, 'other.pdf.paperpane-' + owner + '.json', '{}')
  await write(lib.root, 'not.pdf.paperpane-' + owner + '.json', '{')
  await fs.mkdir(path.join(lib.root, 'two'))
  await write(lib.root, 'two/info.yaml', 'title: Two\nref: same\n')
  await fs.mkdir(path.join(lib.root, 'bad'))
  await write(lib.root, 'bad/info.yaml', 'title: [')
  const result = await checkLibrary(lib.root)
  const messages = result.issues.map((x) => x.message).join('\n')
  assert.equal(result.references, 2)
  assert.match(messages, /missing\.html/)
  assert.match(messages, /PDF header/)
  assert.match(messages, /unlisted file, other\.pdf/)
  assert.match(messages, /could not verify the PaperPane/i)
  assert.match(messages, /bad .*YAML/)
  assert.equal(result.issues.filter((x) => x.message.includes('citation key')).length, 2)
})

test('Zotero associations are matched by key across folder moves, including archived pages, URL notes and generic files', async (t) => {
  const lib = await setup(t)
  const entry = 'ITEMKEY1'
  const imported = {
    entry,
    records: [
      { key: entry },
      ...['PDFKEY01', 'WEBKEY01', 'LINKKEY1', 'ZIPKEY01'].map((key, i) => ({
        key,
        type: 'attachment',
        itemID: i + 1,
      })),
      { type: 'annotation', annotation: { parentItemID: 1 } },
    ],
    attachments: [
      { key: 'PDFKEY01', file: 'paper.pdf', sha256: hash(paper) },
      {
        key: 'WEBKEY01',
        file: 'snapshot.html',
        sha256: hash('<html>'),
        textStatus: 'The saved webpage contained no text.',
      },
      { key: 'LINKKEY1', file: 'Zotero link.md', url: 'https://example.org' },
      { key: 'ZIPKEY01', file: 'Data.zip', sha256: hash('attachment') },
    ],
  }
  const dir = path.join(lib.root, 'renamed')
  await fs.mkdir(dir)
  const manifest = {
    entries: [
      {
        key: entry,
        folder: 'original',
        objects: [entry, 'PDFKEY01', 'WEBKEY01', 'LINKKEY1', 'ZIPKEY01'],
      },
    ],
  }
  await write(lib.root, '.zotero-import.json', manifest)
  await write(
    dir,
    'info.yaml',
    'title: Example\nzotero_key: ' +
      entry +
      '\nzotero_group: 24\nfiles: [paper.pdf, snapshot.html, Data.zip]\nnotes: [Zotero link.md]\n',
  )
  await write(dir, 'paper.pdf', paper)
  await write(dir, 'snapshot.html', '<html>')
  await write(dir, 'Data.zip', 'attachment')
  await write(dir, 'Zotero link.md', 'https://example.org')
  await write(dir, '.zotero.json', imported)
  const ok = await checkLibrary(lib.root)
  assert.deepEqual(ok.issues, [])
  assert.equal(ok.checksums, 3)
  await write(dir, '.zotero.json', { ...imported, pending: [{ key: 'UNSYNCED', file: 'not-here.pdf' }] })
  const pending = await checkLibrary(lib.root)
  assert.deepEqual(pending.issues, [])
  assert.equal(pending.pending, 1)
  await write(dir, 'Data.zip', 'changed')
  await write(dir, '.zotero.json', {
    ...imported,
    entry: 'OTHERKEY',
    records: [...imported.records, { type: 'annotation', annotation: { parentItemID: 999 } }],
  })
  const errors = await checkLibrary(lib.root)
  assert.equal(errors.issueCount, 3)
  const messages = errors.issues.map((i) => i.message).join('\n')
  assert.match(messages, /Data\.zip differs/)
  assert.match(messages, /different reference/)
  assert.match(messages, /annotation has no matching/)
  await write(dir, '.zotero.json', { ...imported, records: [{ key: entry }], attachments: [] })
  assert.match((await checkLibrary(lib.root)).issues[0].message, /original Zotero records are missing/)
  await fs.unlink(path.join(dir, '.zotero.json'))
  assert.match((await checkLibrary(lib.root)).issues[0].message, /missing \.zotero\.json/)
  await fs.unlink(path.join(dir, 'info.yaml'))
  assert.match((await checkLibrary(lib.root)).issues[0].message, /ITEMKEY1 is no longer listed/)
})

test('never reads a symlink, parent traversal or a path from the import manifest', async (t) => {
  const lib = await setup(t)
  const external = path.join(path.dirname(lib.root), 'outside.pdf')
  await fs.writeFile(external, paper)
  await fs.symlink(external, path.join(lib.root, 'bad.pdf'))
  await fs.symlink(path.dirname(lib.root), path.join(lib.root, 'elsewhere'))
  await write(
    lib.root,
    'info.yaml',
    'title: Example\nfiles: [bad.pdf, ../outside.pdf, elsewhere/outside.pdf]\n',
  )
  await write(lib.root, '.zotero-import.json', {
    entries: [{ key: 'FAKEKEY1', folder: '../outside.pdf' }],
  })
  const result = await checkLibrary(lib.root)
  assert.equal(result.files, 0)
  assert.equal(result.checksums, 0)
  assert.equal(result.issueCount, 4)
  assert.equal(result.issues.filter((x) => x.message.includes('safely read')).length, 3)
  assert.deepEqual(await fs.readFile(external), paper)
  await assert.rejects(checkLibrary(path.join(lib.root, 'elsewhere')), /Linked files/)
})

test('cancellation stops the check without converting cancellation into an issue', async (t) => {
  const lib = await setup(t)
  await lib.add({ title: 'One' }, paper)
  const ctrl = new AbortController()
  await assert.rejects(checkLibrary(lib.root, { signal: ctrl.signal, report: () => ctrl.abort() }), {
    name: 'AbortError',
  })
  await assert.rejects(checkLibrary(lib.root, { signal: ctrl.signal }), { name: 'AbortError' })
})

test('a saved web page cannot inherit the checksum of a different version', async (t) => {
  const lib = await setup(t)
  const item = { title: 'Versions', url: 'https://example.org/versions' }
  const page = await prepareSnapshot({ html: '<p>The original</p>' }, item)
  const { id } = await lib.add(item, null, '', page)
  await lib.add(item, null, '', await prepareSnapshot({ html: '<p>The revised page</p>' }, item))
  await fs.writeFile(await lib.snapshot(id), page.html)
  const result = await checkLibrary(lib.root)
  assert.equal(result.issueCount, 1)
  assert.equal(result.checksums, 1)
  assert.match(result.issues[0].message, /differs from the saved snapshot/)
})
