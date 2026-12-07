import { mkdirSync, lstatSync, existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buildPolicy } from './policy.js'

function privatePath (path, directory = false) {
  const stat = lstatSync(path)
  if ((directory ? !stat.isDirectory() : !stat.isFile()) || (stat.mode & 0o077)) throw new Error('Policy store requires private paths')
}

function validateSnapshot (snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
    Object.keys(snapshot).length !== 2 || !Array.isArray(snapshot.memberships) ||
    !Array.isArray(snapshot.grants) || snapshot.memberships.length > 4096 || snapshot.grants.length > 16384) throw new TypeError('Invalid policy snapshot')
  for (const [entries, keys] of [[snapshot.memberships, ['userId', 'roleId']], [snapshot.grants, ['kind', 'id', 'resourceId', 'action']]]) {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).length !== keys.length || !keys.every(k => Object.hasOwn(entry, k) && typeof entry[k] === 'string')) throw new TypeError('Invalid policy entry')
    }
  }
}

// Host-provisioned durable role and resource grants. No HTTP management route.
// All access checks consult the latest revision and fail closed on errors.
export function openPolicyStore (directory, { accounts } = {}) {
  if (typeof accounts?.isCurrent !== 'function') throw new TypeError('Account version check required')
  const dir = resolve(directory)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  privatePath(dir, true)
  const path = resolve(dir, 'policy.sqlite')
  if (!existsSync(path)) {
    try { writeFileSync(path, '', { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  privatePath(path, false)
  const db = new DatabaseSync(path)
  try {
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS policy_snapshot (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS policy_audit (revision INTEGER PRIMARY KEY, at INTEGER NOT NULL)`)
    const get = db.prepare('SELECT revision,data FROM policy_snapshot WHERE id=1')
    const revision = db.prepare('SELECT revision FROM policy_snapshot WHERE id=1')
    const put = db.prepare('INSERT INTO policy_snapshot VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data')
    const audit = db.prepare('INSERT INTO policy_audit VALUES (?,?)')
    const currentRevision = () => revision.get()?.revision || 0
    let cached
    let closed = false
    function read () {
      const row = get.get()
      const value = row ? JSON.parse(row.data) : { memberships: [], grants: [] }
      validateSnapshot(value)
      return { revision: row?.revision || 0, value }
    }
    async function load () {
      const rev = currentRevision()
      if (cached?.revision === rev) return cached
      const snapshot = read()
      const policy = await buildPolicy(snapshot.value)
      if (closed || currentRevision() !== snapshot.revision) return null
      cached = { revision: snapshot.revision, policy }
      return cached
    }
    return Object.freeze({
      read,
      async prepareAtomicWrite (expectedRevision, snapshot) {
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || closed) throw new TypeError('Invalid policy revision')
        validateSnapshot(snapshot)
        const data = JSON.stringify(snapshot)
        await buildPolicy(JSON.parse(data))
        if (closed || currentRevision() !== expectedRevision) throw new Error('Policy revision conflict')
        return Object.freeze({ path, expectedRevision, data })
      },
      async replace (expectedRevision, snapshot) {
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new TypeError('Invalid policy revision')
        validateSnapshot(snapshot)
        const data = JSON.stringify(snapshot)
        const policy = await buildPolicy(JSON.parse(data))
        if (closed) throw new Error('Policy store closed')
        db.exec('BEGIN IMMEDIATE')
        try {
          if (currentRevision() !== expectedRevision) throw new Error('Policy revision conflict')
          const next = expectedRevision + 1
          put.run(next, data)
          audit.run(next, Date.now())
          db.exec('COMMIT')
          cached = { revision: next, policy }
          return next
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      },
      async canAccess (principal, action, resourceId) {
        try {
          if (closed || !accounts.isCurrent(principal)) return false
          const snapshot = await load()
          if (!snapshot || !(await snapshot.policy.canAccess(principal, action, resourceId))) return false
          return !closed && currentRevision() === snapshot.revision && accounts.isCurrent(principal)
        } catch { return false }
      },
      close () { db.close(); closed = true; cached = null }
    })
  } catch (err) {
    db.close()
    throw err
  }
}
