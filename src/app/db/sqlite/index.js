/**
 * sqlite db implementation
 * Updated to use two database files: one for 'data' table, one for others
 * conf is ignored, sqlite only needs the DB_PATH env
 */

import { cwd } from '../../common/runtime-constants.js'
import { resolve } from 'path'
import fs from 'fs'
import { tables, checkTable, toDoc, toRow } from '../common.js'
import { DatabaseSync } from 'node:sqlite'
import { createBookmarkCodec, encryptedRow, encryptedTables } from './bookmark-codec.js'

// Define database folder and paths for two database files
const dbFolder = process.env.DB_PATH || resolve(cwd, 'data')
const baseFolder = resolve(dbFolder, 'sqlite')
const mainDbPath = resolve(baseFolder, 'electerm.db')
const dataDbPath = resolve(baseFolder, 'electerm_data.db')

// Keep the native database private even when the parent is shared.
fs.mkdirSync(baseFolder, { recursive: true, mode: 0o700 })
if (!fs.lstatSync(baseFolder).isDirectory()) throw new Error('Private SQLite directory required')
if (process.platform !== 'win32') fs.chmodSync(baseFolder, 0o700)
function privateDatabase (path) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = path + suffix
    if (!fs.existsSync(file)) {
      if (suffix) continue
      fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600 })
    }
    if (!fs.lstatSync(file).isFile()) throw new Error('Private SQLite file required')
    if (process.platform !== 'win32') fs.chmodSync(file, 0o600)
  }
  return new DatabaseSync(path)
}
const mainDb = privateDatabase(mainDbPath)
const dataDb = privateDatabase(dataDbPath)

export { tables }

// Create tables in appropriate databases
for (const table of tables) {
  if (table === 'data') {
    dataDb.exec(`CREATE TABLE IF NOT EXISTS \`${table}\` (_id TEXT PRIMARY KEY, data TEXT)`)
  } else {
    mainDb.exec(`CREATE TABLE IF NOT EXISTS \`${table}\` (_id TEXT PRIMARY KEY, data TEXT)`)
  }
}

const encrypted = encryptedTables.some(table => !!mainDb.prepare("SELECT 1 FROM " + table + " WHERE data LIKE 'plus-aes-gcm-v1:%' LIMIT 1").get())
const codec = createBookmarkCodec(process.env.PLUS_SECURITY_DIR, process.env.PLUS_BOOKMARK_ENCRYPTION === '1', encrypted)
if (codec) {
  mainDb.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
  try {
    for (const table of encryptedTables) {
      const update = mainDb.prepare('UPDATE ' + table + ' SET data=? WHERE _id=?')
      for (const row of mainDb.prepare('SELECT * FROM ' + table).iterate()) {
        if (encryptedRow(row.data)) codec.decode(table, row._id, row.data)
        else update.run(codec.encode(table, row._id, row.data), row._id)
      }
    }
    mainDb.exec('COMMIT')
  } catch (err) { mainDb.exec('ROLLBACK'); throw err }
}
function decodeRow (table, row) {
  return toDoc(row && codec ? { ...row, data: codec.decode(table, row._id, row.data) } : row)
}
function encodeDoc (table, doc) {
  const row = toRow(doc)
  if (codec) row.data = codec.encode(table, row._id, row.data)
  return row
}

// Helper function to get the appropriate database for a table
function getDatabase (dbName) {
  return dbName === 'data' ? dataDb : mainDb
}

export async function dbAction (dbName, op, ...args) {
  if (op === 'compactDatafile') {
    return
  }
  if (!checkTable(dbName)) {
    return
  }

  // Get the appropriate database for this table
  const db = getDatabase(dbName)

  if (op === 'find') {
    const sql = `SELECT * FROM \`${dbName}\``
    const stmt = db.prepare(sql)
    const rows = stmt.all()
    return (rows || []).map(row => decodeRow(dbName, row)).filter(Boolean)
  } else if (op === 'findOne') {
    const query = args[0] || {}
    const sql = `SELECT * FROM \`${dbName}\` WHERE _id = ? LIMIT 1`
    const params = [query._id]
    const stmt = db.prepare(sql)
    const row = stmt.get(...params)
    return decodeRow(dbName, row)
  } else if (op === 'insert') {
    const inserts = Array.isArray(args[0]) ? args[0] : [args[0]]
    const inserted = []
    for (const doc of inserts) {
      const { _id, data } = encodeDoc(dbName, doc)
      const stmt = db.prepare(`INSERT OR REPLACE INTO \`${dbName}\` (_id, data) VALUES (?, ?)`)
      stmt.run(_id, data)
      inserted.push({ ...doc, _id })
    }
    return Array.isArray(args[0]) ? inserted : inserted[0]
  } else if (op === 'remove') {
    const query = args[0] || {}
    const sql = `DELETE FROM \`${dbName}\` WHERE _id = ?`
    const params = [query._id]
    const stmt = db.prepare(sql)
    const res = stmt.run(...params)
    return res.changes
  } else if (op === 'update') {
    const query = args[0]
    const updateObj = args[1]
    const options = args[2] || {}
    const { upsert = false } = options
    const qid = query._id || query.id
    const newData = updateObj.$set || updateObj
    const { _id, data } = encodeDoc(dbName, {
      _id: qid,
      ...newData
    })
    let stmt
    let res
    if (upsert) {
      stmt = db.prepare(`REPLACE INTO \`${dbName}\` (_id, data) VALUES (?, ?)`)
      res = stmt.run(_id, data)
    } else {
      stmt = db.prepare(`UPDATE \`${dbName}\` SET data = ? WHERE _id = ?`)
      res = stmt.run(data, qid)
    }
    return res.changes
  }
}

// Internal restricted member write: compare the whole stored document in
// the same transaction, then update only the intended original bookmark.
// The guard is supplied by trusted server code, never a renderer RPC.
export function compareAndSwapBookmark (id, expected, next, guard, ownerGroup, prepared) {
  let attached = false
  let transaction = false
  try {
    if (prepared) {
      // SQLite multi-file atomic commit requires a disk-backed main DB and
      // rollback journals (not WAL); refuse incompatible storage.
      if (!fs.lstatSync(prepared.path).isFile() || fs.statSync(prepared.path).dev !== fs.statSync(mainDbPath).dev) throw new Error('Atomic policy storage unavailable')
      mainDb.prepare('ATTACH DATABASE ? AS plus_policy').run(prepared.path)
      attached = true
      for (const schema of ['main', 'plus_policy']) {
        if (mainDb.prepare('PRAGMA ' + schema + '.journal_mode').get().journal_mode !== 'delete') throw new Error('Atomic writes require DELETE journal mode')
        mainDb.exec('PRAGMA ' + schema + '.synchronous=FULL')
      }
    }
    mainDb.exec('BEGIN IMMEDIATE')
    transaction = true
    if (typeof guard !== 'function' || guard() !== true) throw new Error('Bookmark authorization conflict')
    const row = mainDb.prepare('SELECT * FROM bookmarks WHERE _id=?').get(id)
    const current = decodeRow('bookmarks', row)
    if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('Bookmark revision conflict')
    if (next) {
      if (next._id !== id) throw new Error('Invalid bookmark ID')
      const { _id, data } = encodeDoc('bookmarks', next)
      mainDb.prepare('INSERT INTO bookmarks VALUES (?,?) ON CONFLICT(_id) DO UPDATE SET data=excluded.data').run(_id, data)
      if (!current && ownerGroup) {
        const groupRow = mainDb.prepare('SELECT * FROM bookmarkGroups WHERE _id=?').get(ownerGroup.id)
        const group = toDoc(groupRow) || { _id: ownerGroup.id, title: ownerGroup.title, bookmarkIds: [], bookmarkGroupIds: [] }
        group.bookmarkIds = [...new Set([...(Array.isArray(group.bookmarkIds) ? group.bookmarkIds : []), id])]
        const newGroup = toRow(group)
        mainDb.prepare('INSERT INTO bookmarkGroups VALUES (?,?) ON CONFLICT(_id) DO UPDATE SET data=excluded.data').run(newGroup._id, newGroup.data)
      }
    } else {
      mainDb.prepare('DELETE FROM bookmarks WHERE _id=?').run(id)
      for (const row of mainDb.prepare('SELECT * FROM bookmarkGroups').all()) {
        const group = toDoc(row)
        if (!Array.isArray(group.bookmarkIds) || !group.bookmarkIds.includes(id)) continue
        group.bookmarkIds = group.bookmarkIds.filter(value => value !== id)
        mainDb.prepare('UPDATE bookmarkGroups SET data=? WHERE _id=?').run(toRow(group).data, group._id)
      }
    }
    if (prepared) {
      const revision = mainDb.prepare('SELECT revision FROM plus_policy.policy_snapshot WHERE id=1').get()?.revision || 0
      if (revision !== prepared.expectedRevision) throw new Error('Policy revision conflict')
      mainDb.prepare('INSERT INTO plus_policy.policy_snapshot VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data').run(revision + 1, prepared.data)
      mainDb.prepare('INSERT INTO plus_policy.policy_audit VALUES(?,?)').run(revision + 1, Date.now())
    }
    mainDb.exec('COMMIT')
    transaction = false
    return true
  } catch (err) {
    if (transaction) mainDb.exec('ROLLBACK')
    throw err
  } finally {
    if (attached) mainDb.exec('DETACH DATABASE plus_policy')
  }
}
export function createDb () {
  return {
    tables,
    dbAction,
    compareAndSwapBookmark
  }
}
