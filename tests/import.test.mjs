import test from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { promises as dns } from 'node:dns'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import {
  parseCapture,
  lookup,
  fetchPDF,
  identifier,
  publicURL,
  htmlPage,
  download,
} from '../desktop/import.cjs'
import { describePage } from '../safari/metadata.js'
test('DOI, modern and old arXiv identifiers and URLs', () => {
  assert.equal(identifier('doi:10.1200/x').doi, '10.1200/x')
  assert.equal(identifier('https://doi.org/10.1038/abc').doi, '10.1038/abc')
  for (const id of ['2010.11929v1', 'math-ph/9901234', 'cs/0101234']) {
    assert.equal(identifier('https://arxiv.org/pdf/' + id + '.pdf').url, 'https://arxiv.org/abs/' + id)
    assert.equal(identifier(id).pdf, 'https://arxiv.org/pdf/' + id)
  }
})
test('pasted HTML is parsed as data and publisher tags take priority', () => {
  const meta = htmlPage(
    '<title>Noise</title><meta name="citation_title" content="A &amp; B"><meta name="citation_pdf_url" content="./1.pdf"><meta name="citation_author" content="Rao"><script>throw Error()</script><p>Hello</p>',
    'https://example.com/issue/abc',
  )
  assert.equal(meta.title, 'A & B')
  assert.equal(meta.pdf, 'https://example.com/issue/1.pdf')
  assert.equal(meta.clip, 'Hello')
})
test('network downloads require public HTTPS names, valid PDFs and no embedded credentials', async () => {
  for (const url of [
    'ftp://example.org',
    'http://insecure.org',
    'https://example.com:444/',
    'https://a:b@example.com',
    'https://[::1]/',
    'https://localhost/',
    'https://127.1',
    'https://myhost.local/',
  ])
    assert.throws(() => publicURL(url))
  await assert.rejects(
    fetchPDF('https://example.org', async () => ({ data: Buffer.from('<html>sign in') })),
    /PDF/,
  )
})
test('clip review accepts only safe fields and URL types', () => {
  const clip = (v) =>
    'elvet-paperledge://capture#' + Buffer.from(JSON.stringify(v)).toString('base64url')
  const value = parseCapture(
    clip({
      url: 'https://example.org',
      title: 'Example',
      pdf: 'file:///tmp/private.pdf',
      token: 'fake',
      path: '../../outside',
      clip: 'β₁',
    }),
  )
  assert.equal(value.pdf, '')
  assert.equal(value.token, undefined)
  assert.equal(value.path, undefined)
  assert.equal(value.clip, 'β₁')
  assert.equal(value.fromBrowser, 'Safari')
  assert.equal(parseCapture(clip({ url: value.url, browser: 'chrome' })).fromBrowser, 'Chrome')
  assert.equal(parseCapture(clip({ url: value.url, browser: 'untrusted' })).fromBrowser, 'Safari')
  for (const v of [
    clip({ url: 'javascript:alert(1)' }),
    clip({ url: 'file:///Users/me' }),
    'elvet-paperledge://run#abc',
    'https://example.com/',
  ])
    assert.throws(() => parseCapture(v))
})
test('fallback when a PDF tab does not permit script injection', () => {
  const p = describePage({ url: 'https://arxiv.org/pdf/2010.11929', title: 'Vision Transformer' })
  assert.equal(p.type, 'article')
  assert.equal(p.pdf, p.url)
})
test('DOI import normalises downloadable links and authors', async () => {
  const it = await lookup('10.2222/fake', async () => ({
    data: Buffer.from(
      JSON.stringify({
        message: {
          title: ['A study'],
          author: [{ family: 'Rao', given: 'Asha' }],
          link: [{ URL: 'http://example.org/1.pdf', 'content-type': 'application/pdf' }],
        },
      }),
    ),
  }))
  assert.equal(it.author, 'Asha Rao')
  assert.equal(it.pdf, 'https://example.org/1.pdf')
})

test('historical publication dates survive capture, and a decimal is not a preprint', () => {
  const entry = htmlPage(
    '<title>Poèmes et chansons</title><meta name="dc.date.issued" content="1284">',
    'https://catalogue.example/one',
  )
  assert.equal(entry.year, '1284')
  assert.throws(() => identifier('1234.5678'))
})

test('redirects must resolve publicly on every hop and use the exact checked addresses', async (t) => {
  const connected = []
  const resolutions = []
  let destination = 'https://collections.example/paper?utm_campaign=tracking'
  t.mock.method(dns, 'lookup', async (host) => {
    resolutions.push(host)
    const internal = { address: '127.0.0.1', family: 4 }
    return host === 'alias.example' ? [internal] : [internal, { address: '93.184.216.34', family: 4 }]
  })
  t.mock.method(https, 'get', (url, opts, done) => {
    assert.equal(opts.agent, false)
    assert.equal(opts.rejectUnauthorized, true)
    assert.ok(!Object.keys(opts.headers).some((key) => /cookie|authorization|referer/i.test(key)))
    opts.lookup(url.hostname, {}, (err, address, family) => {
      assert.ifError(err)
      connected.push([url.href, address, family])
    })
    const response = Readable.from([Buffer.from('Public page')])
    const redirect = url.hostname === 'author.example'
    response.statusCode = redirect ? 302 : 200
    response.headers = redirect
      ? { location: destination }
      : { 'content-type': 'text/html; charset=utf-8' }
    queueMicrotask(() => done(response))
    return new EventEmitter()
  })
  const start = 'https://author.example/paper'
  const result = await download(start)
  assert.equal(result.contentType, 'text/html')
  assert.deepEqual(connected, [
    [start, '93.184.216.34', 4],
    ['https://collections.example/paper', '93.184.216.34', 4],
  ])
  destination = 'https://alias.example/item'
  await assert.rejects(download(start), /Private network/)
  for (const unsafe of [
    'http://collections.example/paper',
    'https://user@catalogue.example/paper',
    'https://catalogue.example/paper?token=short',
  ]) {
    destination = unsafe
    await assert.rejects(download(start), /public HTTPS/)
  }
  assert.equal(connected.length, 6)
  assert.equal(resolutions.includes('catalogue.example'), false)
})
