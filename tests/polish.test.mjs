import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { paths, matchesFolder, tree } from '../desktop/folders.cjs'
import { paperTitle, placeholder, suspect, titleCase, prominentHeading } from '../desktop/titles.cjs'
import { Library, bib, hash, refFor } from '../desktop/library.cjs'
import { proposal, repairIntent, repairReferences, prepareCandidates } from '../desktop/repair.cjs'
const original = 'AI,THEMEASUREMENT OFRISK,AND THEANALYSIS OFUNCERTAINTY'
const printed = 'Preprint\nAI, THE MEASUREMENT OF RISK, AND\nTHE ANALYSIS OF UNCERTAINTY\nA. Person'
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
  assert.deepEqual(plan, { title: corrected, source: 'PDF first page' })
  assert.equal(paperTitle({ title: original }, { pages: ['AI and other unrelated claims'] }), undefined)
  assert.equal(paperTitle({ title: original }, { title: corrected }).title, corrected)
  assert.equal(suspect(corrected), false)
  assert.equal(suspect('Frontier systems and the FRONTIER Act'), false)
  assert.equal(suspect('AI'), false)
  assert.equal(
    titleCase("HOW MUCH SHOULD WE SPEND TO REDUCE A.I.'S EXISTENTIAL RISK?"),
    "How Much Should We Spend to Reduce A.I.'s Existential Risk?",
  )
  assert.equal(
    titleCase('MEASURING LLM AND GPT-4 PERFORMANCE IN NLP'),
    'Measuring LLM and GPT-4 Performance in NLP',
  )
  assert.equal(titleCase('MEASURING FRONTIER AI PERFORMANCE'), 'Measuring Frontier AI Performance')
})
test('a series banner needs the matching byline, series number and canonical link', () => {
  const item = { title: 'NBER WORKING PAPER SERIES', author: 'D E Researcher' }
  const page =
    'NBER WORKING PAPER SERIES\nA STUDY OF PRICES\nD. E. Researcher\nWorking Paper 30242\nhttps://www.nber.org/papers/w30242'
  assert.equal(paperTitle(item, { pages: [page] }).title, 'A Study of Prices')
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
  assert.equal(lib.get(id).title, corrected)
  await lib.load()
  assert.equal(lib.get(id).repaired.original, original)
  assert.match(bib([lib.get(id)]), /AI, the Measurement of Risk/)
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
  assert.equal(lib.get(subject.id).title, corrected)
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
const paper = '4569a868e7aa891248832ec08445d071'
const proceedings = 'https://proceedings.neurips.cc/paper_files/paper/2025/'
const pdf = proceedings + 'file/' + paper + '-Paper-Conference.pdf'
// PaperPane derives the cache name from the full PDF URL, not the paper ID.
const cached = 'NeurIPS-' + hash(pdf).slice(0, 24)
const page = proceedings + 'hash/' + paper + '-Abstract-Conference.html'
const doi = '10.52202/085713-1621'
const title = 'Transferring Linear Features Across Language Models With Model Stitching'
const authors = 'Alan Chen and Jack Merullo and Alessandro Stolfo and Ellie Pavlick'
const venue = 'Advances in Neural Information Processing Systems 38'
function crossref(changes = {}) {
  const message = {
    DOI: doi,
    title: [title],
    author: authors.split(' and ').map((name) => ({ name })),
    published: { 'date-parts': [[2025]] },
    'container-title': [venue],
    ...changes,
  }
  return { data: Buffer.from(JSON.stringify({ message })) }
}
test('a PaperPane filename can be repaired from the DOI even without readable PDF text, then undone', async (t) => {
  const lib = await setup(t, async () => ({ pages: [''] }))
  const key = refFor({ title: cached })
  await entry(
    lib,
    'saved',
    `title: ${cached}\nref: ${key}\ndoi: ${doi}\nurl: ${pdf}\nfiles: [paper.pdf]\n`,
  )
  const [before] = await lib.load()
  const requests = []
  const result = await repairReferences({
    lib,
    request: {
      text: 'Fix metadata',
      scope: 'item',
      ids: [before.id],
      selected: before.id,
      revision: before.revision,
      fixMetadata: true,
    },
    get: async (url) => {
      requests.push(url)
      return crossref()
    },
  })
  assert.deepEqual(result.ids, [before.id])
  assert.deepEqual(requests, ['https://api.crossref.org/works/10.52202%2F085713-1621'])
  const [saved] = await lib.load()
  assert.equal(saved.title, title)
  assert.equal(saved.author, authors)
  assert.equal(saved.year, '2025')
  assert.equal(saved.journal, venue)
  assert.equal(saved.repaired.source, 'Crossref')
  assert.equal(saved.repaired.original, cached)
  assert.equal(saved.ref, key)
  assert.equal(saved.url, pdf)
  assert.equal(saved.doi, doi)
  await lib.undoRepair(saved.id, saved.revision)
  const restored = lib.get(saved.id)
  assert.equal(restored.title, cached)
  assert.equal(restored.ref, key)
  assert.equal(restored.author + restored.year + restored.journal, '')
  assert.deepEqual(await readFile(await lib.pdf(saved.id)), sample)
})
test('a missing PDF does not prevent an explicit filename repair or allow a cancelled write', async (t) => {
  const lib = await setup(t)
  await entry(lib, 'unsynced', `title: ${cached}\ndoi: ${doi}\nurl: ${pdf}\nfiles: [missing.pdf]\n`)
  const [item] = await lib.load()
  const request = { text: 'Fix this reference', selected: item.id }
  const controller = new AbortController()
  const get = async () => {
    controller.abort()
    throw controller.signal.reason
  }
  await assert.rejects(repairReferences({ lib, request, signal: controller.signal, get }), {
    name: 'AbortError',
  })
  assert.equal(lib.get(item.id).revision, item.revision)
  await repairReferences({ lib, request, get: async () => crossref() })
  assert.equal(lib.get(item.id).title, title)
  assert.deepEqual(lib.get(item.id).pdfs, ['missing.pdf'])
})
test('filename recovery needs a confirmed DOI and cannot override an unrelated title or PDF heading', async (t) => {
  const lib = await setup(t, async () => ({ title: corrected, pages: [printed] }))
  const item = { title: cached, doi, pdfs: [] }
  for (const changes of [
    { DOI: '10.1111/different' },
    { DOI: undefined },
    { title: 'Malformed title field' },
    { title: [''] },
    { title: ['Untitled'] },
  ])
    assert.equal(
      await proposal(lib, item, { full: true, get: async () => crossref(changes) }),
      undefined,
    )
  const options = { full: true, get: async () => crossref() }
  for (const text of [
    'NeurIPS-2025',
    'NeurIPS and the Future of ML',
    'A different paper',
    'Notes-' + cached,
  ]) {
    assert.equal(placeholder(text), false)
    assert.equal(await proposal(lib, { ...item, title: text }, options), undefined)
  }
  await entry(lib, 'other', `title: ${cached}\ndoi: ${doi}\nfiles: [paper.pdf]\n`)
  const [other] = await lib.load()
  assert.deepEqual((await proposal(lib, other, options)).fields, { title: corrected })
})
test('a two-line PDF heading replaces a cached filename locally and can verify catalogue fields', async (t) => {
  const lines = [
    'Transferring Linear Features Across Language Models',
    'With Model Stitching',
    'Alan Chen',
    'Brown University',
    'Abstract',
  ]
  const lib = await setup(t, async () => ({
    pages: [lines.join('\n')],
    opening: lines.map((text, i) => ({ text, height: i < 2 ? 16 : 9, top: 0.13 + i * 0.03 })),
  }))
  await entry(lib, 'test', `title: ${cached}\ndoi: ${doi}\nurl: ${pdf}\nfiles: [paper.pdf]\n`)
  const [item] = await lib.load()
  let calls = 0
  const unexpected = () => calls++
  const fix = await proposal(lib, item, {
    full: true,
    request: { fixMetadata: true },
    get: async () => crossref(),
    agent: { request: unexpected },
  })
  assert.deepEqual(fix.fields, { title, author: authors, year: '2025', journal: venue })
  assert.equal(calls, 0)
  await repairReferences({
    lib,
    request: { text: 'Fix these references' },
    get: unexpected,
    agent: { request: unexpected },
  })
  assert.equal(calls, 0)
  assert.equal(lib.get(item.id).title, title)
  assert.equal(lib.get(item.id).repaired.source, 'PDF heading')
  assert.equal(lib.get(item.id).author, '')
})
test('a direct NeurIPS source can verify a download when there is no DOI or Crossref is unavailable', async () => {
  const requests = []
  const html = `<meta name="citation_title" content="${title}">
    <meta name="citation_author" content="Chen, Alan">
    <meta name="citation_journal_title" content="${venue}">
    <meta name="citation_pdf_url" content="${pdf}">
    <meta name="citation_doi" content="${doi}">
    <meta name="citation_publication_date" content="2026-04-23">`
  const get = async (url) => {
    requests.push(url)
    if (url !== page) throw Error('Crossref unavailable')
    return { data: Buffer.from(html), url }
  }
  const item = { title: paper + '-Paper-Conference', url: pdf + '?private=1#page=5', pdfs: [] }
  const fix = await proposal({}, item, { full: true, get })
  assert.deepEqual(requests, [page])
  assert.deepEqual(fix, {
    fields: { title, year: '2025', author: 'Chen, Alan', journal: venue, doi },
    source: 'NeurIPS',
  })
  const saved = { ...item, title: cached, author: 'Preferred name', doi }
  const fallback = await proposal({}, saved, { full: true, get })
  assert.deepEqual(requests.slice(1), ['https://api.crossref.org/works/10.52202%2F085713-1621', page])
  assert.deepEqual(fallback.fields, { title, year: '2025', journal: venue })
  for (const bad of [
    html.replace(paper, '0'.repeat(32)),
    html.replace(doi, '10.1234/other'),
    html.replace(title, ''),
  ]) {
    const wrong = async (url) => ({ url, data: Buffer.from(bad) })
    assert.equal(await proposal({}, saved, { full: true, get: wrong }), undefined)
  }
})
test('title-only repairs and unrecognised sources never send a download name anywhere', async () => {
  let requests = 0
  const count = () => requests++
  const options = { manual: true, agent: { request: count }, get: count }
  const item = { title: cached, pdfs: [], url: pdf, doi }
  assert.equal(await proposal({}, item, options), undefined)
  for (const url of [
    pdf.replace('.cc/', '.cc.example.org/'),
    pdf.replace('https:', 'http:'),
    pdf.replace(paper, 'invalid'),
    pdf.replace('Paper', 'Supplemental'),
  ])
    assert.equal(await proposal({}, { ...item, url, doi: '' }, { ...options, full: true }), undefined)
  assert.equal(requests, 0)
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
    'Ai, the Measurement of Risk, and the Analysis of Uncertainty',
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
  assert.equal(prominentHeading(doc), corrected)
  assert.equal(paperTitle({ title: 'paper' }, doc).title, corrected)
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
      { title: original, provider: 'OpenAlex', abstract: 'sensitive abstract' },
      { title: 'A NEW APPROACH TO NLP', provider: 'Crossref' },
    ],
    { agent },
  )
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /PRIVATE|secret|sensitive|private passage/)
  assert.equal(records[0].title, 'PRIVATEFOO AND PRIVATEBAR')
  assert.equal(records[1].title, 'THEFIRSTITEM,AND THEOTHER')
  assert.equal(records[2].title, corrected)
  assert.equal(records[3].title, 'A New Approach to NLP')
  const { id } = await lib.add(records[2])
  await lib.load()
  assert.equal(lib.get(id).repaired.original, original)
  await lib.undoRepair(id, lib.get(id).revision)
  assert.equal(lib.get(id).title, original)
})
test('a second verified fix fills only missing fields and leaves both original values recoverable', async (t) => {
  const lib = await setup(t)
  const { id } = await lib.add({ title: 'RESEARCH ON NLP', doi: '10.1111/123' })
  assert.equal(lib.get(id).title, 'Research on NLP')
  const get = async () => ({
    data: Buffer.from(
      JSON.stringify({ message: { title: ['Research on NLP'], published: { 'date-parts': [[2020]] } } }),
    ),
  })
  await repairReferences({ lib, request: { text: 'fix this reference', selected: id }, get })
  assert.equal(lib.get(id).year, '2020')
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
