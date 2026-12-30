import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PDFDocument } from 'pdf-lib'
import { isReader, launchTargets, openReader } from '../desktop/linux.cjs'
import { textOf } from '../desktop/research.cjs'
import { prominentHeading } from '../desktop/titles.cjs'

const linuxOnly = { skip: process.platform !== 'linux' }
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'paperledge-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('desktop launch accepts local paths, file URLs and capture links only', () => {
  const url = 'elvet-paperledge://capture#abc'
  assert.deepEqual(
    launchTargets(
      [
        '--user-data-dir=/tmp/unwanted.pdf',
        '--',
        'journal/short article.pdf',
        'file:///home/name/Notes%20and%20figures.SHELFCLIP',
        'file://example.org/pass.pdf',
        'file:///a%2fb.pdf',
        'file:///a%00b.pdf',
        'https://example.org/test.pdf',
        'paper.html',
        url,
      ],
      '/home/name',
    ),
    [
      { file: '/home/name/journal/short article.pdf' },
      { file: '/home/name/Notes and figures.SHELFCLIP' },
      { url },
    ],
  )
})

test('the selected Linux reader receives one literal file argument', linuxOnly, async (t) => {
  const root = await fixture(t)
  const reader = join(root, 'Example Reader')
  const file = join(root, 'A & B; "paper".pdf')
  await writeFile(reader, '#!/bin/sh\nprintf "%s\\n" "$#" "$1" > "$0.args"\n', { mode: 0o700 })
  await symlink(process.execPath, join(root, 'self'))
  assert.equal(isReader(join(root, 'self')), false)
  assert.equal(isReader(root), false)
  await assert.rejects(openReader('/does/not/exist', file), /missing/)
  await openReader(reader, file)
  let actual
  for (let i = 0; i < 50 && !actual; i++) {
    actual = await readFile(reader + '.args', 'utf8').catch(() => '')
    if (!actual) await delay(20)
  }
  assert.equal(actual, '1\n' + file + '\n')
})

test(
  'Linux imports keep PDF metadata, heading geometry and blank page numbers',
  linuxOnly,
  async (t) => {
    const root = await fixture(t)
    const file = join(root, '- A & B.pdf')
    const doc = await PDFDocument.create()
    doc.setTitle('Title')
    doc.setAuthor('Joëlle Byrne')
    const first = doc.addPage([612, 792])
    first.drawText('A Study of Lamps & Light', { x: 45, y: 680, size: 23 })
    for (let i = 0; i < 6; i++)
      first.drawText('A paragraph of body text.', { x: 45, y: 620 - 24 * i, size: 11 })
    doc.addPage()
    doc.addPage().drawText('The lamp has a luminous flux of 800 lumens.')
    await writeFile(file, await doc.save())
    const preview = await textOf(undefined, file, 1)
    assert.equal(preview.count, 3)
    assert.equal(preview.title, 'Title')
    assert.equal(preview.author, 'Joëlle Byrne')
    assert.equal(preview.pages.length, 1)
    assert.equal(prominentHeading(preview), 'A Study of Lamps & Light')
    const full = await textOf(undefined, file)
    assert.equal(full.pages.length, 3)
    assert.equal(full.pages[1], '')
    assert.match(full.pages[2], /800 lumens/)
    assert.deepEqual(full.opening, [])
    assert.deepEqual(await readdir(root), ['- A & B.pdf'])
    await assert.rejects(textOf(undefined, file, 1, AbortSignal.abort()), { name: 'AbortError' })
    await writeFile(file, 'invalid PDF')
    await assert.rejects(textOf(undefined, file))
  },
)
