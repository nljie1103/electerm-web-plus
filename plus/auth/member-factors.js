import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Secret, TOTP } from 'otpauth'

export function openMemberFactors (directory, grantKey) {
  const path = resolve(directory, 'member-factors.sqlite')
  if (!existsSync(path)) {
    try { writeFileSync(path, '', { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || (stat.mode & 0o077)) throw new Error('Private member factor storage required')
  const key = createHmac('sha256', grantKey).update('electerm/member-factors/v1').digest()
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS factors (id TEXT PRIMARY KEY, secret BLOB NOT NULL, last_step INTEGER NOT NULL)')
  const get = db.prepare('SELECT * FROM factors WHERE id=?')
  const put = db.prepare('INSERT INTO factors VALUES (?,?,-1) ON CONFLICT(id) DO UPDATE SET secret=excluded.secret,last_step=-1')
  const use = db.prepare('UPDATE factors SET last_step=? WHERE id=? AND last_step<? AND secret=?')
  const remove = db.prepare('DELETE FROM factors WHERE id=?')
  const generator = secret => new TOTP({ secret: Secret.fromBase32(secret), algorithm: 'SHA1', digits: 6, period: 30 })
  function encrypt (id, secret) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from(id))
    const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
  }
  function decrypt (id, data) {
    const blob = Buffer.from(data)
    const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12))
    cipher.setAAD(Buffer.from(id))
    cipher.setAuthTag(blob.subarray(12, 28))
    return Buffer.concat([cipher.update(blob.subarray(28)), cipher.final()]).toString()
  }
  return Object.freeze({
    has: id => !!get.get(id),
    generate: () => new Secret({ size: 20 }).base32,
    check (secret, code, now = Date.now()) {
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null
      const delta = generator(secret).validate({ token: code, window: 1, timestamp: now })
      return delta === null ? null : Math.floor(now / 30000) + delta
    },
    save (id, secret, step) {
      const blob = encrypt(id, secret)
      db.exec('BEGIN IMMEDIATE')
      try {
        put.run(id, blob)
        use.run(step, id, step, blob)
        db.exec('COMMIT')
      } catch (err) { db.exec('ROLLBACK'); throw err }
    },
    verify (id, code, now = Date.now()) {
      const row = get.get(id)
      if (!row) return false
      const step = this.check(decrypt(id, row.secret), code, now)
      return step !== null && step > row.last_step && use.run(step, id, step, row.secret).changes === 1
    },
    remove: id => remove.run(id),
    close () { db.close(); key.fill(0) }
  })
}
