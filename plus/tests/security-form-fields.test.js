import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { providers, providerFields, emailFields, requiresTotpConfirmation, validTotpProof } from '../../src/client/simple-auth/security-form-fields.js'

test('all eight providers and all commercial credentials have Chinese labels and unchanged wire IDs', () => {
  assert.deepEqual(providers.map(p => p[0]), ['image', 'altcha', 'tianai', 'tencent', 'geetest', 'turnstile', 'hcaptcha', 'recaptcha'])
  const env = readFileSync('.sample.env', 'utf8')
  const fields = [...Object.values(providerFields).flat(), ...emailFields]
  assert.equal(fields.length, 22)
  assert.equal(new Set(fields.map(f => f[0])).size, fields.length)
  for (const [key, en, cn] of fields) {
    assert.ok(env.includes(key), key)
    assert.ok(en && /[\u4e00-\u9fff]/.test(cn), key)
  }
  for (const [, , cn] of providers) assert.match(cn, /[\u4e00-\u9fff]/)
})

test('new or changed TOTP binding requires six-digit proof, unrelated changes do not', () => {
  const off = { ENABLE_TOTP: '0' }
  const on = { ENABLE_TOTP: '1' }
  assert.equal(requiresTotpConfirmation(off, {}), false)
  assert.equal(requiresTotpConfirmation(off, { ENABLE_TOTP: '1' }), true)
  assert.equal(requiresTotpConfirmation(on, { TOTP_SECRET: 'new' }), true)
  assert.equal(requiresTotpConfirmation(on, { SMTP_HOST: 'smtp.example.test' }), false)
  assert.equal(requiresTotpConfirmation(on, { ENABLE_TOTP: '0' }), false)
  for (const v of ['', '12345', '1234567', '123456\n', '12345a', 123456]) assert.equal(validTotpProof(v), false)
  assert.equal(validTotpProof('012345'), true)
})
