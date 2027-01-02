import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { Library, bib, refFor } from '../desktop/library.cjs'
import { prepareSnapshot } from '../desktop/archive.cjs'
import YAML from 'yaml'

const url = 'https://example.org/assessment-2026.pdf'
const original = { title: url, type: 'article', url }
const title = 'Independent Assessment of Example Systems'
const sample = Buffer.from('%PDF-1.4\nSynthetic attachment')
const metadata = {
  title,
  author: 'A. Smith and D. Example',
  year: '2026',
  institution: 'Research Office',
  doi: '10.1111/abc',
  type: 'techreport',
}
const explicit = { metadata: true }
const profile = { name: 'Tester', id: 'reader' }
async function setup(t) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-fix-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  return new Library(base, profile)
}

test('metadata fix keeps the exported URL key across repairs, reloads and undo', async (t) => {
  const a = await setup(t)
  const { id } = await a.add({ ...original, tags: ['Read'] }, sample)
  await a.saveNote(id, null, 'Existing notes')
  const old = a.get(id)
  const exported = bib([old]).split(',')[0].split('{')[1]
  const key = refFor(metadata)
  assert.equal(old.ref, refFor(original))
  const b = new Library(a.root, profile)
  await b.add({ title: 'An existing work', ref: key.toUpperCase() })
  const path = join(await a.dir(old), 'info.yaml')
  const initial = YAML.parse(await readFile(path, 'utf8'))
  await a.repair(id, old.revision, Object.freeze({ ...metadata }), 'PDF', explicit)
  const fixed = a.get(id)
  assert.equal(fixed.ref, exported)
  assert.equal(fixed.repaired.fields.includes('ref'), false)
  assert.equal(fixed.relative, old.relative)
  assert.equal(fixed.institution, metadata.institution)
  assert.ok(bib([fixed]).startsWith('@techreport{' + exported + ','))
  assert.match(bib([fixed]), /institution = \{Research Office\}/)
  assert.match(bib([fixed]), /doi = \{10\.1111\/abc\}/)
  await b.load()
  assert.equal(b.get(id).ref, exported)
  await b.undoRepair(id, b.get(id).revision)
  assert.deepEqual(YAML.parse(await readFile(path, 'utf8')), { ...initial, shelf_keep_title: true })
  assert.deepEqual(await readFile(await b.pdf(id)), sample)
  assert.equal((await b.notes(id))[0].text, 'Existing notes')
})

test('automatic URL title recovery precedes key generation, while a custom key is preserved', async (t) => {
  const lib = await setup(t)
  lib.readPage = async () => ({ title, pages: [title + '\nA. Smith'] })
  const { id } = await lib.add(original, sample)
  const entry = lib.get(id)
  assert.equal(entry.ref, 'independent')
  assert.match(entry.relative, /^independent-/)
  assert.equal(entry.repaired.original, url)
  const custom = await lib.add({ title: url, ref: 'curated-key' })
  await lib.repair(custom.id, lib.get(custom.id).revision, metadata, 'PDF', explicit)
  assert.equal(lib.get(custom.id).ref, 'curated-key')
})

test('a later metadata correction keeps a suffixed URL key and cannot change the key alone', async (t) => {
  const lib = await setup(t)
  const key = refFor(original) + '-2'
  const { id } = await lib.add({ ...original, ref: key })
  await lib.repair(id, lib.get(id).revision, { title }, 'PDF')
  assert.equal(lib.get(id).ref, key)
  assert.equal(await lib.repair(id, lib.get(id).revision, {}, 'PDF', explicit), false)
  await lib.repair(id, lib.get(id).revision, { year: '2026' }, 'PDF', explicit)
  const fixed = lib.get(id)
  assert.equal(fixed.ref, key)
  await lib.undoRepair(id, fixed.revision)
  assert.equal(lib.get(id).ref, key)
  assert.equal(lib.get(id).title, url)
})

test('Undo still recognises legacy key changes and rejects conflicts', async (t) => {
  const lib = await setup(t)
  const key = refFor(original)
  const path = join(lib.root, 'info.yaml')
  const after = { title, ref: 'independent' }
  const legacy = { source: 'PDF', before: { title: url, ref: key }, after }
  await writeFile(path, YAML.stringify({ ...after, shelf_repair: legacy }))
  const [fixed] = await lib.load()
  const { id } = fixed
  assert.ok(fixed.repaired.fields.includes('ref'))
  await lib.add({ title: 'Another record', ref: key })
  await assert.rejects(lib.undoRepair(id, fixed.revision), /citation key/)
  assert.equal(lib.get(id).title, title)
})

test('metadata is opt-in, restricted to bibliographic fields, and subject to stale edit checks', async (t) => {
  const lib = await setup(t)
  const { id } = await lib.add({ ...original, author: 'Curated Name' })
  const item = lib.get(id)
  for (const update of [{ doi: metadata.doi }, { type: 'techreport' }, { institution: 'Office' }])
    await assert.rejects(lib.repair(id, item.revision, update, 'PDF'))
  for (const update of [
    { ref: 'agent-key' },
    { url: 'https://example.com' },
    { notes: 'other.md' },
    { type: 'book' },
    { doi: 'invalid' },
    { author: 'Other Author' },
  ])
    await assert.rejects(lib.repair(id, item.revision, update, 'PDF', explicit))
  await lib.update(id, item.revision, { ...item, type: 'book', institution: 'My Office' })
  const updated = lib.get(id)
  await assert.rejects(lib.repair(id, updated.revision, { type: 'techreport' }, 'PDF', explicit))
  await assert.rejects(lib.repair(id, updated.revision, { institution: 'Other' }, 'PDF', explicit))
  await assert.rejects(lib.repair(id, item.revision, { title }, 'PDF', explicit), /Another edit/)
  await lib.update(id, updated.revision, { ...updated, institution: undefined, tags: ['New'] })
  assert.equal(lib.get(id).institution, 'My Office')
  assert.equal(lib.get(id).title, url)
})

test('repairs persist the original implicit key in a native record and retain Papis-only data', async (t) => {
  for (const ref of [undefined, '']) {
    const lib = await setup(t)
    const path = join(lib.root, 'info.yaml')
    const native = {
      title: url,
      custom: { status: 'in progress' },
      ...(ref === undefined ? {} : { ref }),
    }
    await writeFile(path, '# Native Papis entry\n' + YAML.stringify(native))
    const [item] = await lib.load()
    await lib.repair(item.id, item.revision, metadata, 'PDF', explicit)
    const fixed = lib.get(item.id)
    assert.equal(fixed.ref, item.ref)
    assert.equal(YAML.parse(await readFile(path, 'utf8')).ref, item.ref)
    await lib.undoRepair(item.id, fixed.revision)
    const text = await readFile(path, 'utf8')
    assert.match(text, /Native Papis entry/)
    assert.deepEqual(YAML.parse(text), { ...native, ref: item.ref, shelf_keep_title: true })
  }
})

test('a forged receipt cannot use Undo to set an arbitrary citation key', async (t) => {
  const lib = await setup(t)
  const { id } = await lib.add(original)
  await lib.repair(id, lib.get(id).revision, { title }, 'PDF', explicit)
  const path = join(await lib.dir(lib.get(id)), 'info.yaml')
  const data = YAML.parse(await readFile(path, 'utf8'))
  data.shelf_repair.before.ref = 'unrelated'
  data.shelf_repair.after.ref = data.ref
  await writeFile(path, YAML.stringify(data))
  await lib.load()
  assert.equal(lib.get(id).repaired, undefined)
  await assert.rejects(lib.undoRepair(id, lib.get(id).revision), /changed/)
})

test('metadata extraction can request a specific saved snapshot and still verifies the hash', async (t) => {
  const lib = await setup(t)
  const article = { title, url: 'https://example.org/blog' }
  const capture = async (html) => lib.add(article, null, '', await prepareSnapshot({ html }, article))
  const { id } = await capture('<h1>First title</h1>')
  await capture('<h1>Second title</h1>')
  assert.match(await lib.savedText(id), /Second title/)
  assert.match(await lib.savedText(id, 1), /First title/)
  for (const index of [2, -1, 'length']) assert.equal(await lib.savedText(id, index), '')
  await writeFile(await lib.snapshot(id, 1), '<body>Untrusted</body>')
  assert.equal(await lib.savedText(id, 1), '')
})
