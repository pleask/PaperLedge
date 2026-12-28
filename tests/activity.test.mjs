import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdir, mkdtemp, rm, writeFile, symlink } from 'node:fs/promises'
import { command } from '../desktop/command.cjs'
import { Library, hash } from '../desktop/library.cjs'

const setup = async (t) => {
  const dir = await mkdtemp(resolve('work/activity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new Library(dir, { id: 'self', name: 'Local Reader' })
}
async function entry(lib, name, metadata, sidecar) {
  const dir = join(lib.root, name)
  await mkdir(dir)
  await writeFile(join(dir, 'info.yaml'), JSON.stringify({ title: name, ...metadata }))
  if (sidecar) await writeFile(join(dir, '.zotero.json'), JSON.stringify(sidecar))
  return dir
}
const imported = (author, ...children) => ({
  entry: 'ROOT0001',
  records: [
    { key: 'ROOT0001', itemID: 1, type: 'journalArticle', createdBy: author },
    { key: 'FILE0001', itemID: 2, type: 'attachment', parent: 1, createdBy: 'Uploader' },
    ...children,
  ],
  attachments: [],
})
const mark = (id, author, comment, extra = {}) => ({
  itemID: id,
  key: 'MARK' + id,
  type: 'annotation',
  parent: 2,
  createdBy: author,
  annotation: { parentItemID: 2, type: 2, comment, ...extra },
})
function run(lib, text, request = {}, agent, signal = new AbortController().signal) {
  return command({ lib, request: { text, ...request }, signal, report: () => {}, agent })
}
test('full-library activity search distinguishes contributors and publication authors and counts written comments once', async (t) => {
  const lib = await setup(t)
  const a = mark(3, 'Dana', 'Private note text')
  await entry(
    lib,
    'Zebra',
    { author: 'Publication author', notes: ['Zotero annotations.md'] },
    imported(
      'Kim',
      a,
      a,
      mark(4, 'Dana', '  '),
      mark(5, 'Dana', null, { type: 1, text: 'Highlight' }),
      mark(6, 'Dana', 'Second comment', { type: 1, text: 'Marked passage' }),
      mark(7, 'Kim', 'Another author'),
      mark(8, 'Dan', 'Different person'),
      { ...mark(9, 'Dana', 'Deleted'), deleted: true },
      mark(10, 'Dana', 'Detached', { parentItemID: 200 }),
    ),
  )
  await entry(
    lib,
    'Alpha',
    { author: 'Dana' },
    imported('Dana', mark(3, 'Kim', 'Name Dana only mentioned here')),
  )
  await entry(lib, 'Beta', {}, imported('Kim', mark(3, 'Dana', 'Private comment')))
  await lib.load()
  const byTitle = (title) => lib.items.find((x) => x.title === title).id
  // Important matches are beyond even the largest semantic shortlist.
  lib.items.unshift(
    ...Array.from({ length: 140 }, (_, i) => ({
      id: 'fake' + i,
      title: 'Dana ' + i,
      tags: [],
      author: 'Dana',
    })),
  )
  const calls = []
  const agent = {
    request: async (p) => {
      calls.push(p)
      throw Error('Unexpected call')
    },
  }
  for (const text of [
    'please find all the papers that Dana has commented on',
    'find articles @Dana left comments on',
    'Find me all the papers where Dana wrote a comment',
    'find papers with a comment from Dana',
    'list all articles that user Dana has left a comment on',
    'list papers with comments by Dana',
    'Which references did Dana comment on?',
    'show me Dana’s comments',
    'show me papers that were commented on by Dana',
    'how many papers has Dana commented on?',
  ]) {
    const r = await run(lib, text, {}, agent)
    assert.deepEqual(r.ids, [byTitle('Zebra'), byTitle('Beta')], text)
    assert.equal(r.message, 'Found 3 comments by Dana on 2 references.')
    assert.equal(r.scopeSize, 143)
    assert.equal(r.considered, 143)
    assert.equal(r.local, true)
    assert.equal(r.activity, true)
    assert.equal(r.counts[byTitle('Zebra')], 2)
    assert.doesNotMatch(JSON.stringify(r), /Private|Marked passage|Deleted|Detached/)
  }
  assert.equal(calls.length, 0)
  assert.equal(
    (await run(lib, 'show papers with annotations by @dana')).message,
    'Found 5 annotations by dana on 2 references.',
  )
  assert.equal(
    (await run(lib, 'which papers did Dana highlight?')).message,
    'Found 2 highlights by Dana on 1 reference.',
  )
  assert.deepEqual((await run(lib, 'find papers Dana added')).ids, [byTitle('Alpha')])
  assert.equal((await run(lib, 'find papers added by Uploader')).ids.length, 0)
  assert.equal((await run(lib, 'show papers by Dana')).activity, undefined)
})
test('activity filters and follow-ups respect selected item, current results and previous results', async (t) => {
  const lib = await setup(t)
  await entry(lib, 'First', {}, imported('Dana', mark(3, 'Kim', 'X'), mark(4, 'Dana', 'Y')))
  await entry(
    lib,
    'Second',
    {},
    imported('Kim', mark(3, 'Kim', 'Z'), mark(4, 'Kim', null, { type: 1, text: 'Highlight' })),
  )
  await lib.load()
  const [a, b] = lib.items.sort((a, b) => a.title.localeCompare(b.title))
  const initial = await run(lib, 'find papers Dana commented on')
  assert.deepEqual(initial.ids, [a.id])
  const q = await run(lib, 'What about Kim?', {
    previousActivity: initial.activityFilter,
    previous: initial.ids,
  })
  assert.deepEqual(q.ids, [a.id, b.id])
  assert.deepEqual((await run(lib, 'And highlights?', { previousActivity: q.activityFilter })).ids, [
    b.id,
  ])
  assert.deepEqual(
    (
      await run(lib, 'What about Kim?', {
        previousActivity: initial.activityFilter,
        scope: 'results',
        ids: [a.id],
      })
    ).ids,
    [a.id],
  )
  assert.deepEqual(
    (await run(lib, 'Which of these did Kim highlight?', { previous: initial.ids })).ids,
    [],
  )
  assert.deepEqual((await run(lib, 'papers without comments by Dana')).ids, [b.id])
  const who = await run(lib, 'Who has commented on this paper?', { selected: a.id })
  assert.deepEqual(who.ids, [a.id])
  assert.match(who.message, /Dana \(1\), Kim \(1\)/)
  assert.deepEqual(
    (await run(lib, 'did Kim comment on this paper?', { selected: a.id, scope: 'item', ids: [b.id] }))
      .ids,
    [],
  )
  assert.deepEqual((await run(lib, 'show papers with comments', { scope: 'results', ids: [] })).ids, [])
})
test('Zotero general notes, per-Mac Markdown and original imported author names exclude duplicate exports, empty notes and clips', async (t) => {
  const lib = await setup(t)
  const files = {
    'Zotero notes.md': '# Notes by Sam\n\nExport of one',
    'Zotero annotations.md': '# Notes by Sam\n\nExport of two',
    'clip.md': '# Notes by Sam\n\nPage text',
    'shelf-abc.md': '# Notes by Chris Lake\n\nTeam draft',
    'shelf-def.md': '# Notes by Sam\n\n   ',
    'shelf-self.md': '# Notes by Former Name\n\nMine',
  }
  const dir = await entry(
    lib,
    'Example',
    { notes: Object.keys(files), shelf_clip: 'clip.md' },
    imported(
      'Sam',
      {
        key: 'NOTE0001',
        itemID: 3,
        type: 'note',
        parent: 1,
        createdBy: 'Sam',
        note: { note: '<p>Private</p>' },
      },
      mark(4, 'Sam', 'From elsewhere', { authorName: 'Original Reader', isExternal: 1 }),
      mark(5, 'Sam', 'Group mark', { authorName: 'Sam Green', isExternal: 0 }),
    ),
  )
  for (const [file, content] of Object.entries(files)) await writeFile(join(dir, file), content)
  await lib.load()
  assert.equal((await run(lib, 'find all papers with notes')).message, 'Found 3 notes on 1 reference.')
  assert.equal(
    (await run(lib, 'papers with notes by Sam')).message,
    'Found 1 note by Sam on 1 reference.',
  )
  assert.equal((await run(lib, 'papers with notes from Chris Lake')).ids.length, 1)
  assert.equal((await run(lib, 'Which papers have my notes?')).ids.length, 1)
  assert.equal(
    (await run(lib, 'show papers with comments by Sam')).message,
    'Found 1 comment by Sam on 1 reference.',
  )
  assert.equal((await run(lib, 'papers with comments from Original Reader')).ids.length, 1)
  assert.equal((await run(lib, 'papers with comments from Sam Green')).ids.length, 1)
  const added = await lib.add({ title: 'New reference' })
  assert.deepEqual((await run(lib, 'find papers I added')).ids, [added.id])
  assert.deepEqual((await run(lib, 'show papers added by Local Reader')).ids, [added.id])
  lib.profile.name = 'Renamed'
  assert.deepEqual((await run(lib, 'papers I saved')).ids, [added.id])
})
test('PaperPane marks require a matching file, owner and checksum and exclude deleted marks', async (t) => {
  const lib = await setup(t),
    pdf = '%PDF-1.4 sample\n',
    owner = 'a'.repeat(24)
  const dir = await entry(lib, 'With reader notes', { files: ['paper.pdf'] })
  await writeFile(join(dir, 'paper.pdf'), pdf)
  const mark = { id: 'm1', to: { page: 0, y: 0.4 }, text: 'Private comment', quote: 'Highlighted text' }
  const put = (owner, name, sha, notes) =>
    writeFile(
      join(dir, 'paper.pdf.paperpane-' + name + '.json'),
      JSON.stringify({ owner, format: 'paperpane/1', sha256: sha, author: 'Lia', notes }),
    )
  await put(owner, owner, hash(pdf), [
    mark,
    mark,
    { ...mark, id: 'm2', deleted: true },
    { ...mark, id: 'm3', text: '' },
  ])
  await put(owner, 'b'.repeat(24), hash(pdf), [mark])
  await put('c'.repeat(24), 'c'.repeat(24), hash('unrelated'), [mark])
  await lib.load()
  const r = await run(lib, 'find papers Lia commented on')
  assert.equal(r.message, 'Found 1 comment by Lia on 1 reference.')
  assert.equal(r.warnings.length, 1)
  assert.equal(
    (await run(lib, 'show papers Lia highlighted')).message,
    'Found 2 highlights by Lia on 1 reference.',
  )
  await writeFile(join(dir, 'paper.pdf'), pdf + 'new version')
  assert.equal((await run(lib, 'find papers Lia commented on')).ids.length, 0)
  assert.equal((await run(lib, 'papers without comments')).ids.length, 0)
})
test('ambiguous search sends only the user request to a signed-in planner, then executes locally', async (t) => {
  const lib = await setup(t)
  await entry(
    lib,
    'PRIVATE Matching example',
    { tags: ['robots'] },
    imported('SECRET CONTRIBUTOR', mark(3, 'Alex', 'PRIVATE COMMENT')),
  )
  await entry(
    lib,
    'SECRET Different paper',
    {},
    imported('SECRET CONTRIBUTOR', mark(3, 'Alex', 'PRIVATE COMMENT')),
  )
  await lib.load()
  let called = []
  const a = {
    request: async ({ prompt }) => {
      called.push(prompt)
      return { type: 'comment', by: 'Alex', without: false, topic: 'robots' }
    },
  }
  const r = await run(
    lib,
    'find references about robots that have comments from Alex',
    { history: [{ user: 'PRIVATE HISTORY' }] },
    a,
  )
  assert.equal(called.length, 1)
  assert.doesNotMatch(called[0], /SECRET|PRIVATE/)
  assert.deepEqual(r.ids, [lib.items.find((i) => i.title.startsWith('PRIVATE')).id])
  assert.equal(r.local, true)
})
test('unreadable archives are reported, no content is read via links and cancellation stops activity search', async (t) => {
  const lib = await setup(t)
  const a = await entry(lib, 'Damaged', {}, {})
  const b = await entry(lib, 'Linked', {})
  await entry(lib, 'Missing', { zotero_key: 'ROOT0001' })
  await entry(
    lib,
    'Swapped',
    { zotero_key: 'BAD00001' },
    imported('Chris', mark(3, 'Chris', 'Wrong document')),
  )
  await symlink(join(a, '.zotero.json'), join(b, '.zotero.json'))
  await lib.load()
  const r = await run(lib, 'show papers with comments')
  assert.equal(r.ids.length, 0)
  assert.match(r.warnings[0], /3 references/)
  const controller = new AbortController()
  const dir = lib.dir.bind(lib)
  lib.dir = async (it) => {
    controller.abort()
    return dir(it)
  }
  await assert.rejects(run(lib, 'find papers with comments', {}, null, controller.signal), /aborted/i)
})
test('a rejected contributor filter cannot turn into a public or ordinary catalogue query', async (t) => {
  const lib = await setup(t)
  await entry(lib, 'Do not share', { author: 'Quinn' }, imported('Sam', mark(3, 'Alex', 'Private')))
  await lib.load()
  let calls = 0
  const agent = {
    request: async ({ prompt }) => {
      calls++
      assert.doesNotMatch(prompt, /Do not share|Private|Sam/)
      return { type: 'comment', by: 'Alex', without: false, topic: '' }
    },
  }
  const r = await run(lib, 'find papers that Alexandra and Quinn commented on', {}, agent)
  assert.equal(calls, 1)
  assert.equal(r.local, true)
  assert.equal(r.empty, true)
  assert.deepEqual(r.ids, [])
  assert.match(r.message, /activity filter/)
})
