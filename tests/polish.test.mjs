import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { paths, matchesFolder, tree } from '../desktop/folders.cjs'
import { paperTitle, suspect, prominentHeading } from '../desktop/titles.cjs'
import { Library, bib } from '../desktop/library.cjs'
import {
  repairReview,
  proposal,
  repairIntent,
  repairReferences,
  prepareCandidates,
} from '../desktop/repair.cjs'
const original = 'AI,THEMEASUREMENT OFRISK,AND THEANALYSIS OFUNCERTAINTY'
const printed = 'Preprint\nAI, THE MEASUREMENT OF RISK, AND\nTHE ANALYSIS OF UNCERTAINTY\nA. Person'
const supplied = 'AI, THE MEASUREMENT OF RISK, AND THE ANALYSIS OF UNCERTAINTY'
const corrected = 'AI, the Measurement of Risk, and the Analysis of Uncertainty'
const sample = Buffer.from('%PDF-1.4\nsynthetic document\n')
const doc = async () => ({ title: '', pages: [printed] })
const setup = async (t, read = doc) => {
  const root = await mkdtemp(resolve('work/check-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return new Library(root, { name: 'Researcher', id: 'test' }, read)
}
const entry = async (lib, dir, metadata) => {
  const folder = join(lib.root, dir)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'info.yaml'), metadata)
  await writeFile(join(folder, 'paper.pdf'), sample)
}
test('parent folders count each record once and keep same-named branches distinct', () => {
  const a = {
    id: 1,
    folders: paths('Review/Follow up/item', [
      'Review',
      'Review/Other',
      'Review/Follow up',
      '../outside',
    ]),
  }
  const b = { id: 2, folders: paths('Reviews/Follow up/item') }
  const c = { id: 3, folders: paths('Review/b') }
  const d = { id: 4, folders: paths('root-paper') }
  assert.deepEqual(a.folders, ['Review/Follow up', 'Review', 'Review/Other'])
  const folders = tree([a, b, c, d])
  assert.deepEqual([...folders.keys()], ['Review', 'Reviews'])
  assert.equal(folders.get('Review').ids.size, 2)
  assert.equal(folders.get('Review').children.get('Other').ids.size, 1)
  assert.ok(!matchesFolder(b, 'Review'))
  assert.ok(matchesFolder(c, 'Review') && matchesFolder(a, 'Review/Other') && matchesFolder(d, ''))
})
test('a matching, spaced title from the first page fixes small caps without inventing words', async () => {
  const plan = paperTitle({ title: original }, await doc())
  assert.deepEqual(plan, { title: supplied, source: 'PDF first page' })
  assert.equal(paperTitle({ title: original }, { pages: ['AI and other unrelated claims'] }), undefined)
  assert.equal(paperTitle({ title: original }, { title: corrected }).title, corrected)
  assert.equal(suspect(corrected), false)
  assert.equal(suspect('Frontier systems and the FRONTIER Act'), false)
  assert.equal(suspect('AI'), false)
  for (const title of [
    'EVALUATING MRI AND EEG FOR RADIOLOGY',
    'ÉTUDE DES RÉCIFS DE L’OCÉAN',
    'MEASURING LLM AND GPT-4 PERFORMANCE IN NLP',
  ]) {
    assert.equal(paperTitle({ title }), undefined)
    assert.equal(paperTitle({ title }, { pages: [title] }), undefined)
  }
})
test('a series banner needs the matching byline, series number and canonical link', () => {
  const item = { title: 'NBER WORKING PAPER SERIES', author: 'D E Researcher' }
  const page =
    'NBER WORKING PAPER SERIES\nA STUDY OF PRICES\nD. E. Researcher\nWorking Paper 30242\nhttps://www.nber.org/papers/w30242'
  for (const host of ['www.nber.org', 'unknown-repository.example']) {
    assert.equal(
      paperTitle(item, { pages: [page.replace('www.nber.org', host)] }).title,
      'A STUDY OF PRICES',
    )
  }
  for (const wrong of [
    page.replace('D. E. Researcher', 'Anonymous'),
    page.replace('w30242', 'w20232'),
    page.split('\n')[0],
  ])
    assert.equal(paperTitle(item, { pages: [wrong] }), undefined)
})
test('new PDF imports are corrected, stay reversible across restarts and keep the original key', async (t) => {
  const lib = await setup(t)
  const { id } = await lib.add({ title: original, ref: 'demo2030', author: 'A. Person' }, sample)
  assert.equal(lib.get(id).title, supplied)
  await lib.load()
  assert.equal(lib.get(id).repaired.original, original)
  assert.match(bib([lib.get(id)]), /AI, THE MEASUREMENT OF RISK/)
  const revision = lib.get(id).revision
  await lib.undoRepair(id, revision)
  assert.equal(lib.get(id).title, original)
  assert.equal(lib.get(id).manualTitle, true)
  assert.equal(lib.get(id).ref, 'demo2030')
  assert.deepEqual(await readFile(await lib.pdf(id)), sample)
  await assert.rejects(lib.undoRepair(id, revision))
  const kept = await lib.add({ title: 'MY INTENTIONAL TITLE', manualTitle: true })
  assert.equal(lib.get(kept.id).title, 'MY INTENTIONAL TITLE')
})
test('batch cleanup stays inside the requested results, never calls a network or model and protects manual edits', async (t) => {
  const lib = await setup(t)
  const bad =
    'title: "' + original + '"\nfiles: [paper.pdf]\nref: stable\ntags: [One]\ncustom: project\n'
  await entry(lib, 'One/record', bad)
  await entry(lib, 'Two/record', bad.replace('stable', 'also-stable'))
  await lib.load()
  const subject = lib.items.find((i) => i.relative.startsWith('One'))
  let called = false
  const network = () => {
    called = true
    throw Error('no network')
  }
  const task = {
    lib,
    request: { text: 'Fix these references', scope: 'results', ids: [subject.id] },
    agent: { request: network },
    get: network,
  }
  const r = await repairReferences(task)
  assert.deepEqual(r.ids, [subject.id])
  assert.equal(lib.get(subject.id).title, supplied)
  assert.equal(lib.items.find((i) => i.relative.startsWith('Two')).title, original)
  assert.match(await readFile(join(lib.root, 'One/record/info.yaml'), 'utf8'), /custom: project/)
  const now = lib.get(subject.id)
  await lib.update(now.id, now.revision, { ...now, title: 'I LIKE THIS TITLE' })
  assert.deepEqual((await repairReferences(task)).ids, [])
  assert.equal(lib.get(now.id).title, 'I LIKE THIS TITLE')
  assert.equal(lib.get(now.id).repaired, undefined)
  assert.equal(called, false)
})
test('a single correction may fill missing fields from matching catalogue data, no replacement of populated fields', async (t) => {
  const lib = await setup(t)
  const item = { title: 'Test of a New Result', doi: '10.1234/abc', author: 'Preferred name', pdfs: [] }
  const get = async (url) => {
    assert.equal(url, 'https://api.crossref.org/works/10.1234%2Fabc')
    return {
      data: Buffer.from(
        JSON.stringify({
          message: {
            title: [item.title],
            author: [{ given: 'John', family: 'Smith' }],
            published: { 'date-parts': [[2020]] },
            'container-title': ['Collected Papers'],
          },
        }),
      ),
    }
  }
  const fix = await proposal(lib, item, { full: true, get })
  assert.deepEqual(fix.fields, { year: '2020', journal: 'Collected Papers' })
  assert.equal(await proposal(lib, { ...item, title: 'Other paper' }, { full: true, get }), undefined)
  const saved = await lib.add(item)
  const result = await repairReferences({
    lib,
    request: { text: 'fix this reference', selected: saved.id },
    get,
  })
  assert.deepEqual(result.ids, [saved.id])
  assert.equal(lib.get(saved.id).year, '2020')
  await lib.undoRepair(saved.id, lib.get(saved.id).revision)
  assert.equal(lib.get(saved.id).year, '')
  assert.equal(lib.get(saved.id).author, item.author)
})
test('only a direct request can invoke a model on a malformed title, with exact character checks', async (t) => {
  const lib = await setup(t)
  const item = { title: original, pdfs: [], abstract: 'PRIVATE NOTES', author: 'PERSONAL DETAILS' }
  const agent = {
    request: async ({ prompt }) => {
      assert.ok(prompt.includes(original))
      assert.doesNotMatch(prompt, /PRIVATE NOTES|PERSONAL DETAILS/)
      return { title: corrected }
    },
  }
  assert.equal(await proposal(lib, item, { agent }), undefined)
  assert.equal((await proposal(lib, item, { manual: true, agent })).fields.title, corrected)
  for (const answer of [
    'AI and Responsibility',
    'New Title',
    'IA, the Measurement of Risk, and the Analysis of Uncertainty',
  ])
    assert.equal(
      await proposal(lib, item, { manual: true, agent: { request: async () => ({ title: answer }) } }),
      undefined,
    )
})
test('only unambiguous edit instructions trigger scoped repairs', () => {
  for (const query of [
    'Fix this',
    'fix this title',
    'please fix this paper’s title',
    'correct the title of this paper',
    'fix the reference',
  ])
    assert.equal(repairIntent(query).many, false)
  for (const query of [
    'Fix my references',
    'clean up these references',
    'fix all titles',
    'fix the references in this folder',
  ])
    assert.equal(repairIntent(query).many, true)
  for (const query of [
    'find papers on reference repair',
    'How to fix these references?',
    'Fix AI, a paper',
    'Explain what is wrong with this title',
    'fix all titles except one',
  ])
    assert.equal(repairIntent(query), undefined)
  assert.equal(repairIntent('fix all references', 'search'), undefined)
})
test('an external edit blocks stale fixes, including undo', async (t) => {
  const lib = await setup(t)
  await entry(lib, 'Reference', 'title: "PUBLISHED GUIDANCE ON REFERENCES"\n')
  await lib.load()
  const [it] = lib.items
  await writeFile(join(lib.root, 'Reference/info.yaml'), 'title: Manual edit\n')
  await assert.rejects(
    lib.repair(it.id, it.revision, { title: 'Updated' }, 'Title formatting'),
    /Another edit/,
  )
  await lib.load()
  assert.equal(lib.get(it.id).title, 'Manual edit')
})
test('a titleless PDF needs a conspicuous heading before ordinary text', () => {
  const texts = [
    ...printed.split('\n'),
    'A second author',
    'A third author',
    'Abstract',
    'Some text of the abstract.',
  ]
  const opening = texts.map((text, i) => ({
    text,
    height: [1, 2].includes(i) ? 16 : 10,
    top: 0.05 + 0.02 * i,
  }))
  const doc = { pages: [texts.join('\n')], opening }
  assert.equal(prominentHeading(doc), supplied)
  assert.equal(paperTitle({ title: 'paper' }, doc).title, supplied)
  assert.equal(
    prominentHeading({ ...doc, opening: opening.map((l) => ({ ...l, height: 10 })) }),
    undefined,
  )
  assert.equal(prominentHeading({ ...doc, pages: ['Unrelated heading'] }), undefined)
})
test('public add results can restore word boundaries without sharing a PDF, clips or other records', async (t) => {
  const lib = await setup(t)
  const prompts = []
  const agent = {
    request: async ({ prompt }) => {
      prompts.push(prompt)
      return { title: corrected }
    },
  }
  const records = await prepareCandidates(
    [
      { title: 'PRIVATEFOO AND PRIVATEBAR', provider: 'internal', token: 'secret' },
      { title: 'THEFIRSTITEM,AND THEOTHER', provider: 'Crossref', clip: 'private passage' },
      { title: original, provider: 'BotanyArchive', publicRecord: true, abstract: 'sensitive abstract' },
      { title: 'A NEW APPROACH TO NLP', provider: 'Crossref' },
    ],
    { agent },
  )
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /PRIVATE|secret|sensitive|private passage/)
  assert.equal(records[0].title, 'PRIVATEFOO AND PRIVATEBAR')
  assert.equal(records[1].title, 'THEFIRSTITEM,AND THEOTHER')
  assert.equal(records[2].title, corrected)
  assert.equal(records[3].title, 'A NEW APPROACH TO NLP')
  const { id } = await lib.add(records[2])
  await lib.load()
  assert.equal(lib.get(id).repaired.original, original)
  await lib.undoRepair(id, lib.get(id).revision)
  assert.equal(lib.get(id).title, original)
})
test('a second verified fix fills only missing fields and leaves both original values recoverable', async (t) => {
  const lib = await setup(t)
  const { id } = await lib.add({ title: 'RESEARCH ON NLP', doi: '10.1111/123' })
  assert.equal(lib.get(id).title, 'RESEARCH ON NLP')
  const get = async () => ({
    data: Buffer.from(
      JSON.stringify({ message: { title: ['Research on NLP'], published: { 'date-parts': [[2020]] } } }),
    ),
  })
  await repairReferences({ lib, request: { text: 'fix this reference', selected: id }, get })
  assert.equal(lib.get(id).year, '2020')
  assert.equal(lib.get(id).title, 'Research on NLP')
  await lib.undoRepair(id, lib.get(id).revision)
  assert.equal(lib.get(id).title, 'RESEARCH ON NLP')
  assert.equal(lib.get(id).year, '')
})
test('an empty filtered library never falls back to editing the entire library', async (t) => {
  const lib = await setup(t)
  await entry(lib, 'Example', 'title: "HIGH QUALITY PAPERS"\n')
  await lib.load()
  const outcome = await repairReferences({
    lib,
    request: { text: 'fix these titles', scope: 'results', ids: [] },
  })
  assert.deepEqual(outcome.ids, [])
  assert.equal(lib.items[0].title, 'HIGH QUALITY PAPERS')
})

test('batch title review is scoped, local, revision checked and applies only selected original proposals', async (t) => {
  const lib = await setup(t)
  for (const name of ['One', 'Two', 'Three'])
    await entry(lib, name, 'title: "' + original + '"\nfiles: [paper.pdf]\nref: ' + name + '\n')
  await lib.load()
  const queue = repairReview()
  const [one, two, three] = lib.items
  const offer = () =>
    repairReferences({
      lib,
      request: { text: 'Can you sort the names out?', scope: 'results', ids: [one.id, two.id] },
      agent: { request: assert.fail },
      get: assert.fail,
      batchIds: [one.id, two.id, three.id],
      reviewBatch: (changes, skipped) => queue.stageBatch(lib, 'reader', changes, skipped),
    })
  const a = await offer()
  assert.equal(a.batch, true)
  assert.deepEqual(a.ids, [one.id, two.id])
  assert.equal(lib.get(one.id).title, original)
  await assert.rejects(queue.confirm(lib, 'reader', a.ticket, [three.id]), /changed/)
  await assert.rejects(queue.confirm(lib, 'reader', (await offer()).ticket, []), /changed/)
  const b = await offer()
  b.changes[0].after = 'Invented'
  assert.deepEqual((await queue.confirm(lib, 'reader', b.ticket, [one.id])).ids, [one.id])
  assert.equal(lib.get(one.id).title, supplied)
  assert.equal(lib.get(two.id).title, original)
  assert.equal(lib.get(three.id).title, original)
  const c = await offer()
  assert.deepEqual(c.ids, [two.id])
  await lib.update(two.id, two.revision, { title: 'Manual wording' })
  await assert.rejects(queue.confirm(lib, 'reader', c.ticket, [two.id]), /changed/)
  assert.equal(lib.get(two.id).title, 'Manual wording')
})
