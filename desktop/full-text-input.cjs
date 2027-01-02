'use strict'
const fs = require('node:fs')
const f = fs.promises
const { execFile } = require('node:child_process')
const { createHash } = require('node:crypto')
const { promisify } = require('node:util')
const { join } = require('node:path')
const { safe, hash, readText } = require('./library.cjs')
const { savedText } = require('./archive.cjs')
const { plain } = require('./passage-text.cjs')
const { snapshotText } = require('./zotero-text.cjs')

const run = promisify(execFile)
const linux = process.platform === 'linux'
const tesseract = '/usr/bin/tesseract'
const rasterizer = '/usr/bin/pdftoppm'
const maxPages = 5000
const maxCharacters = 16_000_000
const stampOf = (s) => [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join('/')

// The cache is disposable. Validate the original paths on *every* query, even
// on a cache hit, including each parent and the final link inside the entry.
async function inspect(root, entry, document, kind) {
  const dir = await safe(root, entry.relative, true)
  // A sync client can remove an attachment from the record without
  // immediately deleting the file. Recheck metadata that changed on disk.
  if (Number.isFinite(entry.modified)) {
    const meta = await f.lstat(join(dir, 'info.yaml'))
    if (
      !meta.isFile() ||
      (meta.mtimeMs !== entry.modified && hash(await readText(dir, 'info.yaml')) !== entry.revision)
    )
      throw Object.assign(Error('Refresh this library to include metadata changes.'), { code: 'ESTALE' })
  }
  const file = await safe(dir, document)
  const stat = await f.lstat(file, { bigint: true })
  const max = kind === 'pdf' ? 350 : kind === 'web' ? 48 : 1
  if (!stat.isFile() || stat.size > BigInt(max * 1024 * 1024)) throw Error('Attachment too large.')
  let stamp = stampOf(stat)
  if (kind === 'web') {
    stamp += '/' + entry.revision
    if (entry.zotero)
      stamp += '/' + stampOf(await f.lstat(await safe(dir, '.zotero.json'), { bigint: true }))
  }
  return { dir, file, kind, document, stamp, entry, stat }
}

// Use bounded page ranges so long books and appendices can be found beyond
// the assistant's 160-page reading limit without one unbounded child buffer.
async function pdfPages(file, helper, signal) {
  const pages = []
  let count,
    size = 0,
    clipped = false
  do {
    signal.throwIfAborted()
    const first = pages.length
    const next = linux
      ? await require('./poppler.cjs').extract(file, 40, signal, first)
      : JSON.parse(
          (
            await run(helper, [file, '40', String(first)], {
              signal,
              timeout: 16000,
              maxBuffer: 10_000_000,
            })
          ).stdout,
        )
    if (!next.pages.length || (count && count !== next.count)) throw Error('Incomplete PDF.')
    count = next.count
    for (const text of next.pages) {
      const body = plain(text)
      if (text.length >= 30000) clipped = true
      pages.push(body)
      size += body.length
      if (size >= maxCharacters || pages.length >= maxPages) return { pages, clipped: true }
    }
  } while (pages.length < count)
  return { pages, clipped }
}

async function archiveText(input, data, digest) {
  const { dir, document, entry } = input
  const html = data.toString('utf8')
  // Reuse the same archive boundaries as regular library reads. Never
  // index arbitrary HTML, settings pages or embedded scripts.
  if (entry.snapshotHashes.length) {
    const text = savedText(html, entry.snapshotHashes)
    if (text) return text
  }
  if (entry.zotero) {
    const archive = JSON.parse(await readText(dir, '.zotero.json', 4 * 1024 * 1024))
    const saved = archive.attachments.find((a) => a.file === document)
    if (saved && !saved.textStatus && saved.sha256 === digest)
      return snapshotText(html, entry).text.slice(0, 1_500_000)
  }
  return ''
}

async function extract(input, helper, signal) {
  const { file, stat, kind } = input
  const h = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    if (stampOf(await h.stat({ bigint: true })) !== stampOf(stat)) throw Error('Document changed.')
    if (kind === 'pdf') {
      const header = Buffer.alloc(1024)
      await h.read(header, 0, header.length, 0)
      if (!header.includes('%PDF-')) throw Error('Invalid PDF.')
      const digest = createHash('sha256')
      for await (const chunk of h.createReadStream({ autoClose: false, signal })) digest.update(chunk)
      const result = await pdfPages(file, helper, signal)
      return { ...result, sha256: digest.digest('hex') }
    }
    const data = await h.readFile({ signal })
    const sha256 = hash(data)
    const text = kind === 'web' ? await archiveText(input, data, sha256) : data.toString('utf8')
    if (!text) throw Error('No verified text in saved page.')
    return { sha256, pages: [plain(text)], clipped: text.length >= 1_500_000 }
  } finally {
    await h.close()
  }
}

async function recognition(helper) {
  try {
    if (!linux) {
      await f.access(helper, fs.constants.X_OK)
      return ['auto']
    }
    await f.access(rasterizer, fs.constants.X_OK)
    const { stdout } = await run(tesseract, ['--list-langs'], { timeout: 3000, maxBuffer: 32000 })
    return stdout.split(/\r?\n/).filter((lang) => /^[\w-]{2,24}$/.test(lang) && lang !== 'osd')
  } catch {
    return []
  }
}

// Only called with a language from recognition(). Keep the raster in a pipe,
// never a temporary image or a searchable PDF beside the original.
async function recognize(file, page, helper, language, signal) {
  const options = { timeout: 30000, maxBuffer: 1_000_000, signal }
  if (!linux) return plain((await run(helper, [file, '--ocr', String(page)], options)).stdout)
  const n = String(page + 1)
  const { stdout: image } = await run(
    rasterizer,
    ['-f', n, '-l', n, '-singlefile', '-cropbox', '-scale-to', '2400', '-gray', file],
    { ...options, encoding: 'buffer', maxBuffer: 7_000_000 },
  )
  signal.throwIfAborted()
  const result = run(tesseract, ['stdin', 'stdout', '-l', language, '--dpi', '210'], {
    ...options,
    env: { ...process.env, OMP_THREAD_LIMIT: '1' },
  })
  // A stopped process or a missing language may close the pipe early.
  result.child.stdin?.on('error', () => {})
  result.child.stdin?.end(image)
  return plain((await result).stdout.slice(0, 30000))
}

module.exports = { inspect, extract, recognition, recognize, plain, maxCharacters }
