// The apps communicate via actual private request files. Only OS dispatch,
// and the folder picker are simulated.
import { _electron as electron } from 'playwright'
import { PDFDocument, PDFString } from 'pdf-lib'
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { resolve, join, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { stringify } from 'yaml'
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
const question = 'Would counting skipped items change the result?'
const reason = 'Use the alternative denominator in the replication.'
const draft = 'How do the two definitions compare?'
const reminder = 'Review the revised metric for the methods section.'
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
  const libraryId = hash(root)
  const session = () =>
    shelf.evaluate(
      async (key) => (await window.shelf.call('readingHistory', key)).value?.data,
      libraryId,
    )
  const mainId = hash(file).slice(0, 32)
  const itemId = hash(root + '\0Analysis')
  // The reader writes history asynchronously. Await the actual IPC reply
  // on each poll so a pending promise cannot satisfy the condition.
  async function waitForSession(matches) {
    const until = Date.now() + timeout
    do {
      const row = (await session())?.[itemId]
      if (row && matches(row)) return row
      await delay(50)
    } while (Date.now() < until)
    assert.fail('Timed out waiting for reading history: ' + matches)
  }
  reader = await electron.launch({
    cwd: pane,
    args: [pane, '--hidden-test', '--disable-frame-rate-limit', ...flags],
    env: { ...process.env, PAPERLEDGE_TEST_HOME: home },
  })
  book = await reader.firstWindow()
  book.setDefaultTimeout(timeout)
  book.on('pageerror', (e) => errors.push(e.message))
  await book.locator('.mainview .page').first().waitFor()
  await book.evaluate(
    ({ id, uid, question }) => {
      const study = {
        status: 'stopped',
        progress: 'Search stopped.',
        mainId: id,
        question,
        follow: false,
        evidence: [],
        findings: [],
        sources: [],
      }
      const item = {
        id,
        uid,
        fold: true,
        to: { page: 0, y: 0, label: question, kind: 'page' },
        at: { page: 0, y: 0 },
        zoom: 1,
        excerpt: '',
        study,
      }
      localStorage.setItem(
        'paperpane.v2:' + id,
        JSON.stringify({
          position: { page: 0, y: 0 },
          zoom: 1,
          items: [item],
          show: true,
          chronological: true,
        }),
      )
    },
    { id: mainId, uid: randomUUID(), question },
  )
  await open(reader, file)

  await book
    .locator('main[data-book="' + mainId + '"] .mainview .page[data-ready=true]')
    .first()
    .waitFor()
  await shelf.getByRole('button', { name: 'Reading', exact: true }).click()
  await shelf.getByRole('button', { name: 'Add reason' }).click()
  await shelf.getByLabel('Reason for saving').fill(reason)
  await shelf.getByRole('button', { name: 'Save reason' }).click()
  await shelf.getByText(reason).waitFor()
  await book.locator('#page-input').fill('4')
  await book.locator('#page-input').press('Enter')
  const saved = await waitForSession((row) => row.page === 3 && row.questions.length === 1)
  assert.equal(saved.questions[0].text, question)

  await open(reader, paper)
  await book.locator('#reading-tab').filter({ hasText: there }).waitFor()
  await book.getByRole('tab', { name: here }).click()
  await shelf.evaluate(() => window.dispatchEvent(new Event('focus')))
  await shelf.locator('.nav-item').filter({ hasText: 'Continue reading' }).click()
  const librarySearch = shelf.getByRole('searchbox', { name: 'Search library' })
  const sort = shelf.getByRole('combobox', { name: 'Sort' }).locator('option:checked')
  await shelf.locator('.row').filter({ hasText: here }).waitFor()
  assert.equal(await sort.innerText(), 'Last read')
  await librarySearch.fill('unrelated title xyzzypq')
  await shelf.getByText('No matches', { exact: true }).waitFor()
  assert.equal(await sort.innerText(), 'Relevance')
  await librarySearch.fill('scoring incomplete')
  await shelf.locator('.row').filter({ hasText: here }).waitFor()
  await librarySearch.press('Escape')
  assert.equal(await sort.innerText(), 'Last read')
  await shelf.locator('.row').filter({ hasText: here }).click()
  await shelf.getByRole('button', { name: new RegExp(question.slice(0, 25)) }).waitFor()
  await capture(shelf, 'reading-progress')
  // Close the whole reading session without quitting the app. The guide
  // remains open and does not belong to this library.
  await waitForSession((row) => row.questions.length === 1)
  await book.getByRole('tab', { name: /Reading a paper out of order/ }).click()
  for (const title of [here, there]) {
    const row = book.locator('.document-tab').filter({ hasText: title })
    await row.locator('.tab-close').click()
  }
  assert.equal(await book.getByRole('tab').count(), 1)
  assert.equal(
    await toPane(shelf.getByRole('button', { name: new RegExp(question.slice(0, 25)) })),
    file,
  )
  await book.locator('.answer-view .stack-body').waitFor()
  await book.getByRole('tab', { name: there }).waitFor()
  assert.equal(await book.locator('#page-input').inputValue(), '4')
  await book.getByRole('button', { name: 'Mark question resolved in PaperLedge' }).click()
  await waitForSession((row) => row.questions.length === 0)
  console.log('Resumed page, related tabs, sidebar and a flagged question')
  await book.getByRole('textbox', { name: 'Question', exact: true }).fill(draft)
  await book.getByLabel('Follow citations').uncheck()
  await waitForSession((row) => row.questions[0]?.draft)
  await shelf.evaluate(() => window.dispatchEvent(new Event('focus')))
  const pending = shelf.getByRole('button', { name: /Draft · How do the two definitions/ })
  await pending.waitFor()
  await book.getByRole('tab', { name: there }).click()
  await book.locator('.document-tab').filter({ hasText: here }).locator('.tab-close').click()
  assert.equal(await toPane(pending), file)
  // The other tab has an empty question field until the resumed PDF opens.
  const resumed = book.locator('main[data-book="' + mainId + '"]')
  const field = resumed.getByRole('textbox', { name: 'Question', exact: true })
  await field.waitFor()
  assert.equal(await field.inputValue(), draft)
  assert.equal(await resumed.getByLabel('Follow citations').isChecked(), false)
  assert.equal(await resumed.locator('.answer-view').count(), 1)
  await field.fill('')
  console.log('Restored unsent draft and its citation setting without submission')
  const listing = await readdir(root)
  assert.equal(listing.length, 2)
  for (const dir of listing) {
    const info = await readFile(join(root, dir, 'info.yaml'), 'utf8')
    assert.ok(
      !info.includes(reason) &&
        !info.includes(question) &&
        !info.includes(claim2) &&
        !info.includes(draft) &&
        !info.includes(reminder),
    )
  }
  assert.deepEqual(await readFile(file), first)
  assert.deepEqual(await readFile(paper), second)
  assert.equal(basename((await session())[itemId].document), 'analysis.pdf')
  // Both apps are still open. Disconnect using the real checkbox to make
  // sure a cached catalogue cannot outlive this preference change.
  await shelf.getByRole('button', { name: 'Settings', exact: true }).click()
  const links = shelf.getByRole('checkbox', { name: 'Match references and remember reading sessions' })
  await links.click()
  await shelf.locator('.nav-item').filter({ hasText: 'Continue reading' }).waitFor({ state: 'hidden' })
  assert.equal(await links.isChecked(), false)
  assert.equal(await session(), undefined)
  assert.equal((await book.evaluate((id) => window.paperPane.ledge.status(id), mainId)).connected, false)
  const local = await readdir(join(home, 'Reading'))
  assert.ok(local.some((name) => name.startsWith('origin-')))
  assert.ok(!local.some((name) => /^(catalogue|sessions)-/.test(name)))
  await links.click()
  await shelf.locator('.nav-item').filter({ hasText: 'Continue reading' }).waitFor()
  assert.equal((await book.evaluate((id) => window.paperPane.ledge.status(id), mainId)).connected, true)
  await shelf.keyboard.press('Escape')
  await shelf.getByRole('button', { name: 'Reading', exact: true }).click()
  await shelf.locator('.row').filter({ hasText: here }).click()
  await shelf.getByText(reason, { exact: true }).waitFor()
  console.log('Turning links off cleared sessions and library matches and preserved the private reason')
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
