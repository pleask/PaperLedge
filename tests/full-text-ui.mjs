import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { Library, hash } from '../desktop/library.cjs'
import { prepareSnapshot } from '../desktop/archive.cjs'
import assert from 'node:assert/strict'

// Only the final OS launch is simulated. Inspect the same private location
// hint that PaperPane would consume and verify the secondary PDF's identity.
const root = await mkdtemp(resolve('work/full-text-'))
const library = join(root, 'Fieldwork')
await mkdir(library)
const lib = new Library(library, { name: 'Researcher', id: 'tester' })
const pdf = async (...lines) => {
  const file = await PDFDocument.create()
  for (const text of lines) file.addPage().drawText(text, { size: 12, x: 24, y: 720 })
  return Buffer.from(await file.save())
}
const first = await lib.add(
  { title: 'Seasonal changes in estuary populations', year: '2025' },
  await pdf('Field observations of shorebirds were made in the winter.'),
)
const extra = await pdf(
  'Additional observations from the monitoring team.',
  'Field observations show that winter survival depended on access to sheltered bays.',
)
await lib.attach(first.id, lib.get(first.id).revision, extra)
const supplement = await lib.pdf(first.id, 1)
const publication = {
  title: 'Shorebird monitoring handbook',
  year: '2026',
  url: 'https://example.org/study',
}
const snapshot = await prepareSnapshot(
  {
    html: '<article><p>We compared winter survival estimates across seven study sites in northern Europe.</p></article>',
  },
  publication,
)
await lib.add(publication, null, 'A separate record of summer migration.', snapshot)
const app = await electron.launch({
  args: ['.', '--hidden-shelf-test'],
  env: { ...process.env, PAPERLEDGE_TEST_PANE: 'paperpane' },
})
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) errors.push('Unexpected request')
  })
  page.setDefaultTimeout(15000)
  await page.getByText('Your research library').waitFor()
  const home = await app.evaluate(({ dialog, app }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    return app.getPath('userData')
  }, library)
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.locator('.row').first().waitFor()
  await page.evaluate(() =>
    window.shelf.on('opened', (v) => {
      window.file = v.file
    }),
  )
  const draft = page.getByLabel('Message PaperLedge')
  await draft.fill('Keep this draft')
  await draft.press('Escape')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const launch = button('Search full text')
  await launch.click()
  const dialog = page.getByRole('dialog')
  const input = dialog.getByLabel('Words or phrase')
  const search = async (query) => {
    await input.fill(query)
    await input.press('Enter')
    await dialog
      .locator('.ft-status')
      .filter({ hasText: /files? searched/ })
      .waitFor()
  }
  await page.waitForFunction(() => document.activeElement?.type === 'search')
  await search('"winter survival"')
  assert.equal(await dialog.locator('.ft-match').count(), 2)
  assert.equal(await dialog.locator('mark').count(), 2)
  await dialog.getByText('4 files indexed.', { exact: false }).waitFor()
  await page.screenshot({ path: 'work/full-text.png' })
  const hit = dialog.locator('.ft-match').filter({ hasText: 'p. 2' })
  await hit.getByRole('button', { name: 'Open in PaperPane' }).click()
  await page.waitForFunction(() => window.file)
  assert.equal(await page.evaluate(() => window.file), supplement)
  const target = join(home, 'NoteLocations', hash(supplement.normalize('NFC')) + '.json')
  const location = JSON.parse(await readFile(target, 'utf8'))
  assert.equal(location.sha256, hash(extra))
  assert.equal(location.page, 1)
  assert.match(location.passage.quote, /winter survival/)
  await rm(target)
  await app.evaluate(({ nativeTheme, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(960, 630)
    nativeTheme.themeSource = 'dark'
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches)
  await page.screenshot({ path: 'work/full-text-compact.png' })
  assert.equal(
    await page
      .locator('dialog,.ft-results,.ft-dialog,.ft-settings,.ft-match,.toolbar')
      .evaluateAll((rows) => rows.every((r) => r.scrollWidth <= r.clientWidth + 1)),
    true,
  )
  await hit.locator('.ft-title').click()
  await page.locator('.record h2').filter({ hasText: 'Seasonal changes' }).waitFor()
  assert.equal(await draft.inputValue(), 'Keep this draft')
  await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu().items.find((item) => item.label === 'Library')
    menu.submenu.items.find((item) => item.accelerator === 'CmdOrCtrl+Shift+F').click()
  })
  await search('summer migration')
  assert.equal(await dialog.locator('.ft-match').count(), 1)
  await dialog.locator('.ft-title').click()
  await page.getByText('A separate record of summer migration.', { exact: false }).waitFor()
  await launch.click()
  await search('nonexistentterm')
  await dialog.getByText('0 matches · 4 files searched').waitFor()
  await input.fill('"unterminated')
  await input.press('Enter')
  await dialog.getByRole('alert').filter({ hasText: 'quotation marks' }).waitFor()
  await button('Clear local index').click()
  await dialog.getByText('The first search builds', { exact: false }).waitFor()
  // Chromium uses Escape to clear a nonempty focused search input first.
  await input.fill('')
  await input.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log(
    'Verified local full-text results, snapshots, clips, passage handoff, shortcuts, cache clearing and compact dark mode.',
  )
} catch (error) {
  const page = app.windows()[0]
  if (page) console.error((await page.locator('body').innerText()).slice(-1200))
  throw error
} finally {
  await app.close()
  await rm(root, { recursive: true, force: true })
}
