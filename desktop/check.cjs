'use strict'

const fs = require('node:fs')
const f = fs.promises
const { createHash } = require('node:crypto')
const { scan, safe, readText, hash, clean, parse } = require('./library.cjs')
const { maxCapture } = require('./archive.cjs')
const companion = /^(.+)\.paperpane-([a-f0-9]{24})\.json$/
const sha256 = /^[a-f0-9]{64}$/
const array = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
const noteLimit = 1024 * 1024

// Stream the bytes once even if a PDF has both an import checksum and several
// readers' annotation files. A PaperLedge snapshot records a hash of its body,
// while Zotero and PaperPane identify the entire file.
async function inspect(dir, name, { digest, body, pdf, note }, signal) {
  const file = await safe(dir, name)
  const h = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const st = await h.stat()
    if (!st.isFile()) throw Error()
    const result = {}
    if (note && st.size > noteLimit) result.issue = 'This note exceeds the 1 MB reading limit.'
    if (pdf) {
      const header = Buffer.alloc(1024)
      await h.read(header, 0, header.length, 0)
      if (!header.includes('%PDF-')) result.issue = 'This file has no PDF header.'
    }
    if (body && st.size > maxCapture) result.issue = 'This snapshot exceeds the 24 MB reading limit.'
    else if (body) {
      const raw = await h.readFile()
      const html = raw.toString('utf8')
      const start = html.indexOf('<body>')
      const end = html.lastIndexOf('</body>')
      if (start >= 0 && end > start) result.body = hash(html.slice(start + 6, end))
      if (digest) result.digest = hash(raw)
    } else if (digest) {
      const sum = createHash('sha256')
      for await (const chunk of h.createReadStream({ autoClose: false, start: 0, signal }))
        sum.update(chunk)
      result.digest = sum.digest('hex')
    }
    const after = await h.stat()
    if (after.mtimeMs !== st.mtimeMs || after.size !== st.size) throw Error()
    return result
  } finally {
    await h.close()
  }
}

async function checkEntry(item, dir, signal, report, result, manifestEntry) {
  const raw = await readText(dir, 'info.yaml')
  if (hash(raw) !== item.revision) throw Error()
  const { data } = parse(raw)
  if (!clean(data.title)) report('Add a title to this reference.')
  const files = array(data.files ?? data.file)
  const notes = new Set([...item.notes, ...item.clips, ...array(data.notes)])
  const names = new Set([...files, ...notes])
  const checks = new Map()
  function expect(name, digest, reason) {
    if (typeof digest !== 'string' || !sha256.test(digest))
      return report('Invalid checksum for ' + clean(name, 180) + '.')
    if (!checks.has(name)) checks.set(name, new Map())
    checks.get(name).set(digest, reason)
  }
  if (item.fingerprint) {
    if (item.pdfs[0]) expect(item.pdfs[0], item.fingerprint, 'the saved PDF')
    else report('The metadata has a PDF checksum but no PDF file.')
  }

  const entries = await f.readdir(dir)
  const imported = new Set()
  if (entries.includes('.zotero.json')) {
    try {
      const z = JSON.parse(await readText(dir, '.zotero.json', 4 * noteLimit))
      const keys = new Map(z.records.map((r) => [r.key, r]))
      if (Array.isArray(z.pending)) result.pending += z.pending.length
      if (Array.isArray(manifestEntry?.objects) && manifestEntry.objects.some((key) => !keys.has(key)))
        report('Some original Zotero records are missing. Check .zotero.json against the import list.')
      if (!keys.has(z.entry) || (data.zotero_key && data.zotero_key !== z.entry))
        report('The Zotero record belongs to a different reference. Check .zotero.json.')
      const ids = new Set(z.records.filter((r) => r.type === 'attachment').map((r) => r.itemID))
      if (z.records.some((r) => r.type === 'annotation' && !ids.has(r.annotation?.parentItemID)))
        report('A Zotero annotation has no matching attachment record.')
      for (const a of z.attachments) {
        if (!a.file && a.url) continue
        if (!names.has(a.file) || keys.get(a.key)?.type !== 'attachment') {
          report('Check the Zotero attachment link for ' + (clean(a.file, 180) || 'this record') + '.')
          continue
        }
        imported.add(a.file)
        if (!a.url || a.sha256) expect(a.file, a.sha256, 'the imported copy')
      }
    } catch {
      report('Could not read .zotero.json. Check the original import before restoring this record.')
    }
  } else if (manifestEntry || (data.zotero_key && (data.zotero_library || data.zotero_group)))
    report('Restore the missing .zotero.json to reconnect imported notes and highlights.')

  // Scan the directory as well as the metadata so an orphaned annotation file
  // is visible here even when it has already disappeared from the Notes tab.
  for (const entry of entries) {
    const match = entry.match(companion)
    if (!match) continue
    const [, document, owner] = match
    if (!files.includes(document)) {
      report('PaperPane notes refer to an unlisted file, ' + clean(document, 180) + '.')
      continue
    }
    try {
      const note = JSON.parse(await readText(dir, entry, 4 * noteLimit))
      if (note.format !== 'paperpane/1' || note.owner !== owner || !Array.isArray(note.notes))
        throw Error()
      expect(document, note.sha256, 'the version with PaperPane notes')
    } catch {
      report('Could not verify the PaperPane note file ' + clean(entry, 220) + '.')
    }
  }

  const snapshots = new Map()
  for (const fingerprint of item.snapshotHashes) {
    const named = 'snapshot-' + fingerprint.slice(0, 12) + '.html'
    if (names.has(named)) snapshots.set(named, fingerprint)
    else if (!snapshots.has('snapshot.html')) snapshots.set('snapshot.html', fingerprint)
  }

  for (const name of names) {
    signal?.throwIfAborted()
    if (typeof name !== 'string' || !name) {
      report('Check the list of files and notes in info.yaml.')
      continue
    }
    const label = clean(name, 180)
    const expected = checks.get(name)
    const native = !imported.has(name) && snapshots.get(name)
    try {
      const info = await inspect(
        dir,
        name,
        {
          digest: !!expected,
          body: native,
          pdf: /\.pdf$/i.test(name),
          note: notes.has(name),
        },
        signal,
      )
      result.files++
      if (info.issue) report(label + ' — ' + info.issue)
      let reason
      if (expected) {
        for (const [digest, source] of expected) if (digest !== info.digest) reason = source
      }
      if (native && info.body !== native) reason = 'the saved snapshot'
      if (reason)
        report(label + ' differs from ' + reason + '. Check for a replacement or a sync conflict.')
      else if (expected || native) result.checksums++
    } catch (error) {
      signal?.throwIfAborted()
      if (error.code === 'ENOENT')
        report('Missing file. Restore ' + label + ' or make it available offline.')
      else
        report(
          'Could not safely read ' + label + '. Check access and use a regular file inside this folder.',
        )
    }
  }
}

async function checkLibrary(location, { signal, report = () => {} } = {}) {
  signal?.throwIfAborted()
  // Only a canonical folder chosen in the native picker may start a check.
  // If a sync conflict replaced it with a link, do not scan its destination.
  const { root, items, warnings } = await scan(await safe(location, '.', true), signal)
  const total = items.length
  const result = { references: total, files: 0, checksums: 0, pending: 0, issues: [], issueCount: 0 }
  function issue(item, message) {
    result.issueCount++
    if (result.issues.length < 250)
      result.issues.push({
        id: item?.id,
        title: clean(item?.title || 'Library folder', 260),
        message: clean(message, 550),
      })
  }
  for (const warning of warnings) issue(null, warning)
  const entries = new Map()
  try {
    const manifest = JSON.parse(await readText(root, '.zotero-import.json', 32 * noteLimit))
    if (!Array.isArray(manifest.entries)) throw Error()
    for (const entry of manifest.entries) {
      if (!entry?.key || typeof entry.key !== 'string') throw Error()
      entries.set(entry.key, entry)
    }
  } catch (err) {
    entries.clear()
    if (err.code !== 'ENOENT')
      issue(null, 'Could not verify the Zotero import list in .zotero-import.json.')
  }
  const refs = new Map()
  let done = 0
  let last = Date.now()
  report({ done, total })
  for (const item of items) {
    signal?.throwIfAborted()
    const entry = entries.get(item.zoteroKey)
    entries.delete(item.zoteroKey)
    const ref = item.ref.toLowerCase()
    if (refs.has(ref)) {
      const first = refs.get(ref)
      if (first) issue(first, 'The citation key “' + item.ref + '” is also used by another reference.')
      issue(item, 'The citation key “' + item.ref + '” is also used by another reference.')
      refs.set(ref, null)
    } else refs.set(ref, item)
    try {
      const dir = await safe(root, item.relative, true)
      await checkEntry(item, dir, signal, (message) => issue(item, message), result, entry)
    } catch {
      signal?.throwIfAborted()
      issue(item, 'The folder could not be read or changed during the check. Refresh and try again.')
    }
    done++
    if (Date.now() - last >= 80 || done === total) {
      report({ done, total })
      last = Date.now()
    }
  }
  signal?.throwIfAborted()
  for (const entry of entries.values()) {
    issue(
      null,
      'Zotero reference ' +
        clean(entry.key, 20) +
        ' is no longer listed. Check ' +
        clean(entry.folder, 300) +
        ' if this was unexpected.',
    )
  }
  return result
}

module.exports = { checkLibrary }
