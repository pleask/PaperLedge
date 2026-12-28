'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { hash, readText } = require('./library.cjs')
const { zoteroLinkResolver } = require('./note-entries.cjs')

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

// Launch Services delivers the open-file event to an existing window as well
// as to a cold start. Keep a one-use hint in private, local app storage, never
// in the shared library or the PDF. No paths or note contents go into it.
async function openLocation(home, { file, sha256, page, annotation }, launch, timeout = 9000) {
  const dir = path.join(home, 'NoteLocations')
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const st = await fs.lstat(dir)
  if (!st.isDirectory() || st.uid !== process.getuid?.() || st.mode & 0o077)
    throw Error('PaperLedge needs a private folder for note links.')
  const target = path.join(dir, hash(path.resolve(file).normalize('NFC')) + '.json')
  const temp = path.join(dir, randomUUID() + '.tmp')
  const data = JSON.stringify({
    format: 'paperledge/location-1',
    sent: Date.now(),
    sha256,
    page,
    annotation,
  })
  if (Buffer.byteLength(data) > 1024) throw Error('This note link is too large.')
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
    throw Error(
      'PaperPane didn’t pick up the note link. Quit and reopen PaperPane 0.7.3 or later, then try again.',
    )
  } finally {
    if (stat && (await fs.lstat(target).catch(() => null))?.ino === stat.ino)
      await fs.unlink(target).catch(() => {})
    await fs.unlink(temp).catch(() => {})
  }
}
module.exports = { markdownLocation, openLocation }
