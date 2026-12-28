import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  realpath,
  mkdtemp,
  writeFile,
  readFile,
  stat,
  readdir,
  unlink,
  rm,
  mkdir,
} from 'node:fs/promises'
import { hash, Library } from '../desktop/library.cjs'
import { openLocation, markdownLocation } from '../desktop/locations.cjs'

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-location-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'prefs')
  const dir = join(root, 'papers')
  await mkdir(dir)
  const name = 'One PDF.pdf'
  const file = join(dir, name)
  const data = '%PDF-1.7\n'
  const sha256 = hash(data)
  await writeFile(file, data)
  await writeFile(join(dir, 'info.yaml'), 'title: Test\nfiles: ["One PDF.pdf"]\n')
  const lib = new Library(root, { id: 'abc', name: 'Sam' })
  await lib.load()
  const { id } = lib.items[0]
  return { home, lib, id, file, sha256 }
}

test('page links remain within the current record and use PDF page numbers', async (t) => {
  const { lib, id, file, sha256 } = await fixture(t)
  for (const href of ['#page=5', './One%20PDF.pdf#page=5', 'One PDF.pdf#page=5']) {
    assert.deepEqual(await markdownLocation(lib, id, href), { file, page: 4, sha256 })
  }
  for (const href of [
    'file:///Users/something.pdf#page=1',
    'unknown.pdf#page=3',
    '//example.com#page=5',
    '../One%20PDF.pdf#page=5',
    '%2E%2E/One%20PDF.pdf#page=5',
    '#page=0',
    '#page=-1',
    '#page=100002',
    '#page=5#page=6',
    'javascript:alert(1)',
    'zotero://open-pdf/library/items/EXAMPLE1?page=3',
  ]) {
    await assert.rejects(markdownLocation(lib, id, href))
  }
  lib.get(id).pdfs.push('second.pdf')
  await assert.rejects(markdownLocation(lib, id, '#page=1'), /several PDFs/)
})

test('local note handoff reveals no text or paths and leaves no files behind', async (t) => {
  const { home, file, sha256 } = await fixture(t)
  const dir = join(home, 'NoteLocations')
  const request = {
    file,
    page: 1,
    sha256,
    annotation: { kind: 'zotero', key: 'TEST0001' },
    text: 'private',
  }
  await openLocation(home, request, async (doc) => {
    assert.equal(doc, file)
    const names = await readdir(dir)
    assert.equal(names.length, 1)
    const hint = join(dir, names[0])
    assert.equal((await stat(hint)).mode & 0o077, 0)
    const { sent, ...body } = JSON.parse(await readFile(hint, 'utf8'))
    assert.ok(Number.isSafeInteger(sent))
    assert.deepEqual(body, {
      format: 'paperledge/location-1',
      sha256,
      page: 1,
      annotation: request.annotation,
    })
    await unlink(hint)
  })
  assert.deepEqual(await readdir(dir), [])
  await assert.rejects(
    openLocation(home, request, async () => {
      throw Error('cancelled')
    }),
    /cancelled/,
  )
  assert.deepEqual(await readdir(dir), [])
  await assert.rejects(
    openLocation(home, request, async () => {}, 10),
    /Quit and reopen/,
  )
  assert.deepEqual(await readdir(dir), [])
})
