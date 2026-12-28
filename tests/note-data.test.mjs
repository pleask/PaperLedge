import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { hash, Library } from '../desktop/library.cjs'
import { readLibrary } from '../desktop/zotero-db.cjs'
import { prepare } from '../desktop/zotero-files.cjs'
import { destination, importLibrary } from '../desktop/zotero-import.cjs'
import { annotationsMarkdown, notesMarkdown } from '../desktop/zotero-text.cjs'
import { fixture } from './fixture-zotero.cjs'

const profile = { id: 'reader', name: 'Reader' }
const exported = 'Zotero annotations.md'
const mark = { kind: 'zotero', key: 'COMMENT2' }

async function temporary(t) {
  const base = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'paperledge-note-links-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  return base
}

async function imported(t) {
  const base = await temporary(t)
  const root = join(base, 'Zotero'),
    output = join(base, 'Library')
  const info = await fixture(root)
  await fs.mkdir(output)
  const plan = await prepare(root, await readLibrary(root, info.libraryID))
  await importLibrary(plan, await destination(plan, output, { root }))
  const lib = new Library(output, profile)
  await lib.load()
  const it = lib.items.find((it) => it.zoteroKey === info.key)
  const dir = await lib.dir(it)
  const archive = JSON.parse(await fs.readFile(join(dir, '.zotero.json'), 'utf8'))
  return { lib, info, it, dir, archive, id: it.id }
}
const annotations = async (lib, id) => (await lib.notes(id)).find((n) => n.name === exported)

test('existing Zotero imports keep their Markdown, with exact links for PDFs and saved web pages', async (t) => {
  const { lib, it, id, dir, info } = await imported(t)
  const original = await fs.readFile(join(dir, exported), 'utf8')
  const pdf = await lib.pdf(id)
  const sha256 = hash(await fs.readFile(pdf))
  const { entries, text } = await annotations(lib, id)
  assert.equal(text, original)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].author, info.commenter)
  assert.equal(entries[0].text, info.comment)
  assert.equal(entries[0].attachmentKey, 'PDFAT222')
  assert.deepEqual(entries[0].target, { document: it.pdfs[0], sha256, page: 0, annotation: mark })
  assert.deepEqual(await lib.noteDestination(id, exported, 0, entries[0].target), {
    file: pdf,
    sha256,
    page: 0,
    annotation: mark,
  })
  assert.equal(await fs.readFile(join(dir, exported), 'utf8'), original)
  const web = lib.items.find((it) => it.zoteroKey === 'WEBPG222')
  const article = await annotations(lib, web.id)
  assert.equal(article.entries[0].quote, info.quote)
  assert.equal(article.entries[0].attachmentKey, 'WEBAT222')
  const target = await lib.noteDestination(web.id, exported, 0, article.entries[0].target)
  assert.equal(target.file, await lib.snapshot(web.id))
  assert.deepEqual(target.annotation, { kind: 'zotero', key: 'MARK2222' })
  assert.ok(!(await lib.notes(web.id, true)).some((n) => n.entries))
  assert.ok(!(await lib.notes(id)).find((n) => n.name === 'Zotero notes.md').entries)
})

test('links use the real attachment and page index, never the printed page label or first attachment', async (t) => {
  const { lib, dir, it, id, archive } = await imported(t)
  const pdf = '%PDF-1.7 Second attachment'
  const second = 'Supplement 2.pdf'
  await fs.writeFile(join(dir, second), pdf)
  const r = archive.records.find((r) => r.key === mark.key)
  const attachment = {
    ...archive.records.find((r) => r.key === 'PDFAT222'),
    itemID: 20,
    key: 'FILE0002',
  }
  const extra = {
    ...r,
    itemID: 21,
    key: 'MARK0002',
    parent: 20,
    tags: [{ name: 'review' }, 'extra'],
    annotation: {
      ...r.annotation,
      parentItemID: 20,
      pageLabel: 'iv',
      text: 'Additional result',
      authorName: 'Sam',
      position: { pageIndex: 5, rects: [[1, 2, 3, 4]] },
    },
  }
  archive.records.unshift(attachment, extra)
  archive.attachments.push({ key: attachment.key, file: second, sha256: hash(pdf) })
  await fs.writeFile(join(dir, '.zotero.json'), JSON.stringify(archive))
  await fs.writeFile(join(dir, exported), annotationsMarkdown(archive.records))
  await fs.writeFile(
    join(dir, 'info.yaml'),
    JSON.stringify({
      title: 'Example',
      files: [...it.pdfs, second],
      notes: [exported],
      zotero_key: it.zoteroKey,
    }),
  )
  await lib.load()
  const { entries } = await annotations(lib, id)
  assert.equal(entries[0].pageLabel, 'iv')
  assert.equal(entries[0].author, 'Sam')
  assert.deepEqual(entries[0].tags, ['review', 'extra'])
  assert.equal(entries[0].quote, 'Additional result')
  assert.equal(entries[0].target.page, 5)
  assert.equal(entries[0].target.document, second)
  assert.deepEqual(await lib.noteDestination(id, exported, 0, entries[0].target), {
    file: join(dir, second),
    sha256: hash(pdf),
    page: 5,
    annotation: { kind: 'zotero', key: extra.key },
  })
  assert.equal(entries[1].target.document, it.pdfs[0])
  await assert.rejects(lib.noteDestination(id, exported, 1, entries[0].target), /changed/)
  await fs.writeFile(join(dir, second), '%PDF-1.7 new edition')
  await assert.rejects(lib.noteDestination(id, exported, 0, entries[0].target), /changed/)
  const replaced = await annotations(lib, id)
  assert.equal(replaced.entries[0].target, undefined)
  assert.equal(replaced.entries[1].target.document, it.pdfs[0])
})

test('manual Markdown edits, missing archive and untrusted locations keep plain text without stale destinations', async (t) => {
  const { lib, id, dir, archive } = await imported(t)
  const { entries, text } = await annotations(lib, id)
  await fs.appendFile(join(dir, exported), '\nMy edit.\n')
  const edited = await annotations(lib, id)
  assert.equal(edited.entries, undefined)
  assert.equal(edited.text, text + '\nMy edit.\n')
  await assert.rejects(lib.noteDestination(id, exported, 0, entries[0].target))
  await fs.writeFile(join(dir, exported), text)
  archive.attachments[0].file = '../other.pdf'
  await fs.writeFile(join(dir, '.zotero.json'), JSON.stringify(archive))
  assert.equal((await annotations(lib, id)).entries[0].target, undefined)
  await fs.unlink(join(dir, '.zotero.json'))
  assert.equal((await annotations(lib, id)).text, text)
  await assert.rejects(lib.noteDestination(id, '../../other', 0))
  await assert.rejects(lib.noteDestination(id, exported, -1))
})

test('shared PaperPane links follow the owner and note ID, and recheck visible marks when they change', async (t) => {
  const root = await temporary(t)
  const document = 'paper.pdf',
    file = join(root, document),
    pdf = '%PDF-1.7 Paper',
    sha256 = hash(pdf)
  const owner = 'a'.repeat(24),
    key = '00112233-4455-6677-8899-aabbccddeeff'
  const name = document + '.paperpane-' + owner + '.json'
  const note = {
    id: key,
    created: 1704110400000,
    updated: 1704110400000,
    quote: 'The passage',
    text: '**Review** the sample',
    to: { kind: 'passage', label: 'Selection', page: 2, y: 0.5 },
    colour: 'Lilac',
  }
  const group = {
    format: 'paperpane/1',
    author: 'Robin',
    owner,
    sha256,
    notes: [note, { ...note, deleted: 123 }],
  }
  await fs.writeFile(join(root, 'info.yaml'), JSON.stringify({ title: 'Paper', files: [document] }))
  await fs.writeFile(file, pdf)
  const write = () => fs.writeFile(join(root, name), JSON.stringify(group))
  await write()
  const lib = new Library(root, profile)
  const [{ id }] = await lib.load()
  const saved = async () => (await lib.notes(id)).find((n) => n.name === name)
  const { entries } = await saved()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].author, 'Robin')
  assert.equal(entries[0].pageLabel, '3')
  assert.equal(entries[0].date, '2024-01-01')
  assert.equal(entries[0].text, note.text)
  assert.equal(entries[0].quote, note.quote)
  const target = { document, sha256, page: 2, annotation: { kind: 'folder', owner, key } }
  assert.deepEqual(entries[0].target, target)
  assert.deepEqual(await lib.noteDestination(id, name, 0, target), {
    file,
    sha256,
    page: 2,
    annotation: target.annotation,
  })
  await assert.rejects(lib.noteDestination(id, name, 0, { ...target, document: 'different.pdf' }))
  group.notes.unshift({
    ...note,
    id: 'aabbccdd-4455-6677-8899-aabbccddeeff',
    to: { ...note.to, page: 0 },
  })
  await write()
  await assert.rejects(lib.noteDestination(id, name, 0, target), /changed/)
  await fs.writeFile(file, pdf + ' revised')
  assert.equal((await saved()).failed, true)
  await assert.rejects(lib.noteDestination(id, name, 1, target))
})

test('hand-written page links open only listed local PDFs and reject stale metadata or symlinks', async (t) => {
  const { lib, it, id, dir } = await imported(t)
  const document = it.pdfs[0],
    file = await lib.pdf(id)
  assert.deepEqual(await lib.notePageDestination(id, document, 2), {
    file,
    sha256: hash(await fs.readFile(file)),
    page: 2,
  })
  for (const n of [-1, 1.2, Infinity, Number.MAX_SAFE_INTEGER, '4'])
    await assert.rejects(lib.notePageDestination(id, document, n))
  await fs.copyFile(file, join(dir, 'extra.pdf'))
  await assert.rejects(lib.notePageDestination(id, 'extra.pdf', 1))
  await assert.rejects(lib.notePageDestination(id, '../other.pdf', 0))
  await fs.unlink(file)
  await fs.symlink(join(dir, 'extra.pdf'), file)
  await assert.rejects(lib.notePageDestination(id, document, 1))
  await assert.rejects(lib.noteDestination(id, exported, 0))
  await fs.unlink(file)
  await fs.copyFile(join(dir, 'extra.pdf'), file)
  await fs.writeFile(join(dir, 'info.yaml'), 'title: Revised\n')
  await assert.rejects(lib.notePageDestination(id, document, 1))
  await assert.rejects(lib.noteDestination(id, exported, 0))
})

test('unchanged Zotero web links in the note body regain only the matching local PDF anchors', async (t) => {
  const { lib, id, it, dir, archive } = await imported(t)
  const original = 'Zotero notes.md'
  const get = async (options) => (await lib.notes(id, false, options)).find((n) => n.name === original)
  const body = archive.records.find((r) => r.type === 'note')
  const base = 'zotero://open-pdf/groups/' + archive.group + '/items/PDFAT222?'
  const a = base + 'page=1&annotation=COMMENT2'
  const b = base + 'page=2'
  body.note.note =
    '<p>See <a href="' +
    a.replace('&', '&amp;') +
    '">[page 1]</a> and <a href="' +
    b +
    '">page 2</a>.</p>' +
    '<p><a href="' +
    base +
    'annotation=UNKNOWN1">Missing mark</a> and <a href="' +
    base +
    'page=1&page=2">duplicate</a>.</p>' +
    '<p><a href="' +
    base.replace('PDFAT222', 'UNKNOWN1') +
    'page=1">Other file</a> and <a href="zotero://open-pdf/library/items/PDFAT222?page=1">Other library</a>.</p>'
  const plain = notesMarkdown(archive.records)
  await fs.writeFile(join(dir, '.zotero.json'), JSON.stringify(archive))
  await fs.writeFile(join(dir, original), plain)
  const rendered = await get()
  assert.equal(rendered.text, plain)
  assert.equal(rendered.displayText.split('zotero://').length, 3)
  assert.ok(rendered.displayText.includes('[\\[page 1\\]](' + a + ')'))
  assert.ok(rendered.displayText.includes('[page 2](' + b + ')'))
  assert.deepEqual(await fs.readFile(join(dir, original), 'utf8'), plain)
  assert.equal((await get({ enrich: false })).displayText, undefined)
  assert.ok((await lib.notes(id, false, { enrich: false })).every((n) => !n.entries))
  await fs.appendFile(join(dir, original), '\nMy additions')
  assert.equal((await get()).displayText, undefined)
  await fs.writeFile(join(dir, original), plain)
  await fs.writeFile(join(dir, it.pdfs[0]), '%PDF-1.7 revised')
  assert.equal((await get()).displayText, undefined)
})

test('ambiguous attachment records and invalid locations never invent destinations', async (t) => {
  const { lib, id, dir, archive } = await imported(t)
  const refresh = async () => {
    await fs.writeFile(join(dir, '.zotero.json'), JSON.stringify(archive))
    await fs.writeFile(join(dir, exported), annotationsMarkdown(archive.records))
    return annotations(lib, id)
  }
  const original = archive.records.find((r) => r.type === 'annotation')
  original.annotation.pageLabel = '88'
  for (const value of [
    'bad json',
    { pageIndex: -1 },
    { pageIndex: '72' },
    { type: 'CssSelector', value: 'body' },
  ]) {
    original.annotation.position = value
    const note = await refresh()
    assert.equal(note.entries[0].pageLabel, '88')
    assert.equal(note.entries[0].target, undefined)
  }
  original.annotation.position = { pageIndex: 1 }
  const fallback = await refresh()
  assert.equal(fallback.entries[0].target.page, 1)
  assert.equal(fallback.entries[0].target.annotation, undefined)
  archive.attachments.push({ ...archive.attachments[0] })
  assert.equal((await refresh()).entries, undefined)
})

test('shared HTML notes link by annotation ID without displaying old print page numbers', async (t) => {
  const root = await temporary(t)
  const owner = 'a'.repeat(24)
  const files = ['snapshot.html', 'Article.HTM']
  await fs.writeFile(join(root, 'info.yaml'), JSON.stringify({ title: 'Saved articles', files }))
  const lib = new Library(root, profile)
  for (const document of files) {
    const file = join(root, document)
    const html = '<main>Reading ' + document + '</main>'
    const notes = [0, 7].map((page) => ({
      id: '00112233-4455-6677-8899-aabbccddeef' + page,
      created: 1704110400000,
      updated: 1704110400000,
      to: {
        kind: 'passage',
        page,
        y: 0.45,
        label: 'Passage · p. ' + (page + 1),
        ...(page === 0 && { layout: 'html' }),
      },
      text: page === 0 ? 'Discuss this' : '',
      quote: page === 0 ? 'Reading' : document,
      colour: 'Lilac',
    }))
    const empty = {
      ...notes[0],
      id: '00112233-4455-6677-8899-aabbccddeef1',
      text: '',
      quote: '',
      to: { kind: 'page', layout: 'html', page: 0, y: 0.9, label: 'Page 1' },
    }
    await fs.writeFile(file, html)
    await fs.writeFile(
      file + '.paperpane-' + owner + '.json',
      JSON.stringify({
        format: 'paperpane/1',
        owner,
        author: 'Iris',
        sha256: hash(html),
        notes: [...notes, empty],
      }),
    )
  }
  const [{ id }] = await lib.load()
  const comments = (await lib.notes(id)).filter((n) => n.entries)
  assert.equal(comments.length, 2)
  const plain = await lib.notes(id, false, { enrich: false })
  for (const { entries, text, name } of comments) {
    const { document } = entries[0]
    const file = join(root, document)
    assert.equal(plain.find((n) => n.name === name).text, text)
    assert.equal(text.split('Snapshot').length - 1, 3)
    assert.doesNotMatch(text, /(?:Page|p\.) \d/)
    assert.ok(entries.every((n) => !n.pageLabel))
    assert.equal(entries[0].text, 'Discuss this')
    assert.equal(entries[1].text, '')
    assert.equal(entries[2].quote, document)
    for (const [index, page] of [
      [0, 0],
      [2, 7],
    ]) {
      const target = entries[index].target
      assert.deepEqual(await lib.noteDestination(id, name, index, target), {
        file,
        sha256: hash(await fs.readFile(file)),
        page,
        annotation: { kind: 'folder', owner, key: '00112233-4455-6677-8899-aabbccddeef' + page },
      })
    }
    await assert.rejects(lib.notePageDestination(id, document, 0))
    await fs.appendFile(file, '<p>Revised</p>')
    await assert.rejects(lib.noteDestination(id, name, 2, entries[2].target), /changed/)
  }
})
