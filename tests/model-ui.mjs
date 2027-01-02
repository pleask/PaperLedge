import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'

const choices = [
  ['gpt-6.3-astra', 'Astra 6.3'],
  ['gpt-6.2-sol', 'Sol 6.2'],
  ['gpt-6.1-terra', 'Terra 6.1'],
  ['gpt-6-luna', 'Luna 6'],
]
const [[astra], [sol], [terra], [luna]] = choices

// Exercise the real renderer, IPC, preference file and command router. Pause
// the first planning step so we can switch models while a question is running.
function startFixture(load) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Expected a hidden window')
  const { app } = load('electron')
  const requests = (globalThis.requests = [])
  const external = (globalThis.external = [])
  app.whenReady().then(() => {
    load('electron').session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (req, done) => {
        external.push(req.url)
        done({ cancel: true })
      },
    )
  })
  const state = { status: 'signedIn' }
  load('./account.cjs').createAccount = () => ({ state, check: () => state, close() {} })
  load('./rank.cjs').codexJson = async () => {
    throw Error('Unexpected online search')
  }
  const gate = Promise.withResolvers()
  globalThis.resume = gate.resolve
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    async request({ model, prompt }) {
      requests.push(model)
      await gate.promise
      const input = JSON.parse(prompt.split('\n').at(-1))
      if (!input.steps.length) return { action: 'read', question: 'bird count' }
      if (!input.evidence.length) throw Error('Missing local evidence')
      return { action: 'answer', answer: 'The count peaked in April [1].', citations: [1] }
    },
  })
  load('./main.cjs')
}

const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-model-'))
let instance
try {
  const library = join(root, 'Field studies')
  const paper = join(library, 'migration')
  await mkdir(paper, { recursive: true })
  const info = join(paper, 'info.yaml')
  const record = [
    'title: Spring migration on the Severn Estuary',
    'author: Amina Green and Oliver Lee',
    'year: 2025',
    'ref: green2025',
    'abstract: Monthly surveys recorded the highest bird count in April.',
    'tags: [Fieldwork, Migration]',
    '',
  ].join('\n')
  await writeFile(info, record)
  const fixture = join(root, 'fixture.cjs')
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(fixture, `(${startFixture})(require('node:module').createRequire(${main}))`)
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
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const home = await instance.evaluate(({ app, dialog, nativeTheme }, library) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [library] })
    nativeTheme.themeSource = 'light'
    return app.getPath('userData')
  }, library)
  assert.ok(home.startsWith(root + '/elvet-test-'))
  await page.emulateMedia({ colorScheme: 'light' })
  const pref = join(home, 'assistant-model.json')
  const saved = async () => JSON.parse(await readFile(pref, 'utf8')).model
  const composer = page.locator('.composer')
  const settings = page.locator('dialog[open] .account')
  const picker = (where) => where.getByRole('combobox', { name: 'AI model', exact: true })
  const draft = page.getByLabel('Message PaperLedge')
  const change = async (where, id) => {
    await picker(where).click({ trial: true })
    await picker(where).selectOption(id)
    await where.locator('.model-picker select[aria-busy=false]').waitFor()
    assert.equal(await saved(), id)
    assert.equal(await picker(where).inputValue(), id)
    assert.equal(
      await where.locator('.model-picker > span').innerText(),
      choices.find(([v]) => v === id)[1].split(' ')[0],
    )
  }
  const snap = (name) =>
    page.screenshot({ path: 'work/model-ui' + name + '.png', scale: 'css', animations: 'disabled' })
  const requests = () => instance.evaluate(() => globalThis.requests)
  await page.getByText('Your research library').waitFor()
  assert.equal(await picker(composer).inputValue(), terra)
  await change(composer, astra)
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.locator('.row').filter({ hasText: 'Spring migration' }).click()
  assert.equal(await picker(composer).inputValue(), astra)
  const options = composer.locator('.scope-button')
  await options.click()
  await page.getByLabel('Assistant scope').selectOption('item')
  await page.getByLabel('Include shared notes in answers').check()
  await options.click()
  const question = 'When did the bird count peak?'
  await draft.fill(question)
  await draft.press('Escape')
  await change(composer, luna)
  await snap('')

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  assert.equal(await picker(settings).inputValue(), luna)
  for (const where of [composer, settings]) {
    assert.deepEqual(
      await where
        .locator('.model-picker select')
        .evaluate((el) => Array.from(el.options, (o) => [o.value, o.label])),
      choices,
    )
  }
  await page.getByLabel('Note author').fill('Alex Reader')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await change(settings, sol)
  await picker(settings).scrollIntoViewIfNeeded()
  await snap('-settings')

  // Make just the temporary save path unavailable in the disposable profile.
  await mkdir(pref + '.tmp')
  await picker(settings).selectOption(terra)
  await page.getByRole('alert').filter({ hasText: /model/i }).waitFor()
  assert.equal(await picker(settings).inputValue(), sol)
  assert.equal(await saved(), sol)
  await rmdir(pref + '.tmp')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  assert.equal(await picker(composer).inputValue(), sol)
  assert.equal(await draft.inputValue(), question)
  assert.match(await options.innerText(), /This paper\s*\+ notes/)
  assert.deepEqual(await requests(), [])

  await instance.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(960, 650)
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(
    () => innerWidth <= 960 && matchMedia('(prefers-color-scheme: dark)').matches,
  )
  assert.ok(await composer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await snap('-narrow')

  await draft.press('Enter')
  await page.getByText(/Considering your request/).waitFor()
  await change(composer, luna)
  await instance.evaluate(() => globalThis.resume())
  const answers = page.locator('.turn').filter({ hasText: /count peaked in April/ })
  await answers.first().waitFor()
  assert.deepEqual(await requests(), [sol, sol])
  await draft.fill('Which month was busiest?')
  await draft.press('Enter')
  await answers.nth(1).waitFor()
  assert.deepEqual(await requests(), [sol, sol, luna, luna])
  await page.reload()
  await page.locator('.row').first().waitFor()
  assert.equal(await picker(composer).inputValue(), luna)
  assert.equal(await readFile(info, 'utf8'), record)
  assert.deepEqual(await instance.evaluate(() => globalThis.external), [])
  assert.ok(
    await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((w) => !w.isVisible()),
    ),
  )
  assert.deepEqual(errors, [])
  console.log(
    'Verified both model menus, saved choice, failed save, draft, scope and in-flight question with an offline reader.',
  )
} finally {
  await instance?.close()
  await rm(root, { recursive: true, force: true })
}
