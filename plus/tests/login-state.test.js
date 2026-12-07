import test from 'node:test'
import assert from 'node:assert/strict'
import { canRefreshVerification, mfaExpiresAt, loginServiceError } from '../../src/client/simple-auth/login-state.js'

test('administrator and member share error-only refresh and cooldown rules', () => {
  const base = { loading: false, busy: false, retryAt: 0, retrySeconds: 0, loadFailed: false, failed: false, challenge: { type: 'image' } }
  const check = patch => canRefreshVerification({ ...base, ...patch }, 1000)
  assert.equal(check({}), false)
  assert.equal(check({ challenge: null }), true)
  assert.equal(check({ loadFailed: true }), true)
  assert.equal(check({ failed: true }), true)
  assert.equal(check({ failed: true, busy: true }), false)
  assert.equal(check({ failed: true, loading: true }), false)
  assert.equal(check({ failed: true, retryAt: 1001 }), false)
  assert.equal(check({ failed: true, retrySeconds: 1 }), false)
  assert.equal(check({ failed: true, retryAt: 1000 }), true)
})
test('MFA expiry is bounded, with zero lifetime handled immediately', () => {
  assert.equal(mfaExpiresAt(300000, 1000), 301000)
  assert.equal(mfaExpiresAt(5000, 1000), 6000)
  assert.equal(mfaExpiresAt(0, 1000), 1000)
  assert.equal(mfaExpiresAt(-1, 1000), 1000)
  assert.equal(mfaExpiresAt(900000, 1000), 301000)
  assert.equal(mfaExpiresAt(undefined, 1000), 301000)
})
test('login service error messages accept only known codes', () => {
  assert.equal(loginServiceError('email-unavailable'), 'emailUnavailable')
  assert.equal(loginServiceError('audit-unavailable'), 'auditUnavailable')
  assert.equal(loginServiceError('extension-unavailable'), 'extensionUnavailable')
  assert.equal(loginServiceError(undefined), 'serviceUnavailable')
  assert.equal(loginServiceError('toString'), 'serviceUnavailable')
})
