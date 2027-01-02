import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, writeFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

// Neither this bill URL nor the findings represent real-world sources.
// The real app runs in a disposable profile with network and model doubles.
const question = "what's the link for the rsi safety act of 2026?"
const title = 'RSI Safety Act of 2026'
const address = 'https://legislation.example/acts/rsi-safety-2026'
const survey = 'Spring migration on the Severn Estuary'
const online = 'https://fieldwork.example/reports/estuary-bird-counts'
const publicTitle = 'Estuary bird counts in April'
function start(load, { title, address, survey, online, publicTitle }) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Hidden window required')
  const state = { status: 'signedIn' }
  const log = (globalThis.log = { downloads: [], searches: [], steps: [] })
  load('./account.cjs').createAccount = () => ({ state, check: () => state, close() {} })
  load('./rank.cjs').codexJson = async ({ publicQuery, searchStatus, signal }) => {
    log.searches.push(publicQuery)
    if (publicQuery.includes('estuary migration atlas')) {
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(Error('Cancelled')), { once: true }),
      )
    }
    searchStatus('reviewing')
    if (publicQuery === 'rsi safety act of 2026') return { pages: [{ url: address, title }] }
    if (publicQuery === 'estuary bird counts') return { pages: [{ url: online, title: publicTitle }] }
    throw Error('Unexpected public query')
  }
  load('./import.cjs').download = async (url) => {
    log.downloads.push(url)
    if (url === address)
      return {
        url,
        data: Buffer.from('<title>' + title + '</title><p>This is a sample legislative record.</p>'),
      }
    if (url === online)
      return {
        url,
        data: Buffer.from(
          '<title>' + publicTitle + '</title><p>We observed 120 birds on the estuary in April.</p>',
        ),
      }
    throw Error('Unexpected URL')
  }
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    async request({ prompt, purpose }) {
      const data = JSON.parse(prompt.split('\n').at(-1))
      if (purpose === 'choose public search terms') {
        if (Object.keys(data).join() !== 'message') throw Error('Private data reached topic selection.')
        return {
          topic:
            ['rsi safety act of 2026', 'estuary migration atlas', 'estuary bird counts'].find((t) =>
              data.message.includes(t),
            ) || '',
          readLinks: false,
        }
      }
      log.steps.push(data)
      const { user, evidence, steps } = data
      if (user.includes('rsi safety act') || user.includes('migration atlas')) {
        if (evidence.length) return { action: 'answer', answer: 'Here’s the link.', citations: [1] }
        if (data.actions.includes('web')) return { action: 'web' }
        if (!steps.length) return { action: 'refine', question: title }
        return { action: 'links', matches: [data.catalogue.findIndex((item) => item.title === title)] }
      }
      if (
        user === "What's its link?" ||
        user === 'What’s the link for the second paper?' ||
        user === 'What month did the survey cover?' ||
        user === 'Save the second one'
      ) {
        if (!steps.length) return { action: 'selection' }
        if (user.startsWith('Save')) return { action: 'add', citations: [1] }
        return {
          action: 'answer',
          answer: user.startsWith('What month')
            ? 'The public survey covered April [1].'
            : 'Here’s the link.',
          citations: [1],
        }
      }
      if (user === 'What’s the link for this paper?') {
        if (!steps.length) return { action: 'selection' }
        return { action: 'propose', question: data.catalogue[data.selected].title }
      }
      if (data.user === 'Compare this paper with recent research')
        return { action: 'propose', question: 'estuary migration studies' }
      if (!data.steps.length) return { action: 'read', question: 'How many birds?' }
      if (data.steps.length === 1)
        return { action: 'web', question: 'never use this private question for the search' }
      if (data.evidence[0]?.text.includes('72') && data.evidence[1]?.text.includes('120'))
        return {
          action: 'answer',
          answer:
            'Your survey recorded 72 birds in April [1]. The public report counted 120 [2], a difference of 48 birds. The reports don’t establish whether the two surveys covered the same area.',
          citations: [1, 2],
        }
      throw Error('Expected both sources.')
    },
  })
  load('./main.cjs')
}
const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-chat-'))
let instance
try {
  const library = join(root, 'Research library')
  const records = [
    { title, author: 'Legislative Records', year: '2026', tags: ['Policy', 'AI safety'], url: address },
    { title: 'H.R. 11157 (IH) - ' + title, author: 'Policy Archive', year: '2026', tags: ['Policy'] },
    {
      title: survey,
      author: 'Amina Green and Oliver Lee',
      year: '2025',
      tags: ['Fieldwork', 'Migration'],
      abstract: 'In April, the survey team counted 72 birds from the south bank of the estuary.',
    },
    {
      title: 'Measuring the evening sky',
      author: 'Anita Khan',
      year: '2025',
      tags: ['Fieldwork', 'Astronomy'],
    },
    {
      title: 'Canopy cooling across districts',
      author: 'Oliver Lee',
      year: '2024',
      tags: ['Urban climate'],
    },
    {
      title: 'Changes in intertidal habitats',
      author: 'Sara Anders',
      year: '2023',
      tags: ['Fieldwork'],
    },
  ]
  for (const [i, record] of records.entries()) {
    const dir = join(library, 'Study ' + (i + 1))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'info.yaml'), JSON.stringify({ ...record, ref: 'study' + (i + 1) }))
  }
  const fixture = join(root, 'fixture.cjs')
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(
    fixture,
    '(' +
      start +
      ")(require('node:module').createRequire(" +
      main +
      '),' +
      JSON.stringify({ title, address, survey, online, publicTitle }) +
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
  const page = await instance.firstWindow()
  const errors = []
  page.setDefaultTimeout(18000)
  page.on('pageerror', (error) => errors.push(error.message))
  const home = await instance.evaluate(({ app, dialog, nativeTheme }, library) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [library] })
    nativeTheme.themeSource = 'light'
    return app.getPath('userData')
  }, library)
  assert.ok(home.startsWith(root + '/elvet-test-'))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => {
    window.shelf.on('opened', ({ url }) => (window.testOpened = url))
    // Keep clipboard assertions isolated from the reader's desktop.
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value) => (window.copied = value) },
    })
  })
  const button = (name, where = page) => where.getByRole('button', { name, exact: true })
  const log = () => instance.evaluate(() => globalThis.log)
  const shot = (name) =>
    page.screenshot({ path: 'work/agent-' + name + '.png', scale: 'css', animations: 'disabled' })
  const rows = page.locator('.row')
  const turns = page.locator('.turn:not(.pending)')
  const bar = page.getByLabel('Message PaperLedge')
  const local = page.getByRole('searchbox', { name: 'Search library' })
  async function send(text) {
    await bar.fill(text)
    await bar.press('Enter')
  }
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await rows.nth(5).waitFor()
  await bar.fill(question)
  // The local list is not limited to the old five quick matches.
  await local.fill('study')
  await page.locator('.list-head small[aria-busy=false]').waitFor()
  assert.equal(await rows.count(), 6)
  await local.fill('rsi safety act')
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 2)
  await rows.filter({ hasText: title }).first().click()
  assert.equal(await bar.inputValue(), question)
  assert.deepEqual(await log(), { downloads: [], searches: [], steps: [] })
  await shot('filter')
  await local.press('Escape')
  await rows.nth(5).waitFor()
  await bar.press('Enter')
  const first = turns.first()
  await first.getByText('Here’s the link.').waitFor()
  assert.doesNotMatch(await first.innerText(), /Searched locally/)
  assert.equal(await rows.count(), 6)
  assert.equal(await page.locator('.active-filter').count(), 0)
  assert.equal(await first.locator('.source-url').innerText(), address)
  await shot('link')
  await first.locator('.source-url').click()
  await page.waitForFunction((address) => window.testOpened === address, address)
  await button('Copy link', first).click()
  await page.waitForFunction((address) => window.copied === address, address)
  await send("What's its link?")
  await turns.nth(1).locator('.source-url').waitFor()
  assert.deepEqual((await log()).downloads, [address])
  assert.deepEqual((await log()).searches, ['rsi safety act of 2026'])
  await button('New chat').click()
  await local.fill('Spring migration')
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 1)
  await send('What’s the link for this paper?')
  const draftTitle = button('Use “' + survey + '” in a draft')
  await draftTitle.click()
  assert.ok((await bar.inputValue()).endsWith('Search the web for ' + survey))
  assert.deepEqual((await log()).searches, ['rsi safety act of 2026'])
  await button('New chat').click()
  await send('Compare this paper with recent research on estuary bird counts')
  const answer = turns.last()
  await answer.getByText(/a difference of 48/).waitFor()
  assert.equal(await local.inputValue(), 'Spring migration')
  assert.equal(await rows.count(), 1)
  assert.equal(await answer.locator('.source-url').innerText(), online)
  const steps = (await log()).steps
  assert.equal(steps[0].catalogue.length, 0)
  assert.ok(steps.at(-1).catalogue.every((r) => r.title === survey))
  await shot('comparison')
  await answer.locator('.source summary').click()
  await answer.getByText(/the survey team counted/).waitFor()
  await answer.locator('.source summary').click()
  await answer.getByText('Source excerpt').click()
  await answer.getByText(/We observed 120/).waitFor()
  await answer.getByText('Source excerpt').click()
  await button('Review & add', answer).click()
  await button('Save reference').waitFor()
  assert.equal(await page.locator('input[name=title]').inputValue(), publicTitle)
  await button('Cancel').click()
  assert.equal((await readdir(library)).filter((name) => name.startsWith('Study')).length, 6)
  await send('Save the second one')
  await button('Review', turns.last()).click()
  await button('Save reference').waitFor()
  assert.equal(await page.locator('input[name=title]').inputValue(), publicTitle)
  await button('Cancel').click()
  await send('What’s the link for the second paper?')
  await turns.last().locator('.source-url').filter({ hasText: online }).waitFor()
  await send('What month did the survey cover?')
  await turns
    .last()
    .getByText(/public survey covered April/)
    .waitFor()
  assert.deepEqual((await log()).downloads, [address, online])
  await button('New chat').click()
  await send('Compare this paper with recent research')
  await button('Use “estuary migration studies” in a draft').click()
  assert.equal(
    await bar.inputValue(),
    'Compare this paper with recent research.\nSearch the web for estuary migration studies',
  )
  assert.deepEqual((await log()).searches, ['rsi safety act of 2026', 'estuary bird counts'])
  await send((await bar.inputValue()).replace('estuary migration studies', 'estuary bird counts'))
  await turns
    .last()
    .getByText(/a difference of 48/)
    .waitFor()
  await button('New chat').click()
  await local.press('Escape')
  await rows.nth(5).waitFor()
  await send('What is the link for estuary migration atlas?')
  await page.getByText(/Searching the web for/).waitFor()
  await button('Stop').click()
  await page.getByText('Stopped.').waitFor()
  await button('New chat').click()
  await button('Add and chat options').click()
  await page.getByLabel('Allow web research').uncheck()
  await button('Add and chat options').click()
  await send(question)
  await turns.last().locator('.source-url').waitFor()
  await turns.last().locator('.source-origin').filter({ hasText: 'Library' }).waitFor()
  assert.deepEqual((await log()).searches, [
    'rsi safety act of 2026',
    'estuary bird counts',
    'estuary bird counts',
    'estuary migration atlas',
  ])
  await instance.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(960, 650)
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(
    () => innerWidth <= 960 && matchMedia('(prefers-color-scheme: dark)').matches,
  )
  for (const key of [
    '.toolbar',
    '.library-search',
    '.composer',
    '.agent-source',
    '.agent-source-actions',
  ])
    assert.ok(
      await page
        .locator(key)
        .first()
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      key,
    )
  await shot('narrow')
  await page.reload()
  await rows.nth(5).waitFor()
  await button('Add and chat options').click()
  assert.equal(await page.getByLabel('Allow web research').isChecked(), false)
  assert.deepEqual(errors, [])
  console.log(
    'Verified local filtering, link answers, mixed sources, follow-ups, review, stop, web preference and compact dark mode.',
  )
} catch (error) {
  if (instance) {
    const page = await instance.firstWindow()
    console.error((await page.locator('body').innerText()).slice(-800))
    await page.screenshot({ path: 'work/agent-failure.png' })
  }
  throw error
} finally {
  await instance?.close()
  await rm(root, { recursive: true, force: true })
}
