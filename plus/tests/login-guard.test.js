import test from 'node:test'
import assert from 'node:assert/strict'
import { createLoginGuard, loginGuardDefaults, loginGuardPolicy } from '../security/login-guard.js'

const source = ip => ({ socket: { remoteAddress: ip }, headers: {} })
test('IP ban, rolling window, and automatic expiry', () => {
  let now = 100000
  const events = []
  const g = createLoginGuard({ ENABLE_LOGIN_IP_BAN: '1', LOGIN_IP_FAILURE_LIMIT: '2', LOGIN_IP_WINDOW_SECONDS: '10', LOGIN_IP_BAN_SECONDS: '20' }, { clock: () => now, audit: e => events.push(e) })
  const a = source('192.0.2.1')
  g.admit(a).finish(true)
  now += 11000
  g.admit(a).finish(true)
  assert.equal(g.status('192.0.2.1').ipUntil, 0)
  g.admit(a).finish(true)
  assert.equal(g.admit(a).retry, 20)
  assert.deepEqual(events, ['login-ip-ban'])
  assert.equal(g.admit(source('192.0.2.2')).retry, undefined)
  now += 20000
  assert.equal(g.admit(a).retry, undefined)
})
test('distributed failure pause counts errors only, preserves in-flight capacity, and expires', () => {
  let now = 100000
  const g = createLoginGuard({ ENABLE_LOGIN_GLOBAL_PAUSE: '1', LOGIN_GLOBAL_FAILURE_LIMIT: '5', LOGIN_GLOBAL_WINDOW_SECONDS: '10', LOGIN_GLOBAL_PAUSE_SECONDS: '30' }, { clock: () => now })
  const admissions = Array.from({ length: 5 }, (_, i) => g.admit(source('192.0.2.' + (i + 1))))
  assert.equal(g.admit(source('192.0.2.99')).reason, 'login-busy')
  admissions[0].finish(false)
  const replacement = g.admit(source('192.0.2.99'))
  replacement.finish(true)
  admissions.slice(1).forEach(a => a.finish(true))
  assert.equal(g.admit(source('192.0.2.200')).reason, 'global-login-paused')
  assert.equal(g.admit(source('192.0.2.200')).retry, 30)
  now += 30000
  assert.equal(g.admit(source('192.0.2.200')).retry, undefined)
})
test('limits reject invalid values and forwarded headers cannot select a bucket', () => {
  assert.throws(() => loginGuardPolicy({ LOGIN_IP_FAILURE_LIMIT: '0' }))
  const g = createLoginGuard({ ...loginGuardDefaults, ENABLE_LOGIN_IP_BAN: '1', LOGIN_IP_FAILURE_LIMIT: '2' })
  const a = source('::ffff:192.0.2.1')
  g.admit(a).finish(true)
  g.admit({ ...a, headers: { 'x-forwarded-for': '192.0.2.2' } }).finish(true)
  assert.equal(g.admit(source('192.0.2.1')).reason, 'ip-login-banned')
  g.configure(loginGuardDefaults)
  assert.equal(g.admit(a).retry, undefined)
})
