'use strict'
// No in-place conversion. New references are prepared and verified before
// publishing. On a repeat import existing editable records stay authoritative.
const fs = require('node:fs')
const f = fs.promises
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { readText, safe, scan, hash } = require('./library.cjs')
const { collectionPaths, segment, keyPattern, digest } = require('./zotero-files.cjs')
const { writeEntry, exists, recoverable, stageRecovery, encoded } = require('./zotero-entry.cjs')

const marker = '.zotero-import.json'
const changed = 'The destination changed. Check the folder and review the import again.'
const sizeLimit = 32 * 1024 * 1024
const within = (dir, root) => !!dir && !!root && (dir === root || dir.startsWith(root + path.sep))
async function manifest(root) {
  if (!(await exists(path.join(root, marker)))) return null
  const raw = await readText(root, marker, sizeLimit)
  try {
    const data = JSON.parse(raw)
    if (
      !Array.isArray(data.entries) ||
      !Array.isArray(data.collections) ||
      !data.source ||
      data.entries.some((e) => !keyPattern.test(e.key))
    )
      throw Error()
    return {
      data,
      raw,
      identity: data.source.identity || (data.source.groupID && 'groups/' + data.source.groupID),
    }
  } catch {
    throw Error('This import record could not be read. Choose an empty folder to make a separate copy.')
  }
}
async function matching(roots, source) {
  for (const root of roots) {
    try {
      if ((await manifest(await safe(root, '.', true)))?.identity === source.identity) return root
    } catch {}
  }
}
function destinationName(source) {
  return segment(source.type === 'user' ? 'My Library' : source.name, 'Zotero Library')
}
async function isEmpty(root) {
  return (await f.readdir(root)).every((n) => n === '.DS_Store')
}
async function destination(plan, location, { root, linked, signal, report = () => {} } = {}) {
  const dest = await safe(location, '.', true)
  if (
    within(dest, root) ||
    within(root, dest) ||
    within(dest, linked) ||
    within(linked, dest) ||
    dest === '/'
  )
    throw Error('Choose a separate folder outside Zotero and its linked files.')
  const previous = await manifest(dest)
  if (previous && previous.identity !== plan.source.identity)
    throw Error(
      'This folder belongs to a different Zotero library. Choose an empty folder or its previous import.',
    )
  if (!previous && !(await isEmpty(dest)))
    throw Error(
      'Choose an empty folder or one previously imported from this Zotero library. You can use New Folder in the next window.',
    )
  const folders = collectionPaths(plan.collections, previous?.data.collections)
  const collections = plan.collections.map((c) => ({ ...c, folder: folders.get(c.collectionID) }))
  const fresh = [],
    restore = [],
    refs = new Set(),
    warnings = []
  const known = new Map((previous?.data.entries || []).map((e) => [e.key, e]))
  const current = new Map()
  if (previous) {
    report({ phase: 'Checking the previous import' })
    const { items, warnings: issues } = await scan(dest, signal)
    if (issues.some((w) => !w.endsWith('could not verify the imported snapshots.')))
      throw Error('Some records cannot be read. Run Check library before adding to this folder.')
    for (const item of items) {
      refs.add(item.ref.toLowerCase())
      if (!item.zoteroKey) continue
      if (current.has(item.zoteroKey))
        throw Error('This folder has duplicate Zotero IDs. Check the library first.')
      current.set(item.zoteroKey, item)
    }
  }
  let retained = 0
  for (const row of plan.rows) {
    signal?.throwIfAborted()
    const item = current.get(row.key)
    if (!item && !known.has(row.key)) {
      fresh.push(row)
      continue
    }
    retained++
    if (!item || !item.zotero) {
      warnings.push({
        key: row.key,
        title: row.title,
        message: 'Previously imported record or archive absent. Left unchanged.',
      })
      continue
    }
    try {
      const recover = await recoverable(dest, row, item, plan.source, (message, linked) =>
        warnings.push({ key: row.key, title: row.title, message, linked }),
      )
      if (recover.length) restore.push({ row, item, recover })
    } catch {
      warnings.push({
        key: row.key,
        title: row.title,
        message: 'The archived original could not be verified. Left unchanged.',
      })
    }
  }
  const toCopy = [
    ...fresh.flatMap((r) => r.files),
    ...restore.flatMap((r) => r.recover.map((c) => c.file)),
  ]
  const bytes = toCopy.reduce((n, x) => n + (x.bytes || 0), 0)
  const privateBytes = toCopy.reduce((n, x) => n + (x.private ? x.bytes : 0), 0)
  const priorKeys = new Set(previous?.data.collections.map((c) => c.key))
  const newFolders = collections.filter((c) => !priorKeys.has(c.key)).length
  const publicInfo = {
    private: toCopy.filter((x) => x.private).length,
    linked: toCopy.filter((x) => x.linked).length + warnings.filter((w) => w.linked).length,
    newFolders,
    path: dest,
    existing: !!previous,
    retained,
    add: fresh.length,
    recover: restore.reduce((n, r) => n + r.recover.filter((x) => !x.file.private).length, 0),
    restricted: restore.reduce((n, r) => n + r.recover.filter((x) => x.file.private).length, 0),
    bytes,
    privateBytes,
  }
  return { publicInfo, previous, folders, collections, fresh, restore, warnings, refs }
}
async function ensureDir(root, rel, undo) {
  if (rel === '.') return root
  let current = root
  for (const part of rel.split('/')) {
    if (!part || part.startsWith('.') || part.includes('\0')) throw Error('Unsafe collection name.')
    const next = path.join(current, part)
    if (!(await exists(next))) {
      await f.mkdir(next, { mode: 0o700 })
      undo.push(() => f.rmdir(next))
    }
    current = await safe(current, part, true)
    if (await exists(path.join(current, 'info.yaml')))
      throw Error('A collection would be inside another reference. Please choose an empty folder.')
  }
  return current
}
async function replace(dir, name, before, after) {
  const file = path.join(dir, name)
  const temp = path.join(dir, '.writing-' + randomUUID())
  try {
    await f.writeFile(temp, after, { flag: 'wx', mode: 0o600 })
    if (before === null) await f.copyFile(temp, file, fs.constants.COPYFILE_EXCL)
    else {
      if ((await readText(dir, name, sizeLimit)) !== before) throw Error(changed)
      if (after === null) await f.unlink(file)
      else await f.rename(temp, file)
    }
  } finally {
    await f.rm(temp, { force: true })
  }
}
async function restoreFiles(root, r, undo) {
  const dir = await safe(root, r.relative, true)
  const lock = path.join(dir, 'info.yaml.shelf-lock')
  await f.mkdir(lock)
  try {
    if (
      hash(await readText(dir, 'info.yaml')) !== r.metadataHash ||
      hash(await readText(dir, '.zotero.json', 4 * 1024 * 1024)) !== r.archiveHash
    )
      throw Error(changed)
    for (const name of r.add) {
      const file = path.join(dir, name)
      const source = path.join(r.dir, name)
      await f.copyFile(source, file, fs.constants.COPYFILE_EXCL)
      const expected = await digest(source)
      undo.push(async () => {
        if ((await digest(file)) !== expected) throw Error(changed)
        await f.unlink(file)
      })
      if ((await digest(file)) !== expected) throw Error('Restored file did not match its original.')
    }
    for (const { name, before, after } of r.changes) {
      await replace(dir, name, before, after)
      undo.push(() => replace(dir, name, after, before))
    }
  } finally {
    await f.rmdir(lock)
  }
}
async function inventory(folder) {
  const names = (await f.readdir(folder)).sort()
  const files = []
  for (const name of names) {
    const st = await f.lstat(path.join(folder, name), { bigint: true })
    if (!st.isFile() || st.nlink !== 1n) throw Error(changed)
    files.push([name, [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/')])
  }
  return files
}
async function undoEntry(root, relative, expected) {
  // Another writer may already have added notes to a newly visible entry.
  // Never move a published folder into the staging area for recursive deletion.
  const folder = await safe(root, relative, true)
  if (JSON.stringify(expected) !== JSON.stringify(await inventory(folder))) throw Error(changed)
  for (const [name] of expected) await f.unlink(path.join(folder, name))
  await f.rmdir(folder)
}
async function publish(target, stage, added, restored, manifestText, entryInventory) {
  const {
    publicInfo: { path: dest },
    previous,
    collections,
  } = target
  if ((await f.realpath(dest)) !== dest) throw Error(changed)
  if (!previous && !(await isEmptyExceptStage(dest, stage))) throw Error(changed)
  const lock = path.join(dest, marker + '.shelf-lock')
  await f.mkdir(lock, { mode: 0o700 })
  const undo = []
  try {
    if (previous && (await readText(dest, marker, sizeLimit)) !== previous.raw) throw Error(changed)
    for (const c of collections) await ensureDir(dest, c.folder, undo)
    for (const entry of added) {
      const src = path.join(stage, entry.key)
      const parent = await ensureDir(dest, path.dirname(entry.folder), undo)
      const out = path.join(parent, path.basename(entry.folder))
      if (await exists(out))
        throw Error('A reference with this folder name already exists. Check the library and try again.')
      const expected = entryInventory.get(entry.key)
      await f.rename(src, out)
      undo.push(() => undoEntry(dest, entry.folder, expected))
    }
    for (const row of restored) await restoreFiles(dest, row, undo)
    await replace(dest, marker, previous?.raw ?? null, manifestText)
  } catch (e) {
    let failed = false
    for (const reverse of undo.reverse()) {
      try {
        await reverse()
      } catch {
        failed = true
      }
    }
    if (failed)
      throw Error(
        'A concurrent edit prevented a full rollback. Check the destination before continuing.',
      )
    throw e
  } finally {
    await f.rmdir(lock)
  }
}
async function isEmptyExceptStage(dest, stage) {
  return (await f.readdir(dest)).every((n) => n === '.DS_Store' || n === path.basename(stage))
}
function merge(old, plan, collections, added, restored, report) {
  const entries = new Map((old?.entries || []).map((e) => [e.key, { ...e }]))
  const totals = { ...old?.totals }
  for (const item of [...added, ...restored])
    for (const [k, n] of Object.entries(item.counts)) totals[k] = (Number(totals[k]) || 0) + n
  for (const { counts, ...entry } of added) entries.set(entry.key, entry)
  for (const r of restored) {
    const entry = entries.get(r.key)
    if (!entry) continue
    entry.attachments = [...new Set([...(entry.attachments || []), ...r.attachments])]
    entry.pending = entry.pending?.filter((k) => !r.attachments.includes(k))
  }
  const folders = new Map((old?.collections || []).map((c) => [c.key, c]))
  for (const c of collections) folders.set(c.key, c)
  return {
    format: 'paperledge/zotero-1',
    source: plan.source,
    generatedUTC: new Date().toISOString(),
    collections: [...folders.values()],
    entries: [...entries.values()],
    totals,
    report,
  }
}
async function importLibrary(plan, target, opts = {}) {
  const { report = () => {}, signal, includePrivate = false } = opts
  const { previous, fresh, restore, publicInfo, folders, collections } = target
  const { path: dest, retained } = publicInfo
  const issues = [...target.warnings]
  const added = [],
    restored = [],
    entryInventory = new Map()
  const options = {
    ...opts,
    folders,
    refs: new Set(target.refs),
    source: plan.source,
    warn: (row, message) => issues.push({ key: row.key, title: row.title, message }),
  }
  signal?.throwIfAborted()
  const root = await safe(dest, '.', true)
  if (
    previous &&
    !fresh.length &&
    !publicInfo.newFolders &&
    !publicInfo.recover &&
    !(includePrivate && publicInfo.restricted)
  ) {
    for (const { row, recover } of restore) {
      for (const { file } of recover)
        if (file.private)
          options.warn(
            row,
            'Account page excluded. Choose to include private snapshots to copy the original.',
          )
    }
    return {
      added: 0,
      retained,
      restored: 0,
      corrected: 0,
      copied: 0,
      archiveOnly: 0,
      issues,
      verified: 0,
      library: plan.source.name,
    }
  }
  const space = await f.statfs(root)
  const need = publicInfo.bytes - (includePrivate ? 0 : publicInfo.privateBytes)
  if (space.blocks > 0 && need > space.bavail * space.bsize)
    throw Error('There is not enough space for these files. Choose another folder.')
  const stage = await f.mkdtemp(path.join(dest, '.zotero-stage-'))
  const total = fresh.length + restore.length
  let done = 0
  try {
    for (const row of fresh) {
      signal?.throwIfAborted()
      report({ phase: 'Copying and verifying references', done, total })
      added.push(await writeEntry(row, stage, options))
      entryInventory.set(row.key, await inventory(path.join(stage, row.key)))
      done++
    }
    for (const r of restore) {
      signal?.throwIfAborted()
      report({ phase: 'Restoring missing files', done, total })
      const ready = await stageRecovery(dest, r.row, r.item, r.recover, stage, options)
      if (ready) restored.push({ key: r.row.key, ...ready })
      done++
    }
    const summary = {
      added: added.length,
      newFolders: publicInfo.newFolders,
      retained,
      restored: restored.reduce((n, r) => n + r.attachments.length, 0),
      corrected: added.filter((e) => e.counts.corrected).length,
      copied: added.reduce((n, e) => n + e.counts.pdfs + e.counts.snapshots + e.counts.otherFiles, 0),
      archiveOnly: added.reduce((n, e) => n + e.counts.rawSnapshotsOnly, 0),
      issues,
      verified: added.length,
      library: plan.source.name,
    }
    if (previous && !added.length && !restored.length && !publicInfo.newFolders) return summary
    report({ phase: 'Verifying the library', done: 0, total: added.length })
    const verified = await scan(stage, signal)
    const ledger = new Map(verified.items.map((i) => [i.zoteroKey, i]))
    if (
      verified.warnings.some((w) => !w.endsWith('could not verify the imported snapshots.')) ||
      added.some((e) => ledger.get(e.key)?.ref !== e.ref)
    )
      throw Error('Some imported references could not be reopened. No changes were applied.')
    const body = encoded(merge(previous?.data, plan, collections, added, restored, summary))
    if (Buffer.byteLength(body) > sizeLimit)
      throw Error('This library is too large for a single import.')
    signal?.throwIfAborted()
    // The short publish phase runs to completion or rolls back as a unit.
    report({ phase: 'Saving the library', done: total, total, finishing: true })
    await publish(target, stage, added, restored, body, entryInventory)
    return summary
  } finally {
    await f.rm(stage, { recursive: true, force: true })
  }
}
module.exports = { matching, destinationName, destination, importLibrary, manifest }
