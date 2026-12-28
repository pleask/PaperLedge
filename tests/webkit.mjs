import { webkit } from 'playwright'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { prepareSnapshot } from '../desktop/archive.cjs'
import { parseCapture, parseClipFile } from '../desktop/import.cjs'
const web = await webkit.launch({ headless: true })
const context = await web.newContext({ viewport: { width: 324, height: 390 } })
const article = await context.newPage()
const capture = await readFile('dist/Safari/capture.js', 'utf8')
const snapshot = await readFile('dist/Safari/snapshot.js', 'utf8')
const metadata = await readFile('dist/Safari/metadata.js', 'utf8')
const manifest = JSON.parse(await readFile('dist/Safari/manifest.json'))
assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'nativeMessaging', 'scripting'])
try {
  const cases = [
    {
      url: 'https://arxiv.org/abs/2010.11929',
      html: '<title>arXiv</title><meta name="citation_title" content="An Image is Worth 16x16 Words"><meta name="citation_author" content="A. D."><meta name="citation_author" content="B. E."><meta name="citation_date" content="2020/10/22"><p>Abstract</p>',
      title: 'An Image is Worth 16x16 Words',
      pdf: 'https://arxiv.org/pdf/2010.11929',
      by: 'A. D. and B. E.',
      text: '',
    },
    {
      url: 'https://example.org/article?id=3',
      html: '<title>Quotes</title><meta property="og:title" content="On attention"><nav>Don’t collect me</nav><article><p>First Paragraph</p><p id="select">β₁ describes a moving average. 📖</p><p hidden>Hidden</p></article>',
      title: 'On attention',
      selection: true,
      text: 'β₁ describes a moving average. 📖',
    },
    {
      url: 'https://example.org/blog',
      archive: true,
      html: '<title>Web text</title><script type="application/ld+json">{"@type":"BlogPosting","author":{"name":"Sam Example"}}</script><nav>Skip this</nav><main><h1>Headline</h1><p>Some text</p><a href="#fig%201">See figure</a><a href="#end">Note</a><figure id="fig 1"><img width="90" height="40" alt="Picture" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="><figcaption>Chart</figcaption></figure><ol reversed type="A" start="5"><li value="2"><a name="end"></a>Note text</li></ol><math display="block"><mi>x</mi></math><form><input value="TestPrivateInput"></form><aside><p>Ignore this</p></aside><p hidden>Not here</p></main>',
      title: 'Web text',
      text: '',
      by: 'Sam Example',
    },
    {
      url: 'https://arxiv.org/pdf/2401.00001',
      html: '<title>PDF</title>',
      deny: true,
      title: 'PDF',
      pdf: 'https://arxiv.org/pdf/2401.00001',
      text: '',
    },
    {
      url: 'https://example.org/paper',
      html: '<title>Publisher</title><meta name="citation_title" content="A study"><meta name="citation_pdf_url" content="/file.pdf"><meta name="citation_doi" content="10.1010/xyz"><p>Text</p>',
      title: 'A study',
      pdf: 'https://example.org/file.pdf',
      text: '',
    },
  ]
  cases.push({
    url: 'https://example.org/large',
    title: 'A long archive',
    archive: true,
    multi: true,
    text: '',
    html:
      '<title>A long archive</title><main><p>' +
      'Large body'.repeat(60000) +
      '</p><table><tr><td>Last cell</td></tr></table></main>',
  })
  for (const c of cases) {
    await article.route(c.url, (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: c.html }),
    )
    await article.goto(c.url)
    if (c.selection)
      await article.evaluate(() =>
        window.getSelection().selectAllChildren(document.getElementById('select')),
      )
    const popup = await context.newPage()
    popup.setDefaultTimeout(4000)
    const errs = []
    popup.on('pageerror', (e) => errs.push(e.message))
    await popup.exposeFunction('execute', async (files) => {
      if (files[0] === 'snapshot.js') return [{ result: await article.evaluate(snapshot) }]
      assert.deepEqual(files, ['metadata.js', 'capture.js'])
      if (c.deny) throw Error('PDF tab')
      return [{ result: await article.evaluate(metadata + '\n;' + capture) }]
    })
    await popup.addInitScript(
      ({ url, deny }) => {
        window.browser = {
          tabs: { query: async () => [{ id: 45, url, title: 'PDF' }] },
          scripting: { executeScript: (opts) => window.execute(opts.files) },
          runtime: {
            sendNativeMessage: async (host, data) => {
              if (data.transfer) {
                window.parts ||= []
                window.parts.push(data)
                if (data.index + 1 < data.count) return { received: true }
              }
              window.result = { host, data }
              return { opened: !deny }
            },
          },
        }
      },
      { url: c.url, deny: c.deny },
    )
    await popup.goto(pathToFileURL(resolve('dist/Safari/popup.html')).href)
    await popup.locator('button').click()
    await popup.waitForFunction(() => window.result)
    const { host, data } = await popup.evaluate(() => window.result)
    assert.equal(host, 'research.elvet.paperledge')
    let address = data.address
    if (c.archive) {
      const parts = await popup.evaluate(() => window.parts)
      assert.ok(parts.length >= 1)
      if (c.multi) assert.ok(parts.length > 2)
      const buffers = parts.map(({ chunk, index, count, transfer }, i) => {
        assert.equal(index, i)
        assert.equal(count, parts.length)
        assert.equal(transfer, parts[0].transfer)
        assert.ok(chunk.length <= 262144)
        return Buffer.from(chunk, 'base64')
      })
      const raw = Buffer.concat(buffers).toString('utf8')
      address = JSON.parse(raw).address
      const draft = parseClipFile(raw)
      const archived = await prepareSnapshot(draft.snapshot, draft)
      assert.doesNotMatch(
        archived.html,
        /Hidden|Ignore this|Not here|TestPrivateInput|<script|<input|onclick=/,
      )
      if (c.multi) assert.match(archived.html, /Last cell/)
      else {
        assert.match(archived.html, /data:image\/png;base64,/)
        assert.match(archived.html, /href="#paperledge-1"/)
        assert.match(archived.html, /<figure id="paperledge-1">/)
        assert.match(archived.html, /href="#paperledge-2"/)
        assert.match(archived.html, /<a id="paperledge-2">/)
        assert.match(archived.html, /<ol start="5" reversed type="A"><li value="2">/)
        assert.match(archived.html, /<math display="block"><mi>x<\/mi><\/math>/)
        await writeFile('work/webkit-snapshot.shelfclip', raw)
        await writeFile('work/webkit-message.json', JSON.stringify(parts))
      }
    } else assert.equal(!!data.transfer, false)
    const shared = parseCapture(address)
    assert.equal(shared.title, c.title)
    assert.equal(shared.clip, c.text)
    if (c.pdf) assert.equal(shared.pdf, c.pdf)
    if (c.by) assert.equal(shared.author, c.by)
    assert.equal(await popup.locator('#open').getAttribute('href'), address)
    if (c.deny) assert.match(await popup.locator('p').innerText(), /download/)
    if (c.selection) await writeFile('work/webkit.shelfclip', data.address)
    if (c.multi)
      await writeFile('work/webkit-large.json', JSON.stringify(await popup.evaluate(() => window.parts)))
    if (c === cases[0]) await popup.screenshot({ path: 'work/popup.png' })
    assert.deepEqual(errs, [])
    console.log(c.title, 'capture passed')
    await popup.close()
  }
} finally {
  await web.close()
}
