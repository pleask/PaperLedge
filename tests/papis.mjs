import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { prepareSnapshot } from '../desktop/archive.cjs'
import { Library } from '../desktop/library.cjs'
import { PDFDocument } from 'pdf-lib'
const exe = process.env.PAPIS || path.resolve('work/papis/bin/papis')
const tmp = await fs.mkdtemp(path.resolve('work/interop-'))
const root = path.join(tmp, 'shared research')
await fs.mkdir(root)
const home = path.join(tmp, 'profile')
await fs.mkdir(home)
function cli(...args) {
  return execFileSync(
    exe,
    ['--log', 'ERROR', '--np', '1', '-s', 'use-cache', 'false', '-l', root, ...args],
    {
      env: {
        ...process.env,
        HOME: home,
        XDG_CONFIG_HOME: path.join(home, 'config'),
        XDG_CACHE_HOME: path.join(home, 'cache'),
      },
      encoding: 'utf8',
      timeout: 14000,
    },
  )
}
try {
  console.log(cli('--version'))
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('A sample paper')
  const bytes = Buffer.from(await pdf.save())
  const file = path.join(tmp, 'example.pdf')
  await fs.writeFile(file, bytes)
  await fs.mkdir(path.join(root, 'Important papers'))
  const shelf = new Library(root, { name: 'Mo', id: 'mo' })
  const item = await shelf.add(
    {
      title: 'Writing an open library',
      type: 'article',
      author: 'Rita Example and James Example',
      year: '2026',
      tags: ['Local files', 'To read'],
    },
    bytes,
  )
  await shelf.saveNote(item.id, null, 'My note is in a Markdown file.')
  const list = cli('list', '--all', '--format', '{doc[ref]} {doc[title]}')
  assert.match(list, /example2026writing Writing an open library/)
  const pdfPath = cli('list', '--all', '--file').trim()
  assert.deepEqual(await fs.readFile(pdfPath), bytes)
  assert.match(await fs.readFile(cli('list', '--all', '--notes').trim(), 'utf8'), /My note/)
  assert.match(cli('export', '--all', '--format', 'bibtex'), /@article\{example2026writing/)
  await fs.writeFile(path.join(tmp, 'meta.yaml'), 'title: Example')
  cli(
    'add',
    '--from',
    'yaml',
    path.join(tmp, 'meta.yaml'),
    '--batch',
    '--no-download-files',
    '--no-fetch-citations',
    '--no-auto-doctor',
    '--folder-name',
    'from-papis',
    '--subfolder',
    'Important papers',
    '--set',
    'title',
    'Written by Papis',
    '--set',
    'author',
    'Lea Example',
    '--set',
    'year',
    '2025',
    '--set',
    'ref',
    'example2025',
    '--set',
    'volume',
    '6',
    file,
  )
  await shelf.load()
  assert.equal(shelf.items.length, 2)
  const incoming = shelf.items.find((i) => i.title === 'Written by Papis')
  assert.ok(incoming)
  assert.deepEqual(await fs.readFile(await shelf.pdf(incoming.id)), bytes)
  await shelf.update(incoming.id, incoming.revision, { ...incoming, tags: ['New tag'] })
  assert.match(
    cli('list', '--all', '--format', '{doc[title]} {doc[volume]} {doc[tags]}'),
    /Written by Papis 6 .*New tag/,
  )
  const data = { title: 'Reading a web article', type: 'misc', url: 'https://example.com/post' }
  const snapshot = await prepareSnapshot({ html: '<article><p>The findings.</p></article>' }, data)
  const archived = await shelf.add(data, null, '', snapshot)
  const saved = await shelf.snapshot(archived.id)
  const attachments = cli('list', '--all', '--file')
  assert.ok(attachments.includes(saved))
  assert.equal(await fs.readFile(saved, 'utf8'), snapshot.html)
  // A real Papis export must keep matching citations written before Fix.
  const url = 'https://example.org/report-2026.pdf'
  const { id } = await shelf.add({ title: url, type: 'article', url })
  const before = shelf.get(id)
  const exported = () => cli('export', '--all', '--format', 'bibtex')
  const citation = '@article{' + before.ref + ','
  assert.ok(exported().includes(citation))
  await shelf.repair(
    id,
    before.revision,
    { title: 'Reports from the estuary', author: 'A. Example', year: '2026' },
    'PDF',
    { metadata: true },
  )
  const corrected = exported()
  assert.match(corrected, /Reports from the estuary/i)
  assert.ok(corrected.includes(citation))
  await shelf.undoRepair(id, shelf.get(id).revision)
  assert.ok(exported().includes(citation))
  console.log(
    'Both directions passed, including offline webpages, nested folders, PDFs, notes, tags, custom fields and a stable BibTeX key through Fix and Undo.',
  )
} finally {
  await fs.rm(tmp, { recursive: true, force: true })
}
