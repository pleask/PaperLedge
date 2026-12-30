// Use Playwright's full Chrome for Testing in a disposable, offline profile.
// Headless Shell does not implement extension actions.
import { _electron as electron, chromium } from 'playwright'
import { PDFDocument } from 'pdf-lib'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseCapture, parseClipFile } from '../desktop/import.cjs'
import { Library } from '../desktop/library.cjs'

const extension = resolve(process.argv[2] || 'dist/Chrome')
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json')))
assert.equal(manifest.manifest_version, 3)
assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'scripting'])
assert.equal(manifest.host_permissions, undefined)
assert.equal(manifest.content_scripts, undefined)
const root = await mkdtemp(resolve('work/chrome-'))
const selection = 'Light scatters in the atmosphere. β₁ 📖'
const title = 'The colours of the sky'
const url = 'https://example.org/article'
const arxiv = 'https://arxiv.org/abs/2010.11929'
const pdfUrl = url + '.pdf'

async function waitFor(get, label) {
  const end = Date.now() + 12000
  while (Date.now() < end) {
    const value = await get()
    if (value) return value
    await delay(50)
  }
  throw Error('Timed out waiting for ' + label)
}

// A toolbar popup is a separate Chrome target, not a Playwright tab. Attach
// directly to it to exercise the real activeTab grant, injection and download.
async function openPopup(cdp, id) {
  const tabs = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })
  assert.equal(tabs.targetInfos.length, 1)
  await cdp.send('Extensions.triggerAction', { id, targetId: tabs.targetInfos[0].targetId })
  const popup = await waitFor(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets')
    return targetInfos.find((target) => target.url === 'chrome-extension://' + id + '/popup.html')
  }, 'the toolbar popup')
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: popup.targetId })
  let serial = 0
  async function send(method, params) {
    const id = ++serial
    return new Promise((resolve, reject) => {
      const listener = (event) => {
        if (event.sessionId !== sessionId) return
        const msg = JSON.parse(event.message)
        if (msg.id !== id) return
        finish(msg.error?.message, msg.result)
      }
      const timer = setTimeout(() => finish('Timeout calling ' + method), 10000)
      function finish(error, result) {
        clearTimeout(timer)
        cdp.off('Target.receivedMessageFromTarget', listener)
        if (error) reject(Error(error))
        else resolve(result)
      }
      cdp.on('Target.receivedMessageFromTarget', listener)
      cdp
        .send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        })
        .catch((e) => finish(e.message))
    })
  }
  async function run(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      userGesture: true,
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text)
    return result.value
  }
  await waitFor(
    () =>
      run(
        "document.querySelector('[role=status]')?.innerText !== 'Reading this tab…' && !!document.querySelector('[role=status]')",
      ),
    'the popup to read the tab',
  )
  return {
    run,
    async screenshot() {
      await run('document.fonts.ready.then(() => true)')
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      await writeFile('work/chrome-popup.png', Buffer.from(data, 'base64'))
    },
    async download(folder) {
      const downloadPath = join(root, folder)
      await mkdir(downloadPath)
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath })
      await run("document.querySelector('button').click()")
      const file = join(downloadPath, 'PaperLedge.shelfclip')
      const raw = await waitFor(() => readFile(file, 'utf8').catch(() => null), 'a downloaded clip')
      return { file, item: parseClipFile(raw) }
    },
    async close() {
      await cdp.send('Target.closeTarget', { targetId: popup.targetId })
      await waitFor(
        async () =>
          !(await cdp.send('Target.getTargets')).targetInfos.some(
            (target) => target.targetId === popup.targetId,
          ),
        'the toolbar popup to close',
      )
    },
  }
}

async function browserTest() {
  const context = await chromium.launchPersistentContext(join(root, 'profile'), {
    channel: 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging'],
  })
  try {
    const cdp = await context.browser().newBrowserCDPSession()
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: extension })
    const page = context.pages()[0]
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText('A synthetic research article')
    const bytes = Buffer.from(await pdf.save())
    const sites = new Map([
      [
        arxiv,
        '<title>Publisher title</title><meta name="citation_title" content="An Image is Worth 16x16 Words"><meta name="citation_author" content="A. Dosovitskiy"><meta name="citation_author" content="L. Beyer"><meta name="citation_date" content="2020/10/22"><p>Paper body</p>',
      ],
      [url + '?id=one', '<title>Private link</title><article><p>First line</p></article>'],
      [
        url,
        `<title>${title}</title><article><h1>${title}</h1>
        <p id="quote">${selection}</p><p>Some text outside the selection</p>
        <img alt="Diagram" width="60" height="45" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=">
        <table><tr><td>One result</td></tr></table>
        <form><input value="Private input"></form><p contenteditable>Private edit</p>
        <p><span contenteditable>Private draft</span></p><p hidden>Private phrase</p><nav>Private navigation</nav>
        <script>const text = 'Private script'</script></article>`,
      ],
    ])
    await page.route('**/*', (route) => {
      if (route.request().url() === pdfUrl)
        return route.fulfill({ contentType: 'application/pdf', body: bytes })
      const body = sites.get(route.request().url())
      return body ? route.fulfill({ contentType: 'text/html; charset=utf-8', body }) : route.abort()
    })
    await page.goto(arxiv)
    let popup = await openPopup(cdp, id)
    const address = await popup.run("document.querySelector('#open').href")
    const paper = parseCapture(address)
    assert.equal(paper.fromBrowser, 'Chrome')
    assert.equal(paper.title, 'An Image is Worth 16x16 Words')
    assert.equal(paper.pdf, 'https://arxiv.org/pdf/2010.11929')
    assert.equal(paper.author, 'A. Dosovitskiy and L. Beyer')
    assert.equal(paper.year, '2020')
    assert.equal(paper.clip, '')
    assert.deepEqual((await popup.download('citation')).item, paper)
    await popup.close()

    await page.goto(pdfUrl)
    popup = await openPopup(cdp, id)
    assert.equal(parseCapture(await popup.run("document.querySelector('#open').href")).pdf, pdfUrl)
    assert.equal(await popup.run("document.querySelector('#offline').hidden"), true)
    await popup.close()

    await page.goto(url + '?id=one')
    popup = await openPopup(cdp, id)
    assert.equal(await popup.run("document.querySelector('#open').href"), '')
    assert.equal((await popup.download('private')).item.url, url + '?id=one')
    await popup.close()

    await page.goto(url)
    await page.evaluate(() => getSelection().selectAllChildren(document.getElementById('quote')))
    popup = await openPopup(cdp, id)
    assert.equal(await popup.run("document.querySelector('#include').checked"), true)
    assert.equal(await popup.run("document.querySelector('#snapshot').checked"), false)
    assert.equal(await popup.run("document.querySelector('#open').href"), '')
    await popup.run("document.querySelector('#include').click()")
    const rejected = parseCapture(await popup.run("document.querySelector('#open').href"))
    assert.equal(rejected.selection, false)
    assert.equal(rejected.clip, '')
    await popup.run("document.querySelector('#include').click()")
    await popup.run("document.querySelector('#snapshot').click()")
    await popup.screenshot()
    const { file, item } = await popup.download('offline')
    assert.equal(item.fromBrowser, 'Chrome')
    assert.equal(item.clip, selection)
    assert.equal(item.selection, true)
    assert.match(item.snapshot.html, /One result/)
    assert.match(item.snapshot.html, /data:image\/png;base64,/)
    assert.doesNotMatch(item.snapshot.html, /Private|<script|<input/)
    await popup.close()

    await page.evaluate(() => document.querySelector('input').select())
    popup = await openPopup(cdp, id)
    assert.equal(await popup.run("document.querySelector('#include').checked"), false)
    await popup.run("document.querySelector('#include').click()")
    const text = (await popup.download('text')).item
    assert.match(text.clip, /Some text outside the selection/)
    assert.doesNotMatch(text.clip, /Private/)
    assert.equal(text.snapshot, undefined)
    await popup.close()

    popup = await openPopup(cdp, id)
    await page.evaluate(() => history.replaceState(null, '', '/different-article'))
    await popup.run(
      "document.querySelector('#snapshot').click(); document.querySelector('button').click()",
    )
    await waitFor(
      () => popup.run("document.querySelector('[role=status]').innerText.includes('Couldn’t capture')"),
      'changed URL rejection',
    )
    await popup.close()
    await page.goto('about:blank')
    popup = await openPopup(cdp, id)
    assert.equal(await popup.run("document.querySelector('#kind').innerText"), 'Unavailable')
    assert.equal(await popup.run("document.querySelector('section').hidden"), true)
    console.log(
      'Chrome verified active-tab access, metadata, citation links, downloads, selections, snapshots and navigation checks.',
    )
    return { file, address }
  } finally {
    await context.close()
  }
}

async function desktopTest({ file, address }) {
  const app = await electron.launch({ args: ['.', '--hidden-shelf-test'] })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(10000)
    const dir = join(root, 'library')
    await mkdir(dir)
    await app.evaluate(({ dialog, shell }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      shell.showItemInFolder = (path) => {
        globalThis.revealed = path
      }
    }, dir)
    await page.getByRole('button', { name: 'Chrome extension' }).click()
    await page.getByRole('button', { name: 'Show extension folder' }).click()
    await waitFor(() => app.evaluate(() => globalThis.revealed), 'the extension folder')
    assert.equal(await app.evaluate(() => globalThis.revealed), resolve('dist/Chrome'))
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: /Open or create a library/ }).click()
    await page.getByText('Add your first reference').waitFor()
    await app.evaluate(({ app }, link) => app.emit('open-url', { preventDefault() {} }, link), address)
    await page.getByText('Save from Chrome').waitFor()
    assert.equal(
      await page.locator('dialog input[name=title]').inputValue(),
      'An Image is Worth 16x16 Words',
    )
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await app.evaluate(({ app }, path) => app.emit('open-file', { preventDefault() {} }, path), file)
    await page.getByText('Save from Chrome').waitFor()
    assert.equal(await page.getByRole('combobox', { name: 'Library', exact: true }).inputValue(), dir)
    assert.equal(await page.getByRole('checkbox', { name: /offline snapshot/ }).isChecked(), true)
    assert.equal(await page.getByRole('checkbox', { name: /selected text/ }).isChecked(), true)
    assert.deepEqual(await readdir(dir), [])
    await page.getByRole('button', { name: 'Save reference' }).click()
    await page.getByRole('button', { name: 'Open snapshot' }).waitFor()
    const lib = new Library(dir, { name: 'Reader', id: 'preview' })
    await lib.load()
    assert.equal(lib.items.length, 1)
    const [item] = lib.items
    assert.equal(item.title, title)
    const saved = await readFile(await lib.snapshot(item.id, 0), 'utf8')
    assert.match(saved, /One result/)
    assert.doesNotMatch(saved, /Private|<script|<input/)
    const notes = await lib.notes(item.id)
    assert.ok(
      notes.some(
        (note) =>
          note.text.includes(selection) && !note.text.includes('Some text outside the selection'),
      ),
    )
    console.log(
      'PaperLedge verified cancelled review, library confirmation, saved snapshot and Markdown selection.',
    )
  } finally {
    await app.close()
  }
}

try {
  const capture = await browserTest()
  await desktopTest(capture)
  await copyFile(capture.file, 'work/chrome-snapshot.shelfclip')
} finally {
  await rm(root, { recursive: true, force: true })
}
