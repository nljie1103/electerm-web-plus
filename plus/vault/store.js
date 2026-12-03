import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, lstatSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[^a-zA-Z0-9_-]/.test(id)
const fields = new Set(['host', 'port', 'username', 'password', 'privateKey', 'passphrase', 'label', 'hostKeySha256'])

function validate (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid SSH connection')
  for (const [key, v] of Object.entries(value)) {
    if (!fields.has(key)) throw new TypeError('Unknown SSH connection field')
    if (key === 'port') {
      if (!Number.isInteger(v) || v < 1 || v > 65535) throw new TypeError('Invalid port')
    } else if (typeof v !== 'string' || Buffer.byteLength(v) > 65536 || v.includes(String.fromCharCode(0))) {
      throw new TypeError('Invalid SSH connection field')
    }
  }
  if (value.label !== undefined && (typeof value.label !== 'string' || !value.label.trim() || value.label.length > 100 || Array.from(value.label).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))) throw new TypeError('Invalid resource label')
  if (value.hostKeySha256 !== undefined && (typeof value.hostKeySha256 !== 'string' || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(value.hostKeySha256) || Buffer.from(value.hostKeySha256.slice(7), 'base64').toString('base64').replace(/=$/, '') !== value.hostKeySha256.slice(7))) throw new TypeError('Invalid SSH host key fingerprint')
  if (typeof value.host !== 'string' || !value.host || value.host.length > 253 || /[\s/]/.test(value.host) ||
    typeof value.username !== 'string' || !value.username || value.username.length > 256 ||
    /[\r\n]/.test(value.username) || !Number.isInteger(value.port)) throw new TypeError('Incomplete SSH connection')
}

function privatePath (path, directory = false) {
  const stat = lstatSync(path)
  if ((directory ? !stat.isDirectory() : !stat.isFile()) || (stat.mode & 0o077)) throw new Error('Vault requires private paths')
}

const aad = (resourceId, ownerId, revision) => Buffer.from(JSON.stringify(['electerm-plus/vault/v1', resourceId, ownerId, revision]))

// Internal server-side vault. The host provisions resources. Only a current
// authenticated account with explicit resource:connect permission can resolve
// a connection. Never serialize the resulting object into an HTTP/WS response.
export function openVault (directory, { accounts, policy } = {}) {
  if (typeof accounts?.isCurrent !== 'function' || typeof policy?.canAccess !== 'function') throw new TypeError('Account and policy checks required')
  const dir = resolve(directory)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  privatePath(dir, true)
  const keyPath = resolve(dir, 'vault.key')
  const dbPath = resolve(dir, 'vault.sqlite')
  if (!existsSync(keyPath)) {
    if (existsSync(dbPath)) throw new Error('Missing vault key')
    try { writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  privatePath(keyPath)
  const key = readFileSync(keyPath)
  if (key.length !== 32) throw new Error('Invalid vault key')
  if (!existsSync(dbPath)) {
    try { writeFileSync(dbPath, '', { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  privatePath(dbPath)
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS connections (
        resource_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
        revision INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS retired_resources (resource_id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS vault_audit (
        seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, resource_id TEXT NOT NULL,
        actor_id TEXT NOT NULL, event TEXT NOT NULL)`)
    const get = db.prepare('SELECT * FROM connections WHERE resource_id=?')
    const owned = db.prepare('SELECT * FROM connections WHERE owner_id=? ORDER BY resource_id LIMIT 257')
    const count = db.prepare('SELECT count(*) AS count FROM connections WHERE owner_id=?')
    const put = db.prepare('INSERT INTO connections VALUES (?,?,?,?) ON CONFLICT(resource_id) DO UPDATE SET revision=excluded.revision,data=excluded.data')
    const retired = db.prepare('SELECT resource_id FROM retired_resources WHERE resource_id=?')
    const retire = db.prepare('INSERT INTO retired_resources VALUES (?)')
    const remove = db.prepare('DELETE FROM connections WHERE resource_id=?')
    const audit = db.prepare('INSERT INTO vault_audit(at,resource_id,actor_id,event) VALUES (?,?,?,?)')
    function encrypt (resourceId, ownerId, revision, value) {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(aad(resourceId, ownerId, revision))
      const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      return Buffer.concat([nonce, cipher.getAuthTag(), data])
    }
    function decrypt (row) {
      const blob = Buffer.from(row.data)
      const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12))
      cipher.setAAD(aad(row.resource_id, row.owner_id, row.revision))
      cipher.setAuthTag(blob.subarray(12, 28))
      const value = JSON.parse(Buffer.concat([cipher.update(blob.subarray(28)), cipher.final()]))
      validate(value)
      return value
    }
    function transaction (fn) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const value = fn()
        db.exec('COMMIT')
        return value
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
    const metadata = row => row ? { resourceId: row.resource_id, ownerId: row.owner_id, revision: row.revision } : null
    function requireRevision (resourceId, ownerId, revision) {
      if (!validId(resourceId) || !validId(ownerId) || !Number.isSafeInteger(revision) || revision < 0) throw new TypeError('Invalid vault revision')
      if (retired.get(resourceId)) throw new Error('Retired resource ID')
      const current = get.get(resourceId)
      if ((current?.revision || 0) !== revision || (current && current.owner_id !== ownerId)) throw new Error('Vault revision conflict')
      if (current) decrypt(current)
      return current
    }
    return Object.freeze({
      // Trusted administrator provisioning only. Catalog projections never
      // return password, private key, passphrase or the encrypted blob.
      catalog (ownerId) {
        if (!validId(ownerId)) throw new TypeError('Invalid owner')
        const rows = owned.all(ownerId)
        if (rows.length > 256) throw new Error('Resource capacity exceeded')
        return rows.map(row => {
          const value = decrypt(row)
          return { ...metadata(row), label: value.label || row.resource_id, host: value.host, port: value.port, username: value.username, hostKeySha256: value.hostKeySha256 || null }
        })
      },
      resource (resourceId, ownerId) {
        const row = get.get(resourceId)
        return row?.owner_id === ownerId ? metadata(row) : null
      },
      // Trusted provisioning, not an authorization boundary for browser users.
      save (resourceId, ownerId, revision, value) {
        validate(value)
        return transaction(() => {
          requireRevision(resourceId, ownerId, revision)
          if (revision === 0 && ownerId === 'plus-admin' && count.get(ownerId).count >= 256) throw new Error('Resource capacity reached')
          put.run(resourceId, ownerId, revision + 1, encrypt(resourceId, ownerId, revision + 1, value))
          audit.run(Date.now(), resourceId, 'host', 'save')
          return metadata(get.get(resourceId))
        })
      },
      delete (resourceId, ownerId, revision) {
        return transaction(() => {
          if (!requireRevision(resourceId, ownerId, revision)) throw new Error('Unknown resource')
          retire.run(resourceId)
          remove.run(resourceId)
          audit.run(Date.now(), resourceId, 'host', 'delete')
        })
      },
      async resolveConnection (principal, resourceId) {
        if (!validId(resourceId) || !accounts.isCurrent(principal)) return null
        if ((await policy.canAccess(principal, 'resource:connect', resourceId)) !== true || !accounts.isCurrent(principal)) return null
        return transaction(() => {
          const row = get.get(resourceId)
          if (!row) return null
          const value = decrypt(row)
          audit.run(Date.now(), resourceId, principal.id, 'resolve')
          return value
        })
      },
      close () { db.close(); key.fill(0) }
    })
  } catch (err) {
    db.close()
    key.fill(0)
    throw err
  }
}
