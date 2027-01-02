import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { createCanvas } from '@napi-rs/canvas'
import { prepareSnapshot } from '../desktop/archive.cjs'
import { Library, hash } from '../desktop/library.cjs'
import { fullTextService } from '../desktop/full-text.cjs'
import { indexRequest, queryFor } from '../desktop/full-text-index.cjs'
import { recognition } from '../desktop/full-text-input.cjs'

const helper = resolve('work/ShelfText')
const localPDF = { skip: process.platform !== 'linux' && !existsSync(helper) }

async function fixture(t) {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-index-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'Test library')
  await mkdir(root)
  const lib = new Library(root, { name: 'Local reader', id: 'tester' })
  const service = fullTextService({ home, helper })
  const search = (query, options = {}) => service.search(lib, { query, ...options })
  return { home, root, lib, service, search }
}

async function pdf(...lines) {
  const doc = await PDFDocument.create()
  for (const text of lines) {
    const page = doc.addPage()
    if (text) page.drawText(text, { size: 12, x: 50, y: 680 })
  }
  return Buffer.from(await doc.save())
}

test('only quoted words, literal operators and explicit prefixes reach FTS', () => {
  assert.equal(queryFor('“Coffee shop” AND ma*'), '"Coffee shop" AND "AND" AND "ma"*')
  assert.equal(queryFor("n' OR ?;--"), '"n" AND "OR"')
  assert.equal(queryFor('ﬁnch‐\nes win\u00ad\nter'), '"finches" AND "winter"')
  assert.throws(() => queryFor('""'), /word or phrase/)
  assert.throws(() => queryFor('"unclosed'), /quotation/)
  assert.throws(() => queryFor('a '.repeat(25)), /fewer/)
  assert.throws(() => queryFor('a'.repeat(301)), /300/)
})

test('a citation at the end of a long web article survives the source text budget', async (t) => {
  const { lib, service, search } = await fixture(t)
  const prelude = 'Coastal population data in 2024. '.repeat(33000)
  for (const title of ['Autumn', 'Winter']) {
    const snapshot = await prepareSnapshot(
      {
        html:
          '<article>' +
          prelude +
          title +
          ' survey of ﬁnches and CO₂. References. Estuary migration and survival.</article>',
      },
      { title },
    )
    await lib.add({ title }, null, null, snapshot)
  }
  const result = await service.sources(lib, { title: 'Estuary migration and survival', refresh: true })
  assert.equal(result.limited, true)
  assert.equal(result.sources.length, 2)
  for (const source of result.sources) {
    assert.ok(source.pages[0].text.length <= 1_000_000)
    assert.match(source.pages[0].text, /Estuary migration and survival/)
  }
  const hit = await search('finches')
  assert.equal(hit.total, 2)
  assert.match(hit.results[0].quote, /finches and CO₂/)
})

test(
  'the offline index includes every PDF and page, clips and verified web text independently of notes',
  localPDF,
  async (t) => {
    const { home, root, lib, service, search } = await fixture(t)
    const vals = { title: 'A study of migration', url: 'https://example.org/study' }
    const snapshot = await prepareSnapshot(
      { html: '<article>Café finches migrate in spring.<script>hiddenpassage</script></article>' },
      vals,
    )
    const first = await lib.add(
      vals,
      await pdf('Finches stay here.', '', 'The nocturnal finches return in spring.'),
      'Finches fly together.',
      snapshot,
    )
    await lib.saveNote(first.id, null, 'hiddenpassage')
    const supplement = await pdf('Autumn woodland.', 'Finches arrive in autumn.')
    await lib.attach(first.id, lib.get(first.id).revision, supplement)
    const second = await lib.add(
      { title: 'Different survey' },
      await pdf('Migration study', 'Finches choose the nocturnal flight.'),
    )
    const before = await readdir(root, { recursive: true })
    const initial = await search('finches')
    assert.equal(initial.total, 6)
    assert.equal(initial.stats.files, 5)
    assert.equal(initial.stats.refreshed, 5)
    assert.equal(initial.stats.pendingOCR, 1)
    assert.ok(initial.results.every((hit) => /\x01finches\x02/i.test(hit.snippet)))
    assert.equal((await search('hiddenpassage')).total, 0)
    const accent = await search('"cafe finches"')
    assert.equal(accent.results[0].kind, 'web')
    assert.equal(accent.results[0].sha256, hash(snapshot.html))
    assert.equal((await search('finches noctur*')).total, 2)
    const phrase = await search('"nocturnal finches"')
    assert.equal(phrase.stats.refreshed, 0)
    assert.equal(phrase.results[0].page, 2)
    const extra = (await search('"arrive in autumn"')).results[0]
    assert.equal(extra.page, 1)
    assert.equal(extra.document, lib.get(first.id).pdfs[1])
    assert.equal(extra.sha256, hash(supplement))
    const pageA = await search('finches', { limit: 3 })
    const pageB = await search('finches', { limit: 3, offset: 3 })
    assert.deepEqual([...pageA.results, ...pageB.results], initial.results)
    const { sources } = await service.sources(lib, {
      title: 'finches return',
      documents: [{ id: second.id, document: 'paper.pdf' }],
    })
    assert.equal(sources.length, 2)
    assert.equal(sources.find((s) => s.id === first.id).pages[2].text, phrase.results[0].quote)
    assert.equal(
      (await service.sources(lib, { title: 'cafe finches' })).sources[0].document,
      'snapshot.html',
    )
    assert.deepEqual(await readdir(root, { recursive: true }), before)
    const cacheDir = join(home, 'FullText')
    assert.equal((await stat(cacheDir)).mode & 0o077, 0)
    const file = join(cacheDir, hash(root) + '.sqlite')
    assert.equal((await stat(file)).mode & 0o077, 0)
    assert.equal((await service.status(lib)).documents, 5)
    await service.clear(lib)
    assert.equal((await service.status(lib)).built, false)
    assert.equal(existsSync(file), false)
  },
)

test(
  'a late match beyond the assistant page budget retains its true page number',
  localPDF,
  async (t) => {
    const { lib, search } = await fixture(t)
    const lines = Array.from({ length: 173 }, (_, i) => 'Reporting sample ' + i)
    lines[171] = 'A counterintuitive supplementary finding.'
    await lib.add({ title: 'Appendix' }, await pdf(...lines))
    const match = await search('counterintuitive')
    assert.equal(match.total, 1)
    assert.equal(match.results[0].page, 171)
  },
)

test('stale entries, changed snapshots, replaced files, symlinks and other libraries cannot leak previous matches', async (t) => {
  const { lib, root, home, service, search } = await fixture(t)
  const vals = { title: 'Measurement' }
  const snapshot = await prepareSnapshot({ html: '<article>Searchable original note.</article>' }, vals)
  const { id } = await lib.add(vals, null, 'Searchable original clip.', snapshot)
  const dir = await lib.dir(lib.get(id))
  const clip = join(dir, 'clip.md')
  const file = join(dir, 'snapshot.html')
  assert.equal((await search('original')).total, 2)
  const elsewhere = join(home, 'Other')
  await mkdir(elsewhere)
  const other = new Library(elsewhere, lib.profile)
  await other.add({ title: 'Other' }, null, 'Another clip in another library.')
  assert.equal((await service.search(other, { query: 'original' })).total, 0)
  await writeFile(clip, 'Updated measurements.')
  await writeFile(file, (await readFile(file, 'utf8')).replace('original', 'altered'))
  assert.deepEqual((await service.sources(lib, { title: 'original' })).sources, [])
  const updated = await search('updated')
  assert.equal(updated.total, 1)
  assert.equal(updated.stats.skipped, 1)
  assert.equal((await search('original')).total, 0)
  assert.equal((await search('altered')).total, 0)
  const outside = join(home, 'private.md')
  await rename(clip, outside)
  await symlink(outside, clip)
  const linked = await search('updated')
  assert.equal(linked.total, 0)
  assert.equal(linked.stats.skipped, 2)
  await rename(dir, join(root, '.removed'))
  await lib.load()
  assert.equal((await search('updated')).stats.files, 0)
  assert.equal((await service.status(lib)).documents, 0)
})

test('cancellation never reveals unchecked records and leaves previous work available', async (t) => {
  const { lib, root, home, search } = await fixture(t)
  await lib.add({ title: 'A' }, null, 'Swallows fly high.')
  await search('swallows')
  const controller = new AbortController()
  const result = await indexRequest(
    {
      op: 'search',
      query: 'swallows',
      entries: lib.items,
      home,
      root,
      helper,
    },
    controller.signal,
    () => controller.abort(),
  )
  assert.equal(result.stats.cancelled, true)
  assert.equal(result.total, 0)
  const resumed = await search('swallows')
  assert.equal(resumed.total, 1)
  assert.equal(resumed.stats.refreshed, 0)
  await assert.rejects(search('swallows', { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('cited-by can build the index and only read verified, public Zotero articles', async (t) => {
  const { lib, root, service, search } = await fixture(t)
  const dir = join(root, 'import')
  await mkdir(dir)
  const html = '<article>Several studies. References. Wildlife migration. DOI 10.2323/xyz.47</article>'
  const blocked = '<article>Private material.</article>'
  const entries = [
    { file: 'valid.html', sha256: hash(html) },
    { file: 'changed.html', sha256: hash(html) },
    { file: 'blocked.html', sha256: hash(blocked), textStatus: 'Skipped private text.' },
  ]
  const info = join(dir, 'info.yaml')
  await writeFile(info, 'title: Articles\nfiles: [valid.html, changed.html, blocked.html]\n')
  await writeFile(
    join(dir, '.zotero.json'),
    JSON.stringify({ library: 'Example', attachments: entries }),
  )
  await writeFile(join(dir, 'valid.html'), html)
  await writeFile(join(dir, 'changed.html'), '<article>Changed text.</article>')
  await writeFile(join(dir, 'blocked.html'), blocked)
  await lib.load()
  const results = await service.sources(lib, { doi: '10.2323/xyz.47', refresh: true })
  assert.equal(results.sources.length, 1)
  assert.equal(results.sources[0].document, 'valid.html')
  assert.equal(results.sources[0].sha256, hash(html))
  assert.equal(results.limited, true)
  assert.equal((await search('Private')).total, 0)
  assert.equal((await search('Changed')).total, 0)
  assert.equal((await search('Wildlife')).total, 1)
  await writeFile(info, 'title: Articles\nfiles: []\n')
  await utimes(info, 1000, 1000)
  assert.deepEqual((await service.sources(lib, { title: 'Wildlife migration' })).sources, [])
  const stale = await search('Wildlife')
  assert.equal(stale.total, 0)
  assert.match(stale.stats.issues[0].message, /Refresh/)
})

test('damaged caches can be cleared and rebuilt, and linked cache directories are rejected', async (t) => {
  const { lib, home, root, service, search } = await fixture(t)
  await lib.add({ title: 'Tides' }, null, 'Ocean and tidal effects.')
  const dir = join(home, 'FullText')
  const file = join(dir, hash(root) + '.sqlite')
  const other = join(home, 'Other')
  await mkdir(other)
  await symlink(other, dir)
  await assert.rejects(search('ocean'), /private cache/)
  assert.deepEqual(await readdir(other), [])
  await rm(dir)
  await search('ocean')
  await writeFile(file, 'damaged cache')
  await assert.rejects(service.status(lib), /clear the index/)
  await assert.rejects(search('ocean'), /clear the index/)
  await service.clear(lib)
  assert.equal((await search('ocean')).total, 1)
  await service.clear({ root: home })
})

test(
  'OCR is opt-in and cached, skips normal text and never alters the source PDF',
  localPDF,
  async (t) => {
    const { lib, search } = await fixture(t)
    const canvas = createCanvas(1200, 900)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 1200, 900)
    ctx.fillStyle = 'black'
    ctx.font = '48px sans-serif'
    ctx.fillText('Surveying woodland birds', 90, 250)
    ctx.fillText('We recorded fourteen blackbirds.', 90, 360)
    const doc = await PDFDocument.create()
    const png = await doc.embedPng(canvas.toBuffer('image/png'))
    doc.addPage([600, 450]).drawImage(png, { x: 0, y: 0, width: 600, height: 450 })
    doc.addPage().drawText('A normal passage about observations.')
    const data = Buffer.from(await doc.save())
    const { id } = await lib.add({ title: 'Birds' }, data)
    const first = await search('woodland')
    assert.equal(first.total, 0)
    assert.equal(first.stats.pendingOCR, 1)
    await assert.rejects(
      search('woodland', { ocr: true, language: 'unavailable-language' }),
      /unavailable/,
    )
    const languages = await recognition(helper)
    const language = languages.find((lang) => ['eng', 'auto'].includes(lang))
    if (!language) return t.skip('An installed English OCR language is needed for this part.')
    const scanned = await search('woodland', { ocr: true, language })
    assert.equal(scanned.total, 1)
    assert.equal(scanned.stats.recognised, 1)
    assert.equal(scanned.results[0].ocr, true)
    assert.equal(scanned.results[0].page, 0)
    assert.equal((await search('observations')).results[0].ocr, false)
    assert.deepEqual((await search('woodland')).results, scanned.results)
    assert.deepEqual(await readFile(await lib.pdf(id)), data)
    assert.deepEqual((await readdir(await lib.dir(lib.get(id)))).sort(), ['info.yaml', 'paper.pdf'])
  },
)

test(
  'assistant filters before paging, expands in scope and keeps other cache entries',
  localPDF,
  async (t) => {
    const { lib, service, search } = await fixture(t)
    for (let i = 0; i < 8; i++)
      await lib.add({ title: 'Different paper ' + i }, null, 'Seabirds outside ' + i)
    const item = await lib.add(
      { title: 'Permitted paper' },
      await pdf('A record of seabirds on the coast.'),
    )
    const all = await search('seabirds')
    assert.equal(all.total, 9)
    const action = { query: 'seabirds', ids: [item.id] }
    const within = await service.passages(lib, action)
    assert.equal(within.total, 1)
    assert.equal(within.stats.files, 1)
    assert.equal(within.results[0].id, item.id)
    assert.match(within.results[0].context, /record of seabirds/)
    assert.doesNotMatch(JSON.stringify(within.results), /outside/)
    assert.equal((await service.passages(lib, { ...action, offset: 1 })).results.length, 0)
    assert.equal((await service.passages(lib, { ...action, ids: [] })).total, 0)
    const again = await search('seabirds')
    assert.equal(again.total, 9)
    assert.equal(again.stats.refreshed, 0)
  },
)
