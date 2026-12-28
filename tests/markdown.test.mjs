import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { transformSync } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Run the actual component in the normal node --test suite without starting Electron.
const source = new URL('../src/NoteMarkdown.jsx', import.meta.url)
const hook = registerHooks({
  load(url, context, next) {
    if (url !== source.href) return next(url, context)
    const { code } = transformSync(readFileSync(source, 'utf8'), { loader: 'jsx' })
    return { format: 'module', source: code, shortCircuit: true }
  },
})
const { NoteMarkdown } = await import(source.href)
hook.deregister()
const format = (text, options = {}) =>
  renderToStaticMarkup(createElement(NoteMarkdown, { text, ...options }))
const onLink = () => assert.fail('No link should open without an explicit click')

test('renders shared notes, escaped Zotero text and GFM without exposing Markdown punctuation', () => {
  const html = format(
    [
      '# Findings',
      '',
      '> Sample size &lt; 20 &amp; **blinded**',
      '> _check_ ~~first~~ second',
      '',
      '3. Compare methods',
      '4. Write up',
      '',
      '- [x] Read',
      '- [ ] Review',
      '',
      '---',
      '',
      '| Model | Accuracy |',
      '| --- | ---: |',
      '| Baseline | 72% |',
    ].join('\n'),
  )
  assert.match(html, /<h3>Findings<\/h3>/)
  assert.match(html, /<blockquote><p>Sample size &lt; 20 &amp; <strong>blinded<\/strong><br\/>/)
  assert.match(html, /<em>check<\/em> <del>first<\/del>/)
  assert.match(html, /<ol start="3"><li>Compare methods<\/li>/)
  assert.equal(html.match(/type="checkbox" disabled/g)?.length, 2)
  assert.equal(html.match(/checked=/g)?.length, 1)
  assert.match(html, /<hr\/>/)
  assert.match(html, /<table>.*<td align="right">72%<\/td>/)
})

test('explicitly labelled links only call the supplied handler, never native navigation', () => {
  const text = [
    '[page 4](#page=4)',
    '[paper](./Report%20A.pdf#page=6)',
    '[extra](attachment.pdf#page=8)',
    '[comment](zotero://open-pdf/groups/123/items/ABC12345?page=8&amp;annotation=EFG12345)',
    '[local](zotero://open-pdf/library/items/ABC12345?page=2)',
    '[source](https://example.org/report)',
    'http://example.com',
  ].join('\n')
  const html = format(text, { onLink })
  assert.equal(html.match(/role="link"/g)?.length, 7)
  assert.match(html, /Open Report A.pdf, page 6 in PaperPane/)
  assert.match(html, /title="https:\/\/example.org\/report"/)
  assert.doesNotMatch(html, /href=|<a\b/)
  const hover = format(text, { compact: true })
  assert.match(hover, /note-markdown compact/)
  assert.match(hover, /page 4/)
  assert.doesNotMatch(hover, /button|href=|role="link"/)
})

test('untrusted Markdown never becomes HTML, an image, a native URL or a path outside the item', () => {
  const text = [
    '<script>alert(1)</script>',
    '',
    'An <img onerror="bad" src="bad"> ![remote](https://example.com/pixel.png)',
    '',
    '<iframe src="file:///secret"></iframe>',
    '',
    '[arbitrary](javascript:alert(1)) [encoded](j&#x61;vascript:alert(1))',
    '[data](data:text/html,bad) [file](file:///etc/passwd)',
    '[outside](../private.pdf#page=1) [path](%2E%2E%2Fprivate.pdf#page=1)',
    '[network](//example.com/a.pdf#page=2) [auth](https://good:bad@example.com)',
    '[wrong](zotero://select/library/items/ABC12345) [bad](bad%file.pdf#page=1)',
  ].join('\n')
  const html = format(text, { onLink })
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /remote/)
  assert.match(html, /outside/)
  assert.doesNotMatch(html, /<(?:script|img|iframe|a|button)\b|role="link"|pixel.png/)
})

test('links in inline and fenced code remain literal', () => {
  const html = format('`[example](#page=4)`\n\n```js\nconst url = "https://example.org"\n```', {
    onLink,
  })
  assert.match(html, /<code>\[example\]\(#page=4\)<\/code>/)
  assert.match(html, /<pre><code>const url/)
  assert.doesNotMatch(html, /<button|href=/)
})

test('attached subfolders work and web links stay active when PaperPane is unavailable', () => {
  const text = [
    '[report](./docs/paper.pdf#page=12)',
    '[supplement](docs/A%20B.pdf#page=3)',
    '[comment](zotero://open-pdf/library/items/ABCD1234?page=3)',
    '[web](https://example.org)',
    '[invalid](./bad/../file.pdf#page=12)',
    '[encoded](folder/%2E%2e/file.pdf#page=12)',
    '[absolute](/Users/guest/file.pdf#page=1)',
    '[dot](docs/./file.pdf#page=1)',
    '[zero](#page=0)',
  ].join('\n')
  const active = format(text, { onLink })
  assert.equal(active.match(/role="link"/g)?.length, 4)
  assert.match(active, /Open docs\/A B.pdf, page 3 in PaperPane/)
  const fallback = format(text, { onLink, documentLinks: false })
  assert.equal(fallback.match(/role="link"/g)?.length, 1)
  assert.match(fallback, /title="https:\/\/example.org\/">web/)
  assert.match(fallback, /report/)
  assert.doesNotMatch(fallback, /PaperPane/)
})
