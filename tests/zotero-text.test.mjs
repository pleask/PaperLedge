import test from 'node:test'
import assert from 'node:assert/strict'
import {
  snapshotText,
  privateSnapshot,
  notesMarkdown,
  annotationsMarkdown,
} from '../desktop/zotero-text.cjs'

const article = { title: 'What do we know?', url: 'https://example.org/' }

test('snapshot clips retain readable article text and table rows without running or embedding the page', () => {
  const html =
    '<html><head><title>Site name</title><style>secret</style></head><body>' +
    '<nav><svg><title>Settings</title></svg>secret</nav><main><h1>What do we know?</h1><p>A &amp; B <i>agree</i>.</p>' +
    '<span aria-hidden=true>secret</span><input value=secret><form>secret</form><button>secret</button>' +
    '<span style="display: none !important">secret</span><aside>secret</aside><script>secret</script>' +
    '<span contenteditable>secret</span><img alt="A figure" src="https://remote.example/track">' +
    '<a href="javascript:secret()">Read more</a><a href="/settings">Preferences</a>' +
    '<table><tr><th>Variable</th><th>Value</th></tr><tr><td>Mass</td><td>23</td></tr></table>' +
    '<p>&lt;img src=x&gt; ![image](https://example.org/)</p></main>' +
    '<footer>secret</footer></body></html>'
  const { text, textStatus } = snapshotText(html, article)
  assert.equal(textStatus, undefined)
  assert.equal(privateSnapshot(html, article), false)
  assert.match(text, /What do we know\?\n\nA & B agree\./)
  assert.match(text, /A figure/)
  assert.match(text, /Variable \| Value\nMass \| 23/)
  assert.doesNotMatch(text, /secret|Site name|remote\.example|<img|!\[/)
})

test('account URLs in saved origins override a public catalogue URL both in preview and on import', () => {
  for (const [html, item] of [
    [
      '<html><!--\nPage saved with SingleFile\n url: https://example.org/org/billing/plans\n-->',
      article,
    ],
    ['<link href="https://example.org/repo/settings/pages" rel="canonical">', article],
    ['<meta property="og:url" content="https://example.org/#/account-settings">', article],
    ['<title>Account Settings · Example</title>', article],
    ['<body><h1>Domain Portfolio: Example Site</h1>', article],
    ['', { url: 'https://example.org/dashboard' }],
    ['', { url: 'https://example.org/?access_token=abc' }],
    ['', { url: 'https://example.org/section/%73ettings/secret' }],
    ['', { title: 'Personal Settings' }],
  ]) {
    const saved = html + '<main>Do not index</main>'
    assert.equal(privateSnapshot(saved, item), true)
    const full = snapshotText(saved, item)
    assert.match(full.textStatus, /^Account settings snapshot/)
    assert.equal(full.text, '')
  }
  const late = '<!--' + 'x'.repeat(270000) + '--><title>Account settings</title><p>Secret</p>'
  assert.equal(privateSnapshot(late), false)
  assert.equal(snapshotText(late).text, '')
})

test('empty PDF viewer shells never produce searchable clips and active discussions retain all posts', () => {
  const shell =
    '<title>Saved document</title><nav>Next page</nav><embed type="application/pdf"><iframe></iframe>'
  assert.match(snapshotText(shell).textStatus, /^The saved webpage contained no/)
  assert.equal(snapshotText(shell).text, '')
  const discussion =
    '<main><article>First message.</article><article>Second message.</article><article>Third message.</article></main>'
  assert.equal(snapshotText(discussion).text, 'First message.\n\nSecond message.\n\nThird message.')
  assert.equal(snapshotText('<p>学術論文</p>').text, '学術論文')
})

test('notes keep independent attribution, dates, tags and useful formatting without inventing a byline', () => {
  const records = [
    {
      type: 'note',
      createdBy: 'Jane',
      dateAdded: '2025-03-04 10:20:00',
      tags: [{ name: 'To read' }],
      note: {
        note:
          '<div><p>A <b>definition</b> &amp; a <em>question</em>.</p>' +
          '<ol start="2"><li><p>First</p></li><li>Second</li></ol>' +
          '<a href="https://example.org/doc">Source</a><img src="file:///secret.png">' +
          '<a href="javascript:secret()">Ref</a><script>secret</script></div>',
      },
    },
    { type: 'note', note: { note: '<div>Standalone note<br>Second line</div>' } },
    { type: 'attachment', note: { note: '<p>Attached note</p>' } },
    { type: 'attachment', note: { note: '' } },
  ]
  const md = notesMarkdown(records)
  assert.match(md, /^# Jane · 2025-03-04/)
  assert.match(md, /A \*\*definition\*\* & a \*question\*\./)
  assert.match(md, /2\. First\n+3\. Second/)
  assert.match(md, /Source \(https:\/\/example\.org\/doc\)/)
  assert.match(md, /Tags · To read/)
  assert.match(md, /# Zotero note\n\nStandalone note\nSecond line/)
  assert.match(md, /Attached note/)
  assert.doesNotMatch(md, /secret|undefined|null|<div>/)
  assert.equal(notesMarkdown([]), '')
  assert.equal(annotationsMarkdown(records), '')
})

test('annotations sort within attachments, preserve page labels and colours and tolerate missing positions', () => {
  const records = [
    { type: 'attachment', itemID: 1, fields: { title: 'Paper' } },
    { type: 'attachment', itemID: 2, fields: { title: 'Discussion' } },
    {
      type: 'annotation',
      createdBy: 'editor',
      dateAdded: '2025-03-07',
      annotation: {
        parentItemID: 1,
        sortIndex: '0002',
        authorName: 'Mika',
        position: '{"pageIndex":4}',
        comment: 'Review this line.',
      },
    },
    {
      type: 'annotation',
      createdBy: 'Jaime',
      tags: [{ name: 'Background' }],
      annotation: {
        parentItemID: 1,
        sortIndex: '0001',
        pageLabel: 'iii',
        color: '#fffa00',
        text: 'One\ntwo',
        comment: 'Promising.',
      },
    },
    { type: 'annotation', annotation: { parentItemID: 2, position: 'bad', comment: 'Web note' } },
  ]
  const saved = structuredClone(records)
  const md = annotationsMarkdown(records)
  assert.deepEqual(records, saved)
  assert.match(md, /## Paper\n\n### Page iii · Jaime/)
  assert.match(md, /> One\n> two\n\nPromising\./)
  assert.match(md, /#fffa00 · Tags · Background/)
  assert.match(md, /### Page 5 · Mika · 2025-03-07\n\nReview this line\./)
  assert.match(md, /## Discussion\n\n### Annotation\n\nWeb note/)
  assert.doesNotMatch(md, /editor|undefined|null/)
  assert.equal(annotationsMarkdown([]), '')
})
