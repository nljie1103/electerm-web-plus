import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSecurityStore } from '../security/store.js'
import { loadSecuritySettings } from '../security/bootstrap.js'

test('persisted settings override environment only after validation', t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-bootstrap-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { PLUS_SECURITY_DIR: dir, ENABLE_AUTH: '1', SERVER_PASS: 'fixture', CAPTCHA_TYPE: 'none' }
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  store.save(0, { CAPTCHA_TYPE: 'altcha' })
  assert.equal(loadSecuritySettings(env), 1)
  assert.equal(env.CAPTCHA_TYPE, 'altcha')
  store.save(1, { ENABLE_TOTP: '1' })
  assert.throws(() => loadSecuritySettings(env), /TOTP_SECRET/)
  assert.equal(env.ENABLE_TOTP, undefined)
  assert.throws(() => loadSecuritySettings({ ...env, ENABLE_AUTH: '' }), /authentication/)
  const recovery = { ...env, CAPTCHA_TYPE: 'none', PLUS_SECURITY_RECOVERY: '1' }
  assert.equal(loadSecuritySettings(recovery), null)
  assert.equal(recovery.CAPTCHA_TYPE, 'none')
  assert.equal(loadSecuritySettings({}), null)
})
