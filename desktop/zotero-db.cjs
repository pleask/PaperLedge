'use strict'

// Zotero can be open. SQLite must never create a journal or a shared-memory
// file beside its live database, even when the connection is read-only.
const fs = require('node:fs')
const f = fs.promises
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { DatabaseSync } = require('node:sqlite')

const changed = 'Zotero is updating its database. Close Zotero and try again.'
const missing = 'Choose the Zotero data folder that contains zotero.sqlite.'
const invalid = 'This database does not look like a supported Zotero library.'
const unsafe = 'Choose the original Zotero data folder. Linked database files are unsupported.'
const stamp = (st) => [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/')
async function inspect(file) {
  try {
    const st = await f.lstat(file, { bigint: true })
    if (!st.isFile() || st.nlink !== 1n) throw Error(unsafe)
    return st
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
async function files(root) {
  const db = path.join(root, 'zotero.sqlite')
  const [main, wal, journal] = await Promise.all([
    inspect(db),
    inspect(db + '-wal'),
    inspect(db + '-journal'),
  ])
  if (!main) throw Error(missing)
  if (journal?.size) throw Error(changed)
  return [main, wal]
}
async function copy(file, dest, before, signal) {
  const handle = await f.open(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  )
  try {
    if (stamp(await handle.stat({ bigint: true })) !== stamp(before)) throw Error(changed)
    await pipeline(
      handle.createReadStream({ end: Number(before.size) - 1 }),
      fs.createWriteStream(dest, { flags: 'wx', mode: 0o600 }),
      { signal },
    )
  } finally {
    await handle.close()
  }
}
async function snapshot(root, signal, read) {
  signal?.throwIfAborted()
  if (typeof root !== 'string' || !root || root.includes('\0')) throw Error(missing)
  const raw = path.resolve(root)
  const folder = await f.lstat(raw).catch(() => null)
  if (folder?.isSymbolicLink()) throw Error(unsafe)
  if (!folder?.isDirectory()) throw Error(missing)
  const canonical = await f.realpath(raw)
  // macOS aliases /tmp and /var to /private. Reject links in the chosen
  // path as well as links to the individual database files.
  const direct = process.platform === 'darwin' ? raw.replace(/^\/(tmp|var)\//, '/private/$1/') : raw
  if (canonical.normalize('NFC') !== direct.normalize('NFC')) throw Error(unsafe)
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted()
    const temp = await f.mkdtemp(path.join(os.tmpdir(), 'paperledge-zotero-'))
    const name = path.join(temp, 'zotero.sqlite')
    let db
    try {
      const before = await files(canonical)
      if (before[0].size < 100n) throw Error(invalid)
      // The WAL contains committed pages. SQLite rebuilds the WAL index
      // (-shm) in the private directory. Never reuse the live index.
      await copy(path.join(canonical, 'zotero.sqlite'), name, before[0], signal)
      if (before[1]?.size)
        await copy(path.join(canonical, 'zotero.sqlite-wal'), name + '-wal', before[1], signal)
      const after = await files(canonical)
      if (before.some((st, i) => (st && stamp(st)) !== (after[i] && stamp(after[i]))))
        throw Error(changed)
      signal?.throwIfAborted()
      db = new DatabaseSync(name, { readOnly: true, allowExtension: false })
      db.enableDefensive?.(true)
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY')
      if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok') throw Error(invalid)
      return read(db, canonical)
    } catch (e) {
      signal?.throwIfAborted()
      if (e.message === changed || e.code === 'ENOENT') {
        if (attempt < 2) continue
        throw Error(changed)
      }
      if (e.code === 'ERR_SQLITE_ERROR' || e.code === 'ERR_SQLITE_DENIED') throw Error(invalid)
      if (e.code === 'ENOSPC')
        throw Error('Free up space on this computer for a temporary copy of Zotero’s database.')
      throw e
    } finally {
      try {
        db?.close()
      } finally {
        await f.rm(temp, { recursive: true, force: true })
      }
    }
  }
}

// Table and column identifiers are fixed in this module. Older Zotero
// versions omit some columns and may not have group or annotation tables.
function schema(db) {
  const columns = new Map()
  return (name, ...required) => {
    if (!columns.has(name)) {
      const row = db
        .prepare("SELECT sql FROM sqlite_master WHERE type IN ('table','view') AND name=?")
        .get(name)
      if (row && !/^CREATE\s+TABLE\b/i.test(row.sql)) throw Error(invalid)
      columns.set(
        name,
        new Set(
          row
            ? db
                .prepare('PRAGMA table_info(' + name + ')')
                .all()
                .map((r) => r.name)
            : [],
        ),
      )
    }
    const names = columns.get(name)
    return names.size > 0 && required.every((column) => names.has(column))
  }
}
const digest = (s) => createHash('sha256').update(s).digest('hex')
function sources(db, root) {
  const has = schema(db)
  if (
    !has('libraries', 'libraryID', 'type') ||
    !has('items', 'libraryID', 'itemID', 'itemTypeID', 'key')
  )
    throw Error(invalid)
  let account
  if (has('settings', 'setting', 'key', 'value')) {
    const setting = db.prepare("SELECT value FROM settings WHERE setting='account' AND key=?")
    const id = setting.get('userID')?.value
    const local = setting.get('localUserKey')?.value
    if (id) account = 'user:' + id
    else if (local) account = 'local:' + local
  }
  const group = has('groups', 'groupID', 'libraryID', 'name')
    ? db.prepare('SELECT groupID,name FROM groups WHERE libraryID=?')
    : null
  const fields = ['version', 'storageVersion', 'lastSync'].filter((k) => has('libraries', k))
  const cols = ['libraryID', 'type', ...fields].join(',')
  return db
    .prepare(
      'SELECT ' + cols + " FROM libraries WHERE type IN ('user','group') ORDER BY type DESC,libraryID",
    )
    .all()
    .map((l) => {
      const { libraryID, type } = l
      const shared = type === 'group'
      const g = shared ? group?.get(libraryID) : null
      if (
        !Number.isSafeInteger(libraryID) ||
        libraryID <= 0 ||
        (g && (!Number.isSafeInteger(g.groupID) || g.groupID <= 0))
      )
        throw Error(invalid)
      const fallback = 'root:' + root + '/' + libraryID
      const sync = new Date(Number(l.lastSync) * 1000)
      return {
        libraryID,
        groupID: g?.groupID ?? null,
        type,
        name: shared ? g?.name || 'Group ' + libraryID : 'My Library',
        version: l.version ?? 0,
        storageVersion: l.storageVersion ?? 0,
        lastSyncUTC:
          l.lastSync > 0 && Number.isFinite(+sync)
            ? sync.toISOString().slice(0, 19).replace('T', ' ')
            : null,
        identity: shared
          ? 'groups/' + (g?.groupID ?? 'local-' + digest(fallback))
          : 'users/' + digest(account || fallback),
      }
    })
}
async function listLibraries(root, signal) {
  return snapshot(root, signal, sources)
}

// A deleted item can have a live attachment and that attachment can have
// live annotations. Walk complete trees so trash never reappears as roots.
function trees(rows, id, parent, deleted) {
  const ids = new Set(),
    keys = new Set(),
    children = new Map()
  for (const row of rows) {
    if (
      !Number.isSafeInteger(row[id]) ||
      row[id] <= 0 ||
      ids.has(row[id]) ||
      typeof row.key !== 'string' ||
      !/^[A-Za-z0-9]{1,32}$/.test(row.key) ||
      keys.has(row.key)
    )
      throw Error(invalid)
    ids.add(row[id])
    keys.add(row.key)
    const pid = row[parent] ?? null
    if (!children.has(pid)) children.set(pid, [])
    children.get(pid).push(row)
  }
  const groups = []
  let count = 0
  for (const top of children.get(null) || []) {
    const stack = [[top, false]],
      records = []
    while (stack.length) {
      const [row, skip] = stack.pop()
      count++
      const trashed = skip || deleted.has(row[id])
      if (!trashed) records.push(row)
      const next = children.get(row[id]) || []
      for (let i = next.length - 1; i >= 0; i--) stack.push([next[i], trashed])
    }
    if (records.length) groups.push({ key: top.key, records })
  }
  if (count !== ids.size)
    throw Error(
      'Zotero contains missing or circular parent links. Check its database integrity and try again.',
    )
  return groups
}

function extract(db, source, signal) {
  const { libraryID } = source
  const has = schema(db)
  const select = (sql) => db.prepare(sql).iterate(libraryID)
  const trash = (name, table, id) =>
    new Set(
      has(name, id)
        ? Array.from(
            select(`SELECT x.${id} FROM ${name} x JOIN ${table} USING(${id}) WHERE libraryID=?`),
            (r) => r[id],
          )
        : [],
    )
  const cols = (table, names) =>
    names
      .split(' ')
      .map((k) => (has(table, k) ? k : 'NULL AS ' + k))
      .join(',')
  const vocabulary = (name, id, field) => {
    const values = new Map()
    for (const table of [name + 'Combined', name]) {
      if (has(table, id, field)) {
        for (const row of db.prepare('SELECT ' + id + ',' + field + ' FROM ' + table).iterate())
          values.set(row[id], row[field])
      }
    }
    return values
  }
  const collections = new Map()
  if (has('collections')) {
    const sql =
      'SELECT collectionID,collectionName,key,' +
      cols('collections', 'parentCollectionID version') +
      ' FROM collections WHERE libraryID=? ORDER BY collectionID'
    const list = Array.from(select(sql), (r) => ({ ...r }))
    const active = trees(
      list,
      'collectionID',
      'parentCollectionID',
      trash('deletedCollections', 'collections', 'collectionID'),
    )
    for (const c of active.flatMap((g) => g.records)) collections.set(c.collectionID, c)
  }
  const types = vocabulary('itemTypes', 'itemTypeID', 'typeName')
  const records = new Map()
  const items =
    'SELECT itemID,key,itemTypeID,' +
    cols('items', 'dateAdded dateModified version') +
    ' FROM items WHERE libraryID=? ORDER BY itemID'
  for (const row of select(items)) {
    signal?.throwIfAborted()
    const { itemID, key, itemTypeID, dateAdded, dateModified, version } = row
    const type = types.get(itemTypeID)
    if (!type) throw Error(invalid)
    if (records.has(itemID)) throw Error(invalid)
    records.set(itemID, {
      itemID,
      key,
      type,
      dateAdded,
      dateModified,
      version,
      createdByUserID: null,
      createdBy: null,
      lastModifiedByUserID: null,
      lastModifiedBy: null,
      fields: {},
      creators: [],
      tags: [],
      collections: [],
      relations: [],
      parent: null,
    })
  }
  // One query per relation, scoped to the chosen library.
  const each = (table, fields, join, order, fn) => {
    if (!has(table)) return
    const sql = `SELECT ${fields} FROM ${table} x JOIN items i USING(itemID) ${join}
      WHERE i.libraryID=? ORDER BY x.itemID${order ? ', ' + order : ''}`
    for (const row of select(sql)) {
      signal?.throwIfAborted()
      fn(records.get(row.itemID), row)
    }
  }
  const names = vocabulary('fields', 'fieldID', 'fieldName')
  each(
    'itemData',
    'x.itemID,x.fieldID,v.value',
    'JOIN itemDataValues v USING(valueID)',
    'x.fieldID',
    (r, row) => {
      const name = names.get(row.fieldID)
      if (!name || ['__proto__', 'constructor', 'prototype'].includes(name)) throw Error(invalid)
      r.fields[name] = row.value
    },
  )
  const users = new Map()
  if (has('users', 'userID', 'name')) {
    for (const u of db.prepare('SELECT userID,name FROM users').iterate()) users.set(u.userID, u.name)
  }
  each(
    'groupItems',
    'x.itemID,' + cols('groupItems', 'createdByUserID lastModifiedByUserID'),
    '',
    '',
    (r, row) => {
      r.createdByUserID = row.createdByUserID
      r.createdBy = users.get(r.createdByUserID) ?? null
      r.lastModifiedByUserID = row.lastModifiedByUserID
      r.lastModifiedBy = users.get(r.lastModifiedByUserID) ?? null
    },
  )
  const roles = vocabulary('creatorTypes', 'creatorTypeID', 'creatorType')
  each(
    'itemCreators',
    'x.itemID,x.orderIndex,x.creatorTypeID,c.firstName,c.lastName,' +
      (has('creators', 'fieldMode') ? 'c.fieldMode' : '0 AS fieldMode'),
    'JOIN creators c USING(creatorID)',
    'x.orderIndex',
    (r, row) => {
      const { orderIndex, creatorTypeID, firstName, lastName, fieldMode } = row
      r.creators.push({
        orderIndex,
        creatorType: roles.get(creatorTypeID) || 'author',
        firstName,
        lastName,
        fieldMode,
      })
    },
  )
  each(
    'itemTags',
    'x.itemID,t.name,' + (has('itemTags', 'type') ? 'x.type' : '0 AS type'),
    'JOIN tags t USING(tagID)',
    has('itemTags', 'type') ? 'x.type, t.name' : 't.name',
    (r, { name, type }) => r.tags.push({ name, type }),
  )
  each(
    'collectionItems',
    'x.itemID,x.collectionID,' +
      (has('collectionItems', 'orderIndex') ? 'x.orderIndex' : 'NULL AS orderIndex'),
    '',
    'x.collectionID',
    (r, { collectionID, orderIndex }) => {
      const c = collections.get(collectionID)
      if (c) r.collections.push({ ...c, orderIndex })
    },
  )
  each(
    'itemRelations',
    'x.itemID,p.predicate,x.object',
    'JOIN relationPredicates p USING(predicateID)',
    'x.predicateID,x.object',
    (r, { predicate, object }) => r.relations.push({ predicate, object }),
  )

  for (const [table, key] of [
    ['itemNotes', 'note'],
    ['itemAttachments', 'attachment'],
    ['itemAnnotations', 'annotation'],
  ]) {
    each(table, 'x.*', '', '', (r, row) => {
      r[key] = { ...row }
      if (row.parentItemID != null) r.parent = row.parentItemID
    })
  }
  const entries = trees(records.values(), 'itemID', 'parent', trash('deletedItems', 'items', 'itemID'))
  return {
    source,
    collections: [...collections.values()].sort((a, b) => a.collectionID - b.collectionID),
    entries,
  }
}
async function readLibrary(root, libraryID, signal) {
  return snapshot(root, signal, (db, canonical) => {
    const source = sources(db, canonical).find((l) => l.libraryID === libraryID)
    if (!source) throw Error('Choose an available personal or group library in Zotero.')
    return extract(db, source, signal)
  })
}
module.exports = { listLibraries, readLibrary }
