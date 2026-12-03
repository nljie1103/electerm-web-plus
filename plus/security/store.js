import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, lstatSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const aad = Buffer.from('electerm-web-plus/security-settings/v1')
const secretFields = new Set(['SMTP_PASS', 'TOTP_SECRET', 'TENCENT_SECRET_KEY', 'TENCENT_SECRET_ID', 'TENCENT_APP_SECRET', 'GEETEST_KEY'])
const fields = new Set([
  'CAPTCHA_TYPE', 'ENABLE_EMAIL_2FA', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER',
  'SMTP_PASS', 'SMTP_FROM', 'AUTH_EMAIL', 'ENABLE_TOTP', 'TOTP_SECRET',
  'TENCENT_APP_ID', 'TENCENT_SECRET_ID', 'TENCENT_SECRET_KEY', 'TENCENT_APP_SECRET',
  'GEETEST_ID', 'GEETEST_KEY', 'TIANAI_URL'
])
const providers = new Set(['none', 'image', 'slider', 'tianai', 'tencent', 'geetest'])
function validate (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid settings')
  for (const [key, v] of Object.entries(value)) {
    if (!fields.has(key) || typeof v !== 'string' || v.length > 4096 || [0, 10, 13].some(code => v.includes(String.fromCharCode(code)))) {
      throw new TypeError('Invalid settings field')
    }
    if (key === 'CAPTCHA_TYPE' && !providers.has(v)) throw new TypeError('Invalid CAPTCHA provider')
    if (['ENABLE_EMAIL_2FA', 'ENABLE_TOTP'].includes(key) && !['0', '1'].includes(v)) throw new TypeError('Invalid flag')
    if (key === 'SMTP_PORT' && !/^[0-9]{1,5}$/.test(v)) throw new TypeError('Invalid port')
    if (key === 'SMTP_PORT' && (+v < 1 || +v > 65535)) throw new TypeError('Invalid port')
  }
}

function privatePath (path, directory = false) {
  const stat = lstatSync(path)
  if ((directory ? !stat.isDirectory() : !stat.isFile()) || (stat.mode & 0o077) !== 0) {
    throw new Error('Security store requires private non-symlink paths')
  }
}

export function openSecurityStore (directory, { validateEffective } = {}) {
  const dir = resolve(directory)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  privatePath(dir, true)
  const keyPath = resolve(dir, 'settings.key')
  const dbPath = resolve(dir, 'settings.sqlite')
  // Never silently replace a lost key or an unreadable database.
  if (!existsSync(keyPath)) {
    if (existsSync(dbPath)) throw new Error('Missing security store key; restore the original key')
    try {
      writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 })
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
  }
  privatePath(keyPath)
  const key = readFileSync(keyPath)
  if (key.length !== 32) throw new Error('Invalid security store key')
  if (!existsSync(dbPath)) {
    try { writeFileSync(dbPath, '', { flag: 'wx', mode: 0o600 }) } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
  }
  privatePath(dbPath)
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS security_settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data BLOB NOT NULL); CREATE TABLE IF NOT EXISTS security_previous (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data BLOB NOT NULL)')
    const get = db.prepare('SELECT revision,data FROM security_settings WHERE id=1')
    const put = db.prepare('INSERT INTO security_settings(id,revision,data) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data')
    const previous = db.prepare('SELECT revision,data FROM security_previous WHERE id=1')
    const putPrevious = db.prepare('INSERT INTO security_previous(id,revision,data) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data')
    const encrypt = value => {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(aad)
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
    }
    const decrypt = data => {
      const blob = Buffer.from(data)
      const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12))
      decipher.setAAD(aad)
      decipher.setAuthTag(blob.subarray(12, 28))
      const value = JSON.parse(Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]))
      validate(value)
      return value
    }
    function read () {
      const row = get.get()
      return row ? { revision: row.revision, value: decrypt(row.data) } : { revision: 0, value: {} }
    }
    function publicSettings () {
      const { revision, value } = read()
      const settings = {}
      const configuredSecrets = {}
      for (const [field, v] of Object.entries(value)) {
        if (secretFields.has(field)) configuredSecrets[field] = !!v
        else settings[field] = v
      }
      return { revision, settings, configuredSecrets }
    }
    function update (expectedRevision, patch, restore = false) {
      if (!restore) validate(patch)
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new TypeError('Invalid revision')
      db.exec('BEGIN IMMEDIATE')
      try {
        const { revision, value } = read()
        if (revision !== expectedRevision) throw Object.assign(new Error('Settings revision conflict'), { code: 'PLUS_REVISION_CONFLICT' })
        const prior = restore ? previous.get() : null
        if (restore && !prior) throw Object.assign(new Error('No previous settings'), { code: 'PLUS_NO_PREVIOUS' })
        const next = restore ? decrypt(prior.data) : { ...value, ...patch }
        validate(next)
        if (validateEffective) validateEffective(Object.freeze(next), Object.freeze(value))
        putPrevious.run(revision, encrypt(value))
        put.run(revision + 1, encrypt(next))
        db.exec('COMMIT')
        return revision + 1
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
    // Authenticate existing data before allowing callers to proceed.
    read()
    return Object.freeze({ read, publicSettings, hasPrevious: () => !!previous.get(), save: (revision, patch) => update(revision, patch), restore: revision => update(revision, null, true), close: () => db.close() })
  } catch (err) {
    db.close()
    throw err
  }
}
