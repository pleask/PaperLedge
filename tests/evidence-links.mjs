// Run with both applications built. The model and OS dispatch are local
// fixtures. Both renderers, extraction, IPC, tab routing and highlights are real.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { _electron as electron } from 'playwright'
import { prepareSnapshot } from '../desktop/archive.cjs'
import { Library } from '../desktop/library.cjs'

const question = 'Why did accuracy fall from 90% to 72%?'
const original = 'We excluded the 50 unanswered questions when computing accuracy.'
const replication = 'We counted all 50 unanswered questions as errors.'
const abstract = 'Accuracy estimates depend on how omissions are scored.'
const repeated = 'Accuracy was checked independently by two reviewers.'
const clip = 'Accuracy checks included a second independent review.'
const quotations = [original, replication, abstract, repeated, clip]
const pane = resolve(process.env.PAPERPANE || '../PaperPane')
const root = await mkdtemp(resolve('work/evidence-library-'))
const library = join(root, 'Experiments')
const fixture = join(root, 'fixture.cjs')

function startFixture(load, quotations) {
  if (!process.argv.includes('--hidden-shelf-test')) throw Error('Expected a hidden test window')
  const { app, session } = load('electron')
  const external = (globalThis.external = [])
  app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest(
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
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    async request({ schema, prompt }) {
      if (!schema.properties.action) throw Error('Expected the research loop')
      const { evidence, steps, catalogue } = JSON.parse(prompt.slice(prompt.indexOf('{')))
      if (!steps.length) {
        if (catalogue.length) throw Error('Unrequested catalogue records')
        return { action: 'refine', question: '' }
      }
      if (steps.length === 1)
        return {
          action: 'read',
          matches: catalogue.map((record) => record.index),
          question: 'accuracy unanswered questions errors reviewers scoring',
        }
      const quotes = quotations.map((text) => {
        const found = evidence.find((entry) => entry.text.includes(text))
        if (!found || found.target || found.id) throw Error('Unexpected evidence for ' + text)
        return { number: found.number, text }
      })
      const [a, b, c, d, e] = quotes.map(({ number }) => '[' + number + ']')
      return {
        action: 'answer',
        answer:
          'The first study excluded unanswered questions ' +
          a +
          '. The replication counted them as errors ' +
          b +
          ', changing the denominator ' +
          c +
          '. The results also had two reviewers ' +
          d +
          ' ' +
          e +
          '.',
        citations: quotes.map(({ number }) => number),
        quotes,
      }
    },
  })
  load('./main.cjs')
}

async function prepare() {
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(
    fixture,
    '(' +
      startFixture +
      ')(require("node:module").createRequire(' +
      main +
      '), ' +
      JSON.stringify(quotations) +
      ')',
  )
  await mkdir(library)
  const lib = new Library(library, { id: 'alice', name: 'Alice' })
  const paper = { title: 'Measuring question answering accuracy', author: 'Amelie Lind', year: '2024' }
  const pdf = await PDFDocument.create()
  for (let i = 1; i <= 12; i++) {
    const sheet = pdf.addPage([612, 792])
    sheet.drawText(paper.title, { x: 65, y: 720, size: 18 })
    sheet.drawText('Results, page ' + i, { x: 65, y: 690, size: 12 })
    if (i === 8) {
      sheet.drawText('Each participant completed the same set of questions.', {
        x: 65,
        y: 470,
        size: 12,
      })
      sheet.drawText('Scoring. ' + original + ' See Table 4.', { x: 65, y: 445, size: 12 })
      sheet.drawText('Across all groups, 180 out of 200 responses were correct.', {
        x: 65,
        y: 420,
        size: 12,
      })
    }
    if (i === 10) {
      // The sentence is unique within each 1,250-character evidence block,
      // but ambiguous when the reader sees the full page.
      sheet.drawText(repeated, { x: 65, y: 655, size: 12 })
      for (let j = 0; j < 22; j++)
        sheet.drawText('The response log was recorded in the protocol and remains on file.', {
          x: 65,
          y: 635 - 20 * j,
          size: 12,
        })
      sheet.drawText(repeated, { x: 65, y: 170, size: 12 })
    }
  }
  const bytes = Buffer.from(await pdf.save())
  const result = await lib.add(paper, bytes)
  const file = await lib.pdf(result.id)
  const web = {
    title: 'A replication with a revised scoring protocol',
    author: 'Aaron Patel and Helen Chen',
    year: '2025',
    url: 'https://example.org/study',
  }
  const html =
    '<article><h1>Replication</h1>' +
    '<p>The same participants took part in the second study.</p>'.repeat(80) +
    '<p id="measures">Scoring. ' +
    replication.replace('errors.', '<em>errors</em>.') +
    ' This gave 180 correct responses out of 250 questions.</p>' +
    '<p>Full estimates follow in the appendix.</p>'.repeat(8) +
    '</article>'
  const archive = await prepareSnapshot({ html }, web)
  const saved = await lib.add(web, null, clip, archive)
  const snapshot = await lib.snapshot(saved.id)
  await lib.add({
    title: 'Guidance on reporting omissions',
    author: 'Robin Hill',
    year: '2023',
    abstract,
  })
  return { file, bytes, snapshot, html: archive.html }
}

const errors = []
let ledge, reader, shelf, book, home
const shot = async (page, name) => {
  await page.waitForTimeout(140)
  await page.screenshot({ scale: 'css', path: resolve('work/evidence-' + name + '.png') })
}
const capture = (e) => errors.push(e.message)
const inline = (index) => shelf.locator('.inline-evidence').nth(index)
const theme = async (app, page, colorScheme, width) => {
  await page.emulateMedia({ colorScheme })
  await app.evaluate(
    ({ nativeTheme, BrowserWindow }, { colorScheme, width }) => {
      nativeTheme.themeSource = colorScheme
      const [window] = BrowserWindow.getAllWindows()
      if (window.isVisible()) throw Error('Expected a hidden test window')
      window.setSize(width, 780)
    },
    { colorScheme, width },
  )
}
async function answer(hasPane) {
  ledge = await electron.launch({
    args: [
      fixture,
      '--hidden-shelf-test',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
    env: {
      ...process.env,
      TMPDIR: root,
      PAPERLEDGE_TEST_PANE: hasPane ? '/Applications/PaperPane.app' : '',
    },
  })
  shelf = await ledge.firstWindow()
  shelf.on('pageerror', capture)
  shelf.setDefaultTimeout(11000)
  home = await ledge.evaluate(({ app, dialog }, library) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [library] })
    return app.getPath('userData')
  }, library)
  assert.ok(home.startsWith(root + '/elvet-test-'))
  await theme(ledge, shelf, hasPane ? 'light' : 'dark', 1140)
  await shelf.getByRole('button', { name: /Open or create a library/ }).click()
  await shelf.getByText('Measuring question answering accuracy', { exact: true }).first().waitFor()
  await shelf.evaluate(() => {
    window.shelf.on('opened', (value) => (window.lastFile = value))
  })
  const draft = shelf.getByLabel('Message PaperLedge')
  await draft.fill(question)
  await draft.press('Escape')
  await draft.press('Enter')
  await inline(4).waitFor()
  assert.equal(await shelf.locator('.inline-evidence').count(), 5)
  assert.deepEqual(await ledge.evaluate(() => globalThis.external), [])
}
async function open(button, expected) {
  await shelf.evaluate(() => (window.lastFile = null))
  await button.click()
  await shelf.waitForFunction(() => window.lastFile?.file)
  const file = await shelf.evaluate(() => window.lastFile.file)
  assert.equal(file, expected)
  if (!reader) {
    reader = await electron.launch({
      cwd: pane,
      args: [pane, '--hidden-test', '--disable-frame-rate-limit', file],
      env: { ...process.env, TMPDIR: root, PAPERLEDGE_TEST_HOME: home },
    })
    book = await reader.firstWindow()
    book.on('pageerror', capture)
    book.setDefaultTimeout(11000)
    await theme(reader, book, 'light', 1240)
  } else
    await reader.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), file)
}
async function checkPassage(pdf, compare) {
  const view = book.locator('.ledge-passages:visible')
  const quote = pdf ? original : replication
  await view.locator('blockquote').first().filter({ hasText: quote }).waitFor()
  assert.equal(await view.locator('h2').textContent(), question)
  assert.deepEqual(
    await view.locator('blockquote').allTextContents(),
    compare ? [quote, pdf ? replication : original] : [quote],
  )
  await book.waitForFunction(
    ([pdf, quote]) => {
      const mark = Array.from(document.querySelectorAll('.mainview .mark')).find((el) => el.offsetHeight)
      if (!mark) return false
      const box = mark.getBoundingClientRect()
      const view = mark.closest('.mainview')
      const bounds = view.getBoundingClientRect()
      if (box.top < bounds.top || box.bottom > bounds.bottom || box.width < 5) return false
      if (pdf) {
        const page = mark.closest('[data-page="8"]')
        const text = Array.from(page?.querySelectorAll('.textLayer[data-typeset] span') ?? []).find(
          (span) => span.textContent.includes(quote),
        )?.firstChild
        if (!text) return false
        const index = text.textContent.indexOf(quote)
        const range = document.createRange()
        range.setStart(text, index)
        range.setEnd(text, index + quote.length)
        const exact = range.getBoundingClientRect()
        return Math.abs(exact.left - box.left) < 1 && Math.abs(exact.right - box.right) < 1
      }
      const expected = Array.from(view.querySelectorAll('.web-content [data-pp-row]'))
        .find((row) => row.textContent.includes(quote))
        ?.getBoundingClientRect()
      return (
        expected &&
        view.scrollTop > view.clientHeight &&
        box.bottom >= expected.top &&
        box.top <= expected.bottom
      )
    },
    [pdf, quote],
  )
  const saved = await book.evaluate(() => JSON.stringify(localStorage))
  for (const privateText of [question, ...quotations]) assert.equal(saved.includes(privateText), false)
  assert.deepEqual(await readdir(join(home, 'NoteLocations')), [])
}

try {
  const { file, bytes, snapshot, html } = await prepare()
  await answer(true)
  await shot(shelf, 'answer')
  await inline(2).click()
  assert.equal(await shelf.locator('details.source[open] mark').textContent(), abstract)
  await shot(shelf, 'abstract')
  await open(inline(0), file)
  await checkPassage(true, false)
  await shot(book, 'pdf')
  await book.getByRole('button', { name: 'Question from PaperLedge' }).click()
  await book.locator('.ledge-passages').waitFor({ state: 'hidden' })
  await shelf.getByRole('button', { name: 'Compare passages' }).click()
  const dialog = shelf.locator('dialog[open] .compare-evidence')
  assert.equal(await dialog.locator('.evidence-question').textContent(), question)
  assert.deepEqual(await dialog.locator('mark').allTextContents(), [original, replication])
  const first = dialog.locator('section').first()
  await first.getByRole('button', { name: 'Show surrounding text' }).click()
  assert.match(await first.locator('.compare-text').innerText(), /See Table 4/)
  await first.getByRole('button', { name: 'Quote only' }).click()
  assert.equal(await first.locator('.compare-scroll').innerText(), original)
  const picker = dialog.getByLabel('Second passage')
  await picker.selectOption({ index: 2 })
  assert.deepEqual(await dialog.locator('mark').allTextContents(), [original, abstract])
  await picker.selectOption({ index: 1 })
  await shot(shelf, 'compare')
  await open(
    dialog
      .locator('section')
      .first()
      .getByRole('button', { name: /in PaperPane/ }),
    file,
  )
  await checkPassage(true, true)
  await shot(book, 'paired')
  await theme(ledge, shelf, 'dark', 960)
  await shot(shelf, 'compare-dark')
  await open(
    dialog
      .locator('section')
      .last()
      .getByRole('button', { name: /in PaperPane/ }),
    snapshot,
  )
  await checkPassage(false, true)
  await theme(reader, book, 'dark', 1060)
  await checkPassage(false, true)
  await shot(book, 'snapshot')
  await book.getByRole('button', { name: 'Close PaperLedge evidence' }).click()
  await book.locator('.ledge-evidence:visible').waitFor({ state: 'hidden' })
  await shelf.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await inline(0).waitFor()
  await open(inline(3), file)
  const warning = book.locator('.ledge-passages:visible small')
  await warning.filter({ hasText: /page 10.*unique match/ }).waitFor()
  await book.waitForFunction(() => document.getElementById('page-input')?.value === '10')
  const layer = book.locator('.mainview [data-page="10"] .textLayer[data-typeset]:visible')
  assert.equal((await layer.textContent()).split(repeated).length, 3)
  assert.equal(await book.locator('.mainview .mark:visible').count(), 0)
  await shot(book, 'ambiguous')
  assert.deepEqual(await readFile(file), bytes)
  assert.equal(await readFile(snapshot, 'utf8'), html)
  await writeFile(file, Buffer.concat([bytes, Buffer.from('\n% changed')]))
  await shelf.evaluate(() => (window.lastFile = null))
  await inline(0).click()
  await shelf
    .getByRole('alert')
    .filter({ hasText: /source has changed/ })
    .waitFor()
  assert.equal(await shelf.evaluate(() => window.lastFile), null)
  await writeFile(file, bytes)
  console.log(
    'Verified the PDF, saved article, question, comparison, stale-source check and private handoff.',
  )
  await reader.close()
  reader = null
  await ledge.close()
  ledge = null
  await answer(false)
  await inline(0).click()
  assert.equal(await shelf.locator('details.source[open] mark').textContent(), original)
  assert.equal(await shelf.getByRole('button', { name: /in PaperPane/ }).count(), 0)
  assert.equal(await shelf.evaluate(() => window.lastFile), undefined)
  await shelf.getByRole('button', { name: /View reference/ }).click()
  await inline(0).waitFor({ state: 'hidden' })
  await shelf.getByRole('button', { name: 'Show chat' }).click()
  await inline(4).click()
  await shelf.locator('details.source[open]').getByRole('button', { name: 'View notes' }).click()
  await shelf.locator('.reading-notes').filter({ hasText: clip }).waitFor()
  assert.equal(await shelf.evaluate(() => window.lastFile), undefined)
  assert.deepEqual(errors, [])
  console.log('Without PaperPane, citations expand locally and keep their reference links.')
} catch (error) {
  if (shelf) await shot(shelf, 'failure-ledge').catch(() => {})
  if (book) await shot(book, 'failure-pane').catch(() => {})
  throw error
} finally {
  await reader?.close()
  await ledge?.close()
  await rm(root, { force: true, recursive: true })
}
