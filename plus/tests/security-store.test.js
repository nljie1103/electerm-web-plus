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
  assert.equal(store.save(0, { CAPTCHA_TYPE: 'image', SMTP_PASS: 'unique-test-secret' }), 1)
  assert.deepEqual(store.publicSettings(), { revision: 1, settings: { CAPTCHA_TYPE: 'image' }, configuredSecrets: { SMTP_PASS: true } })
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
  assert.throws(() => b.save(0, { CAPTCHA_TYPE: 'image' }), /conflict/)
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
