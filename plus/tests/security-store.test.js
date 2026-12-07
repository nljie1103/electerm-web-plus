import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, chmodSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSecurityStore } from '../security/store.js'

function directory (t) {
  const dir = mkdtempSync(join(tmpdir(), 'electerm-plus-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('settings persist across reopen, secrets never appear in public view or sqlite plaintext', t => {
  const dir = directory(t)
  let store = openSecurityStore(dir)
  assert.equal(store.save(0, { CAPTCHA_TYPE: 'altcha', SMTP_PASS: 'unique-test-secret' }), 1)
  assert.deepEqual(store.publicSettings(), { revision: 1, settings: { CAPTCHA_TYPE: 'altcha' }, configuredSecrets: { SMTP_PASS: true } })
  store.close()
  assert.equal(readFileSync(join(dir, 'settings.sqlite')).includes('unique-test-secret'), false)
  store = openSecurityStore(dir)
  assert.equal(store.read().value.SMTP_PASS, 'unique-test-secret')
  store.close()
})
test('stale writes and invalid patches do not replace settings', t => {
  const dir = directory(t)
  const a = openSecurityStore(dir)
  const b = openSecurityStore(dir)
  t.after(() => { a.close(); b.close() })
  a.save(0, { CAPTCHA_TYPE: 'none' })
  assert.throws(() => b.save(0, { CAPTCHA_TYPE: 'altcha' }), /conflict/)
  assert.throws(() => b.save(1, { MULTI_USER: '1' }), /Invalid/)
  assert.throws(() => b.save(1, { SMTP_PORT: '99999' }), /Invalid/)
  assert.equal(b.read().value.CAPTCHA_TYPE, 'none')
  assert.equal(b.save(1, { ENABLE_TOTP: '0' }), 2)
})
test('missing, altered or insecure keys fail closed', t => {
  const dir = directory(t)
  const store = openSecurityStore(dir)
  store.save(0, { CAPTCHA_TYPE: 'none' })
  store.close()
  const key = join(dir, 'settings.key')
  chmodSync(key, 0o644)
  assert.throws(() => openSecurityStore(dir), /private/)
  chmodSync(key, 0o600)
  writeFileSync(key, Buffer.alloc(32))
  assert.throws(() => openSecurityStore(dir))
  unlinkSync(key)
  assert.throws(() => openSecurityStore(dir), /Missing/)
})

test('normal letters and backslashes are accepted but actual control characters are rejected', t => {
  const store = openSecurityStore(directory(t))
  t.after(() => store.close())
  const value = 'normal' + String.fromCharCode(92) + 'route'
  assert.equal(store.save(0, { SMTP_PASS: value }), 1)
  for (const code of [0, 10, 13]) {
    const bad = 'a' + String.fromCharCode(code) + 'b'
    assert.throws(() => store.save(1, { SMTP_PASS: bad }), /Invalid/)
  }
  assert.deepEqual(store.read(), { revision: 1, value: { SMTP_PASS: value } })
})

test('effective validation sees merged settings and rolls back rejected transactions', t => {
  const store = openSecurityStore(directory(t), {
    validateEffective: next => {
      if (next.ENABLE_TOTP === '1' && !next.TOTP_SECRET) throw new Error('Missing TOTP secret')
    }
  })
  t.after(() => store.close())
  store.save(0, { CAPTCHA_TYPE: 'altcha' })
  assert.throws(() => store.save(1, { ENABLE_TOTP: '1' }), /Missing/)
  assert.deepEqual(store.read(), { revision: 1, value: { CAPTCHA_TYPE: 'altcha' } })
  assert.equal(store.save(1, { TOTP_SECRET: 'fixture' }), 2)
  assert.equal(store.save(2, { ENABLE_TOTP: '1' }), 3)
  assert.throws(() => store.save(3, { TOTP_SECRET: '' }), /Missing/)
  assert.equal(store.read().revision, 3)
})

test('previous encrypted settings can be restored with monotonic revisions', t => {
  const dir = directory(t)
  let store = openSecurityStore(dir)
  assert.throws(() => store.restore(0), /No previous/)
  store.save(0, { SMTP_PASS: 'previous-fixture-secret', CAPTCHA_TYPE: 'altcha' })
  store.save(1, { SMTP_PASS: 'replacement', CAPTCHA_TYPE: 'none' })
  store.close()
  store = openSecurityStore(dir)
  t.after(() => store.close())
  assert.throws(() => store.restore(1), /conflict/)
  assert.equal(store.restore(2), 3)
  assert.deepEqual(store.read(), { revision: 3, value: { SMTP_PASS: 'previous-fixture-secret', CAPTCHA_TYPE: 'altcha' } })
  assert.equal(readFileSync(join(dir, 'settings.sqlite')).includes('previous-fixture-secret'), false)
  assert.equal(store.restore(3), 4)
  assert.equal(store.read().value.SMTP_PASS, 'replacement')
})

test('restore validates previous settings before committing', t => {
  let reject = false
  const store = openSecurityStore(directory(t), {
    validateEffective: value => {
      if (reject && value.CAPTCHA_TYPE === 'altcha') throw new Error('Rejected')
    }
  })
  t.after(() => store.close())
  store.save(0, { CAPTCHA_TYPE: 'altcha' })
  store.save(1, { CAPTCHA_TYPE: 'none' })
  reject = true
  assert.throws(() => store.restore(2), /Rejected/)
  assert.deepEqual(store.read(), { revision: 2, value: { CAPTCHA_TYPE: 'none' } })
})

test('admin TOTP time-step state persists across reopened stores and key identities', t => {
  const dir = directory(t)
  const identityA = 'A'.repeat(32)
  const identityB = 'B'.repeat(32)
  let s = openSecurityStore(dir)
  assert.equal(s.consumeTotpStep(identityA, 100), true)
  assert.equal(s.consumeTotpStep(identityA, 100), false)
  s.close()
  s = openSecurityStore(dir)
  try {
    assert.equal(s.consumeTotpStep(identityA.toLowerCase() + '=', 100), false)
    assert.equal(s.consumeTotpStep(identityA, 99), false)
    assert.equal(s.consumeTotpStep(identityA, 101), true)
    assert.equal(s.consumeTotpStep(identityB, 100), true)
    assert.equal(s.consumeTotpStep(identityA, 100), false)
    assert.equal(s.consumeTotpStep(identityA, -1), false)
  } finally { s.close() }
})

test('member limits persist with server-side bounds', t => {
  const s = openSecurityStore(directory(t))
  t.after(() => s.close())
  assert.equal(s.save(0, { PLUS_MAX_CONNECTIONS: '32', PLUS_MAX_CONNECTIONS_PER_ACCOUNT: '3' }), 1)
  assert.equal(s.read().value.PLUS_MAX_CONNECTIONS, '32')
  assert.throws(() => s.save(1, { PLUS_MAX_CONNECTIONS: '257' }))
  assert.throws(() => s.save(1, { PLUS_MAX_CONNECTIONS_PER_ACCOUNT: '17' }))
  assert.equal(s.read().revision, 1)
})
