import { _electron as electron } from 'playwright'
import { join, resolve } from 'node:path'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import assert from 'node:assert/strict'

const root = await mkdtemp(resolve('work/folders-'))
const pdf = await PDFDocument.create()
const page1 = pdf.addPage()
page1.drawText('AI, THE MEASUREMENT OF RISK, AND', { x: 35, y: 650, size: 14 })
page1.drawText('THE ANALYSIS OF UNCERTAINTY', { x: 35, y: 631, size: 14 })
const data = await pdf.save()
const original = 'AI,THEMEASUREMENT OFRISK,AND THEANALYSIS OFUNCERTAINTY'
const corrected = 'AI, THE MEASUREMENT OF RISK, AND THE ANALYSIS OF UNCERTAINTY'
const main = join(root, 'Policy', 'Power concentration', 'article')
for (const [folder, title] of [
  ['Policy/Power concentration/article', original],
  ['Policy/review', 'A review of organisational structure'],
  ['Policy/Other/sub', 'An essay on incentives'],
  ['Other/Power concentration/outside', 'Outside this project'],
  ['root-level', 'Independent publication'],
]) {
  const dir = join(root, folder)
  await mkdir(dir, { recursive: true })
  const note = dir === main
  await writeFile(
    join(dir, 'info.yaml'),
    'title: "' +
      title +
      '"\nauthor: "A. Reader and B. Writer"\nfiles: [paper.pdf]\n' +
      (note ? 'notes: [notes.md]\ntags: [Power, To read]\nref: workingKey\n' : ''),
  )
  await writeFile(join(dir, 'paper.pdf'), data)
}
await writeFile(
  join(main, 'notes.md'),
  '# Working note\n\nDistinguish the power to act from responsibility for a decision.',
)
// Two contributors in different folders. A fresh request must escape the
// previous folder or result set and a follow-up can change the contributor.
for (const [record, name] of [
  ['Other/Power concentration/outside', 'Alice'],
  ['root-level', 'Bob'],
]) {
  await writeFile(
    join(root, record, '.zotero.json'),
    JSON.stringify({
      entry: 'ROOT0001',
      records: [
        { type: 'journalArticle', key: 'ROOT0001', itemID: 1 },
        { type: 'attachment', key: 'FILE0001', itemID: 2, parent: 1 },
        {
          type: 'annotation',
          key: 'NOTE0001',
          itemID: 3,
          parent: 2,
          createdBy: name,
          annotation: { parentItemID: 2, type: 2, comment: 'Double check this.' },
        },
      ],
      attachments: [],
    }),
  )
}
const instance = await electron.launch({ args: ['.', '--hidden-shelf-test'] })
const errors = []
try {
  const page = await instance.firstWindow()
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.setDefaultTimeout(5500)
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const folder = (name) => page.locator('.folder-choice').filter({ hasText: name })
  const rows = page.locator('.row')
  const title = page.locator('.record h2')
  const shot = async (label) => page.screenshot({ scale: 'css', path: 'work/' + label + '.png' })
  const dialog = (file) =>
    instance.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: !file, filePaths: file ? [file] : [] })
    }, file)
  await page.getByText('Your research library').waitFor()
  await dialog(root)
  await page.getByRole('button', { name: /Open or create a library/ }).click()
  await rows.first().waitFor()
  assert.equal(await rows.count(), 5)
  await click('Collapse Policy')
  assert.equal(await folder('Power concentration').count(), 1)
  assert.equal(await rows.count(), 5)
  await click('Expand Policy')
  await folder('Policy').click()
  assert.equal(await rows.count(), 3)
  await page.locator('[title="Policy  ›  Power concentration"]').click()
  assert.equal(await rows.count(), 1)
  assert.equal(await title.innerText(), original)
  const badge = page.locator('.note-badge')
  await badge.hover()
  await page
    .getByRole('tooltip')
    .getByText(/Distinguish the power/)
    .waitFor()
  assert.ok(await title.isVisible())
  await shot('note-in-library')
  await badge.click()
  await page.getByRole('tooltip').waitFor({ state: 'hidden' })
  await page.getByText(/Distinguish the power/).waitFor()
  await click('Details')
  const opened = async () => page.evaluate(() => window.testOpened)
  await page.evaluate(() => {
    window.testOpened = []
    window.shelf.on('opened', (v) => window.testOpened.push(v))
  })
  const select = page.getByLabel('Open with', { exact: true })
  const mac = process.platform === 'darwin'
  if (!mac) assert.equal(await select.locator('option[value=preview]').count(), 0)
  await select.selectOption(mac ? 'preview' : 'system')
  await page.waitForFunction(() => window.testOpened.length === 1)
  let launch = (await opened())[0]
  assert.equal(launch.choice, mac ? '/System/Applications/Preview.app' : 'system')
  assert.equal(launch.file, join(main, 'paper.pdf'))
  await select.selectOption('system')
  await page.waitForFunction(() => window.testOpened.length === 2)
  assert.equal((await opened())[1].choice, 'system')
  await dialog(null)
  await select.selectOption('choose')
  const otherReader = mac ? '/Applications/Example Reader.app' : '/usr/bin/true'
  await dialog(otherReader)
  await select.selectOption('choose')
  await page.waitForFunction(() => window.testOpened.length === 3)
  assert.equal((await opened())[2].choice, otherReader)
  await page.locator('.record .primary').click()
  await page.waitForFunction(() => window.testOpened.length === 4)
  const defaultReader = (await opened())[3].choice
  assert.ok(defaultReader === 'system' || defaultReader.endsWith(mac ? '/PaperPane.app' : '/paperpane'))
  const bar = page.getByLabel('Message PaperLedge')
  const ask = async (text) => {
    await bar.fill(text)
    await bar.press('Enter')
  }
  await ask('/fix all titles')
  const preview = page.locator('.repair-review')
  await preview.getByRole('checkbox').first().waitFor()
  await preview.getByRole('checkbox').first().uncheck()
  assert.equal(await preview.getByRole('button', { name: 'Apply changes' }).isDisabled(), true)
  await preview.getByRole('checkbox').first().check()
  await shot('review-titles')
  await preview.getByRole('button', { name: 'Cancel' }).click()
  assert.equal(await title.innerText(), original)
  await ask('Fix this reference')
  await page.locator('.repair-review td').filter({ hasText: corrected }).first().waitFor()
  assert.equal(await title.innerText(), original)
  await click('Apply changes')
  await title.filter({ hasText: corrected }).waitFor()
  await click('Collapse chat')
  assert.equal(await title.innerText(), corrected)
  assert.match(await readFile(join(main, 'info.yaml'), 'utf8'), /workingKey/)
  assert.deepEqual(Buffer.from(await readFile(join(main, 'paper.pdf'))), Buffer.from(data))
  await shot('clean-title')
  await click('Undo correction')
  await title.filter({ hasText: original }).waitFor()
  await ask('fix all titles')
  await page.getByText('I couldn’t verify any corrections.').waitFor()
  await click('Collapse chat')
  assert.equal(await title.innerText(), original)
  // Undo protects this title even when a later repair targets the same record.
  await ask('Please fix this title')
  await page.getByText('I couldn’t verify any corrections.').last().waitFor()
  assert.equal(await page.locator('.repair-review').count(), 0)
  assert.equal(await title.innerText(), original)
  await click('Collapse chat')
  // The local filter stays inside the folder. Chat can still find a
  // contributor's references outside this folder.
  const local = page.getByRole('searchbox', { name: 'Search library' })
  await bar.fill('outside')
  await local.fill('outside')
  await page.getByText('No matches', { exact: true }).waitFor()
  assert.equal(await rows.count(), 0)
  await local.press('Escape')
  assert.equal(await bar.inputValue(), 'outside')
  await title.filter({ hasText: original }).waitFor()
  assert.equal(await rows.count(), 1)
  await bar.fill('')
  await click('Collapse Policy')
  await page.locator('.nav-item').filter({ hasText: 'All references' }).click()
  assert.equal(await rows.count(), 5)
  await folder('Policy').click()
  await instance.evaluate(({ nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(968, 652)
  })
  await page.waitForTimeout(150)
  await page.locator('.note-badge').hover()
  await page.getByRole('tooltip').waitFor()
  await shot('narrow-folders')
  await page.keyboard.press('Escape')
  await page.getByRole('tooltip').waitFor({ state: 'hidden' })
  await click('Add and chat options')
  await page.getByLabel('Assistant scope').selectOption('library')
  await ask('please find all the papers that Alice has commented on')
  await page.getByText('Found 1 comment by Alice on 1 reference.', { exact: true }).waitFor()
  assert.equal(await rows.count(), 1)
  assert.equal(await title.innerText(), 'Outside this project')
  await ask('What about Bob?')
  await page.getByText('Found 1 comment by Bob on 1 reference.', { exact: true }).waitFor()
  assert.equal(await rows.count(), 1)
  assert.equal(await title.innerText(), 'Independent publication')
  await shot('by-contributor')
  await ask('What about Carol?')
  await page.getByText('No comments by Carol.', { exact: true }).waitFor()
  assert.equal(await rows.count(), 0)
  assert.equal(await page.getByText(/Look up online|Sign in for search by description/).count(), 0)
  await click('Clear search')
  assert.equal(await rows.count(), 5)
  assert.equal(errors.length, 0)
  console.log(
    'Verified nested folders, local note preview, per-file app choice, reviewed title recovery, undo, local filters and contributor follow-ups.',
  )
} finally {
  await instance.close()
  await rm(root, { recursive: true, force: true })
}
