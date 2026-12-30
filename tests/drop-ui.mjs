import { _electron as electron } from 'playwright'
import { mkdtemp, realpath, writeFile, readFile, rm, mkdir, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { Library } from '../desktop/library.cjs'

// Pause the response to one real file read so switching libraries while a
// PDF is being analysed is deterministic, even on a very fast machine.
function fixture(load) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Expected a hidden test window')
  const { ipcMain } = load('electron')
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (name, fn) =>
    handle(
      name,
      name === 'drop'
        ? async (...args) => {
            const result = await fn(...args)
            if (globalThis.holdNext) {
              globalThis.holdNext = false
              await new Promise((resolve) => {
                globalThis.resume = resolve
              })
            }
            return result
          }
        : fn,
    )
  load('./main.cjs')
}
const root = await mkdtemp(join(await realpath(tmpdir()), 'paperledge-drop-'))
const first = join(root, 'Field studies'),
  second = join(root, 'Working group')
async function pdfFile(name, title, line = 'A short article about coastal birds.') {
  const path = join(root, name)
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  pdf.setAuthor('A. Reed')
  pdf.addPage().drawText(line)
  const bytes = Buffer.from(await pdf.save())
  await writeFile(path, bytes)
  return { path, title, bytes }
}
async function check(folder, files) {
  const library = new Library(folder, { name: 'Reader', id: 'test' })
  await library.load()
  assert.equal(library.items.length, files.length)
  for (const file of files) {
    const item = library.items.find((item) => item.title === file.title)
    assert.ok(item, file.title)
    assert.equal(item.pdfs.length, 1)
    const copy = await library.pdf(item.id)
    assert.ok(copy.startsWith(folder + '/'))
    assert.deepEqual(await readFile(copy), file.bytes)
    assert.deepEqual(await readFile(file.path), file.bytes)
  }
}
let instance
try {
  await mkdir(first)
  await mkdir(second)
  const article = await pdfFile('Bird survey.pdf', 'Counting birds in spring')
  const next = await pdfFile('second.PDF', 'Birds on the estuary')
  const last = await pdfFile('café.pdf', 'The autumn survey')
  const late = await pdfFile('late.pdf', 'An interrupted drop')
  const bad = join(root, 'broken.pdf')
  await writeFile(bad, 'This file is not a PDF')
  const clip = join(root, 'article.shelfclip')
  await writeFile(
    clip,
    'elvet-paperledge://capture#' +
      Buffer.from(JSON.stringify({ title: 'Clipped page', url: 'https://example.org/clip' })).toString(
        'base64url',
      ),
  )
  const bootstrap = join(root, 'fixture.cjs')
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(bootstrap, `(${fixture})(require('node:module').createRequire(${main}))`)
  instance = await electron.launch({
    args: [
      bootstrap,
      '--hidden-shelf-test',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
    env: { ...process.env, TMPDIR: root },
  })
  const page = await instance.firstWindow()
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const session = await page.context().newCDPSession(page)
  async function drop(...files) {
    // Chromium supplies disk-backed File objects and clears the DataTransfer
    // after dispatch. A synthetic array wouldn't exercise either behaviour.
    const drag = (type) =>
      session.send('Input.dispatchDragEvent', {
        type,
        x: 445,
        y: 306,
        data: { items: [], files, dragOperationsMask: 1 },
      })
    await drag('dragEnter')
    await drag('dragOver')
    const overlay = page.locator('.drag')
    await overlay.waitFor()
    const library = page.locator('.nav-item.current span').first()
    if (await library.count()) assert.ok((await overlay.innerText()).includes(await library.innerText()))
    await drag('drop')
    await page.locator('.drag').waitFor({ state: 'hidden' })
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const status = (text) => page.getByRole('status').filter({ hasText: text }).waitFor()
  const openFolder = async (folder) => {
    await instance.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, folder)
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Open or create a library/ })
      .click()
  }
  await page.getByText('Your research library').waitFor()
  // With no library, the user chooses a destination before anything is saved.
  await drop(article.path)
  await openFolder(first)
  await page.getByRole('dialog').getByText('Add reference', { exact: true }).waitFor()
  assert.deepEqual(await readdir(first), [])
  await button('Close').click()
  await page.getByText('Add your first reference').waitFor()
  const bar = page.getByLabel('Message PaperLedge')
  await bar.fill('An unsent question')
  await bar.press('Escape')
  await drop(article.path)
  await status('Saved to Field studies')
  await page.locator('.record h2').filter({ hasText: article.title }).waitFor()
  assert.equal(await bar.inputValue(), 'An unsent question')
  assert.equal(await page.locator('.candidate,dialog').count(), 0)
  await check(first, [article])
  await drop(article.path)
  await status('Already in this library')
  await check(first, [article])
  await button('Notes').click()
  const note = page.getByLabel('Your note', { exact: true })
  await note.fill('Do not discard my note')
  await drop(next.path, bad, last.path, article.path)
  await status(/Copied 2 PDFs.*1 already.*broken.pdf/)
  assert.equal(await note.inputValue(), 'Do not discard my note')
  await check(first, [article, next, last])
  await button('Save note').click()
  await status('Note saved')
  await drop(clip)
  await page.getByRole('dialog').getByText('Save from Safari').waitFor()
  await button('Close').click()
  await button('Connect a library').click()
  await openFolder(second)
  await page.getByText('Add your first reference').waitFor()
  await instance.evaluate(() => {
    globalThis.holdNext = true
  })
  await drop(late.path)
  await instance.evaluate(async () => {
    for (let i = 0; i < 200 && !globalThis.resume; i++) await new Promise((done) => setTimeout(done, 20))
    if (!globalThis.resume) throw Error('Expected a paused drop')
  })
  await button('Field studies').click()
  await page.locator('.row').first().waitFor()
  await instance.evaluate(() => {
    globalThis.resume()
  })
  await status(/Library changed/)
  await check(first, [article, next, last])
  assert.deepEqual(await readdir(second), [])
  assert.deepEqual(await readFile(late.path), late.bytes)
  // A DOI link with a query string still identifies the existing record.
  const journal = new Library(first, { name: 'Reader', id: 'test' })
  const doi = '10.1234/shore.birds'
  const title = 'Field notes on northern shorebirds'
  const prior = await journal.add({ title, doi })
  const supplement = await pdfFile(
    'field-survey.pdf',
    'The publisher title',
    'https://doi.org/' + doi + '?via=link',
  )
  await drop(supplement.path)
  await status('Attached the PDF to the existing reference')
  await journal.load()
  assert.equal(journal.get(prior.id).title, title)
  await check(first, [article, next, last, { ...supplement, title }])
  assert.deepEqual(errors, [])
  console.log(
    'Verified Finder drops, unchanged originals, duplicates, missing attachments, mixed batches, drafts, Safari review and real library switches.',
  )
} finally {
  await instance?.close()
  await rm(root, { recursive: true, force: true })
}
