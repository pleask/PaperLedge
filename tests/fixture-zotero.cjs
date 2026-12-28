'use strict'
const { mkdir, readdir, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { PDFDocument } = require('pdf-lib')

// A small, entirely synthetic data folder. The linked PDF lives outside this
// folder. Tests can opt in to providing its base directory or leave it missing.
const groupName = 'Reading Group'
const title = 'Measuring the Evening Sky'
const comment = 'Check the moon phase.'
const note = 'Observe again next month.'
const quote = 'Count the visible stars.'
const linkedRelative = 'Papers/Linked.pdf'
const schema = `
  CREATE TABLE libraries (libraryID INTEGER PRIMARY KEY, type TEXT, version INTEGER, storageVersion INTEGER, lastSync INTEGER);
  CREATE TABLE groups (groupID INTEGER PRIMARY KEY, libraryID INTEGER, name TEXT);
  CREATE TABLE settings (setting TEXT, key TEXT, value TEXT);
  CREATE TABLE users (userID INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE groupItems (itemID INTEGER PRIMARY KEY, createdByUserID INTEGER, lastModifiedByUserID INTEGER);
  CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
  CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INTEGER, libraryID INTEGER, key TEXT, version INTEGER DEFAULT 1, dateAdded TEXT DEFAULT '2025-01-01 12:00:00', dateModified TEXT DEFAULT '2025-01-01 12:00:00');
  CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY, dateDeleted TEXT);
  CREATE TABLE fields (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
  CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
  CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
  CREATE TABLE creatorTypes (creatorTypeID INTEGER PRIMARY KEY, creatorType TEXT);
  CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT, fieldMode INTEGER);
  CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, creatorTypeID INTEGER, orderIndex INTEGER);
  CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE itemTags (itemID INTEGER, tagID INTEGER, type INTEGER);
  CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INTEGER, libraryID INTEGER, key TEXT, version INTEGER);
  CREATE TABLE collectionItems (collectionID INTEGER, itemID INTEGER, orderIndex INTEGER);
  CREATE TABLE itemNotes (itemID INTEGER PRIMARY KEY, parentItemID INTEGER, note TEXT, title TEXT);
  CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INTEGER, linkMode INTEGER, contentType TEXT, path TEXT, storageHash TEXT);
  CREATE TABLE itemAnnotations (itemID INTEGER PRIMARY KEY, parentItemID INTEGER, type INTEGER, authorName TEXT, text TEXT, comment TEXT, color TEXT, pageLabel TEXT, sortIndex TEXT, position TEXT, isExternal INTEGER DEFAULT 0);
`

function field(db, itemID, fieldID, value) {
  const { lastInsertRowid } = db.prepare('INSERT INTO itemDataValues(value) VALUES (?)').run(value)
  db.prepare('INSERT INTO itemData VALUES(?,?,?)').run(itemID, fieldID, lastInsertRowid)
}

async function fixture(root) {
  await mkdir(root, { recursive: true })
  if ((await readdir(root)).length) throw Error('Expected an empty Zotero fixture directory.')
  const file = (key, name) => join(root, 'storage', key, name)
  const pdf = file('PDFAT222', 'Evening sky.pdf')
  const html = file('WEBAT222', 'Stars.html')
  const missing = file('MISSAT22', 'Awaiting download.pdf')
  const paper = await PDFDocument.create()
  paper.setTitle(title)
  paper.setAuthor('Lin Stone')
  paper.setCreationDate(new Date('2025-01-01T12:00:00Z'))
  paper.setModificationDate(new Date('2025-01-01T12:00:00Z'))
  const page = paper.addPage([612, 792])
  page.drawText(title, { x: 72, y: 700, size: 21 })
  page.drawText('Record the brightness after sunset.', { x: 72, y: 650, size: 12 })
  for (const key of ['PDFAT222', 'WEBAT222', 'MISSAT22']) await mkdir(file(key, ''), { recursive: true })
  await writeFile(pdf, await paper.save())
  await writeFile(
    html,
    `<!doctype html><html><head><meta charset="utf-8"><title>Star counts</title></head>
    <body><main><article><h1>Star counts</h1><p id="stars">${quote}</p>
    <p>Choose a clear moonless night and repeat the count in the same part of the sky.</p>
    </article></main></body></html>`,
  )

  const db = new DatabaseSync(join(root, 'zotero.sqlite'))
  try {
    db.exec(schema)
    db.exec(`
      INSERT INTO libraries VALUES (1,'user',3,3,1735732800),(2,'group',8,8,1735732800);
      INSERT INTO settings VALUES ('account','userID','111');
      INSERT INTO groups VALUES (3018,2,'${groupName}');
      INSERT INTO users VALUES (111,'River'),(222,'Robin');
      INSERT INTO itemTypes VALUES (1,'annotation'),(3,'attachment'),(22,'journalArticle'),(28,'note'),(36,'webpage');
      INSERT INTO fields VALUES (1,'title'),(2,'url'),(3,'date'),(4,'DOI');
      INSERT INTO items (itemID,itemTypeID,libraryID,key) VALUES
        (1,22,2,'PAPER222'),(2,3,2,'PDFAT222'),(3,1,2,'COMMENT2'),(4,28,2,'NOTE2222'),
        (5,36,2,'WEBPG222'),(6,3,2,'WEBAT222'),(7,1,2,'MARK2222'),
        (8,22,2,'MISSING2'),(9,3,2,'MISSAT22'),
        (10,22,2,'LINKED22'),(11,3,2,'LINKAT22'),
        (12,28,2,'MEMO2222'),(13,22,2,'TRASH222'),(14,3,2,'TRASHAT2'),
        (20,22,1,'MINE2222');
      INSERT INTO groupItems SELECT itemID,CASE WHEN itemID IN (3,4,12) THEN 111 ELSE 222 END,NULL FROM items WHERE libraryID=2;
      INSERT INTO deletedItems VALUES (13,'2025-01-02 13:00:00');
      INSERT INTO creatorTypes VALUES (1,'author');
      INSERT INTO creators VALUES (1,'Lin','Stone',0);
      INSERT INTO itemCreators VALUES (1,1,1,0);
      INSERT INTO tags VALUES (1,'Astronomy');
      INSERT INTO itemTags VALUES (1,1,0);
      INSERT INTO collections VALUES (1,'A',NULL,2,'FOLDERA2',1),(2,'B',1,2,'FOLDERB2',1),(3,'C',NULL,2,'FOLDERC2',1);
      INSERT INTO collectionItems VALUES (2,1,0),(3,1,0),(1,5,0);
      INSERT INTO itemAttachments VALUES
        (2,1,0,'application/pdf','storage:Evening sky.pdf',NULL),
        (6,5,1,'text/html','storage:Stars.html',NULL),
        (9,8,1,'application/pdf','storage:Awaiting download.pdf',NULL),
        (11,10,2,'application/pdf','attachments:${linkedRelative}',NULL),
        (14,13,0,'application/pdf','storage:Trashed.pdf',NULL);
      INSERT INTO itemNotes VALUES
        (4,1,'<div data-schema-version="9"><p>${note}</p></div>','Observations'),
        (12,NULL,'<p>Remember the <strong>tripod</strong>.</p>','Packing list');
    `)
    for (const row of [
      [1, 1, title],
      [1, 2, 'https://example.org/evening'],
      [1, 3, '2025-01-01 January 1, 2025'],
      [1, 4, '10.1234/example.2025'],
      [2, 1, 'Full Text PDF'],
      [5, 1, 'Star counts'],
      [5, 2, 'https://example.org/stars'],
      [6, 1, 'Snapshot'],
      [6, 2, 'https://example.org/stars'],
      [8, 1, 'A distant observatory'],
      [10, 1, 'The linked atlas'],
      [13, 1, 'A discarded draft'],
      [20, 1, 'A personal manuscript'],
    ])
      field(db, ...row)
    const mark = db.prepare(`INSERT INTO itemAnnotations
      (itemID,parentItemID,type,authorName,text,comment,color,pageLabel,sortIndex,position)
      VALUES (?,?,?,NULL,?,?,'#ffd400','1','00000|000012|00000',?)`)
    mark.run(3, 2, 2, null, comment, JSON.stringify({ pageIndex: 0, rects: [[56, 647, 68, 659]] }))
    mark.run(7, 6, 1, quote, null, JSON.stringify({ type: 'CssSelector', value: '#stars' }))
  } finally {
    db.close()
  }

  return {
    libraryID: 2,
    groupID: 3018,
    groupName,
    personalID: 1,
    pdf,
    html,
    missing,
    linkedRelative,
    key: 'PAPER222',
    title,
    commenter: 'River',
    comment,
    note,
    quote,
  }
}

async function addEntry(root) {
  const db = new DatabaseSync(join(root, 'zotero.sqlite'))
  try {
    db.exec(`
      INSERT INTO items (itemID,itemTypeID,libraryID,key,version) VALUES (21,22,2,'EXTRA222',9);
      INSERT INTO groupItems VALUES (21,222,NULL);
      INSERT INTO collectionItems VALUES (2,21,1);
      UPDATE libraries SET version=9 WHERE libraryID=2;
    `)
    field(db, 21, 1, 'Cloud cover at dawn')
    return 'EXTRA222'
  } finally {
    db.close()
  }
}

module.exports = { fixture, addEntry }
