import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Library } from '../desktop/library.cjs'

const title = 'Independent Assessment of Anthropic’s Agent Control and Monitoring Systems'
const url = 'https://metr.org/blog/2026-12-22-anthropic-control-assessment/'
const short = 'METR Anthropic control assessment'
const text = 'This is a fixture for previewing an assessment before saving a copy.'
const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-search-'))
const library = join(root, 'References')
// Run the real app with disposable account and agent doubles. The test entry
// lives in the temporary directory and is never shipped with PaperLedge.
function startFixture(load, title, url) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Expected a hidden test window')
  const state = { status: 'signedOut' }
  const queries = (globalThis.webQueries = [])
  globalThis.webModels = []
  load('./rank.cjs').codexJson = async ({ prompt, searchStatus, model }) => {
    globalThis.webModels.push(model)
    queries.push(JSON.parse(prompt.split('\n').at(-1)))
    searchStatus('reviewing')
    return { pages: [{ title: title + ' - METR', url }] }
  }
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    request: async ({ prompt, purpose }) => {
      const data = JSON.parse(prompt.split('\n').at(-1))
      if (purpose === 'choose public search terms')
        return { topic: data.message.replace(/^Add /, ''), readLinks: data.message === url }
      if (data.user.startsWith('Add ') || data.user === url) {
        if (!data.steps.length) return { action: data.user === url ? 'visit' : 'web' }
        return { action: 'add', citations: [1] }
      }
      if (data.user.startsWith(url)) return { action: 'open' }
      return { action: 'search', question: title }
    },
  })
  load('./account.cjs').createAccount = ({ publish }) => {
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
  load('./main.cjs')
}

let instance
try {
  await mkdir(library)
  const fixture = join(root, 'fixture.cjs')
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(
    fixture,
    `(${startFixture})(require('node:module').createRequire(${main}), ${JSON.stringify(title)}, ${JSON.stringify(url)})`,
  )
  instance = await electron.launch({
    args: [fixture, '--hidden-shelf-test'],
    env: { ...process.env, TMPDIR: root },
  })
  const page = await instance.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.getByText('Your research library').waitFor()
  assert.ok(
    (await instance.evaluate(({ app }) => app.getPath('userData'))).startsWith(root + '/elvet-test-'),
  )

  // Run the real command router, metadata parser, IPC, review and save path.
  // The first catalogue gives an unrelated hit, the second gives none.
  await instance.evaluate(
    ({ dialog }, { library, url, title, text }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [library] })
      const { Readable } = process.getBuiltinModule('node:stream')
      const { EventEmitter } = process.getBuiltinModule('node:events')
      const hosts = ['api.openalex.org', 'api.crossref.org', 'metr.org']
      globalThis.requested = []
      process.getBuiltinModule('node:dns').promises.lookup = async (host) => {
        if (!hosts.includes(host)) throw Error('Unexpected host: ' + host)
        return [{ family: 4, address: '93.184.216.34' }]
      }
      process.getBuiltinModule('node:https').get = (target, _options, respond) => {
        const request = new EventEmitter()
        globalThis.requested.push(target.href)
        let data
        if (target.href === url)
          data = `<!doctype html><title>${title} - METR</title>
              <meta name="citation_title" content="${title}">
              <meta name="author" content="METR"><meta name="citation_journal_title" content="METR Blog">
              <meta property="article:published_time" content="2026-12-22"><h1>${title}</h1><p>${text}</p>`
        else if (target.hostname === 'api.openalex.org')
          data = JSON.stringify({ results: [{ title: 'Plant biology', id: 'https://openalex.org/W1' }] })
        else if (target.hostname === 'api.crossref.org')
          data = JSON.stringify({ message: { items: [] } })
        else throw Error('Unexpected request: ' + target.href)
        const response = Readable.from([Buffer.from(data)])
        response.statusCode = 200
        response.headers = {}
        queueMicrotask(() => respond(response))
        return request
      }
    },
    { library, url, title, text },
  )
  const requests = () => instance.evaluate(() => globalThis.requested)
  const webQueries = () => instance.evaluate(() => globalThis.webQueries)
  const candidate = page.locator('.candidate').filter({ hasText: title })
  const bar = page.getByLabel('Message PaperLedge')
  const submit = async (query) => {
    await bar.fill(query)
    await bar.press('Enter')
  }
  const clear = async () => {
    await page.getByRole('button', { name: 'New chat' }).click()
    const reset = page.getByRole('button', { name: 'Clear search' })
    if (await reset.count()) await reset.click()
  }
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.getByText('Add your first reference').waitFor()

  // No query leaves the device while typing. Signed-out catalogue lookup must
  // work on an empty library without admitting an unrelated catalogue hit.
  const online = (where) => page.locator(where).getByRole('button', { name: 'Search online' })
  await bar.fill(title)
  assert.equal(await page.getByRole('listbox').count(), 0)
  assert.deepEqual(await requests(), [])
  await bar.press('Enter')
  await online('.turn').waitFor()
  assert.deepEqual(await requests(), [])
  await online('.turn').click()
  await page.locator('.turn:not(.pending)').nth(1).waitFor()
  assert.equal(
    await page.locator('.turn .result-line > span').first().textContent(),
    'Your library is empty.',
  )
  assert.equal(await page.locator('.turn .prompt-line > span').first().textContent(), title)
  assert.equal(
    await page.locator('.turn .prompt-line > span').nth(1).textContent(),
    'Search online for “' + title + '”',
  )
  const catalogues = await requests()
  assert.deepEqual(
    catalogues.map((u) => new URL(u).hostname),
    ['api.openalex.org', 'api.crossref.org'],
  )
  assert.equal(await page.locator('.candidate').count(), 0)
  assert.deepEqual(await webQueries(), [])
  await page.getByRole('button', { name: 'Sign in for web search' }).click()
  const modelMenu = page.getByRole('combobox', { name: 'AI model' })
  await modelMenu.selectOption('gpt-6.2-sol')
  await page.getByRole('button', { name: 'Retry online search' }).click()
  await candidate.waitFor()
  assert.deepEqual(await webQueries(), [{ query: title }])
  assert.deepEqual(await instance.evaluate(() => globalThis.webModels), ['gpt-6.2-sol'])
  await modelMenu.selectOption('gpt-6-luna')
  assert.deepEqual(await requests(), [...catalogues, url])
  assert.equal(await page.locator('.row').count(), 0)
  await clear()
  const afterFirst = await requests()
  await bar.fill(short)
  assert.equal(await page.getByRole('listbox').count(), 0)
  assert.deepEqual(await requests(), afterFirst)
  await submit('Add ' + short)
  await candidate.waitFor()
  assert.deepEqual(await requests(), [...afterFirst, url])
  assert.deepEqual(await webQueries(), [{ query: title }, { query: short }])
  assert.deepEqual(await instance.evaluate(() => globalThis.webModels), ['gpt-6.2-sol', 'gpt-6-luna'])
  await clear()

  // A pasted URL bypasses discovery. An explicit Add by name uses it, then
  // waits for the reader to review the verified source before saving.
  await submit(url)
  await candidate.waitFor()
  assert.equal((await webQueries()).length, 2)
  await clear()
  await submit('Add ' + short)
  await candidate.waitFor()
  assert.deepEqual((await webQueries()).at(2), { query: short })
  await candidate.locator('details > summary').click()
  await candidate.getByText(text, { exact: false }).waitFor()
  await page.evaluate(() => {
    window.shelf.on('opened', ({ url }) => {
      window.testSource = url
    })
  })
  await candidate.getByRole('button', { name: 'Open source' }).click()
  await page.waitForFunction((url) => window.testSource === url, url)
  assert.equal(await page.locator('.row').count(), 0)
  await candidate.getByRole('button', { name: 'Add to library' }).click()
  await page.locator('.record h2').filter({ hasText: title }).waitFor()
  const copy = new Library(library, { id: 'reader', name: 'Reader' })
  await copy.load()
  assert.equal(copy.items.length, 1)
  assert.equal(copy.items[0].url, url)
  assert.equal(copy.items[0].author, 'METR')
  assert.equal(copy.items[0].snapshots.length, 1)
  await clear()
  // The reader can request a local list. Signed-out searches stay local too.
  const before = await requests()
  const priorQueries = await webQueries()
  const searchLocal = async (query) => {
    await bar.fill(query)
    assert.equal(await page.getByRole('listbox').count(), 0)
    assert.equal(await page.locator('.active-filter, .turn').count(), 0)
    await bar.press('Enter')
    await page.locator('.turn .record-link').filter({ hasText: title }).waitFor()
    assert.equal(await page.locator('.row').count(), 1)
    await clear()
  }
  await searchLocal(title)
  await searchLocal(short)
  await searchLocal('What is the name of the METR report about agent control?')
  await searchLocal('Model Evaluation and Threat Research Anthropic assessment')
  await submit(url + '?utm_source=feed')
  await page.getByText('Selected the reference.').waitFor()
  await clear()
  await page.evaluate(() => window.shelf.call('account', 'logout'))
  for (const query of [
    title,
    title + ' - METR',
    title.replace('’', "'"),
    short,
    'Find ' + short,
    "METR's assessment of Anthropic's control and monitoring systems",
    'Find the post by METR about Anthropic',
    'Can you find the METR report on Anthropic for me?',
  ])
    await searchLocal(query)
  assert.deepEqual(await webQueries(), priorQueries)
  assert.deepEqual(await requests(), before)
  assert.deepEqual(errors, [])
  console.log(
    'Verified signed-out catalogues, simulated web lookup, source preview, snapshot save and local title variants.',
  )
} finally {
  await instance?.close()
  await rm(root, { recursive: true, force: true })
}
