// Integration test with the built PaperPane checkout. Only the macOS dispatch
// is simulated. The two apps, local handoff, markup, PDF and web views are real.
import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import assert from 'node:assert/strict'
import { annotationsMarkdown, notesMarkdown } from '../desktop/zotero-text.cjs'
import { hash } from '../desktop/library.cjs'

const pane = resolve(process.env.PAPERPANE || '../PaperPane')
const root = await mkdtemp(resolve('work/note-library-'))
const dir = join(root, 'Field notes')
const filename = 'Trial (révision 2).pdf'.normalize('NFD')
const path = join(dir, filename)
const html =
  '<main><h1>Technical appendix</h1>' +
  '<p>This section is only included in the web edition of the study.</p>'.repeat(80) +
  '<p id="late">An annotation near the end of the article.</p></main>'
const label = 'Measuring the effect of independent review'
const pdf = await PDFDocument.create()
for (let i = 0; i < 12; i++) {
  const sheet = pdf.addPage([612, 792])
  sheet.drawText(label, { x: 65, y: 720, size: 18 })
  sheet.drawText('Page ' + (i + 1), { x: 65, y: 690, size: 12 })
  sheet.drawText('A second review changed the outcome in 23 cases.', { x: 65, y: 460, size: 14 })
  sheet.drawText('The control group received a single review.', { x: 65, y: 220, size: 14 })
}
const data = Buffer.from(await pdf.save())
const mark = (key, page, comment, y = 460, extra = {}) => ({
  type: 'annotation',
  key,
  createdBy: 'Robin',
  dateAdded: '2026-10-17 13:44:04',
  parent: 2,
  annotation: {
    parentItemID: 2,
    color: '#ffd400',
    pageLabel: String(page - 1),
    type: 2,
    position: JSON.stringify({ pageIndex: page, rects: [[65, y, 81, y + 16]] }),
    comment,
    ...extra,
  },
})
const archive = {
  entry: 'PAPER001',
  attachments: [
    { file: filename, key: 'TRIAL001', sha256: hash(data) },
    { file: 'appendix.html', key: 'WEBPAGE1', sha256: hash(html) },
  ],
  records: [
    { type: 'article', itemID: 1, key: 'PAPER001', fields: { title: label } },
    { type: 'attachment', itemID: 2, key: 'TRIAL001', parent: 1, fields: { title: 'Article' } },
    { type: 'attachment', itemID: 3, key: 'WEBPAGE1', parent: 1, fields: { title: 'Appendix' } },
    mark('REVIEW01', 7, '**Check the denominator.** Were all the cases reviewed?', 460, {
      type: 1,
      text: 'A second review changed the outcome in 23 cases.',
      position: JSON.stringify({ pageIndex: 7, rects: [[65, 456, 380, 474]] }),
    }),
    mark('REVIEW02', 7, 'This is the comparison we need for the literature review.', 220, {
      color: '#a295ed',
    }),
    {
      type: 'annotation',
      key: 'WEBNOTE1',
      createdBy: 'Jess',
      parent: 3,
      annotation: {
        type: 2,
        parentItemID: 3,
        comment: 'See the final web-only note.',
        position: JSON.stringify({ type: 'CssSelector', value: '#late' }),
      },
    },
    {
      type: 'note',
      parent: 1,
      itemID: 6,
      key: 'NOTES002',
      createdBy: 'Avery',
      note: {
        note: '<p>See <a href="zotero://open-pdf/library/items/TRIAL001?page=2&amp;annotation=REVIEW02">the control group</a> for details.</p>',
      },
    },
  ],
}
const owner = '1'.repeat(24),
  peerFile = filename + '.paperpane-' + owner + '.json'
const peer = {
  format: 'paperpane/1',
  owner,
  author: 'Avery',
  sha256: hash(data),
  notes: [
    {
      id: randomUUID(),
      colour: 'Sage',
      created: 1700000000000,
      updated: 1700000000000,
      pinned: false,
      text: 'Use this **separate** finding.',
      quote: 'Third check',
      to: { kind: 'page', page: 3, y: 0.3, label: 'Page 4' },
    },
  ],
}
await mkdir(dir)
const annotations = annotationsMarkdown(archive.records)
await Promise.all(
  Object.entries({
    'info.yaml':
      'title: ' +
      label +
      '\nfiles: [' +
      JSON.stringify(filename) +
      ', appendix.html]\nnotes: ["Zotero annotations.md", "Zotero notes.md"]\nzotero_key: PAPER001\n',
    [filename]: data,
    'appendix.html': html,
    '.zotero.json': JSON.stringify(archive),
    'Zotero annotations.md': annotations,
    'Zotero notes.md': notesMarkdown(archive.records),
    [peerFile]: JSON.stringify(peer),
  }).map(([name, body]) => writeFile(join(dir, name), body)),
)
let ledge, reader, shelf, book
const errors = []
const capture = (e) => errors.push(e.message)
const setup = async (hasPane) => {
  ledge = await electron.launch({
    args: ['.', '--hidden-shelf-test'],
    env: { ...process.env, PAPERLEDGE_TEST_PANE: hasPane ? '/Applications/PaperPane.app' : '' },
  })
  shelf = await ledge.firstWindow()
  shelf.setDefaultTimeout(7500)
  shelf.on('pageerror', capture)
  await shelf.getByText('Your research library').waitFor()
  await ledge.evaluate(({ dialog }, lib) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [lib] })
  }, root)
  await shelf.getByRole('button', { name: /Open or create a library/ }).click()
  await shelf.locator('.note-badge').click()
  await shelf.locator('.reading-mark').first().waitFor()
  await shelf.evaluate(() => {
    window.shelf.on('opened', (v) => (window.lastFile = v))
  })
}
const theme = async (app, mode) => {
  // Playwright sets a media override on Electron windows by default.
  const page = await app.firstWindow()
  await page.emulateMedia({ colorScheme: mode })
  await page.waitForFunction(
    (mode) => getComputedStyle(document.documentElement).colorScheme === mode,
    mode,
  )
  await app.evaluate(({ nativeTheme, BrowserWindow }, mode) => {
    nativeTheme.themeSource = mode
    const [w] = BrowserWindow.getAllWindows()
    if (w.isVisible()) throw Error('Unexpected visible test window')
    w.setSize(mode === 'dark' ? 1020 : 1270, 756)
  }, mode)
}
const shot = async (page, name) => {
  await page.waitForTimeout(160)
  await page.screenshot({ scale: 'css', path: resolve('work/notes-' + name + '.png') })
}
const launch = async (link) => {
  await shelf.evaluate(() => (window.lastFile = null))
  await link.click()
  await shelf.waitForFunction(() => window.lastFile?.file)
  const { file } = await shelf.evaluate(() => window.lastFile)
  if (!reader) {
    const home = await ledge.evaluate(({ app }) => app.getPath('userData'))
    reader = await electron.launch({
      cwd: pane,
      args: [pane, '--hidden-test', file],
      env: { ...process.env, PAPERLEDGE_TEST_HOME: home },
    })
    book = await reader.firstWindow()
    book.on('pageerror', capture)
    book.setDefaultTimeout(9000)
    await theme(reader, 'light')
  } else await reader.evaluate(({ app }, f) => app.emit('open-file', { preventDefault() {} }, f), file)
  return file
}
const pin = async (needle, n) => {
  await book.waitForFunction(
    ([needle, n]) => {
      const pin = document.querySelector('.mainview .note-pin.linked-note')
      if (!pin || !pin.getAttribute('aria-label').includes(needle)) return false
      const box = pin.getBoundingClientRect(),
        reader = pin.closest('.mainview'),
        view = reader.getBoundingClientRect()
      if (n !== null) {
        if (+pin.closest('[data-page]')?.dataset.page !== n) return false
      } else {
        // A saved article has no page numbers. Check that PaperPane revealed
        // the actual selector target, including its matching note pin.
        const end = reader.querySelector('.web-content [data-pp-anchor="late"]')
        const rect = end?.getBoundingClientRect()
        if (
          !rect ||
          reader.scrollTop < reader.clientHeight ||
          rect.top < view.top ||
          rect.bottom > view.bottom + 1 ||
          box.top > rect.bottom + 8 ||
          box.bottom < rect.top - 8
        )
          return false
      }
      return (
        box.top >= view.top &&
        box.bottom <= view.bottom &&
        box.left >= view.left &&
        box.right <= view.right
      )
    },
    [needle, n],
  )
}
const markLink = (i) => shelf.locator('.reading-mark').nth(i).getByRole('link')
const action = (name) => shelf.getByRole('button', { name, exact: true }).click()
try {
  await setup(true)
  await theme(ledge, 'light')
  assert.equal(await shelf.locator('.reading-mark').count(), 4)
  assert.equal(
    await shelf.locator('.reading-mark strong').filter({ hasText: 'Check the denominator.' }).count(),
    1,
  )
  assert.equal(await markLink(0).innerText(), 'p. 6')
  assert.match(await markLink(0).getAttribute('title'), /PDF page 8/)
  await shot(shelf, 'light')
  assert.equal(await launch(markLink(0)), path)
  await pin('denominator', 8)
  await shot(book, 'highlight')
  await launch(markLink(1))
  await pin('comparison', 8)
  await launch(markLink(3))
  await pin('separate', 4)
  console.log(
    'The same printed page label reached two different annotations on PDF page 8. A shared note linked to page 4.',
  )
  await theme(ledge, 'dark')
  await theme(reader, 'dark')
  await shelf.locator('.notes').evaluate((el) => {
    el.scrollTop = 0
  })
  await shot(shelf, 'dark')
  await launch(shelf.getByRole('link', { name: 'the control group', exact: true }))
  await pin('comparison', 8)
  await launch(markLink(2))
  await pin('web-only', null)
  const target = book.locator('.mainview.web-view .web-content [data-pp-anchor="late"]')
  assert.equal(await target.innerText(), 'An annotation near the end of the article.')
  await shot(book, 'web')
  await theme(reader, 'light')
  await pin('web-only', null)
  console.log('Original Zotero link and saved web selector resolved in PaperPane.')
  await action('Add note')
  const field = shelf.getByLabel('Your note', { exact: true })
  await field.fill('## Reading group\n\nRevisit the **control** group on ')
  await action('Link page')
  await shelf.getByLabel('PDF page', { exact: true }).fill('10')
  await action('Insert')
  const draft = await field.inputValue()
  assert.match(draft, /\.pdf#page=10\)/)
  await action('Save note')
  await shelf.getByRole('heading', { name: 'Reading group' }).waitFor()
  assert.equal(await field.count(), 0)
  const own = shelf.locator('.own-note')
  await launch(own.getByRole('link', { name: 'p. 10' }))
  await book.waitForFunction(() => document.querySelector('#page-input')?.value === '10')
  await action('Edit note')
  assert.equal(await field.inputValue(), draft)
  await action('Cancel')
  await shot(shelf, 'own')
  assert.equal(await readFile(join(dir, 'Zotero annotations.md'), 'utf8'), annotations)
  assert.deepEqual(await readFile(path), data)
  const locationDir = await ledge.evaluate(({ app }) => app.getPath('userData'))
  assert.deepEqual(await readdir(join(locationDir, 'NoteLocations')), [])
  await ledge.close()
  ledge = null
  await setup(false)
  assert.equal(await shelf.locator('.reading-mark .mark-link, .own-note [role=link]').count(), 0)
  assert.equal(await shelf.locator('.reading-mark').count(), 4)
  assert.equal(
    await shelf.locator('.reading-mark strong').filter({ hasText: 'Check the denominator.' }).count(),
    1,
  )
  console.log(
    'Editable Markdown and inserted page links survived saving. Original sources untouched. Formatting also works without PaperPane.',
  )
  assert.deepEqual(errors, [])
} catch (e) {
  for (const [name, p] of [
    ['shelf', shelf],
    ['book', book],
  ])
    if (p && !p.isClosed()) {
      await shot(p, 'error-' + name).catch(() => {})
      console.log(
        name,
        await p
          .evaluate(() => [
            document.querySelector('.toast')?.textContent,
            document.querySelector('#page-input')?.value,
            document.querySelector('.linked-note')?.ariaLabel,
            document.querySelector('.notes')?.textContent?.slice(0, 200),
          ])
          .catch(() => null),
      )
    }
  throw e
} finally {
  await reader?.close()
  await ledge?.close()
  await rm(root, { recursive: true, force: true })
}
