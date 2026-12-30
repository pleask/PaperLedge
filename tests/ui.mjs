import { _electron as electron } from 'playwright'
import { mkdtemp, realpath, writeFile, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { Library } from '../desktop/library.cjs'
import { PDFDocument } from 'pdf-lib'
const tmp = await mkdtemp(join(await realpath(tmpdir()), 'shelf-ui-'))
const lib = join(tmp, 'Machine learning'),
  other = join(tmp, 'Working group')
await mkdir(lib)
await mkdir(other)
const sample = new Library(lib, { id: 'user1', name: 'Test researcher' })
const file = join(tmp, 'Local article.pdf')
const pdf = await PDFDocument.create()
pdf.setTitle('A local paper')
pdf.addPage().drawText('A contribution to the study of transfer.')
const bytes = Buffer.from(await pdf.save())
await writeFile(file, bytes)
for (const [title, author, year, tags, abstract] of [
  [
    'Learning Transferable Visual Models From Natural Language Supervision',
    'Alec Radford and Jong Wook Kim and Chris Hallacy',
    '2021',
    ['Multimodal', 'To read'],
  ],
  [
    'Attention Is All You Need',
    'Ashish Vaswani and Noam Shazeer and Niki Parmar',
    '2017',
    ['Transformers'],
  ],
  [
    'Language Models are Few-Shot Learners',
    'Tom B. Brown and Benjamin Mann',
    '2020',
    ['Language', 'To read'],
  ],
  ['A guide to visual representations', 'R. Example', '2024', ['Multimodal']],
  [
    'An Image is Worth 16x16 Words: Transformers for Image Recognition at Scale',
    'Alexey Dosovitskiy and Lucas Beyer and Alexander Kolesnikov',
    '2020',
    ['Vision', 'Transformers'],
    'This example library illustrates a paper about learning visual representations. It contains a local PDF, a citation key and notes that travel with the folder.',
  ],
]) {
  const item = await sample.add(
    {
      title,
      author,
      year,
      tags,
      abstract,
      url: title.includes('guide') ? 'https://example.org/guide' : undefined,
      type: title.includes('guide') ? 'misc' : 'article',
    },
    title.includes('guide') ? undefined : Buffer.concat([bytes, Buffer.from('\n% ' + title)]),
  )
  if (abstract)
    await sample.saveNote(item.id, null, 'Compare the patch embeddings with the convolutional baseline.')
}
const app = await electron.launch({ args: ['.', '--hidden-shelf-test'], timeout: 16000 })
try {
  const page = await app.firstWindow({ timeout: 12000 })
  const errors = []
  page.on('pageerror', (e) => {
    console.log('Page error:', e.message)
    errors.push(e.message)
  })
  page.on('console', (e) => {
    if (e.type() === 'error') console.log(e.text().slice(0, 250))
  })
  page.setDefaultTimeout(5500)
  const see = async (label) => {
    await page.waitForTimeout(225)
    await page.screenshot({ scale: 'css', path: 'work/' + label + '.png' })
  }
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const fill = (name, v) => page.locator('[name=' + name + ']').fill(v)
  const dialog = async (path) =>
    app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
    }, path)
  const clip = (data) =>
    app.evaluate(
      ({ app }, url) => app.emit('open-url', { preventDefault() {} }, url),
      'elvet-paperledge://capture#' + Buffer.from(JSON.stringify(data)).toString('base64url'),
    )
  await page.getByText('Your research library').waitFor()
  const bar = page.getByLabel('Message PaperLedge')
  const suggestions = page.getByRole('listbox')
  const matches = suggestions.getByRole('option')
  const suggestion = (title) => matches.filter({ hasText: title })
  const focusBar = () => page.waitForFunction(() => document.activeElement.matches('.composer textarea'))
  const shortcut = (key) =>
    app.evaluate(({ Menu }, key) => {
      const library = Menu.getApplicationMenu().items.find((x) => x.label === 'Library')
      const command = library.submenu.items.find((x) => x.accelerator === key)
      command.click()
    }, key)
  const size = (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, [w, h]) => {
        BrowserWindow.getAllWindows()[0].setSize(w, h)
      },
      [width, height],
    )
  const noOverflow = async (...selectors) => {
    for (const selector of selectors) {
      const dimensions = await page.locator(selector).evaluate((el) => {
        const rect = el.getBoundingClientRect()
        return [
          rect.left >= 0 && rect.right <= window.innerWidth + 1,
          rect.top >= 0 && rect.bottom <= window.innerHeight + 1,
          el.scrollWidth <= el.clientWidth + 1,
        ]
      })
      assert.deepEqual(dimensions, [true, true, true], selector)
    }
  }
  const enter = async (text) => {
    await bar.fill(text)
    await bar.press('Enter')
  }
  const manual = async () => {
    await click('Add and chat options')
    await page.getByRole('button', { name: /Manual entry/ }).click()
  }
  await bar.waitFor()
  await see('welcome')
  await size(960, 630)
  await see('welcome-compact')
  await noOverflow('.welcome', '.welcome section', '.composer', '.workspace')
  const importOption = page.getByRole('button', { name: /Import from Zotero/ })
  await importOption.scrollIntoViewIfNeeded()
  await noOverflow('.welcome .locations', '.composer')
  await size(1310, 825)
  await dialog(lib)
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.locator('.row').first().waitFor()
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.row').count(), 5)
  assert.equal(await page.getByRole('button', { name: 'Ask PaperLedge', exact: true }).count(), 0)
  await see('library')
  assert.equal(await page.locator('.toolbar input, .toolbar textarea').count(), 0)
  assert.equal(await page.locator('.composer textarea').count(), 1)
  const originalList = await page.locator('.row').allInnerTexts()
  const inspector = page.locator('.record h2')
  const originalTitle = await inspector.innerText()
  await bar.fill('This draft should survive')
  for (const key of ['CmdOrCtrl+F', 'CmdOrCtrl+J']) {
    await bar.blur()
    await shortcut(key)
    await focusBar()
    assert.equal(await bar.inputValue(), 'This draft should survive')
  }

  // Previewing a match leaves the inspector, list order and agent untouched.
  await bar.fill('Radf')
  await suggestion('Learning Transferable').waitFor()
  assert.deepEqual(await page.locator('.row').allInnerTexts(), originalList)
  assert.equal(await inspector.innerText(), originalTitle)
  assert.equal(await page.locator('.turn, .active-filter').count(), 0)
  await see('suggestions')
  await bar.press('Escape')
  await suggestions.waitFor({ state: 'hidden' })
  assert.equal(await bar.inputValue(), 'Radf')
  await bar.fill('Radford')
  await suggestion('Learning Transferable').waitFor()
  await bar.press('Shift+Enter')
  assert.equal(await bar.inputValue(), 'Radford\n')
  assert.equal(await page.locator('.turn, .active-filter').count(), 0)
  await bar.fill('Radford')
  await suggestion('Learning Transferable').click()
  await inspector.filter({ hasText: 'Learning Transferable' }).waitFor()
  await suggestions.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.locator('.row').allInnerTexts(), originalList)

  // Only an explicit keyboard choice should turn Enter into navigation.
  await bar.fill('few-shot')
  await suggestion('Few-Shot').waitFor()
  await bar.press('ArrowDown')
  await bar.press('Enter')
  await inspector.filter({ hasText: 'Few-Shot' }).waitFor()
  await suggestions.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.locator('.row').allInnerTexts(), originalList)
  assert.equal(await page.locator('.turn, .active-filter').count(), 0)
  await bar.fill('')
  await page.evaluate(() =>
    window.shelf.on('opened', (x) => {
      window.lastFile = x
    }),
  )
  await page.locator('.row').filter({ hasText: 'An Image is Worth' }).click()
  await page.locator('.record .primary').click()
  await page.waitForFunction(() => !!window.lastFile)
  assert.match(await page.evaluate(() => window.lastFile.file), /paper.pdf/)
  const reader = await page.evaluate(() => window.lastFile.choice)
  assert.ok(
    reader === 'system' ||
      reader.endsWith(process.platform === 'darwin' ? '/PaperPane.app' : '/paperpane'),
  )
  console.log('Default PDF destination:', reader)
  await click('Notes')
  await page.getByText('Compare the patch embeddings', { exact: false }).waitFor()
  await click('Add note')
  await page.locator('textarea[aria-label="Your note"]').fill('An important finding')
  await shortcut('CmdOrCtrl+F')
  let warned = false
  page.once('dialog', async (dialog) => {
    warned = dialog.message().includes('unsaved note')
    await dialog.dismiss()
  })
  await focusBar()
  await bar.fill('Radford')
  await suggestion('Learning Transferable').waitFor()
  assert.equal(warned, false)
  await suggestion('Learning Transferable').click()
  assert.ok(warned)
  assert.equal(await page.getByLabel('Your note').inputValue(), 'An important finding')
  assert.equal(await page.locator('.row').count(), 5)
  await bar.fill('')
  await enter('Please check my library')
  await page.getByRole('dialog').getByText('No issues found').waitFor()
  await page
    .getByRole('dialog')
    .getByText(/Checked 5 references/)
    .waitFor()
  await click('Done')
  assert.equal(await page.getByLabel('Your note').inputValue(), 'An important finding')
  await click('Save note')
  await page.getByText('Note saved').waitFor()
  await sample.load()
  assert.ok(
    (await sample.notes(sample.items.find((i) => i.title.startsWith('An Image')).id)).some((n) =>
      n.text.includes('important finding'),
    ),
  )
  await click('Details')
  await click('Edit')
  await fill('tags', 'Vision, Read')
  await click('Save changes')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await page.locator('.record .pill').filter({ hasText: 'Read' }).click()
  assert.equal(await page.locator('.row').count(), 1)
  await page.locator('.nav-item').filter({ hasText: 'All references' }).click()
  // A fresh query must clear any highlighted option. Plain Enter sends the request.
  await bar.fill('few-shot')
  await suggestion('Few-Shot').waitFor()
  await bar.press('ArrowDown')
  await bar.fill('vasawni')
  await suggestion('Attention Is All You Need').waitFor()
  assert.equal(await page.locator('.row').count(), 5)
  await bar.press('Enter')
  await page.locator('.turn').last().getByText('Found 1 reference.', { exact: false }).waitFor()
  await suggestions.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.row').count(), 1)
  assert.equal(await inspector.innerText(), 'Attention Is All You Need')
  await click('Collapse chat')
  await click('Edit filter')
  await focusBar()
  assert.equal(await bar.inputValue(), 'vasawni')
  await bar.fill('Radford')
  await suggestion('Learning Transferable').waitFor()
  assert.equal(await page.locator('.row').count(), 1)
  assert.equal(await inspector.innerText(), 'Attention Is All You Need')
  await bar.press('Enter')
  await inspector.filter({ hasText: 'Learning Transferable' }).waitFor()
  assert.equal(await page.locator('.row').count(), 1)
  await click('Collapse chat')
  await click('Add and chat options')
  await page.getByLabel('Assistant scope').selectOption('results')
  await bar.fill('Vaswani')
  await page.getByRole('option', { name: /Attention Is All You Need/ }).waitFor({ state: 'hidden' })
  await bar.press('Enter')
  await page
    .locator('.turn')
    .last()
    .getByText(/No matching references/)
    .waitFor()
  assert.equal(await page.locator('.row').count(), 0)
  await click('New chat')
  await click('Clear search')
  await enter('Find the one about few shot learners')
  await page.locator('.turn').last().getByText('Found 1 reference.', { exact: false }).waitFor()
  assert.equal(await page.locator('.row').count(), 1)
  assert.match(await page.locator('.record h2').innerText(), /Few-Shot/)
  await see('assistant-search')
  await click('Collapse chat')
  await click('Show chat')
  await click('New chat')
  await click('Clear search')
  await enter('find transfromers')
  await page.locator('.record-link').nth(1).waitFor()
  await enter('show the second one')
  await page.getByText('Selected the reference.').waitFor()
  await enter('tag this as Reading')
  await click('Review changes')
  assert.match(await page.locator('input[name=tags]').inputValue(), /Reading/)
  await click('Cancel')
  await click('New chat')
  await click('Clear search')
  await click('Add and chat options')
  await see('options')
  await click('Add and chat options')
  await manual()
  await dialog(file)
  await click('Choose PDF')
  await page.waitForFunction(() => document.querySelector('[name=title]').value === 'A local paper')
  await see('editor')
  assert.ok(
    await page.evaluate(
      () =>
        document.querySelector('.editor-scroll').getBoundingClientRect().bottom <=
        document.querySelector('footer').getBoundingClientRect().top + 1,
    ),
  )
  await click('Save reference')
  await page.getByText('A local paper', { exact: true }).first().waitFor()
  await click('Add and chat options')
  await click('Add a local PDF')
  await page.locator('.candidate').getByText('In your library').waitFor()
  await click('New chat')
  await clip({
    title: 'Reference from Safari',
    url: 'https://example.org/clipped',
    clip: 'A highlighted paragraph.',
    selection: true,
  })
  await page.getByText('Save from Safari').waitFor()
  await click('Save reference')
  await page.locator('.record h2').filter({ hasText: 'Reference from Safari' }).waitFor()
  await click('Notes')
  await page.getByText('A highlighted paragraph.').waitFor()
  await enter('Add a note: check the bibliography.')
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="Your note"]')?.value.includes('check the bibliography.'),
  )
  assert.equal(await page.locator('.turn').count(), 0)
  await click('Save note')
  await page.getByText('Note saved').waitFor()
  await enter('What was this page about?')
  await page.getByText('Sign in with ChatGPT').waitFor()
  await see('research')
  await click('Settings')
  await click('System default')
  await page.getByText('System default').first().waitFor()
  await click('Close')
  await click('Connect a library')
  await dialog(other)
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await page.getByText('Add your first reference').waitFor()
  assert.equal(await page.locator('.turn').count(), 0)
  await click('Add a paper')
  assert.equal(await bar.inputValue(), 'Add ')
  await bar.fill('')
  await click('Add and chat options')
  await dialog(file)
  await click('Add a local PDF')
  await page.locator('.candidate').getByText('A local paper').waitFor()
  await click('Add with PDF')
  await page.locator('.record h2').filter({ hasText: 'A local paper' }).waitFor()
  await page.locator('.candidate').getByText('In your library').waitFor()
  await click('New chat')
  if (process.env.PAPERLEDGE_ONLINE_TEST) {
    await enter('Add Attention Is All You Need and tag it NLP')
    await page.locator('.candidate strong').first().waitFor({ timeout: 35000 })
    assert.match(
      await page.locator('.candidate strong').first().innerText(),
      /Attention Is All You Need/i,
    )
    await see('assistant-add')
    const first = page.locator('.candidate').first()
    await first.getByText('Without PDF').click()
    await first.getByText('Add to library').waitFor()
    await first.getByText('Include PDF').click()
    await page.locator('.candidate').first().getByText('Add with PDF').waitFor()
    await enter('save the first one')
    await page
      .locator('.record h2')
      .filter({ hasText: /Attention Is All You Need/i })
      .waitFor({ timeout: 98000 })
    const check = new Library(other, { id: 'test', name: 'Test' })
    await check.load()
    assert.equal(check.items.length, 2)
    const paper = check.items.find((i) => i.title === 'Attention Is All You Need')
    assert.equal(paper.pdfs.length, 1)
    assert.deepEqual(paper.tags, ['NLP'])
    await see('assistant-saved')
    await click('New chat')
    await enter('1706.03762')
    await page.locator('.candidate').first().getByText('In your library').waitFor({ timeout: 25000 })
    await click('New chat')
  }
  await manual()
  await fill('title', 'Fresh paper')
  await click('Save reference')
  await page.locator('.record h2').filter({ hasText: 'Fresh paper' }).waitFor()
  await click('Machine learning')
  await page.locator('.record h2').filter({ hasText: 'Reference from Safari' }).waitFor()
  await app.evaluate(({ nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(970, 660)
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await see('dark')
  await shortcut('CmdOrCtrl+F')
  await focusBar()
  await bar.fill('transfer '.repeat(52))
  await noOverflow('.toolbar', '.library-path', '.composer', '.workspace')
  await bar.press('Enter')
  await page.locator('.active-filter').waitFor()
  await noOverflow('.toolbar', '.library-path', '.active-filter', '.composer', '.workspace')
  await click('New chat')
  await click('Clear search')
  await bar.fill('transformers')
  await suggestion('Attention Is All You Need').waitFor()
  await suggestion('An Image is Worth').waitFor()
  await see('compact-suggestions')
  await noOverflow('[role="listbox"]', '.composer', '.workspace')
  assert.equal(await page.locator('.row').count(), 7)
  const lastMatch = await matches.last().innerText()
  await bar.press('ArrowUp')
  await bar.press('Enter')
  await suggestions.waitFor({ state: 'hidden' })
  assert.ok(lastMatch.includes(await inspector.innerText()))
  assert.equal(await page.locator('.turn, .active-filter').count(), 0)
  await enter('find language models')
  await page.locator('.record-link').first().waitFor()
  await see('dark-thread')
  const bounds = await bar.boundingBox()
  assert.ok(bounds.y + bounds.height <= 660)
  await bar.press('Escape')
  await click('Show chat')
  await click('Clear search')
  await click('Collapse chat')
  await click('Chrome extension')
  await page.getByText('Review in PaperLedge', { exact: true }).waitFor()
  await click('Close')
  if (process.platform === 'darwin') {
    await click('Safari extension')
    await page.getByText('Review in PaperLedge', { exact: true }).waitFor()
    await click('Close')
  }
  assert.equal(await page.locator('.row').count(), 7)
  assert.deepEqual(errors, [])
  console.log('Passed hidden UI workflows with isolated settings and temporary libraries.')
} finally {
  try {
    const p = await app.firstWindow({ timeout: 900 })
    await p.screenshot({ path: 'work/last.png', timeout: 1700 })
    console.log((await p.locator('body').innerText({ timeout: 1200 })).slice(-350))
  } catch {}
  await app.close()
  await rm(tmp, { recursive: true, force: true })
}
