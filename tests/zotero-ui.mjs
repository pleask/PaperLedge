import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdtemp, copyFile, mkdir, rm, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fixture, addEntry } from './fixture-zotero.cjs'
import { checkLibrary } from '../desktop/check.cjs'
const base = await mkdtemp(resolve('work/import-ui-'))
const source = join(base, 'Zotero'),
  dest = join(base, 'New library'),
  linked = join(base, 'Linked')
const info = await fixture(source)
await mkdir(join(linked, 'Papers'), { recursive: true })
await copyFile(info.pdf, join(linked, info.linkedRelative))
await mkdir(dest)
const instance = await electron.launch({ args: ['.', '--hidden-shelf-test'] })
const page = await instance.firstWindow()
const errors = []
try {
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(9000)
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const choose = (dir) =>
    instance.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: !dir, filePaths: dir ? [dir] : [] })
    }, dir)
  const shot = async (name) => page.screenshot({ path: 'work/' + name + '.png', scale: 'css' })
  const ask = async (text) => {
    const chat = page.getByLabel('Message PaperLedge')
    await chat.fill(text)
    await chat.press('Enter')
  }
  const select = async () => {
    await choose(source)
    await click('Choose Zotero folder…')
    await page.getByLabel('Zotero library', { exact: true }).selectOption(String(info.libraryID))
    await page.locator('.z-counts').waitFor()
  }
  await page.getByText('Your research library').waitFor()
  await page.getByRole('button', { name: /Import from Zotero/ }).click()
  await page.getByText('Choose your Zotero data folder').waitFor()
  await shot('zotero-start')
  await choose(dest)
  await click('Choose Zotero folder…')
  await page.getByRole('alert').waitFor()
  await select()
  await page.getByText('2 files to review').waitFor()
  await page.locator('.z-issues summary').click()
  await page.getByText(/Missing locally/).waitFor()
  await choose(linked)
  await click('Choose linked folder…')
  await page.getByText('1 file to review').waitFor()
  await choose(null)
  await click('Choose folder…')
  await page.getByRole('button', { name: 'Choose folder…' }).waitFor()
  await choose(dest)
  await click('Choose folder…')
  await page.getByText(dest, { exact: true }).waitFor()
  await shot('zotero-preview')
  await click('Import library')
  await page.getByText('Import complete').waitFor()
  await shot('zotero-receipt')
  await click('View library')
  await page.locator('.row').first().waitFor()
  assert.equal(await page.locator('.row').count(), 5)
  assert.equal(await page.locator('.folder-choice').count(), 4)
  await ask('please find all the papers that River has commented on')
  await page.getByText('Found 1 comment by River on 1 reference.').waitFor()
  assert.equal(await page.locator('.row').count(), 1)
  assert.equal(await page.locator('.activity-count').innerText(), '1 comment')
  await click('Collapse chat')
  await click('Notes')
  await page.getByText(info.comment, { exact: false }).first().waitFor()
  await page.getByText(info.note, { exact: false }).first().waitFor()
  await click('Clear search')
  await addEntry(source)
  await copyFile(info.pdf, info.missing)
  await instance.evaluate(({ nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(960, 630)
  })
  await ask('import my Zotero library')
  await select()
  await page.getByText(/Add 1 new reference and restore 1 missing file/).waitFor()
  assert.equal(await page.locator('.z-issues').count(), 0)
  await shot('zotero-repeat')
  await click('Update library')
  await page.getByText('Import complete').waitFor()
  await click('View library')
  await page.locator('.row').nth(5).waitFor()
  assert.equal(await page.locator('.row').count(), 6)
  const report = await checkLibrary(dest)
  assert.equal(report.pending, 0)
  assert.equal(report.issueCount, 0)
  const receipt = JSON.parse(await readFile(join(dest, '.zotero-import.json'), 'utf8'))
  assert.equal(receipt.entries.length, 6)
  await ask('check my library')
  await page.getByText('No issues found').waitFor()
  await click('Done')
  await click('Connect a library')
  await page
    .locator('dialog')
    .getByRole('button', { name: /Import from Zotero/ })
    .click()
  await select()
  await page.getByText(/No new references or files/).waitFor()
  await click('Open library')
  await page.getByText('Library up to date').waitFor()
  await click('View library')
  assert.deepEqual(errors, [])
  console.log(
    'Verified Zotero source correction, preview, linked folder, missing files, local comments, notes, recovery, no-op repeat and library check.',
  )
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-1500), errors)
  await page.screenshot({ path: 'work/zotero-ui-error.png', scale: 'css' })
  throw e
} finally {
  await instance.close()
  await rm(base, { recursive: true, force: true })
}
