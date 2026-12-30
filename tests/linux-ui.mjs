// Optional real-window smoke test. Both launches use the same disposable XDG
// home so the desktop event is delivered by Electron's single-instance lock.
import { _electron as electron } from 'playwright'
import { PDFDocument } from 'pdf-lib'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'

if (process.platform !== 'linux') throw Error('Run this smoke test on Linux.')
const root = await mkdtemp(join(tmpdir(), 'paperledge-linux-'))
const home = join(root, '.config', 'PaperLedge')
const library = join(root, 'Reading list')
const clip = join(root, 'Café notes.shelfclip')
const pdf = join(root, 'Local article.pdf')
const env = {
  ...process.env,
  HOME: root,
  XDG_CONFIG_HOME: join(root, '.config'),
  XDG_DATA_HOME: join(root, '.local/share'),
  XDG_CACHE_HOME: join(root, '.cache'),
}
const capture = (title, id) =>
  'elvet-paperledge://capture#' +
  Buffer.from(
    JSON.stringify({
      title,
      url: 'https://example.org/' + id,
      clip: 'An example selection',
      selection: true,
    }),
  ).toString('base64url')
const packaged = process.argv[2] && resolve(process.argv[2])
const entry = packaged ? [] : ['.']
let app
try {
  await mkdir(home, { recursive: true })
  await mkdir(library)
  await writeFile(clip, capture('A cold start', 1))
  const document = await PDFDocument.create()
  document.setTitle('A local article')
  document.addPage().drawText('A synthetic research article.')
  await writeFile(pdf, await document.save())
  app = await electron.launch({
    executablePath: packaged,
    args: [...entry, '--', pathToFileURL(clip).href],
    env,
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), home)
  const page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  const review = (title) =>
    page.waitForFunction(
      (title) => document.querySelector('dialog input[name=title]')?.value === title,
      title,
    )
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  // The secondary test process needs the same launch mode as Playwright's first.
  const first = app.process()
  const open = (target) =>
    promisify(execFile)(
      first.spawnfile,
      [...first.spawnargs.filter((arg) => arg === '--no-sandbox'), ...entry, '--', target],
      { env, timeout: 10000 },
    )
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, library)
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Open or create a library/ })
    .click()
  await review('A cold start')
  await open(capture('Still running', 2))
  // Launching a clip never overwrites the form currently under review.
  await review('A cold start')
  await click('Save reference')
  await review('Still running')
  await click('Cancel')
  await open(pdf)
  await review('A local article')
  await click('Save reference')
  await page.locator('.record h2').filter({ hasText: 'A local article' }).waitFor()
  await click('Notes')
  const editor = page.getByLabel('Your note')
  await editor.fill('A new observation')
  await editor.press('Control+s')
  await page.getByText('Note saved').waitFor()
  await page.locator('.own-note').getByText('A new observation').waitFor()
  assert.equal(await page.locator('.row').count(), 2)
  if (packaged) {
    // Let the bundled helper form a real sign-in request in the temporary
    // profile, but intercept the browser handoff and cancel before sign-in.
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (value) => {
        const url = new URL(value)
        globalThis.requestedSignIn =
          url.origin === 'https://auth.openai.com' && url.pathname === '/oauth/authorize'
      }
    })
    const account = (action) => page.evaluate((action) => window.shelf.call('account', action), action)
    assert.deepEqual(await account('login'), { value: { status: 'pending' } })
    assert.equal(await app.evaluate(() => globalThis.requestedSignIn), true)
    assert.deepEqual(await account('cancel'), { value: { status: 'signedOut' } })
    assert.deepEqual(await account('check'), { value: { status: 'signedOut' } })
    console.log('Verified the packaged Codex helper and cancelled an isolated browser handoff.')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Verified Linux clip and PDF launches, queued review, metadata, single-instance routing and Ctrl+S.',
  )
} catch (error) {
  const page = app?.windows()[0]
  if (page) console.error((await page.locator('body').innerText()).slice(-1000))
  throw error
} finally {
  await app?.close()
  await rm(root, { recursive: true, force: true })
}
