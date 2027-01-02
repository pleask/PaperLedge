'use strict'
const f = require('node:fs/promises')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const YAML = require('yaml')
const { isDeepStrictEqual } = require('node:util')
const { readerEntries, zoteroEntries, linkedZoteroNote, pageIndex } = require('./note-entries.cjs')
const { localTitle, placeholder, sameTitle } = require('./titles.cjs')
const { paths } = require('./folders.cjs')
const { savedText, maxCapture } = require('./archive.cjs')
const hash = (value) => createHash('sha256').update(value).digest('hex')
const arr = (value) => (value == null ? [] : Array.isArray(value) ? value : [value])
const string = (v) => (['string', 'number'].includes(typeof v) ? String(v).trim() : '')
const clean = (v, size = 1000) =>
  string(v)
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, size)
// Papis may use a YAML 1.1 reader. Quote text such as "On", "No" and ISO dates.
const yamlOptions = { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' }
const exportFields = [
  'booktitle',
  'volume',
  'number',
  'pages',
  'publisher',
  'editor',
  'edition',
  'series',
  'isbn',
  'issn',
  'institution',
  'school',
  'month',
  'address',
  'organization',
  'eprint',
  'archiveprefix',
  'primaryclass',
]
const conflict =
  'Another edit arrived. Your changes haven’t been saved. Copy them before reopening the latest version.'
function webURL(s) {
  try {
    const u = new URL(s)
    if (['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && u.href.length <= 8192)
      return u.href
  } catch {}
  return ''
}
function doi(s) {
  return (
    clean(s)
      .replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, '')
      .match(/^10\.\d{4,9}\/[^\s?#]+$/i)?.[0] || ''
  )
}
function tags(v) {
  const items = Array.isArray(v) ? v : string(v).split(/[,;]/)
  return [...new Set(items.map((t) => clean(t, 90)).filter(Boolean))].slice(0, 120)
}
function authors(d) {
  return arr(d.author || d.author_list)
    .map((a) => string(a) || [a?.given, a?.family].map(string).filter(Boolean).join(' '))
    .filter(Boolean)
    .join(' and ')
}
function refFor(data) {
  const a = string(data.author).split(/ and /)[0].trim()
  const family = a.includes(',') ? a.split(',')[0] : a.split(' ').at(-1)
  const word = string(data.title)
    .replace(/^(an?|the)\s+/i, '')
    .split(/\s+/)[0]
  const name = [family, data.year, word]
    .join('')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 65)
  return name || 'item'
}
function normal(data) {
  const out = {
    title: clean(data.title),
    author: clean(data.author, 5000),
    year: clean(data.year, 8),
    doi: doi(data.doi),
    url: webURL(data.url),
    journal: clean(data.journal),
    abstract: clean(data.abstract, 20000),
    type: clean(data.type, 40) || 'misc',
    tags: tags(data.tags),
    ref: clean(data.ref, 128),
  }
  if (typeof data.institution === 'string') out.institution = clean(data.institution)
  if (!out.title) throw Error('Enter a title.')
  if (data.url && !out.url) throw Error('Please use an http or https address without credentials.')
  if (data.doi && !out.doi) throw Error('Check the DOI. It should start with 10.')
  if (out.ref && !/^[\w.:/+~-]+$/.test(out.ref))
    throw Error('Use letters, numbers or punctuation like - or : for the citation key.')
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(out.type)) throw Error('Check the publication type.')
  return out
}
function parse(text) {
  const doc = YAML.parseDocument(text, { uniqueKeys: true, strict: true, prettyErrors: false })
  if (doc.errors.length || !YAML.isMap(doc.contents)) throw Error('Expected a valid YAML mapping.')
  const data = doc.toJS({ maxAliasCount: 25 })
  if (!data || typeof data !== 'object') throw Error('Invalid metadata.')
  return { doc, data }
}
async function safe(root, relative, dir = false) {
  if (
    typeof relative !== 'string' ||
    !relative ||
    path.isAbsolute(relative) ||
    relative.includes('\0') ||
    relative.split('/').includes('..')
  )
    throw Error('Invalid relative file name.')
  const target = path.resolve(root, relative)
  if (!target.startsWith(root + path.sep) && target !== root)
    throw Error('File is outside this library.')
  const real = await f.realpath(target)
  if (real !== target) throw Error('Linked files are skipped for safety.')
  const st = await f.lstat(real)
  if (dir ? !st.isDirectory() : !st.isFile()) throw Error('Unexpected file type.')
  return real
}
async function readText(root, name, limit = 1024 * 1024) {
  const file = await safe(root, name)
  const handle = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const st = await handle.stat()
    if (st.size > limit || !st.isFile()) throw Error('File too large or invalid.')
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}
// Cache only for a single read of the notes. Clicking a link checks the
// document again in case a sync client replaced it while the tab was open.
function documentHashes(dir, signal) {
  const sums = new Map()
  return async (name) => {
    if (!sums.has(name)) {
      const file = await safe(dir, name)
      const h = await f.open(
        file,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      )
      try {
        const st = await h.stat()
        if (!st.isFile() || st.size > (/\.pdf$/i.test(file) ? 350 : 48) * 1024 * 1024)
          throw Error('Document unavailable or too large for PaperPane.')
        const digest = createHash('sha256')
        for await (const chunk of h.createReadStream({ autoClose: false, signal })) digest.update(chunk)
        const after = await h.stat()
        if (after.size !== st.size || after.mtimeMs !== st.mtimeMs)
          throw Error('Document changed while reading.')
        sums.set(name, digest.digest('hex'))
      } finally {
        await h.close()
      }
    }
    return sums.get(name)
  }
}

async function atomic(file, text, base) {
  const dest = path.dirname(file)
  const temp = path.join(dest, '.shelf-' + randomUUID())
  // Avoid a check-then-write race between local writers. Different Macs still
  // need the storage provider's conflict handling when editing offline.
  const lock = file + '.shelf-lock'
  try {
    await f.mkdir(lock)
  } catch (e) {
    if (e.code === 'EEXIST') throw Error(conflict)
    throw e
  }
  try {
    await f.writeFile(temp, text, { flag: 'wx' })
    if (base === null) {
      await f.copyFile(temp, file, fs.constants.COPYFILE_EXCL)
    } else {
      if (hash(await readText(dest, path.basename(file))) !== base) throw Error(conflict)
      await f.rename(temp, file)
    }
  } finally {
    await Promise.all([f.rm(temp, { force: true }), f.rmdir(lock)])
  }
}
// Only recognise the key produced by refFor on a bare URL and any collision
// suffix added by uniqueRef. Custom citation keys must survive a correction.
function urlKey(title, ref) {
  const url = string(title)
  return (
    /^https?:\/\/\S+$/i.test(url) &&
    !!webURL(url) &&
    typeof ref === 'string' &&
    ref.length <= 128 &&
    ref.trim().replace(/-(?:[2-9]|[1-9]\d+)$/, '') === refFor({ title: url })
  )
}
function originalKey(prior) {
  return string(prior.ref) || refFor(prior)
}
function correctable(field, prior, value, metadata) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    (prior != null && (typeof prior !== 'string' || prior.length > 5000))
  )
    return false
  if (field === 'title') return !!prior
  if (field === 'type')
    return metadata && value === 'techreport' && ['article', 'misc'].includes(prior || 'misc')
  if (prior) return false
  if (metadata && field === 'doi') return doi(value) === value
  if (metadata && field === 'institution') return clean(value) === value
  return ['author', 'year', 'journal'].includes(field)
}
// A portable receipt supports undo even on another Mac. Read only the
// specific bibliographic fields the application itself can change.
function receipt(data, after, source, metadata = false) {
  const before = {}
  for (const field of Object.keys(after)) {
    if (
      !correctable(field, data[field], after[field], metadata) ||
      (field === 'author' && data.author_list)
    )
      throw Error('This reference has changed. Please refresh it.')
    before[field] = data[field] ?? null
  }
  return { before, after, source }
}
function lastRepair(data) {
  const value = data.shelf_repair
  if (
    !value ||
    typeof value !== 'object' ||
    !value.after ||
    !value.before ||
    !Object.keys(value.after).length
  )
    return
  for (const [k, v] of Object.entries(value.after)) {
    if (typeof v !== 'string' || data[k] !== v || !Object.hasOwn(value.before, k)) return
    const prior = value.before[k]
    if (k === 'ref') {
      if (
        !value.after.title ||
        (prior !== null && (typeof prior !== 'string' || prior.length > 128)) ||
        !urlKey(value.before.title, originalKey(value.before))
      )
        return
    } else if (!correctable(k, prior, v, true)) return
  }
  return {
    source: clean(value.source, 120),
    fields: Object.keys(value.after),
    original: clean(value.before.title),
  }
}
function record(root, relative, raw, modified) {
  const { data: d } = parse(raw)
  const files = arr(d.files ?? d.file)
    .map(string)
    .filter(Boolean)
  const pdfs = files.filter((file) => /\.pdf$/i.test(file))
  const snapshots = files.filter((file) => /\.html?$/i.test(file)).reverse()
  const notes = arr(d.notes)
    .map(string)
    .filter((file) => /\.(md|markdown|txt|org)$/i.test(file))
  const title = string(d.title) || path.basename(path.join(root, relative))
  const extra = Object.fromEntries(exportFields.map((k) => [k, string(d[k])]).filter(([, v]) => v))
  const clips = arr(d.shelf_clip).filter(
    (n) => typeof n === 'string' && /^clip(?:-[a-f0-9]{12})?\.md$/.test(n),
  )
  const item = {
    ...extra,
    clips,
    id: hash(root + '\0' + relative),
    relative,
    folders: paths(relative, d.zotero_collections),
    title,
    repaired: lastRepair(d),
    manualTitle: d.shelf_keep_title === true,
    author: authors(d),
    year: string(d.year),
    ref: string(d.ref),
    tags: tags(d.tags),
    type: string(d.type) || 'misc',
    url: webURL(d.url),
    doi: doi(d.doi),
    journal: string(d.journal),
    abstract: string(d.abstract),
    pdfs,
    snapshots,
    snapshotHashes: arr(d.shelf_snapshots).filter(
      (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s),
    ),
    readerNotes: [],
    notes,
    modified,
    revision: hash(raw),
    added: string(d.shelf_added),
    addedBy: string(d.shelf_added_by),
    addedById: string(d.shelf_added_by_id),
    zoteroKey: string(d.zotero_key),
    fingerprint: string(d.shelf_pdf_hash),
  }
  item.ref ||= refFor(item)
  return item
}
function keyURL(v) {
  const url = webURL(v)
  if (!url) return ''
  const u = new URL(url)
  const aid =
    u.hostname.match(/^(www\.|export\.)?arxiv\.org$/) &&
    u.pathname.match(/^\/(?:abs|pdf)\/([^?#]+)/)?.[1]
  if (aid) return 'arxiv:' + aid.replace(/\.pdf$/, '').toLowerCase()
  u.hash = ''
  for (const k of [...u.searchParams.keys()])
    if (/^utm_|^(fbclid|gclid)$/i.test(k)) u.searchParams.delete(k)
  return u.href
}
function duplicate(list, data) {
  const key = keyURL(data.url)
  return list.find(
    (it) =>
      (data.doi && data.doi.toLowerCase() === it.doi?.toLowerCase()) ||
      (key && key === keyURL(it.url)) ||
      (data.fingerprint && data.fingerprint === it.fingerprint),
  )
}
// Older imports may have stored a text clip for an account page. Check its
// archived origin locally before offering the snapshot or sharing the clip as evidence.
async function legacyRestricted(root, rel, data, item) {
  if (data.library) return false
  const attachment = data.attachments.find((a) => a.file === 'snapshot.html')
  if (!attachment) return false
  if (attachment.textStatus || !item.snapshots.includes('snapshot.html')) return true
  const file = await safe(root, path.join(rel, 'snapshot.html'))
  const h = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const bytes = Buffer.alloc(8192)
    const { bytesRead } = await h.read(bytes, 0, bytes.length, 0)
    const fields = data.records?.find((r) => r.key === attachment.key)?.fields || {}
    return require('./zotero-text.cjs').privateSnapshot(bytes.toString('utf8', 0, bytesRead), fields)
  } finally {
    await h.close()
  }
}
function hideWebClip(item) {
  item.clips = item.clips.filter((n) => n !== 'clip.md')
  item.notes = item.notes.filter((n) => n !== 'clip.md')
}
async function scan(location, signal) {
  const root = await f.realpath(location)
  if (root === '/') throw Error('Choose a folder for papers.')
  const items = [],
    warnings = []
  const collectionFolders = []
  let count = 0
  async function walk(rel, depth) {
    signal?.throwIfAborted()
    if (depth > 36 || ++count > 40000) throw Error('Select a smaller library folder.')
    let entries
    try {
      entries = await f.readdir(await safe(root, rel, true), { withFileTypes: true })
    } catch (e) {
      if (rel === '.') throw e
      warnings.push(rel + ' could not be read.')
      return
    }
    const has = entries.find((e) => e.isFile() && e.name === 'info.yaml')
    if (!has && entries.some((e) => e.isSymbolicLink() && e.name === 'info.yaml')) {
      warnings.push(rel + ' — linked metadata skipped.')
    }
    if (!has && rel !== '.' && entries.every((e) => e.name.startsWith('.'))) {
      // An otherwise empty collection has no info.yaml from which to infer its path.
      collectionFolders.push(rel)
    }
    if (has) {
      try {
        const meta = path.join(rel, has.name)
        const raw = await readText(root, meta)
        const item = record(root, rel, raw, (await f.stat(path.join(root, meta))).mtimeMs)
        item.zotero = entries.some((e) => e.isFile() && e.name === '.zotero.json')
        for (const entry of entries)
          if (entry.isFile() && /^shelf-.*\.md$/i.test(entry.name) && !item.notes.includes(entry.name))
            item.notes.push(entry.name)
        if (item.snapshots.length) {
          const present = new Set(entries.filter((e) => e.isFile()).map((e) => e.name))
          item.snapshots = item.snapshots.filter((n) => present.has(n))
          if (present.has('.zotero.json')) {
            try {
              const raw = JSON.parse(
                await readText(root, path.join(rel, '.zotero.json'), 4 * 1024 * 1024),
              )
              // Imported PDF-viewer shells have no article, and private
              // settings pages were retained for archival purposes only.
              const skip = new Set(raw.attachments.filter((a) => a.textStatus).map((a) => a.file))
              if (await legacyRestricted(root, rel, raw, item)) {
                skip.add('snapshot.html')
                hideWebClip(item)
              }
              item.snapshots = item.snapshots.filter((name) => !skip.has(name))
            } catch {
              item.snapshots = []
              hideWebClip(item)
              warnings.push(rel + ' — could not verify the imported snapshots.')
            }
          }
        }
        for (const e of entries) {
          if (!e.isFile() || !/\.paperpane-[a-f0-9]{24}\.json$/.test(e.name)) continue
          const document = e.name.slice(0, e.name.lastIndexOf('.paperpane-'))
          if ([...item.pdfs, ...item.snapshots].includes(document)) {
            // Keep empty files for safe restores but hide their badge.
            const file = path.join(rel, e.name)
            try {
              if (
                (await f.stat(path.join(root, file))).size < 1024 &&
                JSON.parse(await readText(root, file, 1024)).notes?.length === 0
              )
                continue
            } catch {
              /* Report unreadable sidecars when opening Notes. */
            }
            item.readerNotes.push({ name: e.name, document })
          }
        }
        items.push(item)
      } catch (e) {
        warnings.push(rel + ' — ' + e.message.slice(0, 130))
      }
    }
    for (const entry of entries) {
      if (
        !entry.isDirectory() ||
        entry.name.endsWith('.shelf-lock') ||
        entry.name.startsWith('.') ||
        entry.name === 'node_modules' ||
        entry.name.endsWith('.app')
      )
        continue
      await walk(path.join(rel, entry.name), depth + 1)
    }
  }
  await walk('.', 0)
  return { root, items, warnings, collectionFolders }
}
function uniqueRef(ref, list) {
  const used = new Set(list.map((i) => i.ref.toLowerCase()))
  let key = ref,
    n = 1
  while (used.has(key.toLowerCase())) key = ref + '-' + ++n
  return key
}
function pdfCheck(pdf) {
  if (
    !Buffer.isBuffer(pdf) ||
    pdf.length > 200 * 1024 * 1024 ||
    !pdf.subarray(0, 1024).includes('%PDF-')
  )
    throw Error('Expected a PDF smaller than 200 MB.')
}
class Library {
  constructor(root, profile, readPage) {
    this.readPage = readPage
    this.root = root
    this.profile = profile
    this.items = []
    this.warnings = []
  }
  async load() {
    const { root, items, warnings, collectionFolders } = await scan(this.root)
    if (root !== this.root) throw Error('Library location changed. Choose it again.')
    this.items = items
    this.collectionFolders = collectionFolders
    this.warnings = warnings
    return items
  }
  get(id) {
    const it = this.items.find((it) => it.id === id)
    if (!it) throw Error('This item is no longer in the library.')
    return it
  }
  async dir(it) {
    return safe(this.root, it.relative, true)
  }
  async pdf(id, index = 0) {
    const it = this.get(id)
    const file = await safe(await this.dir(it), it.pdfs[index])
    if (!/\.pdf$/i.test(file)) throw Error('Choose a PDF.')
    const h = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      const b = Buffer.alloc(1024)
      await h.read(b, 0, 1024, 0)
      if (!b.includes('%PDF-')) throw Error('This attachment is not a PDF.')
    } finally {
      await h.close()
    }
    return file
  }
  async savedText(id, index = 0) {
    const item = this.get(id)
    if (!Number.isSafeInteger(index) || !item.snapshots[index] || !item.snapshotHashes.length) return ''
    const html = await readText(await this.dir(item), item.snapshots[index], maxCapture)
    return savedText(html, item.snapshotHashes)
  }
  async snapshot(id, index = 0) {
    const item = this.get(id)
    const file = await safe(await this.dir(item), item.snapshots[index])
    if (!/\.html?$/i.test(file) || (await f.stat(file)).size > 48 * 1024 * 1024)
      throw Error('Choose a saved webpage up to 48 MB.')
    return file
  }
  async add(values, pdf, clip = '', snapshot) {
    const data = normal(values)
    if (pdf) pdfCheck(pdf)
    const fingerprint = pdf ? hash(pdf) : ''
    await this.load()
    const match = duplicate(this.items, { ...data, fingerprint })
    if (match) {
      let attached = false,
        clipped = false
      if (pdf && !match.pdfs.length) {
        await this.attach(match.id, match.revision, pdf)
        attached = true
      }
      if (typeof clip === 'string' && clip.trim()) {
        const current = this.get(match.id)
        const body = clip.trim().slice(0, 100000)
        const existing = await this.notes(current.id, true)
        if (
          !existing.some((n) => current.clips.includes(n.name) && n.text.endsWith('\n\n' + body + '\n'))
        ) {
          const name = 'clip-' + hash(body).slice(0, 12) + '.md'
          await this.change(current, current.revision, async (doc, old, dir) => {
            const file = path.join(dir, name)
            const text = '# ' + data.title + '\n\n' + data.url + '\n\n' + body + '\n'
            try {
              await f.writeFile(file, text, { flag: 'wx' })
            } catch (e) {
              if (e.code !== 'EEXIST' || (await readText(dir, name)) !== text) throw e
            }
            doc.set('notes', [...new Set([...arr(old.notes), name])])
            doc.set('shelf_clip', [...new Set([...arr(old.shelf_clip), name])])
          })
          clipped = true
        }
      }
      let archived = false
      const latest = this.get(match.id)
      if (snapshot && !latest.snapshotHashes.includes(snapshot.digest)) {
        const name = 'snapshot-' + snapshot.digest.slice(0, 12) + '.html'
        await this.change(latest, latest.revision, async (doc, old, dir) => {
          const file = path.join(dir, name)
          try {
            await f.writeFile(file, snapshot.html, { flag: 'wx', mode: 0o600 })
          } catch (e) {
            if (e.code !== 'EEXIST' || (await readText(dir, name, 24 * 1024 * 1024)) !== snapshot.html)
              throw e
          }
          doc.set('files', [...new Set([...arr(old.files ?? old.file), name])])
          doc.set('shelf_snapshots', [...new Set([...arr(old.shelf_snapshots), snapshot.digest])])
          doc.set('shelf_captured', snapshot.when)
        })
        archived = true
      }
      return { id: match.id, duplicate: true, attached, clipped, archived }
    }
    // A first-page heading may replace a URL or filename before this new
    // reference has ever had a citation key or a folder.
    const base = data.ref || (!placeholder(data.title, data.url) && refFor(data))
    const stage = path.join(this.root, '.adding-' + randomUUID())
    await f.mkdir(stage)
    try {
      data.papis_id = randomUUID().replaceAll('-', '')
      data.shelf_added = new Date().toISOString()
      data.shelf_added_by = clean(this.profile?.name, 70)
      data.shelf_added_by_id = this.profile?.id
      if (pdf) {
        await f.writeFile(path.join(stage, 'paper.pdf'), pdf, { flag: 'wx' })
        data.files = ['paper.pdf']
        data.shelf_pdf_hash = fingerprint
      }
      if (snapshot) {
        data.files = [...(data.files || []), 'snapshot.html']
        data.shelf_snapshots = [snapshot.digest]
        data.shelf_captured = snapshot.when
        await f.writeFile(path.join(stage, 'snapshot.html'), snapshot.html, { flag: 'wx', mode: 0o600 })
      }
      if (typeof clip === 'string' && clip.trim()) {
        data.shelf_clip = 'clip.md'
        data.notes = ['clip.md']
        await f.writeFile(
          path.join(stage, 'clip.md'),
          '# ' + data.title + '\n\n' + data.url + '\n\n' + clip.trim().slice(0, 100000) + '\n',
          { flag: 'wx' },
        )
      }
      const fixPreview = values.correction
      if (values.manualTitle) data.shelf_keep_title = true
      else if (
        fixPreview?.title === data.title &&
        typeof fixPreview.original === 'string' &&
        fixPreview.original.length <= 700 &&
        sameTitle(data.title, fixPreview.original)
      ) {
        data.shelf_repair = receipt(
          { title: fixPreview.original },
          { title: data.title },
          clean(fixPreview.source, 80),
        )
      } else {
        const fix = await localTitle(data, pdf ? path.join(stage, 'paper.pdf') : null, this.readPage)
        if (fix) {
          data.shelf_repair = receipt(data, { title: fix.title }, fix.source)
          data.title = fix.title
        }
      }
      data.ref = uniqueRef(base || refFor(data), this.items)
      const key = data.ref.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 78)
      const relative = key + '-' + randomUUID().slice(0, 8)
      const final = path.join(this.root, relative)
      for (const k of Object.keys(data)) if (!data[k] || data[k].length === 0) delete data[k]
      const yaml = YAML.stringify(data, yamlOptions)
      await f.writeFile(path.join(stage, 'info.yaml'), yaml, { flag: 'wx' })
      await f.rename(stage, final)
      const it = record(this.root, relative, yaml, Date.now())
      this.items.push(it)
      return { id: it.id, duplicate: false }
    } catch (e) {
      await f.rm(stage, { recursive: true, force: true })
      throw e
    }
  }
  async change(it, revision, edit) {
    const dir = await this.dir(it)
    const text = await readText(dir, 'info.yaml')
    if (hash(text) !== revision) throw Error(conflict)
    const { doc, data } = parse(text)
    await edit(doc, data, dir)
    const updated = doc.toString(yamlOptions)
    parse(updated)
    await atomic(path.join(dir, 'info.yaml'), updated, revision)
    await this.load()
  }
  async update(id, revision, values) {
    const it = this.get(id),
      data = normal(values)
    if (!data.ref) data.ref = it.ref
    if (data.ref !== it.ref && uniqueRef(data.ref, this.items) !== data.ref)
      throw Error('This citation key is already in use.')
    await this.change(it, revision, (doc, old) => {
      for (const [k, v] of Object.entries(data)) {
        if (JSON.stringify(v) === JSON.stringify(it[k])) continue
        if (typeof values[k] === 'string' && values[k].trim() === it[k]) continue
        if (k === 'title') doc.set('shelf_keep_title', true)
        if (it.repaired?.fields.includes(k)) doc.delete('shelf_repair')
        if (k === 'author' && old.author_list) doc.delete('author_list')
        if (!v.length) doc.delete(k)
        else doc.set(k, v)
      }
      if (!doc.has('ref')) doc.set('ref', data.ref)
    })
  }
  async repair(id, revision, fields, source, { metadata = false } = {}) {
    const item = this.get(id)
    const replaceKey =
      metadata &&
      urlKey(item.repaired?.original || item.title, item.ref) &&
      !webURL(fields.title || item.title)
    if (
      (!Object.keys(fields).length && !replaceKey) ||
      item.repaired?.fields.some((k) => Object.hasOwn(fields, k))
    )
      return false
    if (replaceKey) await this.load()
    await this.change(item, revision, (doc, data) => {
      const change = receipt(data, { ...fields }, source, metadata)
      // Derive the replacement here. Neither model output nor a document
      // can supply a citation key through the repair API.
      if (replaceKey) {
        change.before.ref = data.ref ?? null
        change.after.ref = uniqueRef(refFor({ ...item, ...fields }), this.items)
      }
      if (item.repaired) {
        for (const k of item.repaired.fields) {
          change.before[k] = data.shelf_repair.before[k]
          change.after[k] = data[k]
        }
        change.source = [item.repaired.source, source].filter(Boolean).join(' + ')
      }
      doc.set('shelf_repair', change)
      for (const [field, value] of Object.entries(change.after)) doc.set(field, value)
      if (!doc.has('ref')) doc.set('ref', item.ref)
    })
    return true
  }
  async undoRepair(id, revision) {
    const item = this.get(id)
    if (item.repaired?.fields.includes('ref')) await this.load()
    await this.change(item, revision, (doc, data) => {
      const repair = lastRepair(data)
      if (!repair) throw Error('The repaired fields have changed. Refresh before undoing.')
      if (repair.fields.includes('ref')) {
        const prior = data.shelf_repair.before
        const key = originalKey(prior)
        if (uniqueRef(key, this.items) !== key)
          throw Error('Another reference now uses the original citation key.')
      }
      for (const k of repair.fields) {
        const prior = data.shelf_repair.before[k]
        if (prior === null) doc.delete(k)
        else doc.set(k, prior)
      }
      if (repair.fields.includes('title')) doc.set('shelf_keep_title', true)
      doc.delete('shelf_repair')
    })
  }
  async attach(id, revision, pdf) {
    pdfCheck(pdf)
    const it = this.get(id),
      name = 'paper-' + randomUUID().slice(0, 8) + '.pdf'
    let made
    try {
      await this.change(it, revision, async (doc, data, dir) => {
        const file = path.join(dir, name)
        await f.writeFile(file, pdf, { flag: 'wx' })
        made = file
        doc.set('files', [...arr(data.files ?? data.file), name])
        if (!it.pdfs.length) {
          doc.set('shelf_pdf_hash', hash(pdf))
          if (!it.repaired && !it.manualTitle) {
            const fix = await localTitle(it, file, this.readPage)
            if (fix) {
              doc.set('shelf_repair', receipt(data, { title: fix.title }, fix.source))
              doc.set('title', fix.title)
              if (!doc.has('ref')) doc.set('ref', it.ref)
            }
          }
        }
      })
    } catch (e) {
      if (made && !(await readText(await this.dir(it), 'info.yaml')).includes(name)) await f.unlink(made)
      throw e
    }
  }
  ownName() {
    return 'shelf-' + this.profile.id + '.md'
  }
  async *readerAnnotations(it, dir, signal, digest = documentHashes(dir, signal)) {
    for (const { name, document } of it.readerNotes) {
      signal?.throwIfAborted()
      try {
        const sha256 = await digest(document)
        const data = JSON.parse(await readText(dir, name, 4 * 1024 * 1024))
        if (
          data.format !== 'paperpane/1' ||
          data.sha256 !== sha256 ||
          typeof data.owner !== 'string' ||
          !Array.isArray(data.notes) ||
          name !== document + '.paperpane-' + data.owner + '.json'
        )
          throw Error()
        const rows = data.notes
          .filter(
            (n) =>
              !n.deleted &&
              Number.isSafeInteger(n.to?.page) &&
              n.to.page >= 0 &&
              typeof n.text === 'string' &&
              typeof n.quote === 'string',
          )
          .sort((a, b) => a.to.page - b.to.page || a.to.y - b.to.y)
        yield { name, document, sha256, author: clean(data.author, 80), owner: data.owner, rows }
      } catch {
        signal?.throwIfAborted()
        yield { name, document, failed: true }
      }
    }
  }
  async notes(id, clipsOnly = false, { enrich = true, only } = {}) {
    const it = this.get(id),
      dir = await this.dir(it),
      own = this.ownName()
    const digest = documentHashes(dir)
    const names = [...new Set(clipsOnly ? it.clips : [...it.notes, own])].filter(
      (n) => !only || n === only,
    )
    const results = await Promise.all(
      names.map(async (name) => {
        const mine = name === own
        try {
          const text = await readText(dir, name)
          const header = mine ? text.match(/^# Notes by .*\n\n/) : null
          return { name, mine, text: header ? text.slice(header[0].length) : text, revision: hash(text) }
        } catch (e) {
          if (mine && e.code === 'ENOENT') return { name, mine, text: '', revision: null }
          return { name, mine: false, text: 'Could not read this note.', failed: true }
        }
      }),
    )
    if (!clipsOnly && enrich && it.zotero) {
      const exported = results.find((n) => n.name === 'Zotero annotations.md' && !n.failed)
      const general = results.find((n) => n.name === 'Zotero notes.md' && !n.failed)
      if (exported || general) {
        try {
          const archive = JSON.parse(await readText(dir, '.zotero.json', 4 * 1024 * 1024))
          if (exported) {
            const entries = await zoteroEntries(it, archive, exported.text, digest)
            if (entries) exported.entries = entries
          }
          if (general) {
            const linked = await linkedZoteroNote(it, archive, general.text, digest)
            if (linked) general.displayText = linked
          }
        } catch {
          // A missing or unreadable archive leaves the Markdown available.
        }
      }
    }
    if (!clipsOnly && it.readerNotes.length) {
      const subset = only ? { ...it, readerNotes: it.readerNotes.filter((n) => n.name === only) } : it
      for await (const source of this.readerAnnotations(subset, dir, undefined, digest)) {
        const { name, document, author, rows, failed } = source
        if (!failed) {
          if (!rows.length) continue
          const label = ['PaperPane', author, document].filter(Boolean).join(' · ')
          const snapshot = /\.html?$/i.test(document)
          const text = rows
            .map((n) =>
              [
                snapshot ? 'Snapshot' : 'p. ' + (n.to.page + 1),
                n.quote && '“' + n.quote + '”',
                n.text || (!snapshot && !n.quote && clean(n.to.label)),
              ]
                .filter(Boolean)
                .join('\n'),
            )
            .join('\n\n')
          const note = { name, label, mine: false, text }
          if (enrich) note.entries = readerEntries(source)
          results.push(note)
        } else {
          results.push({
            name,
            label: 'PaperPane · ' + document,
            mine: false,
            failed: true,
            text: 'The document has changed or its annotation file could not be read.',
          })
        }
      }
    }
    return results
  }
  async noteDestination(id, name, index, expected) {
    const changed = 'This note or its document has changed. Refresh the library and try again.'
    if (typeof name !== 'string' || !name || !Number.isSafeInteger(index) || index < 0)
      throw Error(changed)
    const it = this.get(id)
    if (it.revision !== hash(await readText(await this.dir(it), 'info.yaml'))) throw Error(changed)
    // Resolve by the entry in the freshly loaded, trusted list. Never open
    // the renderer-supplied document name or follow a path in a note.
    const [note] = await this.notes(id, false, { only: name })
    const target = note?.entries?.[index]?.target
    if (!target || (expected !== undefined && !isDeepStrictEqual(expected, target))) throw Error(changed)
    const { document, sha256, page, annotation } = target
    const file = it.pdfs.includes(document)
      ? await this.pdf(id, it.pdfs.indexOf(document))
      : await this.snapshot(id, it.snapshots.indexOf(document))
    return { file, sha256, page, ...(annotation && { annotation }) }
  }
  async notePageDestination(id, document, page) {
    const it = this.get(id),
      dir = await this.dir(it)
    if (
      !pageIndex(page) ||
      !it.pdfs.includes(document) ||
      it.revision !== hash(await readText(dir, 'info.yaml'))
    )
      throw Error('This page link does not match an attached PDF.')
    const file = await this.pdf(id, it.pdfs.indexOf(document))
    return { file, sha256: await documentHashes(dir)(document), page }
  }
  async saveNote(id, base, body) {
    if (typeof body !== 'string' || Buffer.byteLength(body) > 500000) throw Error('Note too large.')
    const it = this.get(id),
      dir = await this.dir(it),
      name = this.ownName()
    const text = '# Notes by ' + clean(this.profile.name, 80) + '\n\n' + body
    await atomic(path.join(dir, name), text, base)
    if (base === null || !it.notes.includes(name)) {
      try {
        await this.change(it, it.revision, (doc, d) =>
          doc.set('notes', [...new Set([...arr(d.notes), name])]),
        )
      } catch {
        // A second writer can have just added their own file. Relink only
        // our own note against the new revision, keeping all their other fields.
        try {
          const fresh = await readText(dir, 'info.yaml')
          await this.change(it, hash(fresh), (doc, d) =>
            doc.set('notes', [...new Set([...arr(d.notes), name])]),
          )
        } catch {
          return {
            revision: hash(text),
            warning:
              'Saved the Markdown file. Metadata changed, so the note could not be linked in Papis.',
          }
        }
      }
    }
    return { revision: hash(text) }
  }
}
function bib(items) {
  const used = [],
    tex = (s) =>
      s
        .replace(/\s+/g, ' ')
        .replace(
          /[\\{}#%&_$~^]/g,
          (ch) =>
            ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' })[ch] ||
            '\\' + ch,
        )
  return items
    .map((it) => {
      const key = uniqueRef((it.ref || '').replace(/[^\w:+./-]/g, '-') || refFor(it), used)
      used.push({ ref: key })
      const fields = ['title', 'author', 'year', 'journal', ...exportFields, 'doi', 'url', 'abstract']
        .filter((k) => it[k])
        .map(
          (k) =>
            '  ' +
            k +
            ' = {' +
            (k === 'url' || k === 'doi' ? it[k].replace(/[{}\\]/g, encodeURIComponent) : tex(it[k])) +
            '}',
        )
      const type = /^[a-z]+$/i.test(it.type) ? it.type : 'misc'
      return '@' + type + '{' + key + ',\n' + fields.join(',\n') + '\n}\n'
    })
    .join('\n')
}
module.exports = {
  Library,
  scan,
  hash,
  webURL,
  doi,
  tags,
  refFor,
  duplicate,
  bib,
  pdfCheck,
  clean,
  safe,
  readText,
  documentHashes,
  yamlOptions,
  receipt,
  parse,
}
