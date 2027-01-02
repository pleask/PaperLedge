// The apps communicate via actual private request files. Only OS dispatch,
// file pickers and publisher availability are simulated.
import { _electron as electron } from 'playwright'
import { PDFDocument, PDFString } from 'pdf-lib'
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { parse, stringify } from 'yaml'
import assert from 'node:assert/strict'
import { hash } from '../desktop/library.cjs'

const pane = resolve(process.env.PAPERPANE || '../PaperPane')
const testing = await mkdtemp(resolve('work/reading-pair-'))
const root = join(testing, 'Reading group')
const here = 'Scoring incomplete responses'
const there = 'A study of missing answers'
const extra = 'Beyond the simple denominator'
const file = join(root, 'Analysis', 'analysis.pdf')
const paper = join(root, 'Study', 'study.pdf')
const other = join(testing, 'selected.pdf')
const claim = 'We excluded skipped questions from our analysis [3].'
const claim2 = 'The sensitivity analysis uses a revised definition [4].'
const doi = '10.1234/denominator.3'
const otherDoi = '10.1234/denominator.4'
const url = (value) => 'https://doi.org/' + value
async function fixture(title, revision = false) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  const draw = (sheet, text, y, size = 13) => sheet.drawText(text, { x: 60, y, size })
  const link = (sheet, text, y, value) => {
    draw(sheet, text, y)
    sheet.node.addAnnot(
      pdf.context.register(
        pdf.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [60, y - 2, 410, y + 14],
          Border: [0, 0, 0],
          A: { Type: 'Action', S: 'URI', URI: PDFString.of(url(value)) },
        }),
      ),
    )
  }
  for (let n = 0; n < 6; n++) {
    const sheet = pdf.addPage([612, 792])
    draw(sheet, n === 0 ? title : 'Methods and analysis', 700, 21)
    if (title === here && !n) {
      link(sheet, claim, 510, doi)
      link(sheet, claim2, 380, otherDoi)
    } else if (title === here && n === 5) {
      draw(sheet, 'References', 600, 17)
      draw(sheet, '[3] L. Reed. ' + there + '. 2024. doi:' + doi, 520)
      draw(sheet, '[4] S. Shah. ' + extra + '. 2025.', 460)
    } else {
      draw(
        sheet,
        revision
          ? 'Including all responses gave a score of 72 percent.'
          : 'Excluding skipped questions gave a score of 90 percent.',
        550,
      )
      draw(sheet, 'For page ' + (n + 1) + ', the sensitivity analysis used 100 responses.', 290)
    }
  }
  return Buffer.from(await pdf.save())
}
const first = await fixture(here)
const second = await fixture(there)
const updated = await fixture(there, true)
const additional = await fixture(extra)
await mkdir(join(root, 'Analysis'), { recursive: true })
await mkdir(join(root, 'Study'))
await writeFile(file, first)
await writeFile(paper, second)
await writeFile(join(root, 'Study', 'published.pdf'), updated)
await writeFile(other, additional)
const meta = (path, fields) =>
  writeFile(
    join(root, path, 'info.yaml'),
    stringify({
      tags: ['Methods'],
      type: 'article',
      ...fields,
    }),
  )
await meta('Analysis', {
  title: here,
  author: 'Kim, A.',
  year: '2025',
  files: ['analysis.pdf'],
  ref: 'kim2025',
  shelf_pdf_hash: hash(first),
})
await meta('Study', {
  title: there,
  author: 'Reed, L.',
  year: '2024',
  files: ['study.pdf', 'published.pdf'],
  ref: 'reed2024',
  doi,
  shelf_pdf_hash: hash(second),
})

const flags = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding']
const errors = []
const timeout = 12000
let ledge, reader, shelf, book
const capture = async (window, name) =>
  window.screenshot({ path: resolve('work/' + name + '.png'), scale: 'css' })
const open = (app, path) =>
  app.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), path)
async function toLedge(button) {
  await reader.evaluate(() => {
    globalThis.outbound = ''
  })
  await button.click()
  for (let i = 0; i < 100; i++) {
    const path = await reader.evaluate(() => globalThis.outbound)
    if (path) {
      await open(ledge, path)
      return path
    }
    await book.waitForTimeout(50)
  }
  throw Error('PaperPane did not send a document')
}
async function toPane(button) {
  await shelf.evaluate(() => {
    window.outbound = null
  })
  await button.click()
  await shelf.waitForFunction(() => window.outbound?.file)
  const path = await shelf.evaluate(() => window.outbound.file)
  await open(reader, path)
  return path
}
try {
  ledge = await electron.launch({
    args: ['.', '--hidden-shelf-test', ...flags],
    env: { ...process.env, PAPERLEDGE_TEST_PANE: '/usr/bin/paperpane' },
  })
  shelf = await ledge.firstWindow()
  shelf.setDefaultTimeout(timeout)
  shelf.on('pageerror', (e) => errors.push(e.message))
  await shelf.getByText('Your research library').waitFor()
  const home = await ledge.evaluate(({ app, dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    return app.getPath('userData')
  }, root)
  await shelf.getByRole('button', { name: /Open or create a library/ }).click()
  await shelf.locator('.row').filter({ hasText: here }).click()
  await shelf.evaluate(() =>
    window.shelf.on('opened', (v) => {
      window.outbound = v
    }),
  )
  const mainId = hash(file).slice(0, 32)
  reader = await electron.launch({
    cwd: pane,
    args: [pane, '--hidden-test', '--disable-frame-rate-limit', ...flags],
    env: { ...process.env, PAPERLEDGE_TEST_HOME: home },
  })
  book = await reader.firstWindow()
  book.setDefaultTimeout(timeout)
  book.on('pageerror', (e) => errors.push(e.message))
  await book.locator('.mainview .page').first().waitFor()
  await reader.evaluate(({ BrowserWindow, ipcMain, dialog }, other) => {
    const [window] = BrowserWindow.getAllWindows()
    const original = window.webContents.send.bind(window.webContents)
    window.webContents.send = (name, ...args) => {
      if (name === 'reading-test-open') {
        globalThis.outbound = args[0]
        return
      }
      return original(name, ...args)
    }
    globalThis.lookups = 0
    ipcMain.removeHandler('publication')
    ipcMain.handle('publication', () => {
      globalThis.lookups++
      throw Error('Offline test')
    })
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [other] })
  }, other)
  await open(reader, file)
  const firstLink = book.locator('.mainview .pdf-link[title="' + url(doi) + '"]')
  await firstLink.click()
  await book
    .locator('.citation-library')
    .getByRole('button', { name: /In PaperLedge/ })
    .waitFor()
  assert.equal(await reader.evaluate(() => globalThis.lookups), 0)
  assert.equal(await book.locator('.cardmeta small').first().innerText(), there)
  console.log('Used connected copy offline')
  assert.equal(await toLedge(book.locator('.citation-library button').first()), paper)
  await shelf.locator('.reading h2').filter({ hasText: there }).waitFor()
  await shelf.getByText(claim, { exact: true }).waitFor()
  await shelf.getByRole('button', { name: 'Open citing passage' }).waitFor()
  await shelf.getByRole('button', { name: 'Find citing papers' }).click()
  const citation = shelf.locator('.reading-citations .reading-source').first()
  await citation.waitFor()
  await shelf
    .locator('.reading-citations [role=status]')
    .filter({ hasText: '1 passage in 1 reference' })
    .waitFor()
  await shelf.waitForFunction(() => {
    const result = document.querySelector('.reading-citations .reading-source')
    if (!result) return false
    const { x, y, width, height } = result.getBoundingClientRect()
    return result.contains(document.elementFromPoint(x + width / 2, y + height - 6))
  })
  assert.match(await citation.innerText(), /Citation · p. 1/)
  assert.match(await citation.innerText(), /excluded skipped questions/)
  await capture(shelf, 'reading-citations')
  assert.equal(await toPane(citation.getByRole('button', { name: 'Open passage' })), file)
  await book.locator('.mainview [data-page="1"] .mark').first().waitFor()
  console.log('Found a citing sentence and private provenance')
  await book.locator('.mainview .pdf-link[title="' + url(otherDoi) + '"]').click()
  await book
    .getByRole('button', { name: /Choose a PDF/ })
    .first()
    .click()
  const save = book.locator('.citation-library button').filter({ hasText: 'Save to PaperLedge' })
  await save.waitFor()
  assert.equal(await toLedge(save), other)
  await shelf.getByText('Save from PaperPane', { exact: true }).waitFor()
  await shelf.getByText(claim2, { exact: true }).waitFor()
  assert.equal(await shelf.locator('dialog input[name=title]').inputValue(), extra)
  await shelf.getByRole('button', { name: 'Save reference' }).click()
  await shelf.locator('.reading h2').filter({ hasText: extra }).waitFor()
  await shelf.getByText(claim2, { exact: true }).waitFor()
  assert.equal(await shelf.locator('.row').count(), 3)
  console.log('Saved a sidebar PDF with its citing source')
  await book.locator('.titlebutton').click()
  await book.getByRole('button', { name: 'Related papers in PaperLedge…' }).click()
  await book.locator('.library-results button').filter({ hasText: there }).click()
  await book.locator('#reading-tab').filter({ hasText: there }).waitFor()
  await book.getByRole('tab', { name: here }).click()
  const listing = await readdir(root)
  assert.equal(listing.length, 3)
  const records = []
  for (const dir of listing) {
    const info = await readFile(join(root, dir, 'info.yaml'), 'utf8')

    assert.ok(!info.includes(claim) && !info.includes(claim2))
    records.push(parse(info))
  }
  assert.ok(records.some((row) => row.title === extra && row.doi === otherDoi))
  assert.deepEqual(await readFile(file), first)
  assert.deepEqual(await readFile(paper), second)
  // Both apps are still open. Disconnect using the real checkbox to make
  // sure a cached catalogue cannot outlive this preference change.
  await shelf.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = shelf.getByRole('heading', { name: 'PaperPane library links' }).locator('..')
  async function setLinks(enabled) {
    await settings.getByRole('checkbox', { checked: !enabled }).click()
    // The preference becomes effective after the desktop process has
    // finished removing or publishing the library catalogue.
    await settings.getByRole('checkbox', { checked: enabled }).waitFor()
    await book.waitForFunction(
      async ([id, value]) => (await window.paperPane.ledge.status(id)).connected === value,
      [mainId, enabled],
    )
  }
  await setLinks(false)
  assert.equal((await book.evaluate((id) => window.paperPane.ledge.status(id), mainId)).connected, false)
  assert.equal(
    await book.evaluate(([id, doi]) => window.paperPane.ledge.resolve({ doi }, id), [mainId, doi]),
    undefined,
  )
  const local = await readdir(join(home, 'Reading'))
  assert.ok(local.some((name) => name.startsWith('origin-')))
  assert.ok(!local.some((name) => /^(catalogue|sessions)-/.test(name)))
  await setLinks(true)
  assert.equal((await book.evaluate((id) => window.paperPane.ledge.status(id), mainId)).connected, true)
  await shelf.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  console.log('Reading details stayed private and originals were unchanged')
} catch (error) {
  if (shelf) await capture(shelf, 'reading-shelf-error').catch(() => {})
  if (book) await capture(book, 'reading-book-error').catch(() => {})
  console.error(errors)
  throw error
} finally {
  await reader?.close()
  await ledge?.close()
  await rm(testing, { recursive: true, force: true })
}
