import { _electron as electron } from 'playwright'
import { join, resolve } from 'node:path'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import { parse } from 'yaml'
import { refFor } from '../desktop/library.cjs'
import assert from 'node:assert/strict'

const root = await mkdtemp(resolve('work/metadata-'))
const url = 'https://meru.example/shorebird-populations-2025.pdf'
const title = 'Survey of Migratory Birds'
const authors = 'Ann Reed and Ahmed Abdi and Sam Cruz'
const institution = 'MERU'
const year = '2025'
const pdf = await PDFDocument.create()
pdf.setTitle(title)
const sheet = pdf.addPage()
sheet.drawText(title, { x: 40, y: 750, size: 20 })
sheet.drawText('Authors: ' + authors.replaceAll(' and ', ', '), { x: 40, y: 700, size: 12 })
sheet.drawText('Date: 15 April ' + year, { x: 40, y: 680, size: 12 })
sheet.drawText(institution + ' research report', { x: 40, y: 660, size: 12 })
const data = Buffer.from(await pdf.save())
const dir = join(root, 'example'),
  yaml = join(dir, 'info.yaml')
await mkdir(dir)
const key = refFor({ title: url })
await writeFile(
  yaml,
  'title: "' +
    url +
    '"\nurl: "' +
    url +
    '"\nref: ' +
    key +
    '\ndoi: 10.1234/shorebirds\nfiles: [paper.pdf]\ntype: article\ntags: [Fieldwork]\nnotes: [notes.md]\n',
)
await writeFile(join(dir, 'paper.pdf'), data)
await writeFile(join(dir, 'notes.md'), 'Local notes stay here.')
await mkdir(join(root, 'other'))
const untouched = join(root, 'other', 'info.yaml')
const other = 'title: A second reference\nref: alreadyCited\n'
await writeFile(untouched, other)
// Hold the simulated signed-in response open for cancellation and selection
// changes. No account, network or test hooks are needed in the application.
function startFixture(load) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Expected a hidden test window')
  const state = { status: 'signedIn' }
  globalThis.lookups = []
  load('./import.cjs').download = async (url) => {
    globalThis.lookups.push(url)
    return { data: Buffer.from(JSON.stringify({ message: { DOI: '10.1234/shorebirds' } })) }
  }
  load('./account.cjs').createAccount = () => ({ state, check: () => state, close() {} })
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    request: ({ signal, model }) =>
      new Promise((resolve, reject) => {
        globalThis.repairModel = model
        globalThis.finish = () =>
          resolve({
            title: 'Survey of Migratory Birds',
            authors: ['Ann Reed', 'Ahmed Abdi', 'Sam Cruz'],
            year: '2025',
            report: true,
            institution: 'MERU',
          })
        signal.addEventListener('abort', () => reject(Error('Cancelled')), { once: true })
      }),
  })
  load('./main.cjs')
}
const fixture = join(root, 'fixture.cjs')
await writeFile(
  fixture,
  '(' +
    startFixture +
    ')(require("node:module").createRequire(' +
    JSON.stringify(resolve('desktop/main.cjs')) +
    '))',
)
const instance = await electron.launch({ args: [fixture, '--hidden-shelf-test'] })
try {
  const page = await instance.firstWindow()
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const record = page.locator('.record')
  const button = (name) => record.getByRole('button', { name, exact: true })
  const inspect = async () => parse(await readFile(yaml, 'utf8'))
  await page.getByText('Your research library').waitFor()
  await instance.evaluate(({ dialog, nativeTheme, BrowserWindow }, root) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(978, 682)
  }, root)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches)
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.locator('.row').filter({ hasText: url }).first().click()
  const bar = page.getByLabel('Message PaperLedge')
  const draft = 'Keep my draft'
  await bar.fill(draft)
  await bar.press('Escape')
  await page.getByRole('combobox', { name: 'AI model' }).selectOption('gpt-6.3-astra')
  const action = button('Fix')
  await action.waitFor()
  assert.ok(await action.locator('svg').count())
  await page.screenshot({ scale: 'css', path: 'work/fix-before.png' })
  const start = async () => {
    await action.click()
    await record.locator('.repair-status').filter({ hasText: 'with ChatGPT' }).waitFor()
    assert.ok(await action.isDisabled())
  }
  await start()
  const lookups = () => instance.evaluate(() => globalThis.lookups)
  const expected = ['https://api.crossref.org/works/10.1234%2Fshorebirds']
  assert.deepEqual(await lookups(), expected)
  await button('Stop metadata fix').click()
  await record.getByText('Stopped.').waitFor()
  assert.equal((await inspect()).title, url)
  // The wand uses the same web preference as a typed repair request.
  const options = page.getByRole('button', { name: 'Add and chat options' })
  await options.click()
  await page.getByLabel('Allow web research').uncheck()
  await options.click()
  await start()
  assert.deepEqual(await lookups(), expected)
  await page.locator('.row').filter({ hasText: 'A second reference' }).click()
  const active = record.locator('h2')
  await active.filter({ hasText: 'A second reference' }).waitFor()
  await instance.evaluate(() => globalThis.finish())
  const review = page.locator('.repair-review')
  await review.locator('td').filter({ hasText: title }).first().waitFor()
  assert.equal((await inspect()).title, url)
  await review.getByRole('button', { name: 'Apply changes' }).click()
  const updated = page.locator('.row').filter({ hasText: title })
  await updated.waitFor()
  assert.equal(await instance.evaluate(() => globalThis.repairModel), 'gpt-6.3-astra')
  assert.equal(await active.innerText(), 'A second reference')
  await updated.click()
  await button('Undo correction').waitFor()
  assert.match(await record.locator('.repair-info').innerText(), /with ChatGPT/)
  const current = await inspect()
  assert.equal(await record.locator('h2').innerText(), title)
  assert.equal(await bar.inputValue(), draft)
  assert.equal(current.author, authors)
  assert.equal(current.year, year)
  assert.equal(current.institution, institution)
  assert.equal(current.type, 'techreport')
  assert.equal(current.ref, key)
  assert.equal(current.url, url)
  assert.deepEqual(current.tags, ['Fieldwork'])
  assert.match(await record.locator('.repair-info').innerText(), /citation key/)
  assert.ok(await record.getByText(key, { exact: true }).isVisible())
  assert.ok(!current.shelf_repair.after.ref)
  assert.equal(await record.evaluate((node) => node.scrollWidth > node.clientWidth + 1), false)
  await page.screenshot({ scale: 'css', path: 'work/fix-after.png' })
  await instance.evaluate(({ nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'light'
    BrowserWindow.getAllWindows()[0].setSize(1310, 825)
  })
  await page.emulateMedia({ colorScheme: 'light' })
  await start()
  await instance.evaluate(() => globalThis.finish())
  await record.getByText('No further changes to this reference.').waitFor()
  assert.deepEqual(await inspect(), current)
  assert.deepEqual(await lookups(), expected)
  await page.screenshot({ scale: 'css', path: 'work/fix-repeat.png' })
  await button('Undo correction').click()
  await record.locator('h2').filter({ hasText: url }).waitFor()
  const restored = await inspect()
  assert.equal(restored.ref, key)
  assert.equal(restored.type, 'article')
  assert.ok(!restored.author && !restored.year && !restored.institution && !restored.shelf_repair)
  assert.equal(await readFile(untouched, 'utf8'), other)
  assert.equal(await readFile(join(dir, 'notes.md'), 'utf8'), 'Local notes stay here.')
  assert.deepEqual(await readFile(join(dir, 'paper.pdf')), data)
  assert.equal(await bar.inputValue(), draft)
  assert.deepEqual(errors, [])
  console.log(
    'Verified Fix, repeated Fix and Undo in a separate library. The draft, PDF, notes and other record were preserved.',
  )
} finally {
  await instance.close()
  await rm(root, { recursive: true, force: true })
}
