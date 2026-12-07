import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, lstatSync, existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Algorithm, hash, verify } from '@node-rs/argon2'

const options = Object.freeze({ algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 })
export const validAccountName = name => typeof name === 'string' && name.length >= 3 && name.length <= 64 && !/[^a-z0-9_-]/.test(name)
export const validAccountPassword = password => typeof password === 'string' && Buffer.byteLength(password) >= 12 && Buffer.byteLength(password) <= 1024
const safePath = (path, directory) => {
  const stat = lstatSync(path)
  if ((directory ? !stat.isDirectory() : !stat.isFile()) || (stat.mode & 0o077)) throw new Error('Account store requires private paths')
}

// Account management and version checks. Restricted-user login remains gated.
// All account mutations invalidate previously issued account versions.
export async function openAccountStore (directory) {
  const dir = resolve(directory)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  safePath(dir, true)
  const path = resolve(dir, 'accounts.sqlite')
  if (!existsSync(path)) {
    try { writeFileSync(path, '', { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  safePath(path, false)
  const dummyHash = await hash(randomBytes(32).toString('hex'), options)
  const db = new DatabaseSync(path)
  try {
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
        active INTEGER NOT NULL CHECK(active IN (0,1)), version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS account_audit (
        seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, account_id TEXT NOT NULL, event TEXT NOT NULL)`)
    const byName = db.prepare('SELECT * FROM accounts WHERE name=?')
    const count = db.prepare('SELECT count(*) AS count FROM accounts')
    const list = db.prepare('SELECT id,name,active,version FROM accounts WHERE name > ? ORDER BY name LIMIT ?')
    const byId = db.prepare('SELECT * FROM accounts WHERE id=?')
    const insert = db.prepare('INSERT INTO accounts VALUES (?, ?, ?, 1, 1)')
    const changePassword = db.prepare('UPDATE accounts SET password_hash=?, version=version+1 WHERE id=? AND version=?')
    const changeActive = db.prepare('UPDATE accounts SET active=?, version=version+1 WHERE id=? AND version=?')
    const audit = db.prepare('INSERT INTO account_audit(at,account_id,event) VALUES (?,?,?)')
    const publicAccount = row => row ? { id: row.id, name: row.name, active: row.active === 1, version: row.version } : null
    let pending = 0
    let closed = false
    const waiting = []
    const byPrincipal = new Map()
    async function bounded (fn, principal = '') {
      if (closed || waiting.length >= 128 || (byPrincipal.get(principal) || 0) >= 2) throw new Error('Account store unavailable')
      byPrincipal.set(principal, (byPrincipal.get(principal) || 0) + 1)
      try {
        if (pending >= 2 || waiting.length) {
          await new Promise((resolve, reject) => {
            const item = { resolve, timer: setTimeout(() => {
              const index = waiting.indexOf(item)
              if (index >= 0) waiting.splice(index, 1)
              reject(new Error('Account queue timeout'))
            }, 10000) }
            waiting.push(item)
          })
        } else pending++
        try { return await fn() } finally {
          const next = waiting.shift()
          if (next) { clearTimeout(next.timer); next.resolve() } else pending--
        }
      } finally {
        const count = byPrincipal.get(principal) - 1
        if (count) byPrincipal.set(principal, count)
        else byPrincipal.delete(principal)
      }
    }
    function transaction (fn) {
      if (closed) throw new Error('Account store closed')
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
    function requireVersion (id, version) {
      if (typeof id !== 'string' || !Number.isSafeInteger(version) || version < 1) throw new TypeError('Invalid account revision')
      const row = byId.get(id)
      if (!row || row.version !== version) throw new Error('Account revision conflict')
    }
    return Object.freeze({
      async create (name, password) {
        if (!validAccountName(name) || !validAccountPassword(password)) throw new TypeError('Invalid account')
        return bounded(async () => {
          const digest = await hash(password, options)
          return transaction(() => {
            if (count.get().count >= 1024) throw new Error('Account capacity reached')
            if (byName.get(name)) throw new Error('Account name conflict')
            const id = randomUUID()
            insert.run(id, name, digest)
            audit.run(Date.now(), id, 'create')
            return publicAccount(byId.get(id))
          })
        })
      },
      async authenticate (name, password, admitted = () => true) {
        if (!validAccountName(name) || !validAccountPassword(password)) return null
        return bounded(async () => {
          if (!admitted()) throw new Error('Authentication rate limited')
          const row = byName.get(name)
          const ok = await verify(row?.password_hash || dummyHash, password)
          if (!ok || !row || row.active !== 1) return null
          const current = byId.get(row.id)
          return current?.version === row.version && current.active === 1 ? publicAccount(current) : null
        }, name)
      },
      async resetPassword (id, version, password) {
        if (!validAccountPassword(password)) throw new TypeError('Invalid password')
        return bounded(async () => {
          const digest = await hash(password, options)
          return transaction(() => {
            requireVersion(id, version)
            changePassword.run(digest, id, version)
            audit.run(Date.now(), id, 'password-reset')
            return publicAccount(byId.get(id))
          })
        })
      },
      setActive (id, version, active) {
        if (typeof active !== 'boolean') throw new TypeError('Invalid status')
        return transaction(() => {
          requireVersion(id, version)
          changeActive.run(active ? 1 : 0, id, version)
          audit.run(Date.now(), id, active ? 'enable' : 'disable')
          return publicAccount(byId.get(id))
        })
      },
      isCurrent (principal) {
        if (closed || !principal || typeof principal.id !== 'string' || !Number.isSafeInteger(principal.version)) return false
        const row = byId.get(principal.id)
        return !!row && row.active === 1 && row.version === principal.version
      },
      list (after = '', limit = 100) {
        if (closed || (after !== '' && !validAccountName(after)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid account page')
        const rows = list.all(after, limit + 1)
        const accounts = rows.slice(0, limit).map(publicAccount)
        return { accounts, next: rows.length > limit ? accounts.at(-1).name : null }
      },
      get (id) {
        return publicAccount(byId.get(id))
      },
      close () {
        if (pending || waiting.length) throw new Error('Account store busy')
        db.close()
        closed = true
      }
    })
  } catch (err) {
    db.close()
    throw err
  }
}
