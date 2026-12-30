'use strict'
const f = require('node:fs/promises')
const path = require('node:path')
const YAML = require('yaml')
const { hash, clean, webURL, parse, readText, receipt, safe, yamlOptions } = require('./library.cjs')
const { localTitle } = require('./titles.cjs')
const { metadata, entryName } = require('./zotero-metadata.cjs')
const { notesMarkdown, annotationsMarkdown } = require('./zotero-text.cjs')
const { copyChecked } = require('./zotero-files.cjs')

const limit = 1024 * 1024
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
const write = (dir, name, body) => f.writeFile(path.join(dir, name), body, { mode: 0o600, flag: 'wx' })
const encoded = (x) => JSON.stringify(x, null, 2) + '\n'
function uniqueRef(base, refs) {
  let ref = base,
    i = 1
  while (refs.has(ref.toLowerCase())) ref = base.slice(0, 115) + '-' + ++i
  refs.add(ref.toLowerCase())
  return ref
}
function clip(data, file, text) {
  const name = file.file === 'snapshot.html' ? 'clip.md' : 'clip-' + file.sha256.slice(0, 12) + '.md'
  const url = webURL(data.url)
  const body =
    '# ' +
    clean(data.title) +
    '\n\n' +
    (url ? url + '\n\n' : '') +
    text.slice(0, 160000).toWellFormed() +
    '\n'
  return { name, body }
}
const memberPaths = (row, folders) => [
  ...new Set(
    row.records.flatMap((r) => r.collections.map((c) => folders.get(c.collectionID))).filter(Boolean),
  ),
]
async function writeEntry(row, stage, options) {
  const { source, folders, refs, signal, readPage, warn } = options
  const membership = memberPaths(row, folders)
  const data = metadata(source, row.records, membership)
  data.ref = uniqueRef(data.ref, refs)
  const folder = path.join(membership[0] || 'Unfiled', entryName(data))
  // The staging directory is private. Source keys are validated before this call.
  const dir = path.join(stage, row.key)
  await f.mkdir(dir, { mode: 0o700 })
  const records = structuredClone(row.records)
  const sidecar = {
    group: source.groupID,
    library: source.identity,
    entry: row.key,
    records,
    attachments: [],
    collections: membership,
    pending: [],
  }
  const notes = [],
    clips = [],
    files = []
  const byKey = new Map(records.map((r) => [r.key, r]))
  const counts = {
    records: 1,
    sourceObjects: records.length,
    unfiled: +!membership.length,
    crossListings: +(membership.length > 1),
    urls: +!!data.url,
    tagged: +!!data.tags?.length,
    pdfs: 0,
    snapshots: 0,
    otherFiles: 0,
    webClips: 0,
    rawSnapshotsOnly: 0,
    pdfAnnotations: 0,
    webAnnotations: 0,
    notes: 0,
    urlAttachments: 0,
    recordsWithAnnotations: 0,
    webEntries: 0,
    corrected: 0,
  }
  for (const r of records) {
    if (r.type === 'annotation') {
      counts.recordsWithAnnotations = 1
      const parent = records.find((p) => p.itemID === r.parent)
      if (parent?.attachment?.contentType === 'application/pdf') counts.pdfAnnotations++
      else counts.webAnnotations++
    }
    if (r.type === 'note') counts.notes++
    if (r.attachment?.linkMode === 2 && path.isAbsolute(r.attachment.path || '')) {
      // An absolute linked path can disclose a local user's home directory.
      r.attachment.path = 'linked:' + path.basename(r.attachment.path)
    }
    if (r.attachment?.linkMode === 3) {
      counts.urlAttachments++
      const url = webURL(r.fields.url)
      if (url) {
        const file = counts.urlAttachments === 1 ? 'Zotero link.md' : 'Zotero link-' + r.key + '.md'
        const body = '# ' + (clean(r.fields.title) || 'Zotero link') + '\n\n' + url + '\n'
        await write(dir, file, body)
        notes.push(file)
        sidecar.attachments.push({
          key: r.key,
          file,
          url,
          sha256: hash(body),
          bytes: Buffer.byteLength(body),
        })
      }
    }
  }
  let firstPDF
  for (const item of row.files) {
    const { attachment, text, problem } = await copyChecked(item, dir, options)
    if (problem) {
      sidecar.pending.push({ key: item.key, file: item.file, reason: problem })
      warn(row, problem)
      continue
    }
    const { file, key, bytes, sha256 } = attachment
    Object.assign(byKey.get(key), { bytes, sha256 })
    sidecar.attachments.push(attachment)
    files.push(file)
    if (item.kind === 'pdf') {
      counts.pdfs++
      firstPDF ||= path.join(dir, file)
      data.shelf_pdf_hash ||= sha256
    } else if (item.kind === 'html') {
      counts.snapshots++
      if (attachment.textStatus) counts.rawSnapshotsOnly++
      if (text) {
        const { name, body } = clip(data, attachment, text)
        if (!clips.includes(name)) {
          await write(dir, name, body)
          clips.push(name)
          counts.webEntries = 1
          counts.webClips++
        }
      }
    } else counts.otherFiles++
  }
  const fix = await localTitle(data, firstPDF, readPage, signal)
  if (fix) {
    data.shelf_repair = receipt(data, { title: fix.title }, fix.source)
    data.title = fix.title
    counts.corrected = 1
  }
  for (const [name, content] of [
    ['Zotero notes.md', notesMarkdown(records)],
    ['Zotero annotations.md', annotationsMarkdown(records)],
  ]) {
    if (!content) continue
    await write(dir, name, content)
    if (Buffer.byteLength(content) > limit)
      warn(row, name + ' exceeds the in-app note limit. Open the Markdown file in its folder.')
    notes.push(name)
  }
  const raw = encoded(sidecar)
  if (Buffer.byteLength(raw) > 4 * limit)
    warn(
      row,
      'The original record exceeds 4 MB. Its annotations are preserved in Markdown and JSON but may not appear in the reader.',
    )
  if (clips.length) data.shelf_clip = clips
  if (files.length) data.files = files
  if (notes.length || clips.length) data.notes = [...notes, ...clips]
  const yaml = YAML.stringify(data, yamlOptions)
  if (Buffer.byteLength(yaml) > limit || parse(yaml).data.zotero_key !== row.key)
    throw Error('Could not verify the reference ' + row.key + '.')
  await write(dir, '.zotero.json', raw)
  await write(dir, 'info.yaml', yaml)
  return {
    key: row.key,
    ref: data.ref,
    folder,
    collections: membership,
    objects: records.map((r) => r.key),
    attachments: sidecar.attachments.map((a) => a.key),
    pending: sidecar.pending.map((a) => a.key),
    counts,
  }
}

async function exists(name) {
  try {
    await f.lstat(name)
    return true
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return false
  }
}

// Only repair absent originals, never substitute an updated Zotero file for
// one already annotated in PaperPane. Never act on paths supplied by a sidecar.
async function recoverable(root, row, item, source, warn) {
  if (!item?.zotero || !row.files.length) return []
  const dir = await safe(root, item.relative, true)
  const raw = await readText(dir, '.zotero.json', 4 * limit)
  const archive = JSON.parse(raw)
  if (
    archive.entry !== row.key ||
    (archive.library
      ? archive.library !== source.identity
      : !source.groupID || Number(archive.group) !== source.groupID)
  )
    throw Error('Mismatched reference')
  const available = []
  for (const file of row.files) {
    const previous = archive.attachments.find((a) => a.key === file.key)
    const pending = archive.pending?.find((a) => a.key === file.key)
    if (!previous && !pending) continue
    const name = (previous || pending).file
    if (name !== file.file) {
      warn('A file name changed since the previous import. Left unchanged.')
      continue
    }
    if (await exists(path.join(dir, name))) {
      if (!previous) warn('Another file is using the name of a pending attachment. Left unchanged.')
      continue
    }
    if (file.problem) {
      warn(file.problem, file.linked)
      continue
    }
    const archived = archive.records.find((r) => r.key === file.key)
    const record = row.records.find((r) => r.key === file.key)
    if (
      !previous &&
      (!archived?.attachment ||
        (archived.attachment.storageHash
          ? archived.attachment.storageHash !== record.attachment.storageHash
          : archived.version !== record.version || archived.dateModified !== record.dateModified))
    ) {
      warn(
        'The attachment changed in Zotero. Import a fresh copy to read this version with its annotations.',
      )
      continue
    }
    available.push({ file, previous, revision: hash(raw) })
  }
  return available
}
async function stageRecovery(root, row, item, recover, stage, options) {
  const { warn } = options
  const dest = await safe(root, item.relative, true)
  const dir = path.join(stage, row.key)
  await f.mkdir(dir, { mode: 0o700 })
  const original = await readText(dest, '.zotero.json', 4 * limit)
  const metadata = await readText(dest, 'info.yaml')
  const { data, doc } = parse(metadata)
  if (hash(metadata) !== item.revision || hash(original) !== recover[0].revision)
    throw Error('The library has changed. Review the import again.')
  const archive = JSON.parse(original)
  const add = [],
    counts = {},
    attachments = []
  let changed = false
  const files = list(data.files ?? data.file),
    notes = list(data.notes),
    clips = list(data.shelf_clip)
  const count = (key) => (counts[key] = (counts[key] || 0) + 1)
  for (const { file, previous } of recover) {
    const { attachment, text, problem } = await copyChecked(file, dir, options)
    if (problem) {
      warn(row, problem)
      continue
    }
    const { sha256, key, bytes } = attachment
    if (previous) {
      if (sha256 !== previous.sha256 || !files.includes(file.file)) {
        warn(row, 'The original no longer matches the imported file. No replacement made.')
        continue
      }
    } else {
      changed = true
      const record = archive.records.find((r) => r.key === key)
      Object.assign(record, { sha256, bytes })
      archive.attachments.push(attachment)
      archive.pending = archive.pending.filter((p) => p.key !== key)
      if (!files.includes(file.file)) files.push(file.file)
      doc.set('files', files)
      if (file.kind === 'pdf') {
        count('pdfs')
        if (!item.pdfs.length && !doc.has('shelf_pdf_hash')) doc.set('shelf_pdf_hash', sha256)
      } else if (file.kind === 'html') {
        count('snapshots')
        if (attachment.textStatus) count('rawSnapshotsOnly')
        if (text) {
          const { name, body } = clip(data, attachment, text)
          if (!clips.includes(name) && !notes.includes(name) && !(await exists(path.join(dest, name)))) {
            await write(dir, name, body)
            add.push(name)
            if (!clips.length) count('webEntries')
            count('webClips')
            clips.push(name)
            notes.push(name)
            doc.set('shelf_clip', clips)
            doc.set('notes', notes)
          }
        }
      } else count('otherFiles')
    }
    add.push(file.file)
    attachments.push(key)
  }
  if (!attachments.length) return
  const changes = changed
    ? [
        { name: '.zotero.json', before: original, after: encoded(archive) },
        { name: 'info.yaml', before: metadata, after: doc.toString(yamlOptions) },
      ]
    : []
  if (changed) {
    parse(changes[1].after)
    if (Buffer.byteLength(changes[1].after) > limit || Buffer.byteLength(changes[0].after) > 4 * limit)
      throw Error('The imported record is too large to update safely.')
  }
  return {
    dir,
    relative: item.relative,
    add,
    changes,
    attachments,
    counts,
    metadataHash: hash(metadata),
    archiveHash: hash(original),
  }
}
module.exports = { writeEntry, exists, recoverable, stageRecovery, encoded }
