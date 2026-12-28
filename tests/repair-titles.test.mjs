import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { lookup } from '../desktop/import.cjs'
import { Library } from '../desktop/library.cjs'
import { localTitle, paperTitle, placeholder, suspect } from '../desktop/titles.cjs'

const url = 'https://example.org/project/independent-assessment-2026.pdf'
const heading = ['Independent Assessment of', 'a Research Team’s Control and', 'Monitoring Systems']
const title = heading.join(' ')
const lines = [
  ...heading,
  'Primary assessment window: October to December',
  'Date: Dec 22, 2026',
  'Authors: A. Smith',
  'Executive summary',
  'Some more ordinary document text.',
]
const doc = {
  title,
  pages: [lines.join('\n')],
  opening: lines.map((text, i) => ({
    text,
    top: 0.103 + i * 0.046,
    height: i < 3 ? 31.72 : 13.4,
  })),
}
const sample = Buffer.from('%PDF-1.4\nsynthetic document\n')

test('Safari URL titles and older direct PDF basenames use a title verified on the first page', async () => {
  for (const original of [url, url + '?download=1#page=2', 'independent-assessment-2026']) {
    assert.equal(suspect(original, url), true)
    const item = { title: original, url }
    assert.deepEqual(await localTitle(item, 'paper.pdf', async () => doc), {
      title,
      source: 'PDF title and first page',
    })
    assert.equal(paperTitle(item, { ...doc, title: url }).title, title)
    assert.equal(paperTitle(item, { ...doc, title: 'Unrelated metadata' }).source, 'PDF heading')
    assert.equal(paperTitle(item, { ...doc, title: 'Executive summary' }).title, title)
    assert.equal(paperTitle(item, { title, pages: ['A different document'] }), undefined)
    assert.equal(
      await localTitle(item, 'paper.pdf', async () => {
        throw Error('Unreadable')
      }),
      undefined,
    )
  }
})

test('pasted PDF URLs stay local until download and are retitled after saving, with undo', async (t) => {
  const root = await mkdtemp(resolve('work/link-title-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const value = await lookup('https://example.org/files/report%20final.pdf?download=1', () =>
    assert.fail('unexpected lookup'),
  )
  assert.equal(value.title, 'report%20final.pdf')
  assert.equal(value.pdf, value.url)
  const lib = new Library(root, { name: 'Researcher', id: 'test' }, async () => doc)
  const { id } = await lib.add(value, sample)
  const item = lib.get(id)
  assert.equal(item.title, title)
  assert.equal(item.url, value.url)
  await lib.undoRepair(id, item.revision)
  assert.equal(lib.get(id).title, value.title)
})

test('the link alone is not evidence for changing a substantive title', async () => {
  for (const original of [
    'Understanding ' + url,
    'Independent assessment',
    'different-report-2026',
    'CLIP',
  ]) {
    assert.equal(placeholder(original, url), false)
    let reads = 0
    assert.equal(
      await localTitle({ title: original, url }, 'paper.pdf', () => {
        reads++
        return doc
      }),
      undefined,
    )
    assert.equal(reads, 0)
  }
  assert.equal(placeholder('independent-assessment-2026', 'invalid URL'), false)
  assert.equal(placeholder('1984', 'https://example.org/1984.pdf'), false)
})
