import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import YAML from 'yaml'
import { metadata, entryName } from '../desktop/zotero-metadata.cjs'

const personal = { type: 'user', identity: 'user/library-one' }
const group = { type: 'group', identity: 'groups/1234', groupID: 1234 }
const first = {
  key: 'AB12CD34',
  type: 'journalArticle',
  createdBy: 'example-reader',
  dateAdded: '2025-03-10 01:02:03',
  fields: { date: '2021-00-00 2021', title: 'A clear example' },
}
const record = (type, fields, more = {}) => metadata(personal, [{ ...first, type, fields, ...more }])

test('Papis metadata retains the root record, authorship, membership and citation information', () => {
  const item = {
    ...first,
    creators: [
      { creatorType: 'author', orderIndex: 1, fieldMode: 1, lastName: 'Group Example' },
      { creatorType: 'editor', orderIndex: 2, firstName: 'Lao', lastName: 'Ming' },
      { creatorType: 'author', orderIndex: 0, firstName: 'Alex', lastName: 'Rivera' },
      { creatorType: 'translator', orderIndex: 3, firstName: 'Anna', lastName: 'Doe' },
    ],
    tags: [
      { name: 'Read', type: 0 },
      { name: 'Review', type: 1 },
      { name: 'Read', type: 0 },
    ],
    fields: {
      ...first.fields,
      title: 'A <i>clear</i> example &amp; a comparison',
      abstractNote: '<p>One.</p><p>Two.<script>hidden()</script></p>',
      DOI: 'https://doi.org/10.1234/ABC',
      url: 'https://example.com/test',
      publicationTitle: 'Test journal',
      accessDate: '2026-02-04 23:56:57',
      issue: '2',
      ISSN: '1234-5678',
      volume: '8',
      pages: '50-61',
      citationKey: 'Rivera:2021',
      extra: 'Citation Key: older',
    },
  }
  const child = { key: 'CD34AB12', fields: { title: 'Snapshot', url: 'https://example.net/' } }
  const folders = ['Reading/Methods', 'Seminar', 'Seminar']
  const old = structuredClone(item)
  const data = metadata(group, [item, child], folders)
  assert.deepEqual(item, old)
  assert.equal(data.title, 'A clear example & a comparison')
  assert.equal(data.author, 'Alex Rivera and Group Example')
  assert.equal(data.editor, 'Lao Ming')
  assert.equal(data.translator, 'Anna Doe')
  assert.equal(data.type, 'article')
  assert.equal(data.abstract, 'One. Two.')
  assert.equal(data.doi, '10.1234/ABC')
  assert.equal(data.url, item.fields.url)
  assert.equal(data.shelf_added_by, item.createdBy)
  assert.equal(data.shelf_added, '2025-03-10T01:02:03Z')
  assert.equal(data.ref, 'Rivera:2021')
  assert.equal(data.journal, 'Test journal')
  assert.equal(data.issn, '1234-5678')
  assert.equal(data.pages, '50-61')
  assert.equal(data.number, '2')
  assert.equal(data.volume, '8')
  assert.equal(data.year, '2021')
  assert.equal(data.date, '2021')
  assert.equal(data.urldate, '2026-02-04')
  assert.deepEqual(data.tags, ['Read', 'Review'])
  assert.equal(data.keywords, 'Review')
  assert.equal(data.zotero_link, 'zotero://select/groups/1234/items/AB12CD34')
  assert.equal(data.zotero_group, '1234')
  assert.equal(data.zotero_library, group.identity)
  assert.equal(data.zotero_type, first.type)
  assert.deepEqual(data.zotero_collections, ['Reading/Methods', 'Seminar'])
  assert.deepEqual(YAML.parse(YAML.stringify(data)), data)
})

test('stable identifiers distinguish libraries without depending on names or folders', () => {
  const item = metadata(personal, [first])
  assert.match(item.papis_id, /^[a-f0-9]{32}$/)
  assert.equal(item.zotero_link, 'zotero://select/library/items/AB12CD34')
  assert.equal(item.zotero_group, undefined)
  assert.equal(metadata({ ...group, groupID: null }, [first]).zotero_link, undefined)
  assert.equal(item.zotero_collections, undefined)
  assert.equal(item.shelf_added_by, first.createdBy)
  assert.equal(item.ref, '2021clear')
  assert.equal(
    item.papis_id,
    metadata(personal, [{ ...first, fields: { title: 'Renamed' } }], ['Other']).papis_id,
  )
  assert.notEqual(item.papis_id, metadata(group, [first]).papis_id)
  assert.notEqual(item.papis_id, metadata(personal, [{ ...first, key: 'AB12CD35' }]).papis_id)
  assert.throws(() => metadata({ ...group, groupID: '../test' }, [first]), /identity/)
  assert.throws(() => metadata(personal, [{ ...first, key: '../bad' }]), /key/)
})

test('identifiers can come from Zotero fields, Extra, old arXiv links or a DOI URL', () => {
  const paper = record('preprint', {
    title: 'A benchmark',
    extra: 'Citation Key: oldest.2024\narXiv:2401.01234 [cs.IR]\nDOI: 10.1111/test',
    repository: 'arXiv',
    archiveID: 'arXiv:2401.01234',
  })
  assert.equal(paper.ref, 'oldest.2024')
  assert.equal(paper.eprint, '2401.01234')
  assert.equal(paper.archiveprefix, 'arXiv')
  assert.equal(paper.primaryclass, 'cs.IR')
  assert.equal(paper.doi, '10.1111/test')
  assert.equal(
    record('preprint', { url: 'https://arxiv.org/pdf/hep-th/0101234v2.pdf' }).eprint,
    'hep-th/0101234v2',
  )
  const doiURL = record('preprint', { url: 'https://doi.org/10.48550/arXiv.2012.00456?ref=example' })
  assert.equal(doiURL.doi, '10.48550/arXiv.2012.00456')
  assert.equal(doiURL.eprint, '2012.00456')
  assert.equal(record('dataset', { archiveID: '2311.01234', repository: 'Elsewhere' }).eprint, undefined)
})

test('common publication types, attachment and standalone note records keep useful labels', () => {
  const book = record('bookSection', {
    title: 'Chapter',
    bookTitle: 'Example book',
    ISBN: '978-0',
    edition: 3,
  })
  assert.equal(book.type, 'incollection')
  assert.equal(book.booktitle, 'Example book')
  assert.equal(book.isbn, '978-0')
  assert.equal(book.edition, '3')
  const conference = record('conferencePaper', {
    proceedingsTitle: 'Proceedings',
    conferenceName: 'Symposium',
  })
  assert.equal(conference.type, 'inproceedings')
  assert.equal(conference.booktitle, 'Proceedings')
  const report = record('report', { reportNumber: '23', institution: 'Town Hall' })
  assert.equal(report.type, 'techreport')
  assert.equal(report.number, '23')
  assert.equal(report.institution, 'Town Hall')
  const thesis = record('thesis', { thesisType: 'Master’s Thesis', university: 'Example College' })
  assert.equal(thesis.type, 'mastersthesis')
  assert.equal(thesis.school, 'Example College')
  assert.equal(record('thesis', { thesisType: 'Ph.D.' }).type, 'phdthesis')
  assert.equal(record('thesis', { thesisType: 'Bachelor' }).type, 'misc')
  assert.equal(record('email', { subject: 'A subject' }).title, 'A subject')
  assert.equal(
    record('note', {}, { note: { title: '<b>Reading list</b>', note: 'More text' } }).title,
    'Reading list',
  )
  assert.equal(
    record('attachment', {}, { attachment: { contentType: 'application/pdf' } }).type,
    'article',
  )
  assert.equal(record('attachment', {}, { attachment: { contentType: 'text/html' } }).type, 'misc')
  assert.equal(record('webpage', { websiteTitle: 'Good reads' }).journal, 'Good reads')
  assert.equal(
    record('attachment', {}, { attachment: { path: 'storage:Local file.pdf' } }).title,
    'Local file.pdf',
  )
  assert.equal(
    record('statute', { nameOfAct: 'The Act', dateEnacted: '2024-06-00 June 2024' }).date,
    '2024-06',
  )
  assert.equal(record('case', { caseName: 'A v B', dateDecided: '25 February 1998' }).year, '1998')
  assert.equal(record('journalArticle', { date: '0000-00-00 n.d.' }).year, undefined)
})

test('untrusted field names, paths, URLs, identifiers and Extra do not control files or YAML', () => {
  const data = record('webpage', {
    url: 'https://u:p@example.org/',
    DOI: 'not an identifier',
    title: 'A comparison where x<y and y>z',
    files: ['/private/file'],
    extra: 'files: ../mine\nCitation Key: injected,field\nnotes: [secret]\n__proto__: {}',
    citationKey: 'key with spaces',
  })
  assert.equal(data.url, undefined)
  assert.equal(data.doi, undefined)
  assert.equal(data.notes, undefined)
  assert.equal(data.files, undefined)
  assert.equal(data.ref, 'comparison')
  assert.equal(data.title, 'A comparison where x<y and y>z')
  assert.equal(record('book', { title: '<script>bad</script>' }).title, 'Untitled item AB12CD34')
})

test('a linked Zotero URL survives a missing root URL without guessing among conflicting links', () => {
  const link = (url, linkMode = 3) => ({ type: 'attachment', fields: { url }, attachment: { linkMode } })
  const valid = link('https://example.net/source')
  const links = [valid, link('file:///private/document'), link('https://example.com/pdf', 1)]
  assert.equal(metadata(group, [first, ...links]).url, valid.fields.url)
  const web = { ...first, fields: { ...first.fields, url: 'https://example.org/canonical' } }
  assert.equal(metadata(group, [web, ...links]).url, web.fields.url)
  assert.equal(metadata(group, [first, ...links, link('https://example.net/other')]).url, undefined)
})

test('folder names stay readable, portable and unique under truncation', () => {
  const base = {
    title: 'Paper',
    author: 'X. Example and R. Other',
    year: '2020',
    zotero_key: 'TEST1234',
  }
  assert.equal(entryName(base), 'Example - 2020 - Paper [TEST1234]')
  assert.throws(() => entryName({ ...base, zotero_key: '../unsafe' }), /key/)
  for (const title of [
    '../.hidden/../../info.yaml',
    '..',
    '\u202e\\:*/?|">',
    '📖 éﬀก​あ'.repeat(200),
    'e' + '\u0301'.repeat(100),
  ]) {
    const name = entryName({ title, zotero_key: base.zotero_key })
    assert.equal(path.basename(name), name)
    assert.doesNotMatch(name, /^\.|[\\/:*?"<>|\p{Bidi_Control}\p{Cc}]/u)
    assert.ok(name.endsWith('[TEST1234]'))
    assert.ok(Buffer.byteLength(name) <= 150)
    assert.ok(Buffer.byteLength(name.normalize('NFD')) <= 150)
    assert.notEqual(name, entryName({ title, zotero_key: 'TEST5678' }))
  }
})
