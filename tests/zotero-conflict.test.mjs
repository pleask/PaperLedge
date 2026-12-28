import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { fixture } from './fixture-zotero.cjs'
import { readLibrary } from '../desktop/zotero-db.cjs'
import { prepare } from '../desktop/zotero-files.cjs'
import { destination, importLibrary, manifest } from '../desktop/zotero-import.cjs'

async function setup(t) {
  const work = new URL('../work/', import.meta.url)
  await fs.mkdir(work, { recursive: true })
  const base = await fs.mkdtemp(join(await fs.realpath(work), 'zotero-conflict-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  t.mock.method(os, 'tmpdir', () => base)
  const root = join(base, 'Zotero')
  const output = join(base, 'Library')
  const info = await fixture(root)
  await fs.mkdir(output)
  const run = async (options = {}) => {
    const plan = await prepare(root, await readLibrary(root, info.libraryID))
    return importLibrary(plan, await destination(plan, output, { root }), options)
  }
  const paper = async () => {
    const { data } = await manifest(output)
    return join(output, data.entries.find((e) => e.key === info.key).folder)
  }
  return { root, output, info, run, paper }
}

test('rollback keeps a collaborator’s new note and the reference it belongs to', async (t) => {
  const { output, info, run } = await setup(t)
  const rename = fs.rename
  let published
  const note = 'Review the observation dates.'
  const marker = join(output, '.zotero-import.json')
  // Simulate a sync client changing an entry as soon as it becomes visible
  // and another writer winning the race to create the import manifest.
  t.mock.method(fs, 'rename', async (from, to) => {
    await rename(from, to)
    if (basename(dirname(from)).startsWith('.zotero-stage-') && basename(from) === info.key) {
      published = to
      await fs.writeFile(join(to, 'shelf-collaborator.md'), note, { flag: 'wx' })
      await fs.writeFile(marker, '{"another":"writer"}', { flag: 'wx' })
    }
  })
  await assert.rejects(run(), /concurrent|rollback/i)
  assert.ok(published)
  assert.equal(await fs.readFile(join(published, 'shelf-collaborator.md'), 'utf8'), note)
  assert.equal(await fs.readFile(marker, 'utf8'), '{"another":"writer"}')
  assert.match(await fs.readFile(join(published, 'info.yaml'), 'utf8'), new RegExp(info.key))
  assert.deepEqual(await fs.readFile(join(published, 'paper.pdf')), await fs.readFile(info.pdf))
  const files = await fs.readdir(output, { recursive: true })
  assert.equal(files.filter((x) => basename(x) === 'info.yaml').length, 1)
  assert.equal(
    files.some((x) => x.includes('.zotero-stage-') || x.endsWith('.shelf-lock')),
    false,
  )
})

test('restoring an original rechecks both record files at publication even for a file-only repair', async (t) => {
  const { info, output, run, paper } = await setup(t)
  await run()
  const dir = await paper()
  const pdf = join(dir, 'paper.pdf')
  await fs.unlink(pdf)
  const before = (await manifest(output)).raw
  for (const name of ['info.yaml', '.zotero.json']) {
    const file = join(dir, name)
    const original = await fs.readFile(file, 'utf8')
    const edited =
      name === 'info.yaml'
        ? 'title: Another reference\n'
        : JSON.stringify({ ...JSON.parse(original), entry: 'OTHER333' })
    await assert.rejects(
      run({
        report: ({ finishing }) => {
          if (finishing) writeFileSync(file, edited)
        },
      }),
      /changed/i,
    )
    assert.equal(await fs.readFile(file, 'utf8'), edited)
    await assert.rejects(fs.stat(pdf), { code: 'ENOENT' })
    assert.equal((await manifest(output)).raw, before)
    await fs.writeFile(file, original)
  }
  assert.equal((await run()).restored, 1)
  assert.deepEqual(await fs.readFile(pdf), await fs.readFile(info.pdf))
})

test('a pending PDF must match the file recorded by Zotero before attaching its annotations', async (t) => {
  const { root, info, paper, run } = await setup(t)
  const correct = await fs.readFile(info.pdf)
  const checksum = createHash('md5').update(correct).digest('hex')
  const db = new DatabaseSync(join(root, 'zotero.sqlite'))
  try {
    db.prepare(
      "UPDATE itemAttachments SET storageHash=? WHERE itemID=(SELECT itemID FROM items WHERE key='PDFAT222')",
    ).run(checksum)
  } finally {
    db.close()
  }
  await fs.unlink(info.pdf)
  await run()
  const dir = await paper()
  const archive = async () => JSON.parse(await fs.readFile(join(dir, '.zotero.json'), 'utf8'))
  const original = await archive()
  assert.equal(original.pending[0].key, 'PDFAT222')
  assert.ok(original.records.some((r) => r.annotation?.comment === info.comment))
  const unrelated = await PDFDocument.create()
  unrelated.addPage().drawText('A different paper')
  await fs.writeFile(info.pdf, await unrelated.save())
  const skipped = await run()
  assert.equal(skipped.restored, 0)
  assert.ok(skipped.issues.some((issue) => issue.key === info.key))
  assert.deepEqual(await archive(), original)
  await assert.rejects(fs.stat(join(dir, 'paper.pdf')), { code: 'ENOENT' })
  await fs.writeFile(info.pdf, correct)
  assert.equal((await run()).restored, 1)
  const repaired = await archive()
  assert.deepEqual(repaired.pending, [])
  assert.ok(repaired.records.some((r) => r.annotation?.comment === info.comment))
  assert.equal(repaired.attachments[0].sha256, createHash('sha256').update(correct).digest('hex'))
  assert.deepEqual(await fs.readFile(join(dir, 'paper.pdf')), correct)
})
