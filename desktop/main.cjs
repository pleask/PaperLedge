'use strict'
const { app, BrowserWindow, dialog, shell, ipcMain, Menu, safeStorage } = require('electron')
const fs = require('node:fs'),
  f = fs.promises,
  path = require('node:path'),
  os = require('node:os')
const { randomUUID } = require('node:crypto')
const { promisify } = require('node:util')
const exec = promisify(require('node:child_process').execFile)
const { pathToFileURL } = require('node:url')
const { markdownLocation, passageDestination, openLocation, pruneLocations } = require('./locations.cjs')
const { Library, webURL, doi, hash, bib, pdfCheck, clean } = require('./library.cjs')
const { prepareSnapshot, maxEnvelope } = require('./archive.cjs')
const { parseCapture, parseClipFile, download, lookup, fetchPDF, publicURL } = require('./import.cjs')
const { textOf } = require('./research.cjs')
const { prominentHeading, placeholder } = require('./titles.cjs')
const { repairReview, repairIntent, repairReferences, prepareCandidates } = require('./repair.cjs')
const { command } = require('./command.cjs')
const linux = process.platform === 'linux' ? require('./linux.cjs') : null
const selfTest = process.argv.includes('--shelf-self-test')
const testing = selfTest || (!app.isPackaged && process.argv.includes('--hidden-shelf-test'))
// Linux delivers both files and protocol links on the command line. Keep one
// writer per settings directory, but allow tests to use isolated profiles.
const primary = !linux || testing || app.requestSingleInstanceLock()
if (!primary) app.quit()
if (testing) {
  app.setPath('userData', fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'elvet-test-')))
  app.dock?.hide()
}
const home = app.getPath('userData')
const { readingLibrary, documentMap, discovery } = require('./reading.cjs')
const { citedBy } = require('./cited-by.cjs')
const reading = readingLibrary(home)
const arrivals = new Map()
const providers = require('./providers.cjs').createProviders({ home, storage: safeStorage })
const { codexJson } = require('./rank.cjs')
const helper = (name) =>
  app.isPackaged
    ? path.join(process.resourcesPath, linux ? 'Helpers' : '../Helpers', name)
    : path.join(__dirname, '../work', name === 'codex' ? 'codex-runtime/' : '', name)
const firstPage = (file, signal) => textOf(helper('ShelfText'), file, 1, signal)
const page = path.join(__dirname, '../dist/index.html')
const prefsPath = path.join(home, 'settings.json')
let prefs = {
  locations: [],
  active: '',
  readerLinks: true,
  reader: 'auto',
  profile: { name: os.userInfo().username, id: randomUUID().slice(0, 12) },
}
try {
  prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsPath, 'utf8')) }
} catch {}
fs.mkdirSync(home, { recursive: true, mode: 0o700 })
function save() {
  fs.writeFileSync(prefsPath + '.tmp', JSON.stringify(prefs), { mode: 0o600 })
  fs.renameSync(prefsPath + '.tmp', prefsPath)
}
const pending = [],
  localFiles = new Map()
// Only the main process can issue a link preview. The renderer never supplies
// a URL to the operating system when opening an unsaved search result.
const repairQueue = repairReview()
const previews = new Map()
function stageCandidate(candidate) {
  const item = stageCapture(candidate, true)
  let url
  try {
    url = publicURL(item.url).href
  } catch {
    return item
  }
  const previewTicket = randomUUID()
  // Only public results can be reused as reading material on a follow-up.
  // Never accept a URL, free-form source text or library ID from chat history.
  const source =
    item.origin && item.origin !== 'Library'
      ? {
          ...item,
          clip: item.clip?.slice(0, 40000),
          publicText: item.pdf ? item.passage : undefined,
          passage: undefined,
        }
      : undefined
  previews.set(previewTicket, { url, source, libraryId: library ? hash(library.root) : '' })
  if (previews.size > 160) previews.delete(previews.keys().next().value)
  return { ...item, previewTicket }
}
// Keep large HTML out of the renderer, review form and assistant history.
// Only a short, single-use ticket travels with a proposed reference.
const captures = new Map()
function stageCapture(item, publicPage = false) {
  if (!item?.snapshot?.html) return item
  const { snapshot, ...rest } = item
  const size = Buffer.byteLength(snapshot.html)
  const ticket = randomUUID()
  captures.set(ticket, { snapshot, size, publicPage, url: item.url })
  let used = 0,
    retained = 0
  for (const [key, entry] of [...captures].reverse()) {
    used += entry.size
    if (used > 80 * 1024 * 1024 || ++retained > 60) captures.delete(key)
  }
  return { ...rest, snapshot: { ticket, size, missed: snapshot.missed || 0 } }
}
let win,
  library,
  watch,
  timer,
  job,
  ready = false,
  quitting = false
const send = (event, data) => {
  if (win && !win.isDestroyed() && ready) win.webContents.send(event, data)
}
const fullText = require('./full-text.cjs').fullTextService({
  home,
  helper: helper('ShelfText'),
  report: (value) => send('fullTextProgress', value),
})
const paperpane = () =>
  testing && !app.isPackaged && process.env.PAPERLEDGE_TEST_PANE !== undefined
    ? process.env.PAPERLEDGE_TEST_PANE || undefined
    : linux
      ? linux.paperpane()
      : ['/Applications/PaperPane.app', path.join(os.homedir(), 'Applications/PaperPane.app')].find(
          (p) => fs.existsSync(p),
        )
const reader = () => (prefs.reader === 'auto' ? paperpane() || 'system' : prefs.reader)
const user = path.join(home, 'ChatGPT')
require('./rank.cjs').useBundledRuntime(helper('codex'), user)
const agent = require('./terra-session.cjs').createReader()
function stop() {
  job?.abort()
  job = null
  agent.close()
}
const account = require('./account.cjs').createAccount({
  open: (url) => shell.openExternal(url),
  publish: (state) => send('account', state),
  stop,
  hasProfile: () => fs.existsSync(user),
  prepareProfile: () => fs.mkdirSync(user, { recursive: true, mode: 0o700 }),
})
const clouds = linux ? os.homedir() : path.join(os.homedir(), 'Library/CloudStorage')
const driveRoot = () => {
  if (linux) return null
  try {
    const name = fs.readdirSync(clouds).find((n) => n.startsWith('GoogleDrive'))
    if (name) return path.join(clouds, name)
  } catch {}
  return null
}
function state() {
  if (library && prefs.readerLinks) void reading.publish(library).catch(() => {})
  return {
    ...prefs,
    model: providers.get(),
    providers: providers.list(),
    libraryId: library ? hash(library.root) : '',
    locations: prefs.locations.map((p) => ({
      root: p,
      name: path.basename(p),
      drive: !linux && (p.startsWith(clouds + '/') || p.includes('/Mobile Documents/')),
    })),
    items: library?.items || [],
    collectionFolders: library?.collectionFolders || [],
    warnings: library?.warnings || [],
    activeReader: reader(),
    hasPaperPane: !!paperpane(),
    drive: !!driveRoot(),
    account: account.state,
  }
}
function clearWatcher() {
  clearTimeout(timer)
  watch?.close()
  watch = null
}
function subscribe(lib) {
  clearWatcher()
  const changed = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (library === lib) send('dirty', true)
    }, 550)
  }
  try {
    watch = fs.watch(lib.root, { recursive: true, persistent: false }, changed)
    watch.on('error', changed)
  } catch {}
}
async function select(root) {
  if (!prefs.locations.includes(root)) throw Error('Choose the library folder again.')
  const lib = new Library(root, prefs.profile, firstPage)
  await lib.load()
  stop()
  fullText.stop()
  library = lib
  prefs.active = root
  save()
  subscribe(lib)
  return state()
}
async function folder(provider) {
  const start =
    provider === 'drive'
      ? driveRoot() || clouds
      : provider === 'cloud'
        ? clouds
        : app.getPath('documents')
  const pick = await dialog.showOpenDialog(win, {
    title: 'Choose an existing library or make a new folder',
    buttonLabel: 'Use this folder',
    defaultPath: fs.existsSync(start) ? start : os.homedir(),
    properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
  })
  if (pick.canceled) return state()
  const root = await f.realpath(pick.filePaths[0])
  if (
    (linux && linux.systemFolders.has(root)) ||
    [
      os.homedir(),
      clouds,
      driveRoot(),
      app.getPath('documents'),
      app.getPath('desktop'),
      '/',
      '/Users',
      '/Applications',
      '/System',
    ].includes(root)
  )
    throw Error('Choose a dedicated library folder inside this location.')
  return connect(root)
}
async function connect(root) {
  const old = prefs.locations
  prefs.locations = [...new Set([...old, root])]
  try {
    return await select(root)
  } catch (e) {
    prefs.locations = old
    throw e
  }
}
async function getPDF(file) {
  if (!file || !file.toLowerCase().endsWith('.pdf')) throw Error('Please choose a PDF.')
  const stat = await f.lstat(file)
  if (!stat.isFile() || stat.size > 200 * 1024 * 1024) throw Error('Choose a PDF file up to 200 MB.')
  const data = await f.readFile(file)
  pdfCheck(data)
  return data
}
async function prepareFile(file) {
  const data = await getPDF(file)
  const token = randomUUID(),
    name = path.basename(file)
  const doc = await textOf(helper('ShelfText'), file, 2).catch(() => ({}))
  const first = doc.pages?.[0] || ''
  const match = first.match(/arxiv:\s*((?:[a-z.-]+\/)?\d{4,7}(?:\.\d{4,5})?)(?:v\d+)?/i)?.[1]
  const d =
    first.match(/(?:doi(?:\.org\/|:)\s*)(10\.\d{4,9}\/[^\s?#]+)/i)?.[1]?.replace(/[.,;]+$/, '') || ''
  const embedded = clean(doc.title)
  const heading = (!embedded || placeholder(embedded)) && prominentHeading(doc)
  const fingerprint = hash(data)
  localFiles.set(token, { file, hash: fingerprint })
  if (localFiles.size > 100) localFiles.delete(localFiles.keys().next().value)
  return {
    token,
    name,
    fingerprint,
    title: heading || embedded || clean(name.replace(/\.pdf$/i, '').replaceAll('_', ' ')) || name,
    author: clean(doc.author),
    doi: doi(d),
    url: match ? 'https://arxiv.org/abs/' + match : '',
    type: 'article',
  }
}
async function picker() {
  const pick = await dialog.showOpenDialog(win, {
    title: 'Choose a PDF to copy into the library',
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
    properties: ['openFile'],
  })
  return pick.canceled ? null : pick.filePaths[0]
}
async function chooseReader() {
  const pick = await dialog.showOpenDialog(win, {
    title: linux ? 'Choose a PDF reader executable' : 'Choose a PDF reader',
    defaultPath: linux ? '/usr/bin' : '/Applications',
    properties: ['openFile'],
    ...(!linux && { filters: [{ name: 'Application', extensions: ['app'] }] }),
  })
  if (pick.canceled) return
  const file = pick.filePaths[0]
  if (
    linux
      ? !linux.isReader(file)
      : !file?.endsWith('.app') || file === path.resolve(process.execPath, '../../..')
  )
    throw Error('Choose a PDF reader application.')
  return file
}
async function openPDF(lib, id, index, snapshot = false, once) {
  let choice = snapshot ? paperpane() : reader()
  if (once !== undefined) {
    if (!linux && once === 'preview') choice = '/System/Applications/Preview.app'
    else if (once === 'system') choice = 'system'
    else if (once === 'paperpane') {
      choice = paperpane()
      if (!choice) throw Error('PaperPane is not installed.')
    } else if (once === 'choose') {
      choice = await chooseReader()
      if (!choice) return
    } else throw Error('Choose a PDF reader.')
  }
  const file = snapshot ? await lib.snapshot(id, index) : await lib.pdf(id, index)
  if (snapshot && !choice && !testing)
    throw Error('Install PaperPane to read saved pages offline. Source opens the live website.')
  if (testing) {
    send('opened', { file, choice })
    return
  }
  if (choice === 'system') {
    const message = await shell.openPath(file)
    if (message) throw Error(message)
  } else if (linux) {
    await linux.openReader(choice, file)
  } else {
    if (!choice.endsWith('.app') || !fs.existsSync(choice))
      throw Error('Your reader is missing. Choose another in Settings.')
    await exec('/usr/bin/open', ['-a', choice, file])
  }
}
function focusWindow() {
  if (!win || testing) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
function inbound(value) {
  if (pending.length >= 20) return
  pending.push(value)
  if (app.isReady() && !win) createWindow()
  if (ready) send('incoming', true)
  focusWindow()
}
function receiveURL(url) {
  try {
    inbound(parseCapture(url))
  } catch {
    inbound({ error: 'That clip could not be read.' })
  }
}
app.on('open-url', (event, url) => {
  event.preventDefault()
  receiveURL(url)
})
async function receive(file, fromOS = false) {
  const transfer = fromOS && reading.incoming(file)
  if (transfer?.mode === 'reading') {
    const ticket = randomUUID()
    arrivals.set(ticket, transfer)
    if (arrivals.size > 20) arrivals.delete(arrivals.keys().next().value)
    return { readerTicket: ticket }
  }
  if (/\.shelfclip$/i.test(file)) {
    const st = await f.lstat(file)
    if (!st.isFile() || st.size > maxEnvelope) throw Error('Invalid clip file.')
    const h = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      return stageCapture(parseClipFile((await h.readFile('utf8')).trim()))
    } finally {
      await h.close()
    }
  }
  const draft = await prepareFile(file)
  if (transfer?.mode === 'save') {
    if (draft.fingerprint !== transfer.sha256)
      throw Error('This PDF changed since it was opened in PaperPane.')
    localFiles.get(draft.token).pane = transfer
    draft.fromPaperPane = true
    draft.title = transfer.title || draft.title
    draft.doi ||= transfer.doi
    draft.url ||= transfer.url
    draft.discovered = transfer.source
  }
  return draft
}
function receiveFile(file) {
  return receive(file, true)
    .then(inbound)
    .catch((e) => inbound({ error: e.message }))
}
app.on('open-file', (e, file) => {
  e.preventDefault()
  void receiveFile(file)
})
async function openArguments(argv, cwd) {
  for (const { file, url } of linux.launchTargets(argv.slice(1), cwd)) {
    if (url) receiveURL(url)
    else await receiveFile(file)
  }
}
if (linux) {
  app.on('second-instance', (_e, argv, cwd) => {
    focusWindow()
    void openArguments(argv, cwd)
  })
}
function handler(name, fn) {
  ipcMain.handle(name, async (e, ...args) => {
    if (
      e.sender !== win?.webContents ||
      e.senderFrame !== win.webContents.mainFrame ||
      e.senderFrame.url !== pathToFileURL(page).href
    )
      throw Error('Unknown document.')
    try {
      return { value: await fn(...args) }
    } catch (err) {
      return { error: err.message || 'Could not complete this operation.' }
    }
  })
}
let queue = Promise.resolve()
function serial(fn) {
  const next = queue.then(fn)
  queue = next.catch(() => {})
  return next
}
function action(name, fn) {
  handler(name, (key, ...args) =>
    serial(async () => {
      if (!library || key !== hash(library.root))
        throw Error('The library changed. Open the item again.')
      return fn(library, ...args)
    }),
  )
}
handler('start', async () => {
  if (!ready) {
    ready = true
    if (prefs.active && !library)
      try {
        await select(prefs.active)
      } catch {
        prefs.active = ''
      }
    if (!fs.existsSync(prefsPath)) save()
    void account.check()
  }
  return state()
})
handler('pop', () => pending.shift() || null)
handler('fromReader', (ticket) =>
  serial(async () => {
    const transfer = arrivals.get(ticket)
    arrivals.delete(ticket)
    const root = prefs.locations.find((location) => hash(location) === transfer?.library)
    if (!root || !prefs.readerLinks) throw Error('This PaperLedge library is no longer connected.')
    const lib = library?.root === root ? library : new Library(root, prefs.profile, firstPage)
    await lib.load()
    const doc = documentMap(lib).get(transfer.id)
    if (!doc) throw Error('This document is no longer in the library.')
    const { item, document } = doc
    await passageDestination(lib, item.id, { document, page: 0, sha256: transfer.sha256 })
    if (transfer.source) await reading.remember(lib, item.id, { source: transfer.source })
    if (library !== lib) {
      stop()
      fullText.stop()
      library = lib
      prefs.active = root
      save()
      subscribe(lib)
    }
    return { state: state(), id: item.id }
  }),
)
handler('folder', (which) => serial(() => folder(which)))
const importer = require('./zotero-session.cjs').importer({
  home: testing ? home : os.homedir(),
  pick: (options) => dialog.showOpenDialog(win, options),
  report: (value) => send('zoteroProgress', value),
  locations: () =>
    [...prefs.locations].sort((a, b) => Number(b === prefs.active) - Number(a === prefs.active)),
  helper: helper('ShelfText'),
})
handler('zotero', (op, options) =>
  serial(async () => {
    const reply = await importer.request(op, options)
    if (op !== 'copy') return reply
    importer.close()
    try {
      return { ...reply, state: await connect(reply.path) }
    } catch (e) {
      return {
        ...reply,
        warning: 'Saved to ' + reply.path + '. Reopen the folder in PaperLedge. ' + e.message,
      }
    }
  }),
)
handler('stopZotero', () => importer.stop())
let checker
action('checkLibrary', async (lib) => {
  const ctrl = new AbortController()
  checker = ctrl
  try {
    return await require('./check.cjs').checkLibrary(lib.root, {
      signal: ctrl.signal,
      report: (value) => send('checkProgress', value),
    })
  } finally {
    checker = null
  }
})
handler('stopCheck', () => checker?.abort())
handler('fullText', async (key, op, options = {}) => {
  const lib = library
  if (!lib || key !== hash(lib.root)) throw Error('The library changed. Search again.')
  if (op === 'cancel') return fullText.stop('search', lib.root)
  if (op === 'status') return fullText.status(lib)
  if (op === 'clear') return fullText.clear(lib)
  if (op !== 'search') throw Error('Unknown full-text search request.')
  const { query, offset, ocr, language } = options
  const result = await fullText.search(lib, { query, offset, ocr, language })
  if (lib !== library) throw Error('The library changed. Search again.')
  return result
})
let citationSearch
handler('citedBy', async (key, id, ticket, cancel, review) => {
  const lib = library
  if (!lib || key !== hash(lib.root)) throw Error('The library changed. Search again.')
  if (cancel) {
    if (citationSearch?.ticket === ticket) citationSearch.controller.abort()
    return
  }
  citationSearch?.controller.abort()
  const job = { ticket, controller: new AbortController() }
  citationSearch = job
  try {
    const model = providers.get()
    if (review && model !== review.model) throw Error('The selected model changed. Try again.')
    const reader = review ? assistant(model).agent : undefined
    if (review && !reader) throw Error('Sign in or select a reader to check citation styles.')
    const result = await citedBy(lib, id, fullText, job.controller.signal, reader)
    if (lib !== library) throw Error('The library changed. Search again.')
    return result
  } finally {
    if (citationSearch === job) citationSearch = undefined
  }
})
handler('select', (root) => serial(() => select(root)))
handler('forget', (root) =>
  serial(async () => {
    if (!prefs.locations.includes(root)) throw Error('This folder is no longer connected.')
    await fullText.clear({ root })
    prefs.locations = prefs.locations.filter((x) => x !== root)
    if (root === prefs.active) {
      clearWatcher()
      stop()
      library = null
      prefs.active = ''
    }
    save()
    await reading.disconnect(root)
    if (!library && prefs.locations.length)
      try {
        return await select(prefs.locations[0])
      } catch {}
    return state()
  }),
)
handler('profile', (value) => {
  const name = clean(value, 70)
  if (!name) throw Error('Enter a display name.')
  prefs.profile.name = name
  save()
  return state()
})
handler('reader', async (value) => {
  if (value === 'choose') {
    const file = await chooseReader()
    if (!file) return state()
    prefs.reader = file
  } else if (['auto', 'system'].includes(value)) prefs.reader = value
  save()
  return state()
})
handler('readerLinks', (enabled) =>
  serial(async () => {
    prefs.readerLinks = enabled === true
    save()
    if (!prefs.readerLinks) {
      for (const root of prefs.locations) await reading.disconnect(root)
    } else await reading.publish(library)
    return state()
  }),
)
handler('file', async () => {
  const file = await picker()
  return file ? prepareFile(file) : null
})
handler('drop', (file) => receive(file))
handler('lookup', async (value) => stageCapture(await lookup(value), true))
handler('extension', (browser) => {
  const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../dist')
  shell.showItemInFolder(
    browser === 'chrome' ? path.join(root, 'Chrome') : path.join(root, 'Safari', 'manifest.json'),
  )
})
handler('model', (id) => providers.set(id))
handler('providers', (action) => providers.settings(action))
handler('account', (action) => {
  if (['login', 'logout', 'check', 'cancel'].includes(action)) return account[action]()
})
handler('openCandidate', async (ticket) => {
  const url = previews.get(ticket)?.url
  if (!url) throw Error('This preview expired. Search again to open the link.')
  if (testing) return send('opened', { url })
  await shell.openExternal(url)
})
handler('cancel', () => {
  job?.abort()
})
action('refresh', async (lib) => {
  await lib.load()
  return state()
})
action('notes', (lib, id) => lib.notes(id))
action('noteLink', async (lib, id, link) => {
  lib.get(id)
  if (typeof link === 'string' && /^https?:\/\//i.test(link)) {
    const url = webURL(link)
    if (!url) throw Error('This web link could not be opened.')
    if (testing) return send('opened', { url })
    await shell.openExternal(url)
    return
  }
  const choice = paperpane()
  if (!choice) throw Error('Install PaperPane 0.7.3 or later to open a note at its source.')
  const destination =
    typeof link === 'string'
      ? await markdownLocation(lib, id, link)
      : link?.target && (await lib.noteDestination(id, link.name, link.index, link.target))
  if (!destination) throw Error('This note has no saved position.')
  await revealLocation(choice, destination)
})
action('openPassage', async (lib, id, target) => {
  const choice = paperpane()
  if (!choice) throw Error('Install PaperPane to open this passage at its source.')
  await revealLocation(choice, await passageDestination(lib, id, target))
})
async function revealLocation(choice, destination) {
  await openLocation(home, destination, launchReader(choice))
}
function launchReader(choice = paperpane()) {
  if (!choice) throw Error('Install PaperPane to use this action.')
  return async (file) => {
    if (testing) return send('opened', { file, choice })
    if (linux) return linux.openReader(choice, file)
    await exec('/usr/bin/open', ['-a', choice, file])
  }
}
action('readingHistory', (lib, since) => (prefs.readerLinks ? reading.history(lib, since) : null))
action('origin', (lib, id) => reading.origin(lib, id))
action('readingReason', async (lib, id, reason) => {
  await reading.remember(lib, id, undefined, clean(reason, 1000))
  return reading.origin(lib, id)
})
action('resumeReading', (lib, id, document, uid) => {
  if (!prefs.readerLinks) throw Error('Enable PaperPane library links in Settings.')
  return reading.resume(lib, id, document, uid, launchReader())
})
action('saveNote', async (lib, ...args) => ({ ...(await lib.saveNote(...args)), state: state() }))
action('add', async (lib, values, token, pdf, clip, destination, ticket, reason) => {
  if (destination && lib.root !== destination) {
    if (!prefs.locations.includes(destination)) throw Error('Choose a connected folder.')
    lib = new Library(destination, prefs.profile, firstPage)
  }
  let bytes
  if (token) {
    const tmp = localFiles.get(token)
    if (!tmp) throw Error('Please choose the PDF again.')
    bytes = await getPDF(tmp.file)
    if (hash(bytes) !== tmp.hash) throw Error('The PDF changed. Choose it again.')
  } else if (pdf) bytes = await fetchPDF(pdf)
  const capture = ticket && captures.get(ticket)
  if (ticket && !capture)
    throw Error('This snapshot expired. Clip the page again or save just the reference.')
  const snapshot = capture
    ? await prepareSnapshot(
        capture.snapshot,
        { title: values.title, url: capture.url },
        capture.publicPage ? download : undefined,
      )
    : undefined
  const result = await lib.add(values, bytes, clip, snapshot)
  const pane = token && localFiles.get(token)?.pane
  const reminder = clean(reason)
  if (!result.duplicate || pane?.source || reminder) {
    try {
      const old = result.duplicate && reminder && (await reading.origin(lib, result.id)).reason
      const combined = old && old !== reminder ? old + ' · ' + reminder : reminder
      await reading.remember(
        lib,
        result.id,
        discovery(values, pane, !!token),
        combined.length <= 1000 ? combined || undefined : undefined,
      )
      if (combined.length > 1000)
        result.readingWarning = 'This paper already has a long reminder. Open Reading to update it.'
    } catch {
      result.readingWarning = 'Reference saved. Couldn’t save the discovery details on this computer.'
    }
  }
  if (capture) {
    captures.delete(ticket)
    result.missingImages = (snapshot?.missed || 0) + (capture.snapshot.missed || 0)
  }
  if (library !== lib) {
    stop()
    fullText.stop()
    library = lib
    prefs.active = lib.root
    save()
    subscribe(lib)
  }
  if (token) localFiles.delete(token)
  return { ...result, state: state() }
})
action('undoRepair', async (lib, id, revision) => {
  await lib.undoRepair(id, revision)
  return state()
})
action('edit', async (lib, ...args) => {
  await lib.update(...args)
  return state()
})
action('attach', async (lib, id, revision) => {
  const file = await picker()
  if (file) await lib.attach(id, revision, await getPDF(file))
  return state()
})
action('open', (lib, id, index, once) => openPDF(lib, id, index, false, once))
action('snapshot', (lib, id, index) => openPDF(lib, id, index, true))
action('url', async (lib, id) => {
  const item = lib.get(id)
  const link = webURL(item.url || (item.doi ? 'https://doi.org/' + item.doi : ''))
  if (!link) throw Error('No valid address for this item.')
  if (!testing) await shell.openExternal(link)
})
action('reveal', async (lib, id) => shell.showItemInFolder(id ? await lib.dir(lib.get(id)) : lib.root))
action('bib', async (lib, ids, write) => {
  const text = bib(ids.map((id) => lib.get(id)))
  if (!write) return text
  const pick = await dialog.showSaveDialog(win, {
    title: 'Export references',
    defaultPath: 'references.bib',
    filters: [{ name: 'BibTeX', extensions: ['bib'] }],
  })
  if (pick.canceled) return false
  if (!pick.filePath.endsWith('.bib')) throw Error('Use a .bib file name.')
  const temp = path.join(path.dirname(pick.filePath), '.bib-' + randomUUID())
  try {
    await f.writeFile(temp, text, { flag: 'wx' })
    await f.rename(temp, pick.filePath)
  } finally {
    await f.rm(temp, { force: true })
  }
  return true
})
// The same request function handles planning, activity queries, answers,
// publication lookup and repairs. Never put the private profile or its keys
// in the task, a library record, IPC state, or an error.
function assistant(model) {
  if (!providers.external(model)) {
    return {
      agent:
        account.state.status === 'signedIn'
          ? { request: (options) => agent.request({ ...options, model }) }
          : null,
      webRequest: (options) => codexJson({ ...options, model }),
    }
  }
  const { kind, online, search } = providers.info(model)
  const label = {
    anthropic: 'Claude',
    gemini: 'Gemini',
    openai: 'OpenAI',
    ollama: 'Ollama',
    compatible: 'an OpenAI-compatible model',
  }[kind]
  try {
    const request = providers.bound(model)
    return {
      agent: { request, online, label, webSearch: online && search !== 'none' },
      webRequest: request,
    }
  } catch (error) {
    // A session key can be locked after a restart. Local actions and
    // deliberate catalogue lookups can proceed without a model, but every
    // attempted model call must report the original error.
    const unavailable = () => {
      throw error
    }
    return {
      agent: { request: unavailable, online: false, label, webSearch: false },
      webRequest: unavailable,
    }
  }
}
handler('command', async (key, request, expectedModel) => {
  if (key !== (library ? hash(library.root) : '')) throw Error('The library changed.')
  if (job) throw Error('Finish the current request first.')
  const current = new AbortController()
  job = current
  const here = library
  try {
    // Keep planning, lookups and the final answer on one model, even if
    // the next command uses a different one.
    const model = providers.get()
    if (expectedModel !== undefined && model !== expectedModel)
      throw Error('The model changed. Check the AI model menu and try again.')
    const task = {
      lib: here,
      request,
      ...assistant(model),
      fullText,
      priorSources: (Array.isArray(request.sources) ? request.sources : [])
        .slice(0, 4)
        .map((ticket) => previews.get(ticket))
        .filter((entry) => entry?.libraryId === key && entry?.source)
        .map((entry) => entry.source),
      signal: current.signal,
      report: (text) => {
        if (!current.signal.aborted && library === here) send('progress', text)
      },
      extract: (file, signal) => textOf(helper('ShelfText'), file, 160, signal),
    }
    if (request.mode === 'confirmFix') {
      return await serial(async () => {
        if (!here || here !== library) throw Error('The library changed.')
        current.signal.throwIfAborted()
        const result = await repairQueue.confirm(
          here,
          model,
          request.ticket,
          request.ids,
          current.signal,
        )
        return { ...result, state: state() }
      })
    }
    const stageRepairs = async (batchIds) =>
      serial(async () => {
        if (!here || library !== here) throw Error('The library changed.')
        current.signal.throwIfAborted()
        const result = await repairReferences({
          ...task,
          batchIds,
          review: (item, fields) => repairQueue.stage(here, model, item, fields),
          reviewBatch: (changes, skipped) => repairQueue.stageBatch(here, model, changes, skipped),
        })
        if (result.kind === 'repairPreview') return result
        return { ...result, state: state() }
      })
    if (
      here &&
      (request.fixMetadata === true || !task.agent || /^\//.test(request.text.trim())) &&
      repairIntent(request.text, request.mode)
    ) {
      return await stageRepairs()
    }
    const reply = await command(task)
    if (reply.kind === 'reviewTitles') return await stageRepairs(reply.ids)
    if (reply.kind === 'add') await prepareCandidates(reply.candidates, task)
    current.signal.throwIfAborted()
    if (library !== here) throw Error('The library changed.')
    if (reply.kind === 'add') reply.candidates = reply.candidates.map(stageCandidate)
    if (reply.kind === 'answer' && reply.sources) reply.sources = reply.sources.map(stageCandidate)
    return reply
  } catch (e) {
    if (current.signal.aborted) throw Error('Stopped.')
    throw e
  } finally {
    if (job === current) job = null
  }
})
function createWindow() {
  ready = false
  win = new BrowserWindow({
    width: 1310,
    height: 825,
    minWidth: 960,
    minHeight: 630,
    show: false,
    title: 'PaperLedge',
    ...(linux
      ? { icon: path.join(__dirname, '../dist/paperledge.png') }
      : { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 19, y: 20 } }),
    backgroundColor: require('electron').nativeTheme.shouldUseDarkColors ? '#29232f' : '#faf9fb',
    webPreferences: {
      // Hidden integration windows need the same rendering cadence as a visible reader.
      backgroundThrottling: !testing,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: 'Discard your unsaved note?',
      detail: 'Go back to save the Markdown file before closing.',
      buttons: ['Go back', 'Discard'],
      defaultId: 0,
      cancelId: 0,
    })
    if (choice === 1) event.preventDefault()
    else quitting = false
  })
  win.on('close', (event) => {
    if (!importer.busy) return
    event.preventDefault()
    importer.stop()
    void queue.finally(() => {
      if (quitting) app.quit()
      else win?.close()
    })
  })
  win.on('closed', () => {
    importer.close()
    checker?.abort()
    fullText.stop()
    clearWatcher()
    stop()
    win = null
    ready = false
    library = null
  })
  win.on('focus', () => send('dirty', true))
  win.once('ready-to-show', () => {
    if (!testing) win?.show()
  })
  win.loadFile(page)
}
app.on('before-quit', () => {
  quitting = true
})
app.on('will-quit', () => {
  stop()
  fullText.stop()
  account.close()
})
app.on('window-all-closed', () => {
  if (linux || testing) app.quit()
})
app.on('activate', () => {
  if (!win && !quitting) createWindow()
})
async function runTest() {
  const assert = require('node:assert/strict')
  const root = path.join(home, 'fixture')
  await f.mkdir(root, { recursive: true })
  prefs.locations = [root]
  prefs.active = root
  const lib = new Library(root, prefs.profile, firstPage)
  await lib.add({ title: 'Shared library self-test', year: '2021', tags: ['Test'] })
  createWindow()
  const timer = setTimeout(() => {
    console.error('Application self-test timed out.')
    app.exit(1)
  }, 20000)
  win.webContents.once('did-finish-load', async () => {
    try {
      const check = async (condition) => {
        for (let i = 0; i < 140; i++) {
          if (await win.webContents.executeJavaScript(condition)) return
          await new Promise((r) => setTimeout(r, 50))
        }
        throw Error('Condition failed: ' + condition)
      }
      await check("document.querySelector('.row strong')?.textContent==='Shared library self-test'")
      await check("!!document.querySelector('.composer textarea')")
      await check("!!document.querySelector('.record .fix-metadata')")
      const { nativeTheme } = require('electron')
      for (const mode of ['light', 'dark', 'system']) {
        nativeTheme.themeSource = mode
        const expected = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
        await check("getComputedStyle(document.documentElement).colorScheme === '" + expected + "'")
      }
      console.log('Verified the Elvet interface in light, dark and system appearance.')
      await win.webContents.executeJavaScript(`{
        const el = document.querySelector('.library-search input')
        el.focus()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'nonexistent')
        el.dispatchEvent(new Event('input',{bubbles:true}))
      }`)
      await check("!!document.querySelector('.empty') && !document.querySelector('.row')")
      await win.webContents.executeJavaScript("document.querySelector('.library-search button').click()")
      await check("document.querySelector('.row strong')?.textContent==='Shared library self-test'")
      await win.webContents.executeJavaScript(`{
        const el = document.querySelector('.composer textarea')
        el.focus()
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'Find shared libarry')
        el.dispatchEvent(new Event('input',{bubbles:true}))
      }`)
      await check("!document.querySelector('.turn, .active-filter')")
      await check("!document.querySelector('.composer .send').disabled")
      await win.webContents.executeJavaScript("document.querySelector('.composer .send').click()")
      await check(
        "document.querySelector('.record-link')?.textContent.includes('Shared library self-test')",
      )
      await win.webContents.executeJavaScript(
        'document.querySelector(\'[aria-label="Clear search"]\').click()',
      )
      const address =
        'elvet-paperledge://capture#' +
        Buffer.from(
          JSON.stringify({ title: 'From the clipper', url: 'https://example.org', clip: 'Web text' }),
        ).toString('base64url')
      app.emit('open-url', { preventDefault() {} }, address)
      await check("document.querySelector('dialog input[name=title]')?.value==='From the clipper'")
      await win.webContents.executeJavaScript("document.querySelector('footer button.primary').click()")
      await check("document.querySelectorAll('.row').length===2")
      await lib.load()
      assert.equal(lib.items.length, 2)
      assert.equal(
        (await lib.notes(lib.items.find((i) => i.title === 'From the clipper').id))
          .find((n) => n.name === 'clip.md')
          .text.includes('Web text'),
        true,
      )
      assert.equal((await account.check()).status, 'signedOut')
      // Exercise the packaged worker and Electron's SQLite binding with a
      // disposable profile. Never inspect the real Zotero library in this test.
      const source = path.join(home, 'Zotero')
      await f.mkdir(source)
      const db = new (require('node:sqlite').DatabaseSync)(path.join(source, 'zotero.sqlite'))
      db.exec(
        "CREATE TABLE libraries(libraryID INTEGER,type TEXT); INSERT INTO libraries VALUES(1,'user'); CREATE TABLE items(itemID INTEGER,itemTypeID INTEGER,key TEXT,libraryID INTEGER);CREATE TABLE itemTypes(itemTypeID INTEGER,typeName TEXT);INSERT INTO itemTypes VALUES(1,'book'); INSERT INTO items VALUES(1,1,'BOOK1234',1)",
      )
      db.close()
      const listed = await importer.request('default')
      assert.equal(listed.libraries[0].name, 'My Library')
      const preview = await importer.request('preview', { libraryID: 1 })
      assert.equal(preview.totals.references, 1)
      importer.close()
      assert.equal(win.isVisible(), false)
      console.log(
        'Confirmed hidden application startup, local filtering, chat search, clip review, save, Markdown, local Zotero preview and isolated sign-in state.',
      )
      clearTimeout(timer)
      app.exit(0)
    } catch (e) {
      console.error(e.message)
      app.exit(1)
    }
  })
}
app.whenReady().then(async () => {
  if (!primary) return
  void pruneLocations(home).catch(() => {})
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(linux ? [] : [{ role: 'appMenu' }]),
      {
        label: 'Library',
        submenu: [
          ['Add a paper', 'CmdOrCtrl+N', 'add'],
          ['Manual entry', 'CmdOrCtrl+Shift+N', 'manual'],
          ['Open library folder', 'CmdOrCtrl+O', 'folder'],
          ['Import from Zotero…', undefined, 'zotero'],
          ['Check library…', undefined, 'check'],
          ['Search', 'CmdOrCtrl+F', 'search'],
          ['Search full text…', 'CmdOrCtrl+Shift+F', 'fullText'],
          ['Ask PaperLedge', 'CmdOrCtrl+J', 'ask'],
          ['Refresh', 'CmdOrCtrl+R', 'refresh'],
          ['Settings', 'CmdOrCtrl+,', 'settings'],
        ]
          .map(([label, accelerator, value]) => ({
            label,
            accelerator,
            click: () => send('shortcut', value),
          }))
          .concat(linux ? [{ type: 'separator' }, { role: 'quit' }] : []),
      },
      { role: 'editMenu' },
      {
        role: 'viewMenu',
        submenu: [
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  )
  if (!win && !selfTest) createWindow()
  if (linux && !testing) void openArguments(process.argv, process.cwd())
  if (selfTest)
    await runTest().catch((e) => {
      console.error(e)
      app.exit(1)
    })
})
