'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { hash, readText, documentHashes, clean } = require('./library.cjs')
const { zoteroLinkResolver, pageIndex } = require('./note-entries.cjs')

const unavailable = 'This link doesn’t match a PDF attached to this reference.'
function pageNumber(s) {
  if (!/^[1-9]\d{0,5}$/.test(s) || +s > 100001) throw Error('Choose a valid PDF page number.')
  return +s - 1
}

// Resolve links against the current library entry only. Never send a path
// taken from Markdown, an open-pdf URI or an archive directly to macOS.
async function markdownLocation(lib, id, href) {
  if (typeof href !== 'string' || href.length > 4096 || /[\x00-\x1f\\]/.test(href))
    throw Error(unavailable)
  const item = lib.get(id)
  const match = href.match(/^(.*?)#page=(\d+)$/i)
  if (match) {
    let pdf
    try {
      pdf = decodeURIComponent(match[1]).replace(/^\.\//, '')
    } catch {
      throw Error(unavailable)
    }
    if (!pdf && item.pdfs.length > 1)
      throw Error('This reference has several PDFs. Include the filename in the page link.')
    if (!pdf && item.pdfs.length === 1) pdf = item.pdfs[0]
    if (
      !pdf ||
      /[\\:\x00-\x1f#?]/.test(pdf) ||
      pdf.startsWith('/') ||
      pdf.split('/').includes('..') ||
      !item.pdfs.includes(pdf)
    )
      throw Error(unavailable)
    return lib.notePageDestination(id, pdf, pageNumber(match[2]))
  }
  if (!item.zotero || !href.startsWith('zotero://open-pdf/')) throw Error(unavailable)
  const meta = JSON.parse(await readText(await lib.dir(item), '.zotero.json', 4 * 1024 * 1024))
  const target = zoteroLinkResolver(item, meta)?.(href)
  if (!target) throw Error(unavailable)
  const destination = await lib.notePageDestination(id, target.document, target.page)
  if (destination.sha256 !== target.sha256)
    throw Error('This annotation belongs to a different version of the PDF.')
  if (target.annotation) destination.annotation = target.annotation
  return destination
}

// Re-resolve the attachment from the current library. Never follow a filename
// from a renderer, search cache or assistant response as an operating system path.
async function passageDestination(lib, id, target) {
  const item = lib.get(id)
  const { document, sha256, page, quote, question, other } = target || {}
  const pdf = item.pdfs.indexOf(document)
  const web = item.snapshots.indexOf(document)
  if (
    typeof document !== 'string' ||
    (pdf < 0 && web < 0) ||
    (web >= 0 && page !== 0) ||
    !pageIndex(page) ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    throw Error('This passage doesn’t match an attached PDF or snapshot.')
  const dir = await lib.dir(item)
  const changed = 'This source has changed. Refresh the library and try your search or question again.'
  if (hash(await readText(dir, 'info.yaml')) !== item.revision) throw Error(changed)
  const file = pdf >= 0 ? await lib.pdf(id, pdf) : await lib.snapshot(id, web)
  if ((await documentHashes(dir)(document)) !== sha256) throw Error(changed)
  const result = { file, page, sha256 }
  if (quote === undefined || quote === '') return result
  if (typeof quote !== 'string' || !clean(quote).trim() || quote.length > 1600)
    throw Error('This excerpt is missing or too long to open.')
  const passage = { quote: clean(quote, 1600) }
  if (typeof question === 'string' && clean(question, 2000).trim()) {
    passage.question = clean(question, 2000)
    passage.title = clean(item.title, 280)
    // The second excerpt is a read-only comparison. Never give it a path,
    // a launch target or the ability to load another document.
    if (
      typeof other?.quote === 'string' &&
      clean(other.quote, 1600).trim() &&
      typeof other.title === 'string' &&
      clean(other.title, 280).trim()
    ) {
      passage.other = {
        title: clean(other.title, 280),
        quote: clean(other.quote, 1600),
        ...(pageIndex(other.page) && { page: other.page }),
      }
    }
  }
  return { ...result, passage }
}

// A force quit between writing and dispatch could leave a question or
// excerpt behind. Remove only expired hints owned by this app on startup.
async function pruneLocations(home) {
  const dir = path.join(home, 'NoteLocations')
  const parent = await fs.lstat(dir).catch(() => undefined)
  if (!parent?.isDirectory() || parent.uid !== process.getuid?.() || parent.mode & 0o077) return
  const cutoff = Date.now() - 20000
  for (const name of await fs.readdir(dir)) {
    if (!/^(?:[a-f0-9]{64}\.json|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp)$/.test(name)) continue
    const file = path.join(dir, name)
    const item = await fs.lstat(file).catch(() => undefined)
    if (item?.isFile() && item.uid === parent.uid && item.mtimeMs < cutoff)
      await fs.unlink(file).catch(() => {})
  }
}

// Launch Services delivers the open-file event to an existing window as well
// as to a cold start. Keep a one-use hint in private, local app storage, never
// in the shared library or the PDF. No paths or note contents go into it.
// Only an explicit passage handoff includes excerpts and an optional question.
async function openLocation(home, { file, sha256, page, annotation, passage }, launch, timeout = 9000) {
  const dir = path.join(home, 'NoteLocations')
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const st = await fs.lstat(dir)
  if (!st.isDirectory() || st.uid !== process.getuid?.() || st.mode & 0o077)
    throw Error('PaperLedge needs a private folder for note links.')
  const target = path.join(dir, hash(path.resolve(file).normalize('NFC')) + '.json')
  const temp = path.join(dir, randomUUID() + '.tmp')
  const data = JSON.stringify({
    format: passage ? 'paperledge/passage-1' : 'paperledge/location-1',
    sent: Date.now(),
    sha256,
    page,
    annotation,
    passage,
  })
  if (Buffer.byteLength(data) > (passage ? 24576 : 1024)) throw Error('This link is too large.')
  await fs.writeFile(temp, data, { mode: 0o600, flag: 'wx' })
  let stat
  try {
    stat = await fs.lstat(temp)
    await fs.rename(temp, target)
    await launch(file)
    const deadline = Date.now() + timeout
    // Only one request per document can be outstanding. PaperPane consumes
    // the hint before loading the PDF, so a second click can safely follow.
    do {
      const now = await fs.lstat(target).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
      if (!now || now.ino !== stat.ino) return
      await wait(60)
    } while (Date.now() < deadline)
    if (passage)
      throw Error('PaperPane didn’t pick up the passage. Update and reopen PaperPane, then try again.')
    throw Error(
      'PaperPane didn’t pick up the note link. Quit and reopen PaperPane 0.7.3 or later, then try again.',
    )
  } finally {
    if (stat && (await fs.lstat(target).catch(() => null))?.ino === stat.ino)
      await fs.unlink(target).catch(() => {})
    await fs.unlink(temp).catch(() => {})
  }
}
module.exports = { markdownLocation, passageDestination, openLocation, pruneLocations }
