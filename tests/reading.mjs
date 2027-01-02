// Optional end-to-end test with the two built sibling checkouts. Run after
// the WebKit suite, or pass --chrome after testing the Chrome extension.
import { _electron as electron } from 'playwright'
import { resolve, join } from 'node:path'
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { Library } from '../desktop/library.cjs'

const root = await mkdtemp(resolve('work/research-'))
const chrome = process.argv.includes('--chrome')
const browser = chrome ? 'Chrome' : 'Safari'
const pane = resolve(process.env.PAPERPANE || '../PaperPane')
const errors = []
const onError = (e) => errors.push(e.message)
const ledge = await electron.launch({ args: ['.', '--hidden-shelf-test'] })
let reader, shelf, page
const notify = (instance, file) =>
  instance.evaluate(({ app }, f) => app.emit('open-file', { preventDefault() {} }, f), file)
const command = (label) =>
  reader.evaluate(
    ({ Menu }, name) =>
      Menu.getApplicationMenu()
        .items.flatMap((i) => i.submenu?.items || [])
        .find((i) => i.label === name)
        .click(),
    label,
  )
try {
  shelf = await ledge.firstWindow()
  shelf.on('pageerror', onError)
  shelf.setDefaultTimeout(8000)
  await shelf.getByText('Your research library').waitFor()
  await ledge.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, root)
  await shelf.locator('.welcome .locations button').last().click()
  await shelf.getByText('Add your first reference').waitFor()
  await notify(
    ledge,
    resolve(chrome ? 'work/chrome-snapshot.shelfclip' : 'work/webkit-snapshot.shelfclip'),
  )
  await shelf.getByText('Save from ' + browser).waitFor()
  assert.equal(await shelf.getByRole('checkbox', { name: /offline snapshot/ }).isChecked(), true)
  await shelf.getByRole('button', { name: 'Save reference' }).click()
  await shelf.getByRole('button', { name: 'Open snapshot' }).waitFor()
  await shelf.evaluate(() =>
    window.shelf.on('opened', (v) => {
      window.opened = v
    }),
  )
  await shelf.locator('.row').first().dblclick()
  await shelf.waitForFunction(() => window.opened?.file)
  const file = await shelf.evaluate(() => window.opened.file)
  assert.ok(file.startsWith(root + '/') && file.endsWith('/snapshot.html'))
  const html = await readFile(file, 'utf8')
  assert.match(html, /data:image\/png;base64,/)
  assert.doesNotMatch(
    html,
    /script>|TestPrivateInput|Private draft|Private phrase|<input|Hidden|Not here|Ignore this/,
  )
  await shelf.screenshot({ path: 'work/offline-record.png', scale: 'css' })
  await shelf.getByRole('button', { name: 'Notes', exact: true }).click()
  // Keep the hidden guide rendering on virtual displays that throttle
  // animation frames to one per second. The PDF readiness check stays intact.
  reader = await electron.launch({
    cwd: pane,
    args: [pane, '--hidden-test', '--disable-frame-rate-limit'],
  })
  page = await reader.firstWindow()
  page.setDefaultTimeout(10000)
  page.on('pageerror', onError)
  await page.locator('.mainview [data-ready=true]').first().waitFor({ state: 'attached' })
  const profile = await reader.evaluate(({ app }) => app.getPath('userData'))
  await writeFile(
    join(profile, 'test-settings.json'),
    JSON.stringify({ locations: [root], profile: { name: 'Reader One' } }),
  )
  await notify(reader, file)
  const article = page.locator('.mainview.web-view[data-ready=true] .web-content')
  const text = article.getByText(chrome ? 'Some text outside the selection' : 'Some text', {
    exact: true,
  })
  await text.waitFor()
  await article.getByRole('heading', { name: chrome ? 'The colours of the sky' : 'Headline' }).waitFor()
  const image = article.getByRole('img', { name: chrome ? 'Diagram' : 'Picture' })
  await image.waitFor()
  assert.ok(
    await image.evaluate(async (el) => {
      await el.decode()
      return el.src.startsWith('data:image/png;base64,') && el.naturalWidth > 0
    }),
    browser + ' decodes the embedded image while offline',
  )
  assert.equal(await page.locator('.mainview .textLayer, .mainview canvas').count(), 0)
  await text.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const sel = getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.selection').waitFor()
  await page.locator('.selection').getByRole('button', { name: 'Note', exact: true }).click()
  await page.getByText('Save beside each document', { exact: true }).waitFor()
  await page.screenshot({ path: 'work/choice.png', scale: 'css' })
  await page.getByText('Save beside each document', { exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Note text' })
  await editor.fill('Shared highlight on this article')
  await page.getByText('Saved beside file', { exact: true }).waitFor()
  await shelf.getByText('Shared highlight on this article', { exact: false }).waitFor()
  await shelf.screenshot({ path: 'work/reader-notes.png', scale: 'css' })
  const check = new Library(root, { name: 'Reader Two', id: 'second' })
  await check.load()
  assert.equal(check.items.length, 1)
  const id = check.items[0].id
  const restricted = await check.notes(id, true)
  assert.equal(
    restricted.some((n) => n.text.includes('Shared highlight')),
    false,
  )
  const notes = await check.notes(id)
  assert.ok(
    notes.some(
      (n) =>
        n.label?.includes('Reader One') &&
        n.text.includes('Some text') &&
        n.text.includes('Shared highlight'),
    ),
  )
  await page.locator('.note-done').click()
  await page.locator('.mainview .note-ink').first().waitFor()
  await page.reload()
  await text.waitFor()
  await page.locator('.mainview .note-ink').first().waitFor()
  const selection = await text.boundingBox()
  const ink = await page.locator('.mainview .note-ink').first().boundingBox()
  assert.ok(
    ink && selection && ink.y + ink.height >= selection.y && ink.y <= selection.y + selection.height,
    'The saved highlight covers the article text after reopening',
  )
  assert.equal(await page.locator('.mainview .note-pin').count(), 1)
  await page.locator('.mainview .note-pin').click()
  await editor.fill('An edited note')
  await shelf.getByText('An edited note', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Move to trash', exact: true }).click()
  await shelf.getByText('An edited note', { exact: false }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Trash', exact: true }).click()
  await page.getByRole('button', { name: 'Restore note' }).click()
  await shelf.getByText('An edited note', { exact: false }).waitFor()
  const dir = await check.dir(check.get(id))
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.json')).length, 1)
  const peer = 'b'.repeat(24)
  const stored = (await readdir(dir)).find((f) => f.endsWith('.json'))
  const other = JSON.parse(await readFile(join(dir, stored), 'utf8'))
  other.author = 'Reader Two'
  other.owner = peer
  other.notes[0].text = 'A collaborator’s note'
  await writeFile(join(dir, 'snapshot.html.paperpane-' + peer + '.json'), JSON.stringify(other))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByText('A collaborator’s note', { exact: true }).waitFor()
  await page
    .locator('.note-result')
    .filter({ hasText: 'A collaborator’s note' })
    .locator('.note-open')
    .click()
  await page.getByLabel('Read note', { exact: true }).waitFor()
  assert.equal(await page.locator('.note-entry').count(), 0)
  await page.locator('.note-back').click()
  await command('Notes')
  assert.equal(await readFile(file, 'utf8'), html)
  for (const app of [ledge, reader])
    assert.equal(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.isVisible()),
      ),
      false,
    )
  assert.deepEqual(errors, [])
  console.log(
    browser +
      ' clip → PaperLedge → PaperPane → shared highlight, edit, trash, restore, second reader and private-by-default evidence checks passed.',
  )
} catch (e) {
  for (const [name, window] of Object.entries({ page, shelf }))
    if (window) {
      await window
        .screenshot({ path: 'work/reading-failed-' + name + '.png', scale: 'css' })
        .catch(() => {})
      console.log(name, (await window.locator('body').innerText()).slice(-520))
    }
  console.log('UI errors:', errors)
  throw e
} finally {
  if (reader) await reader.close()
  await ledge.close()
  await rm(root, { force: true, recursive: true })
}
