import assert from 'node:assert/strict'
import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import f from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { listLibraries, readLibrary } from '../desktop/zotero-db.cjs'

async function fixture(t) {
  const dir = await f.mkdtemp(path.join(os.tmpdir(), 'paperledge-source-'))
  const root = path.join(dir, 'source')
  const temp = path.join(dir, 'private')
  await f.mkdir(root)
  await f.mkdir(temp)
  t.mock.method(os, 'tmpdir', () => temp)
  t.after(async () => {
    const leftovers = await f.readdir(temp)
    await f.rm(dir, { recursive: true, force: true })
    assert.deepEqual(leftovers, [], 'A temporary copy of the library was retained.')
  })
  return { root, dir, file: path.join(root, 'zotero.sqlite') }
}

const minimum = `
  CREATE TABLE libraries(libraryID INTEGER PRIMARY KEY,type TEXT);
  CREATE TABLE itemTypes(itemTypeID INTEGER PRIMARY KEY,typeName TEXT);
  CREATE TABLE items(itemID INTEGER PRIMARY KEY,libraryID INTEGER,itemTypeID INTEGER,key TEXT);
  INSERT INTO libraries VALUES(1,'user');
  INSERT INTO itemTypes VALUES(1,'journalArticle'),(2,'attachment'),(3,'annotation'),(4,'note');
  INSERT INTO items VALUES(1,1,1,'SHARED01');
`

const live = `
  PRAGMA journal_mode=WAL;
  PRAGMA wal_autocheckpoint=0;
  ${minimum}
  ALTER TABLE libraries ADD COLUMN lastSync INTEGER;
  UPDATE libraries SET lastSync=1704067200;
  CREATE TABLE settings(setting,key,value);
  INSERT INTO settings VALUES ('account','userID',12345),('account','username','not-for-sharing');
  CREATE TABLE groups(groupID,libraryID,name);
  INSERT INTO groups VALUES(9999,2,'Reading club');
  INSERT INTO libraries VALUES(2,'group',0),(3,'feed',NULL);
  CREATE TABLE collections(collectionID PRIMARY KEY,libraryID,collectionName,parentCollectionID,key,version);
  INSERT INTO collections VALUES
   (1,2,'Science',NULL,'COLL0001',2),(2,2,'Fieldwork',1,'COLL0002',1),(3,2,'Empty',NULL,'COLL0003',1),
   (4,2,'Trash',NULL,'COLL0004',1),(5,2,'Old',4,'COLL0005',1),(6,1,'Outside',NULL,'COLL0006',1);
  CREATE TABLE deletedCollections(collectionID);
  INSERT INTO deletedCollections VALUES (4);
  CREATE TABLE collectionItems(itemID,collectionID,orderIndex);
  INSERT INTO collectionItems VALUES(2,1,3),(2,2,1),(2,5,1);
  INSERT INTO items VALUES (2,2,1,'SHARED01'),(3,2,2,'ATTACH01'),(4,2,3,'ANN00001'),
    (5,2,4,'NOTE0001'),(6,2,2,'ATTACH02'),(7,2,4,'NOTE0002'),(8,2,4,'NOTE0003'),
    (9,2,1,'TRASH001'),(10,2,2,'TRASH002'),(11,2,3,'TRASH003'),(12,2,2,'TRASH004'),
    (13,2,4,'TRASH005');
  CREATE TABLE deletedItems(itemID);
  INSERT INTO deletedItems VALUES (9),(12);
  CREATE TABLE itemData(itemID,fieldID,valueID);
  CREATE TABLE itemDataValues(valueID,value);
  CREATE TABLE fieldsCombined(fieldID,fieldName);
  INSERT INTO fieldsCombined VALUES (1,'title');
  INSERT INTO itemData VALUES (1,1,101),(2,1,102);
  INSERT INTO itemDataValues VALUES (101,'Private'),(102,'Something shared');
  CREATE TABLE itemAttachments(itemID,parentItemID,linkMode,contentType,path);
  INSERT INTO itemAttachments VALUES (3,2,1,'application/pdf','storage:example.pdf'),
    (6,NULL,2,'application/pdf','attachments:linked.pdf'), (10,9,1,NULL,NULL),(12,2,1,NULL,NULL);
  CREATE TABLE itemAnnotations(itemID,parentItemID,type,comment,position);
  INSERT INTO itemAnnotations VALUES(4,3,2,'Look again','{"pageIndex":3}'),(11,10,2,'Trashed','{}');
  CREATE TABLE itemNotes(itemID,parentItemID,note,title);
  INSERT INTO itemNotes VALUES(5,3,'<p>A note</p>','A note'),(7,NULL,'Standalone',''),
    (8,2,'Child of article',''),(13,12,'Deleted','');
  CREATE TABLE users(userID,name);
  INSERT INTO users VALUES(77,'reader'),(88,'editor');
  CREATE TABLE groupItems(itemID,createdByUserID,lastModifiedByUserID);
  INSERT INTO groupItems VALUES(4,77,88);
  CREATE TABLE itemCreators(itemID,creatorID,creatorTypeID,orderIndex);
  CREATE TABLE creators(creatorID,firstName,lastName,fieldMode);
  CREATE TABLE creatorTypes(creatorTypeID,creatorType);
  INSERT INTO creators VALUES(1,'','An organisation',1),(2,'Anna','Li',0);
  INSERT INTO creatorTypes VALUES(1,'author'),(2,'editor');
  INSERT INTO itemCreators VALUES(2,1,2,1),(2,2,1,0);
  CREATE TABLE itemTags(itemID,tagID,type);
  CREATE TABLE tags(tagID,name);
  INSERT INTO itemTags VALUES(2,1,1),(2,2,0);
  INSERT INTO tags VALUES(1,'Outside'),(2,'To read');
  CREATE TABLE itemRelations(itemID,predicateID,object);
  CREATE TABLE relationPredicates(predicateID,predicate);
  INSERT INTO itemRelations VALUES(2,1,'a relation');
  INSERT INTO relationPredicates VALUES(1,'dc:relation');
`
async function inventory(root) {
  const files = await f.readdir(root)
  return Promise.all(
    files.sort().map(async (name) => {
      const st = await f.lstat(path.join(root, name), { bigint: true })
      return [name, st.size, st.ino, st.ctimeNs, st.mtimeNs]
    }),
  )
}

test('copies include committed WAL pages and never touch Zotero’s database or shared index', async (t) => {
  const { root, file } = await fixture(t)
  const writer = new DatabaseSync(file)
  try {
    writer.exec(live)
    writer.exec("BEGIN; UPDATE itemDataValues SET value='Not committed' WHERE valueID=102")
    const before = await inventory(root)
    assert.ok(before.find(([name]) => name.endsWith('-wal'))[1] > 0)
    const libs = await listLibraries(root)
    assert.deepEqual(
      libs.map((l) => l.name),
      ['My Library', 'Reading club'],
    )
    assert.match(libs[0].identity, /^users\/[a-f0-9]{64}$/)
    assert.ok(!JSON.stringify(libs).includes('not-for-sharing'))
    assert.equal(libs[0].lastSyncUTC, '2024-01-01 00:00:00')
    assert.equal(libs[1].identity, 'groups/9999')
    assert.equal(libs[1].lastSyncUTC, null)
    const { source, collections, entries } = await readLibrary(root, 2)
    assert.deepEqual(source, libs[1])
    assert.deepEqual(
      collections.map((c) => c.collectionID),
      [1, 2, 3],
    )
    assert.deepEqual(
      entries.map((e) => e.key),
      ['SHARED01', 'ATTACH02', 'NOTE0002'],
    )
    assert.deepEqual(
      entries[0].records.map((r) => r.itemID),
      [2, 3, 4, 5, 8],
    )
    const [r, pdf, mark, note] = entries[0].records
    assert.equal(r.fields.title, 'Something shared')
    assert.deepEqual(
      r.creators.map((c) => [c.lastName, c.creatorType, c.fieldMode]),
      [
        ['Li', 'author', 0],
        ['An organisation', 'editor', 1],
      ],
    )
    assert.deepEqual(r.relations, [{ predicate: 'dc:relation', object: 'a relation' }])
    assert.deepEqual(r.tags, [
      { name: 'To read', type: 0 },
      { name: 'Outside', type: 1 },
    ])
    assert.deepEqual(
      r.collections.map((c) => [c.collectionID, c.orderIndex]),
      [
        [1, 3],
        [2, 1],
      ],
    )
    assert.equal(pdf.attachment.path, 'storage:example.pdf')
    assert.equal(mark.parent, pdf.itemID)
    assert.equal(mark.annotation.position, '{"pageIndex":3}')
    assert.equal(mark.createdBy, 'reader')
    assert.equal(mark.lastModifiedBy, 'editor')
    assert.equal(note.note.note, '<p>A note</p>')
    assert.equal(entries[1].records[0].attachment.linkMode, 2)
    assert.equal(entries[2].records[0].type, 'note')
    assert.equal((await readLibrary(root, 1)).entries[0].records[0].fields.title, 'Private')
    await assert.rejects(readLibrary(root, 3), /personal or group/)
    await assert.rejects(readLibrary(root, '1 OR 1=1'), /personal or group/)
    assert.deepEqual(await inventory(root), before)
  } finally {
    writer.close()
  }
})

test('an offline personal library can omit group and sync tables', async (t) => {
  const { root, file } = await fixture(t)
  const db = new DatabaseSync(file)
  db.exec(minimum)
  db.close()
  await f.chmod(file, 0o400)
  const before = await inventory(root)
  const libs = await listLibraries(root)
  assert.equal(libs.length, 1)
  const result = await readLibrary(root, 1)
  assert.equal(result.source.identity, libs[0].identity)
  assert.equal(result.source.groupID, null)
  assert.deepEqual(result.collections, [])
  assert.equal(result.entries[0].records[0].createdBy, null)
  assert.deepEqual(await inventory(root), before)
})

test('rejects symlinks and hardlinks without opening the linked database', async (t) => {
  const { root, dir, file } = await fixture(t)
  const db = new DatabaseSync(file)
  db.exec(minimum)
  db.close()
  const alias = path.join(dir, 'alias')
  await f.symlink(root, alias)
  await assert.rejects(listLibraries(alias), /Linked/)
  const other = path.join(dir, 'original')
  await f.rename(file, other)
  await f.symlink(other, file)
  await assert.rejects(listLibraries(root), /Linked/)
  await f.unlink(file)
  await f.link(other, file)
  await assert.rejects(listLibraries(root), /Linked/)
  await f.unlink(file)
  await f.rename(other, file)
  await f.symlink(file, file + '-wal')
  await assert.rejects(listLibraries(root), /Linked/)
})

test('fails cleanly for missing or damaged databases, unsupported schemas, unsafe keys and cancellation', async (t) => {
  const { root, file } = await fixture(t)
  await assert.rejects(listLibraries(root), /contains zotero.sqlite/)
  await f.writeFile(file, Buffer.alloc(512))
  await assert.rejects(listLibraries(root), /supported Zotero/)
  await f.unlink(file)
  const db = new DatabaseSync(file)
  try {
    db.exec("CREATE VIEW libraries AS SELECT 1 AS libraryID, 'user' AS type;")
    await assert.rejects(listLibraries(root), /supported Zotero/)
    db.exec('DROP VIEW libraries;' + minimum + "UPDATE items SET key='../oops';")
    await assert.rejects(readLibrary(root, 1), /supported Zotero/)
    db.exec(
      "UPDATE items SET key='PAPER123'; CREATE TABLE itemNotes(itemID,parentItemID); INSERT INTO itemNotes VALUES (1,1);",
    )
    await assert.rejects(readLibrary(root, 1), /circular parent/)
    const controller = new AbortController()
    const read = readLibrary(root, 1, controller.signal)
    controller.abort()
    await assert.rejects(read, { name: 'AbortError' })
    await assert.rejects(listLibraries(root, controller.signal), { name: 'AbortError' })
  } finally {
    db.close()
  }
})
