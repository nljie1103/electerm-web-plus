import { test } from 'node:test'
import assert from 'node:assert/strict'
import { credentialStatus, savedCommercialCredentials } from '../security/credential-status.js'
import { providerProgress } from '../../src/client/simple-auth/security-form-fields.js'

test('credential status reflects saved precedence, environment and explicitly cleared fields without exposing secrets', () => {
  const result = credentialStatus({ SERVER_PASS: 'fixture', TENCENT_APP_ID: '12345', TENCENT_SECRET_KEY: 'environment-fixture', GEETEST_KEY: 'environment-fixture', TOTP_SECRET: 'fixture' }, { TENCENT_APP_SECRET: 'saved-fixture', GEETEST_KEY: '' })
  assert.deepEqual(result.TENCENT_APP_ID, { configured: true, source: 'environment', value: '12345' })
  assert.deepEqual(result.TENCENT_APP_SECRET, { configured: true, source: 'saved' })
  assert.deepEqual(result.TENCENT_SECRET_KEY, { configured: true, source: 'environment' })
  assert.deepEqual(result.GEETEST_KEY, { configured: false, source: 'saved' })
  assert.deepEqual(result.TOTP_SECRET, { configured: true, source: 'environment' })
  assert.equal(Object.hasOwn(result, 'SERVER_PASS'), false)
  assert.equal(JSON.stringify(result).includes('fixture'), false)
  assert.deepEqual(providerProgress('tencent', result, {}), { total: 4, filled: 3 })
  assert.deepEqual(providerProgress('tencent', result, { TENCENT_SECRET_ID: 'draft', TENCENT_APP_SECRET: '' }), { total: 4, filled: 3 })
  assert.deepEqual(providerProgress('recaptcha', {}, {}), { total: 4, filled: 0 })
})

test('commercial credential viewing is restricted to one named provider and saved values only', () => {
  const saved = { GEETEST_KEY: 'fixture-a', GEETEST_ID: 'public-id', TENCENT_APP_SECRET: 'fixture-b', TOTP_SECRET: 'fixture-c', SMTP_PASS: 'fixture-d' }
  assert.deepEqual(savedCommercialCredentials('geetest', saved), { GEETEST_KEY: 'fixture-a' })
  assert.deepEqual(savedCommercialCredentials('turnstile', saved), {})
  for (const id of ['totp', 'smtp', '__proto__', 'constructor', null]) assert.throws(() => savedCommercialCredentials(id, saved), TypeError)
})
