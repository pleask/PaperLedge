import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { _electron as electron } from 'playwright'
import { createProviders } from '../desktop/providers.cjs'

const key = 'disposable-session-key'
const title = 'Seabird survey at North Haven'
const journal = 'Fieldwork Reports'
const publicQuery = 'Coastal bird survey 2026'
const article = { title: publicQuery, url: 'https://publisher.example/annual-tern-census' }
const calls = []
const searches = []
const failures = []
const paused = Promise.withResolvers()
const gate = Promise.withResolvers()

// Exercise the real HTTP adapter. Only the two loopback endpoints exist.
// No model, search account, reader state or actual library is used.
const server = createServer(async (req, res) => {
  try {
    res.setHeader('content-type', 'application/json')
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/search') {
      assert.ok(!req.headers.authorization)
      searches.push(url.searchParams.get('q'))
      res.end(JSON.stringify({ results: [article] }))
      return
    }
    assert.equal(url.pathname, '/v1/chat/completions')
    let raw = ''
    for await (const part of req) raw += part
    assert.ok(!raw.includes(key))
    const { model, messages, response_format: format } = JSON.parse(raw)
    const prompt = messages.at(-1).content
    const properties = format.json_schema.schema.properties
    const first = model === 'harbour-local'
    assert.ok(first ? req.headers.authorization === 'Bearer ' + key : !req.headers.authorization)
    calls.push({ model, prompt, task: Object.keys(properties)[0] })
    let result
    if (properties.ready) result = { ready: true }
    else if (properties.action) {
      if (prompt.includes('FAIL_PROBE')) {
        res.writeHead(403)
        res.end(JSON.stringify({ error: key + ' SHOULD_NOT_BE_DISPLAYED' }))
        return
      }
      if (prompt.includes('HOLD_FIRST_TURN')) {
        paused.resolve()
        await gate.promise
      }
      const input = JSON.parse(prompt.split('\n').at(-1))
      const plan = { matches: [], question: '', tags: [], citations: [], answer: '', quotes: [] }
      if (input.user.includes('tide predictions')) {
        assert.ok(!input.actions.some((tool) => ['web', 'scholar', 'visit'].includes(tool)))
        result = { ...plan, action: 'answer', answer: 'Online lookup is off for this provider.' }
      } else if (input.user.includes(publicQuery)) {
        result = input.steps.length
          ? { ...plan, action: 'add', citations: [1] }
          : { ...plan, action: 'web' }
      } else if (!input.steps.length)
        result = { ...plan, action: 'read', question: 'When were the birds first seen?' }
      else
        result = {
          ...plan,
          action: 'answer',
          answer: first ? 'First seen in April [1].' : 'The birds arrived in April [1].',
          citations: [1],
        }
    } else if (properties.topic) {
      result = { topic: publicQuery, readLinks: false }
    } else if (properties.authors) {
      result = {
        placeholderTitle: false,
        useRecord: false,
        title,
        authors: ['Amina Dale', 'Robin May'],
        year: '2025',
        journal,
        report: false,
        institution: '',
      }
    } else if (properties.pages) result = { pages: [article] }
    else throw Error('Unexpected request shape.')
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }))
  } catch (error) {
    failures.push(error.message)
    res.writeHead(500).end()
  }
})

// Mock public catalogues and account status only. A call to either Codex
// path would be a provider routing error, even with a signed-in account.
function start(load, article) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Hidden window required.')
  const { app, session } = load('electron')
  const log = (globalThis.trace = { blocked: [], catalogues: [], articles: [] })
  const block = () => {
    log.blocked.push('unexpected call')
    throw Error('Unexpected external call.')
  }
  app.whenReady().then(() =>
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_, done) => {
        log.blocked.push('renderer')
        done({ cancel: true })
      },
    ),
  )
  load('node:https').get = block
  load('node:https').request = block
  load('./terra-session.cjs').createReader = () => ({ close() {}, request: block })
  load('./rank.cjs').codexJson = block
  load('./account.cjs').createAccount = ({ publish }) => {
    const state = { status: 'signedOut' }
    const set = (status) => {
      state.status = status
      publish(state)
      return state
    }
    return {
      state,
      check: () => state,
      login: () => set('signedIn'),
      logout: () => set('signedOut'),
      close() {},
    }
  }
  load('./import.cjs').download = async (url) => {
    if (url === article.url) {
      log.articles.push(url)
      return {
        url,
        data: Buffer.from(
          '<title>' + article.title + '</title><p>A public report on survey data for coastal birds.</p>',
        ),
      }
    }
    log.catalogues.push(url)
    return { data: Buffer.from(JSON.stringify({ results: [], message: { items: [] } })) }
  }
  load('./import.cjs').lookup = async (url) => {
    log.articles.push(url)
    if (url !== article.url) throw Error('Unexpected public lookup.')
    return article
  }
  load('./main.cjs')
}
const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-provider-'))
let instance, page
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const library = join(root, 'Synthetic library')
  const paper = join(library, 'birds')
  await mkdir(paper, { recursive: true })
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  const sheet = pdf.addPage()
  for (const [i, text] of [
    title,
    'Amina Dale and Robin May',
    journal,
    '2025',
    'Abstract',
    'INTERNAL_PDF_248. We first saw birds in April.',
  ].entries())
    sheet.drawText(text, { x: 40, y: 740 - i * 38, size: i ? 13 : 19 })
  await writeFile(join(paper, 'paper.pdf'), await pdf.save())
  const info = join(paper, 'info.yaml')
  await writeFile(
    info,
    'title: ' + title + '\ndoi: 10.5555/seabirds\nref: survey\nfiles: [paper.pdf]\nnotes: [notes.md]\n',
  )
  await writeFile(join(paper, 'notes.md'), 'PRIVATE_SHARED_NOTE_412')
  const fixture = join(root, 'fixture.cjs')
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(
    fixture,
    '(' +
      start +
      ")(require('node:module').createRequire(" +
      main +
      '),' +
      JSON.stringify(article) +
      ')',
  )
  instance = await electron.launch({
    args: [
      fixture,
      '--hidden-shelf-test',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
    env: { ...process.env, TMPDIR: root, PAPERLEDGE_TEST_PANE: '' },
  })
  page = await instance.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => failures.push(e.message))
  const home = await instance.evaluate(({ app, dialog, nativeTheme }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    nativeTheme.themeSource = 'light'
    return app.getPath('userData')
  }, library)
  assert.ok(home.startsWith(root + '/elvet-test-'))
  const trace = () => instance.evaluate(() => globalThis.trace)
  const state = () => page.evaluate(async () => (await window.shelf.call('start')).value)
  const profiles = () =>
    page.evaluate(async () => (await window.shelf.call('providers', { op: 'list' })).value)
  const snap = (name) =>
    page.screenshot({ path: 'work/provider-' + name + '.png', scale: 'css', animations: 'disabled' })
  const button = (name, area = page) => area.getByRole('button', { name, exact: true })
  const dialog = page.locator('dialog[open]')
  const provider = dialog.locator('.providers')
  const picker = page.locator('.composer .model-picker select')
  const draft = page.getByLabel('Message PaperLedge')
  async function submit(query) {
    await draft.fill(query)
    await draft.press('Enter')
  }
  async function setup(name, model, search) {
    await provider.getByRole('combobox', { name: 'Provider', exact: true }).selectOption('compatible')
    await provider.getByLabel('Model ID').fill(model)
    await provider.getByLabel(/^Server URL/).fill(base + '/v1')
    await provider.getByLabel(/^Display name/).fill(name)
    await provider.getByRole('combobox', { name: 'Structured output' }).selectOption('schema')
    if (search) {
      await provider.getByLabel(/Allow online lookups/).check()
      await provider.getByRole('combobox', { name: 'Web search', exact: true }).selectOption('searxng')
      await provider.getByLabel(/SearXNG server/).fill(base)
    } else {
      await provider.getByLabel(/^API key/).fill(key)
      await button('Test connection', provider).click()
      await provider.getByText(/returned valid JSON/).waitFor()
    }
    await button('Save and use', provider).click()
    await provider.getByText(/selected for new requests/).waitFor()
    return (await profiles()).selected
  }
  await button('Settings').waitFor()
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.locator('.row').filter({ hasText: title }).click()
  assert.equal((await state()).account.status, 'signedOut')
  await button('Settings').click()
  await button('AI providers…', dialog).click()
  const harbour = await setup('Harbour', 'harbour-local', false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].task, 'ready')
  assert.ok(!calls[0].prompt.includes(title))
  await button('Add provider', provider).click()
  const jetty = await setup('Jetty', 'jetty-local', true)
  await snap('settings')
  await button('Close', dialog).click()
  assert.equal(await dialog.locator('.model-picker select').inputValue(), jetty)
  await button('Close', dialog).click()
  await picker.selectOption(harbour)
  await page.locator('.composer select[aria-busy=false]').waitFor()
  assert.equal((await profiles()).selected, harbour)
  await page.getByTitle(/Web research off/).click()
  assert.equal(await page.getByLabel('Allow web research').isChecked(), false)
  assert.equal(await page.getByLabel('Allow web research').isDisabled(), true)
  await page.getByTitle(/Web research off/).click()
  assert.ok(!JSON.stringify(await state()).includes(key))
  const persisted = await readFile(join(home, 'assistant-providers.json'), 'utf8')
  assert.ok(!persisted.includes(key))
  const restarted = createProviders({ home })
  assert.equal(restarted.get(), harbour)
  assert.throws(() => restarted.bound(), /Unlock/)
  await button('Fix', page.locator('.record')).click()
  await page.locator('.repair-review').getByRole('button', { name: 'Apply changes' }).click()
  await page.locator('.repair-info').filter({ hasText: 'compatible model' }).waitFor()
  assert.match(await readFile(info, 'utf8'), /Fieldwork Reports/)
  assert.ok(!/harbour-local|disposable-session-key/i.test(await readFile(info, 'utf8')))
  assert.deepEqual(await trace(), { blocked: [], catalogues: [], articles: [] })
  await submit('Search online for tide predictions')
  await page.getByText(/Online lookup is off/).waitFor()
  assert.deepEqual(searches, [])
  const catalogues = (await trace()).catalogues
  assert.deepEqual(catalogues, [])
  await submit('/ask When did birds arrive? HOLD_FIRST_TURN')
  await Promise.race([
    paused.promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error('Planning never started.')), 15000).unref(),
    ),
  ])
  await picker.selectOption(jetty)
  await page.locator('.composer select[aria-busy=false]').waitFor()
  gate.resolve()
  await page.getByText(/First seen in April/).waitFor()
  assert.deepEqual(
    calls.slice(-2).map((c) => c.model),
    ['harbour-local', 'harbour-local'],
  )
  assert.match(calls.at(-1).prompt, /INTERNAL_PDF_248/)
  await page.evaluate(() => window.shelf.call('account', 'login'))
  assert.equal((await state()).account.status, 'signedIn')
  await submit('/ask What month did the birds arrive?')
  await page.getByText(/The birds arrived in April/).waitFor()
  assert.deepEqual(
    calls.slice(-2).map((c) => c.model),
    ['jetty-local', 'jetty-local'],
  )
  assert.ok(
    !calls
      .filter((c) => c.model === 'jetty-local')
      .some((c) => /HOLD_FIRST_TURN|First seen in April/.test(c.prompt)),
  )
  assert.ok(!calls.some((c) => c.prompt.includes('PRIVATE_SHARED_NOTE_412')))
  await submit('Search online for ' + publicQuery)
  await page.locator('.candidate').filter({ hasText: publicQuery }).waitFor()
  assert.deepEqual(searches, [publicQuery])
  assert.deepEqual((await trace()).articles, [article.url])
  const selector = calls.findLast((c) => c.task === 'topic')
  assert.ok(selector)
  assert.ok(!/North Haven|INTERNAL_PDF|PRIVATE_SHARED|HOLD_FIRST/.test(selector.prompt))
  await instance.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await snap('assistant')
  await submit('/ask FAIL_PROBE')
  await page
    .locator('.turn .error')
    .filter({ hasText: /Access denied/ })
    .waitFor()
  assert.ok(
    !/SHOULD_NOT_BE_DISPLAYED|disposable-session-key/.test(await page.locator('body').innerText()),
  )
  assert.deepEqual((await trace()).blocked, [])
  assert.deepEqual(failures, [])
  console.log(
    'Verified signed-out and signed-in providers, command capture, metadata, history isolation, explicit lookups, web search and session keys.',
  )
} catch (error) {
  console.log(
    calls.map((c) => [c.model, c.task]),
    failures,
  )
  if (page) await page.screenshot({ path: 'work/provider-ui-failure.png' }).catch(() => {})
  throw error
} finally {
  gate.resolve()
  await instance?.close()
  server.closeAllConnections()
  server.close()
  await rm(root, { recursive: true, force: true })
}
