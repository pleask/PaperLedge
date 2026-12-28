import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import fs from 'node:fs/promises'
import { fixture, addEntry } from './fixture-zotero.cjs'
import { readLibrary } from '../desktop/zotero-db.cjs'
import { prepare, collectionPaths } from '../desktop/zotero-files.cjs'
import { importLibrary, destination, matching, manifest } from '../desktop/zotero-import.cjs'
import { Library, hash } from '../desktop/library.cjs'
import { checkLibrary } from '../desktop/check.cjs'

async function setup(t) {
  const base = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'test-ledge-import-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = join(base, 'Zotero')
  const output = join(base, 'Research')
  const linked = join(base, 'Linked')
  const info = await fixture(root)
  await fs.mkdir(output)
  await fs.mkdir(linked)
  const read = () => readLibrary(root, info.libraryID)
  const preview = async (opts = {}) => {
    const plan = await prepare(root, await read(), opts)
    const target = await destination(plan, output, { root, ...opts })
    return { plan, target }
  }
  const run = async (opts = {}) => {
    const { plan, target } = await preview(opts)
    return importLibrary(plan, target, opts)
  }
  const lib = new Library(output, { name: 'Reader', id: 'testreader' })
  const get = (key) => lib.items.find((it) => it.zoteroKey === key)
  return { base, root, output, info, linked, lib, get, read, preview, run }
}

// Capture both contents and modification times, including hidden sidecars.
// This catches otherwise invisible rewrites on a no-op import.
async function files(root) {
  const result = {}
  for (const name of await fs.readdir(root, { recursive: true })) {
    const file = join(root, name)
    const st = await fs.lstat(file)
    result[name] = st.isFile() ? [hash(await fs.readFile(file)), st.mtimeMs] : null
  }
  return result
}

test('preview and import preserve originals, identities, collections and reader annotations', async (t) => {
  const { root, output, info, lib, get, preview } = await setup(t)
  const before = await files(root)
  const { plan, target } = await preview()
  const { references, collections, pdfs, snapshots, notes, annotations, missing, linked, objects } =
    plan.totals
  assert.deepEqual(
    [references, collections, pdfs, snapshots, notes, annotations, missing, linked, objects],
    [5, 3, 1, 1, 2, 2, 2, 1, 12],
  )
  assert.equal(target.publicInfo.add, 5)
  assert.deepEqual(await fs.readdir(output), [])
  const result = await importLibrary(plan, target)
  assert.deepEqual([result.added, result.verified, result.copied, result.issues.length], [5, 5, 2, 2])
  assert.equal(await matching([output], plan.source), output)
  assert.deepEqual(await files(root), before)
  await lib.load()
  assert.equal(lib.items.length, 5)
  assert.equal(lib.warnings.length, 0)
  const paper = get(info.key)
  assert.deepEqual(paper.folders.sort(), ['A/B', 'C'])
  assert.equal(paper.title, info.title)
  assert.equal(paper.author, 'Lin Stone')
  assert.equal(paper.addedBy, 'Robin')
  assert.deepEqual(paper.tags, ['Astronomy'])
  assert.deepEqual(await fs.readFile(await lib.pdf(paper.id)), await fs.readFile(info.pdf))
  const stored = JSON.parse(await fs.readFile(join(await lib.dir(paper), '.zotero.json'), 'utf8'))
  assert.equal(stored.attachments[0].sha256, hash(await fs.readFile(info.pdf)))
  const mark = stored.records.find((r) => r.type === 'annotation')
  assert.equal(mark.createdBy, info.commenter)
  assert.equal(JSON.parse(mark.annotation.position).pageIndex, 0)
  const savedNotes = await lib.notes(paper.id)
  assert.ok(savedNotes.some((n) => n.text.includes(info.comment)))
  assert.ok(savedNotes.some((n) => n.text.includes(info.note)))
  const web = get('WEBPG222')
  assert.deepEqual(await fs.readFile(await lib.snapshot(web.id)), await fs.readFile(info.html))
  assert.ok((await lib.notes(web.id, true)).some((n) => n.text.includes(info.quote)))
  assert.ok((await lib.notes(get('MEMO2222').id)).some((n) => n.text.includes('tripod')))
  assert.equal(get('MINE2222'), undefined)
  assert.equal(get('TRASH222'), undefined)
  const report = await checkLibrary(output)
  assert.deepEqual([report.issueCount, report.checksums, report.pending], [0, 2, 2])
})

test('adding records and recovering missing files preserves local metadata and personal notes', async (t) => {
  const { output, root, info, linked, lib, get, preview, run } = await setup(t)
  await run()
  await lib.load()
  const item = get('MISSING2')
  await lib.update(item.id, item.revision, { ...item, title: 'Local correction', tags: ['Reviewed'] })
  await lib.saveNote(item.id, null, 'Keep this note.')
  const paper = get(info.key)
  await lib.saveNote(paper.id, null, 'A separate note.')
  const untouched = await files(await lib.dir(paper))
  await fs.copyFile(info.pdf, info.missing)
  const dest = join(linked, info.linkedRelative)
  await fs.mkdir(dirname(dest))
  await fs.copyFile(info.pdf, dest)
  const key = await addEntry(root)
  const { target } = await preview({ linked })
  const { add, retained, recover } = target.publicInfo
  assert.deepEqual([add, retained, recover], [1, 5, 2])
  const result = await run({ linked })
  assert.deepEqual([result.added, result.retained, result.restored], [1, 5, 2])
  assert.deepEqual(result.issues, [])
  await lib.load()
  assert.equal(lib.items.length, 6)
  assert.ok(get(key))
  assert.equal(get('MISSING2').title, 'Local correction')
  assert.deepEqual(get('MISSING2').tags, ['Reviewed'])
  assert.ok((await lib.notes(item.id)).some((n) => n.mine && n.text === 'Keep this note.'))
  assert.deepEqual(await files(await lib.dir(get(info.key))), untouched)
  for (const id of [item.id, get('LINKED22').id])
    assert.deepEqual(await fs.readFile(await lib.pdf(id)), await fs.readFile(info.pdf))
  const report = await checkLibrary(output)
  assert.deepEqual([report.issueCount, report.checksums, report.pending], [0, 4, 0])
  const before = await files(output)
  const noop = await run({ linked })
  assert.deepEqual([noop.added, noop.retained, noop.restored], [0, 6, 0])
  assert.deepEqual(await files(output), before)
})

test('recovers a deleted original only when it matches the archive, never replacing local edits', async (t) => {
  const { output, info, lib, get, run } = await setup(t)
  await run()
  await lib.load()
  const pdf = await lib.pdf(get(info.key).id)
  const original = await fs.readFile(pdf)
  await fs.appendFile(pdf, 'a local edit')
  const edited = await files(output)
  assert.equal((await run()).restored, 0)
  assert.deepEqual(await files(output), edited)
  await fs.unlink(pdf)
  await fs.appendFile(info.pdf, 'a changed source')
  const skipped = await run()
  assert.equal(skipped.restored, 0)
  assert.ok(skipped.issues.some((i) => i.key === info.key))
  await assert.rejects(fs.stat(pdf), { code: 'ENOENT' })
  await fs.writeFile(info.pdf, original)
  assert.equal((await run()).restored, 1)
  assert.deepEqual(await fs.readFile(pdf), original)
  assert.equal((await manifest(output)).data.totals.pdfs, 1)
})

test('rejects unrelated, non-empty and overlapping destinations', async (t) => {
  const { root, info, output, linked, run, preview } = await setup(t)
  const { plan } = await preview()
  for (const folder of [root, join(root, 'storage'), linked, dirname(root)])
    await assert.rejects(destination(plan, folder, { root, linked }), /separate/)
  await fs.writeFile(join(output, 'source.txt'), 'do not change')
  await assert.rejects(preview(), /empty folder/)
  await fs.unlink(join(output, 'source.txt'))
  await run()
  const original = await files(output)
  const personal = await prepare(root, await readLibrary(root, info.personalID))
  await assert.rejects(destination(personal, output, { root }), /different Zotero library/)
  assert.deepEqual(await files(output), original)
})

test('cancelling a staged import leaves no visible or hidden records and allows retry', async (t) => {
  const { output, root, run } = await setup(t)
  const ctrl = new AbortController()
  const before = await files(root)
  await assert.rejects(
    run({
      signal: ctrl.signal,
      report: ({ phase }) => {
        if (/verifying the library/i.test(phase)) ctrl.abort()
      },
    }),
    { name: 'AbortError' },
  )
  assert.deepEqual(await fs.readdir(output), [])
  assert.deepEqual(await files(root), before)
  assert.equal((await run()).added, 5)
})

test('a concurrent metadata edit cancels recovery before new entries are published', async (t) => {
  const { output, root, info, lib, get, preview, run } = await setup(t)
  await run()
  await fs.copyFile(info.pdf, info.missing)
  await addEntry(root)
  const { plan, target } = await preview()
  await lib.load()
  const item = get('MISSING2')
  await lib.update(item.id, item.revision, { ...item, title: 'A newer local correction' })
  const edited = await files(output)
  await assert.rejects(importLibrary(plan, target), /changed/)
  assert.deepEqual(await files(output), edited)
})

test('refuses path escapes, symlinks and hidden paths from the database', async (t) => {
  const { root, info, read, linked, output } = await setup(t)
  const db = await read()
  const attachment = (key) => db.entries.find((e) => e.key === key).records[1].attachment
  await fs.symlink(info.pdf, info.missing)
  attachment('PAPER222').path = 'storage:../PDFAT222/Evening sky.pdf'
  await fs.symlink(info.pdf, join(linked, 'alias.pdf'))
  for (const name of [
    'attachments:alias.pdf',
    'attachments:../Zotero/storage/PDFAT222/Evening sky.pdf',
    info.pdf,
    'attachments:.hidden/file.pdf',
  ]) {
    attachment('LINKED22').path = name
    const plan = await prepare(root, db, { linked })
    assert.equal(plan.totals.pdfs, 0)
    assert.equal(plan.totals.missing, 3)
  }
  const plan = await prepare(root, db, { linked })
  const target = await destination(plan, output, { root, linked })
  assert.equal((await importLibrary(plan, target)).copied, 1)
  const raw = await files(output)
  assert.ok(!Object.keys(raw).some((p) => p.endsWith('.pdf')))
})

test('uses safe distinct folders and rejects traversal in previous collection paths', () => {
  const list = ['../', 'A', 'a', 'Unfiled', 'info.yaml', 'node_modules'].map((collectionName, i) => ({
    collectionID: i + 1,
    collectionName,
    key: 'COLLECT' + i,
  }))
  const paths = collectionPaths(list)
  assert.equal(new Set([...paths.values()].map((s) => s.toLowerCase())).size, list.length)
  for (const name of paths.values())
    assert.doesNotMatch(name, /^\.|\/|^Unfiled$|^info\.yaml$|^node_modules$/i)
  assert.throws(
    () => collectionPaths(list, [{ key: list[1].key, folder: '../outside' }]),
    /Invalid collection/,
  )
})

test('account snapshots require explicit inclusion and never become searchable clips', async (t) => {
  const { info, output, run, lib, get, preview } = await setup(t)
  await fs.writeFile(
    info.html,
    '<html><head><title>Account settings</title></head><body>Private payment details</body></html>',
  )
  assert.equal((await preview()).plan.totals.private, 1)
  const initial = await run()
  assert.equal(initial.copied, 1)
  await lib.load()
  const web = get('WEBPG222')
  assert.deepEqual(web.snapshots, [])
  assert.deepEqual(web.clips, [])
  const saved = join(await lib.dir(web), 'snapshot.html')
  await assert.rejects(fs.stat(saved), { code: 'ENOENT' })
  assert.equal((await run({ includePrivate: true })).restored, 1)
  assert.deepEqual(await fs.readFile(saved), await fs.readFile(info.html))
  await lib.load()
  assert.deepEqual(get('WEBPG222').snapshots, [])
  assert.deepEqual(await lib.notes(web.id, true), [])
  assert.equal((await manifest(output)).data.totals.rawSnapshotsOnly, 1)
})

test('a blocked second recovery rolls back earlier files, metadata and new entries as a unit', async (t) => {
  const { root, output, info, lib, get, linked, run, preview } = await setup(t)
  await run()
  await lib.load()
  await addEntry(root)
  await fs.copyFile(info.pdf, info.missing)
  const linkedFile = join(linked, info.linkedRelative)
  await fs.mkdir(dirname(linkedFile))
  await fs.copyFile(info.pdf, linkedFile)
  const { plan, target } = await preview({ linked })
  assert.equal(target.publicInfo.recover, 2)
  const lock = join(await lib.dir(get('LINKED22')), 'info.yaml.shelf-lock')
  await fs.mkdir(lock)
  // Rollback may replace a modified YAML file with its original bytes.
  const content = async () =>
    Object.fromEntries(Object.entries(await files(output)).map(([k, v]) => [k, v?.[0]]))
  const before = await content()
  await assert.rejects(importLibrary(plan, target))
  assert.deepEqual(await content(), before)
  await fs.rmdir(lock)
  const retried = await run({ linked })
  assert.deepEqual([retried.added, retried.restored], [1, 2])
})

test('a symlink or changed snapshot after preview does not get copied', async (t) => {
  const { base, info, preview, lib, get } = await setup(t)
  const { plan, target } = await preview()
  const elsewhere = join(base, 'user-owned.pdf')
  await fs.rename(info.pdf, elsewhere)
  await fs.symlink(elsewhere, info.pdf)
  await fs.appendFile(info.html, '<p>This page was updated after the preview</p>')
  const report = await importLibrary(plan, target)
  assert.equal(report.copied, 0)
  assert.ok(report.issues.some((i) => i.key === info.key))
  await lib.load()
  assert.deepEqual(get(info.key).pdfs, [])
  assert.deepEqual(get('WEBPG222').snapshots, [])
  assert.ok((await fs.lstat(info.pdf)).isSymbolicLink())
})

test('cancelling a repeat import preserves pending files and the original manifest', async (t) => {
  const { root, output, info, run } = await setup(t)
  await run()
  await addEntry(root)
  await fs.copyFile(info.pdf, info.missing)
  const controller = new AbortController()
  const before = await files(output)
  await assert.rejects(
    run({
      signal: controller.signal,
      report: ({ phase }) => {
        if (/restoring missing files/i.test(phase)) controller.abort()
      },
    }),
    { name: 'AbortError' },
  )
  assert.deepEqual(await files(output), before)
  const report = await run()
  assert.deepEqual([report.added, report.restored], [1, 1])
})

test('new empty subcollections appear on repeat import without touching existing entries', async (t) => {
  const { root, read, output, run } = await setup(t)
  await run()
  const before = await files(join(output, 'A'))
  const data = await read()
  data.collections.push({
    collectionID: 4,
    parentCollectionID: 1,
    key: 'EMPTY222',
    collectionName: 'Unused',
  })
  const plan = await prepare(root, data)
  const target = await destination(plan, output, { root })
  assert.equal(target.publicInfo.newFolders, 1)
  const report = await importLibrary(plan, target)
  assert.deepEqual([report.added, report.restored], [0, 0])
  assert.deepEqual(await fs.readdir(join(output, 'A', 'Unused')), [])
  assert.deepEqual(await files(join(output, 'A')), { ...before, Unused: null })
})
