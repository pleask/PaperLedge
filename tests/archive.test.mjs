import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm, mkdir, realpath, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Library, hash } from '../desktop/library.cjs'
import { prepareSnapshot, savedText } from '../desktop/archive.cjs'
import { lookup, parseClipFile } from '../desktop/import.cjs'
import { ask } from '../desktop/research.cjs'
const root = async (t) => {
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), 'paperledge-web-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new Library(dir, { name: 'Tester', id: 'test' })
}
const page = { url: 'https://example.org/story', title: 'Why an archive matters' }
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const address = 'elvet-paperledge://capture#' + Buffer.from(JSON.stringify(page)).toString('base64url')
test('untrusted clips are reduced to safe semantic HTML with no script, form data or external subresources', async () => {
  const raw =
    '<html><head><style>@import url(https://attacker.example)</style></head><body><main><h1>My title</h1><p style="background:url(https://attacker.example);font-weight:bold">Passage &amp; more <i>text</i></p><form><input value="secret"></form><textarea>secret</textarea><p hidden>secret</p><script>secret</script><img src="https://elsewhere.example/x" alt="Picture"><svg onload="secret"></svg><a href="javascript:secret()">Unsafe</a><a href="/source" onclick="secret()">Public</a><table><tr><td>Cell one</td></tr></table><img src="data:image/png;base64,' +
    image.toString('base64') +
    '"></main></body></html>'
  const clip = parseClipFile(
    JSON.stringify({
      format: 'paperledge/1',
      address,
      snapshot: { html: raw, captured: 'not a date', ticket: 'unsafe' },
    }),
  )
  const result = await prepareSnapshot(clip.snapshot, clip)
  assert.doesNotMatch(
    result.html,
    /secret|<script|attacker|elsewhere|<svg|onclick|javascript:|<input|<form|style="background/i,
  )
  assert.match(result.html, /font-weight:bold/)
  assert.match(result.html, /data:image\/png;base64/)
  assert.match(result.html, /https:\/\/example.org\/source/)
  assert.match(result.html, /Content-Security-Policy/)
  assert.match(savedText(result.html, [result.digest]), /Cell one/)
  assert.equal(savedText(result.html.replace('Cell one', 'Changed'), [result.digest]), '')
  assert.equal(result.missed, 1)
  assert.equal(parseClipFile(address).url, page.url)
  assert.throws(() =>
    parseClipFile(JSON.stringify({ format: 'paperledge/1', address, snapshot: { html: 1 } })),
  )
})
test('in-page links follow the clipped article without reusing page-defined IDs and names', async () => {
  const { html } = await prepareSnapshot(
    {
      html: `<main>
      <a href="#__proto__">Figure</a>
      <a href="#n%C2%BA%201">Note</a>
      <a href="/story#ratio%">Ratio</a>
      <a href="https://example.org/story#old">Original</a>
      <a href="#top">Up</a>
      <a href="https://elsewhere.org/story#old">Other article</a>
      <figure id="__proto__"><figcaption>Chart</figcaption></figure>
      <a name="nº 1"></a><p>Note body</p>
      <p id="ratio%">Ratio body</p>
      <a name="old"></a><h2 id="old">Original target</h2>
      <p id="old">Duplicate</p><p id="location">Unused</p>
    </main>`,
    },
    { ...page, url: page.url + '#already-here' },
  )
  assert.match(html, /<figure id="paperledge-1"><figcaption>Chart/)
  assert.match(html, /<a id="paperledge-2"><\/a><p>Note body/)
  assert.match(html, /<p id="paperledge-3">Ratio body/)
  assert.match(html, /<h2 id="paperledge-4">Original target/)
  assert.equal((html.match(/ id="/g) || []).length, 4)
  for (let n = 1; n <= 4; n++) assert.ok(html.includes('href="#paperledge-' + n + '"'))
  assert.match(html, /href="#"/)
  assert.match(html, /href="https:\/\/elsewhere.org\/story#old"/)
  assert.doesNotMatch(html, /__proto__|id="location"|<a name=/)
})
test('archive retains numbered lists, figure structure and formatted maths with no duplicate TeX', async () => {
  const result = await prepareSnapshot(
    {
      html: `<section lang="pt-BR" dir="rtl">
      <ol type="I" reversed start="12"><li value="-5">Step</li></ol>
      <math display="block"><semantics><mfrac><mi>m</mi><mi>n</mi></mfrac><annotation encoding="application/x-tex">Duplicate</annotation></semantics></math>
      <a href="#chart">See chart</a><img id="chart" src="data:image/png;base64,${image.toString('base64')}" alt="Chart">
      <ol type="invalid" start="invalid"><li value="invalid">Another</li></ol>
      <math display="invalid"><mi>x</mi></math>
      <div value="invalid" type="invalid" reversed></div>
    </section>`,
    },
    page,
  )
  assert.match(result.html, /<section lang="pt-BR" dir="rtl">/)
  assert.match(result.html, /<ol start="12" reversed type="I"><li value="-5">Step/)
  assert.match(result.html, /<math display="block"><mfrac><mi>m<\/mi><mi>n<\/mi><\/mfrac><\/math>/)
  assert.match(result.html, /<span id="paperledge-1"><\/span><img src="data:image\/png;base64,/)
  assert.doesNotMatch(result.html, /invalid|Duplicate|annotation/)
})
test('repeated capture preserves the first HTML and its notes, deduplicating the same article', async (t) => {
  const lib = await root(t)
  const archive = (html) => prepareSnapshot({ html }, page)
  const a = await archive('<h1>Original</h1><p>The first text.</p>')
  const { id } = await lib.add(page, null, '', a)
  const first = await lib.snapshot(id)
  assert.ok(first.endsWith('snapshot.html'))
  const copy = await lib.add(page, null, '', await archive('<h1>Original</h1><p>The first text.</p>'))
  assert.equal(copy.archived, false)
  const updated = await lib.add(page, null, '', await archive('<h1>Latest</h1><p>A new passage.</p>'))
  assert.equal(updated.archived, true)
  assert.equal(lib.items.length, 1)
  assert.equal(lib.get(id).snapshots.length, 2)
  assert.match(await lib.savedText(id), /A new passage/)
  assert.equal(first, await lib.snapshot(id, 1))
  assert.equal(await readFile(first, 'utf8'), a.html)
  await assert.rejects(lib.snapshot(id, 7))
})
test('pasted URLs prepare snapshots with limited, public, same-origin image retrieval only when saved', async () => {
  const html =
    '<p>Text before a figure</p><img src="/diagram.png"><img alt="No remote fetch" src="https://other.example/img"><img src="file:///tmp/local.png"><img src="/gone.png">'
  const candidate = await lookup(page.url, async (url) => ({ url, data: Buffer.from(html) }))
  assert.ok(candidate.snapshot)
  const requests = []
  const archived = await prepareSnapshot(candidate.snapshot, candidate, async (url) => {
    requests.push(url)
    if (url.endsWith('gone.png')) throw Error('Missing')
    return { data: image }
  })
  assert.deepEqual(requests.sort(), ['https://example.org/diagram.png', 'https://example.org/gone.png'])
  assert.match(archived.html, /data:image\/png;base64/)
  assert.doesNotMatch(archived.html, /other.example|file:\/\/|local.png/)
})
test('a shared PaperPane comment appears in Notes, and reaches the assistant only with consent', async (t) => {
  const lib = await root(t)
  const archive = await prepareSnapshot({ html: '<p>Fossils were discovered in July.</p>' }, page)
  const { id } = await lib.add(page, null, '', archive)
  const file = await lib.snapshot(id)
  const owner = 'd'.repeat(24)
  const name = file + '.paperpane-' + owner + '.json'
  const folderNote = {
    format: 'paperpane/1',
    owner,
    author: 'Iris',
    sha256: hash(archive.html),
    notes: [
      { to: { page: 1, y: 0.4 }, text: 'private idea', quote: 'fossils' },
      { to: { page: 1, y: 0.4 }, text: 'deleted', quote: '', deleted: 5 },
    ],
  }
  await writeFile(name, JSON.stringify(folderNote))
  await lib.load()
  const other = (await lib.notes(id)).find((n) => n.label)
  assert.match(other.label, /PaperPane · Iris/)
  assert.match(other.text, /Snapshot/)
  assert.doesNotMatch(other.text, /p\. 2/)
  assert.doesNotMatch(other.text, /deleted/)
  assert.deepEqual(await lib.notes(id, true), [])
  let last
  const settings = {
    lib,
    ids: [id],
    question: 'When were the fossils found?',
    agent: {
      request: async ({ prompt }) => {
        last = prompt
        return { answer: 'July', citations: [1] }
      },
    },
    report: () => {},
    signal: AbortSignal.timeout(5000),
  }
  await ask(settings)
  assert.match(last, /discovered in July/)
  assert.doesNotMatch(last, /private idea/)
  await ask({ ...settings, includeNotes: true })
  assert.match(last, /private idea/)
  await writeFile(file, 'different version')
  assert.ok((await lib.notes(id)).find((n) => n.failed))
  assert.equal(await lib.savedText(id), '')
})
test('private and empty exports, linked files and paths outside the record are not offered as readable snapshots', async (t) => {
  const lib = await root(t)
  const dir = path.join(lib.root, 'entry')
  await mkdir(dir)
  await writeFile(
    path.join(dir, 'info.yaml'),
    'title: Work\nfiles: [paper.pdf, private.html, shell.html, original.html, "../other.html", linked.html]\n',
  )
  for (const name of ['private.html', 'shell.html', 'original.html'])
    await writeFile(path.join(dir, name), '<p>text</p>')
  await symlink(path.join(dir, 'original.html'), path.join(dir, 'linked.html'))
  await writeFile(
    path.join(dir, '.zotero.json'),
    JSON.stringify({
      attachments: [
        { file: 'private.html', textStatus: 'Account settings snapshot.' },
        { file: 'shell.html', textStatus: 'The saved webpage contained no text.' },
      ],
    }),
  )
  await lib.load()
  assert.deepEqual(lib.items[0].snapshots, ['original.html'])
  assert.equal(await lib.savedText(lib.items[0].id), '')
})

test('legacy Zotero account pages are excluded from the reader, clips and assistant evidence without rewriting the archive', async (t) => {
  const lib = await root(t)
  const dir = path.join(lib.root, 'older')
  await mkdir(dir)
  await writeFile(
    path.join(dir, 'info.yaml'),
    'title: "Website"\nfiles: [snapshot.html]\nshelf_clip: [clip.md]\nnotes: [clip.md, shelf-author.md]\n',
  )
  await writeFile(path.join(dir, 'shelf-author.md'), '# Notes by Reader\n\nPersonal note')
  await writeFile(path.join(dir, 'clip.md'), 'A private account record')
  const privatePage =
    '<!-- Page saved with SingleFile\n url: https://example.org/accounts/company/billing/plans\n--><html><body>Account page</body></html>'
  await writeFile(path.join(dir, 'snapshot.html'), privatePage)
  await writeFile(
    path.join(dir, '.zotero.json'),
    JSON.stringify({ records: [], attachments: [{ key: 'TEST0001', file: 'snapshot.html' }] }),
  )
  await lib.load()
  const [it] = lib.items
  assert.deepEqual(it.snapshots, [])
  assert.deepEqual(it.clips, [])
  assert.deepEqual(it.notes, ['shelf-author.md'])
  assert.deepEqual(await lib.notes(it.id, true), [])
  assert.equal(await readFile(path.join(dir, 'snapshot.html'), 'utf8'), privatePage)
  assert.equal(await readFile(path.join(dir, 'clip.md'), 'utf8'), 'A private account record')
  await writeFile(path.join(dir, 'snapshot.html'), '<html><body>Article</body></html>')
  await lib.load()
  assert.deepEqual(lib.items[0].snapshots, ['snapshot.html'])
  assert.deepEqual(lib.items[0].clips, ['clip.md'])
})
