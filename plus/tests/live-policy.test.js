import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountSecuritySettings } from '../security/routes.js'
import { needsEmailEnrollment } from '../security/email-enrollment.js'

test('live settings apply immediately, reject old sessions, allow repeated writes in the same session and require email binding proof', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture', HOST: '127.0.0.1', PLUS_SECURITY_DIR: dir }
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '')
  app.post('/login', auth.login)
  app.post('/captcha', auth.captcha)
  app.get('/private', auth.requireSession, (req, res) => res.json({ ok: true }))
  mountSecuritySettings(app, auth, env, 0, { ...env }, {
    activatePolicy: (effective, revision, activate, req) => { Object.assign(env, effective); activate(req) }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/security-settings'
  const post = (route, body, cookie, method = 'POST') => fetch(base + route, {
    method, headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body)
  })
  const login = async () => {
    const res = await post('/login', { password: 'fixture' })
    assert.equal(res.status, 200)
    return res.headers.get('set-cookie').split(';')[0]
  }
  const cookie = await login()
  const other = await login()
  const save = (revision, patch) => post(path, { revision, patch }, cookie, 'PUT')
  const mail = { ENABLE_EMAIL_2FA: '1', SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'from@example.test', AUTH_EMAIL: 'admin@example.test' }
  const rejected = await save(0, mail)
  assert.equal(rejected.status, 400)
  assert.equal((await rejected.json()).error, 'email-proof-required')
  const saved = await save(0, { CAPTCHA_TYPE: 'none', ENABLE_EMAIL_2FA: '0', ENABLE_TOTP: '0' })
  assert.deepEqual(await saved.json(), { revision: 1, runningRevision: 1, restartRequired: false })
  assert.equal((await fetch(base + '/private', { headers: { cookie: other } })).status, 401)
  assert.equal((await fetch(base + '/private', { headers: { cookie } })).status, 200)
  const active = await save(1, { CAPTCHA_TYPE: 'altcha' })
  assert.deepEqual(await active.json(), { revision: 2, runningRevision: 2, restartRequired: false })
  assert.equal((await (await post('/captcha', {})).json()).type, 'altcha')
  assert.equal((await post('/login', { password: 'fixture' })).status, 401)
  const state = await (await fetch(base + path, { headers: { cookie } })).json()
  assert.equal(state.policy.ENABLE_TOTP, '0')
  assert.equal(state.policy.ENABLE_EMAIL_2FA, '0')
  assert.equal(state.restartRequired, false)
  const ban = await save(2, { CAPTCHA_TYPE: 'none', ENABLE_LOGIN_IP_BAN: '1', LOGIN_IP_FAILURE_LIMIT: '2', LOGIN_IP_BAN_SECONDS: '30' })
  assert.equal(ban.status, 200)
  for (let i = 0; i < 2; i++) assert.equal((await post('/login', { password: 'wrong' })).status, 401)
  assert.equal((await post('/login', { password: 'fixture' })).status, 429)
  assert.equal((await fetch(base + '/private', { headers: { cookie } })).status, 200)
  const unban = await save(3, { ENABLE_LOGIN_IP_BAN: '0' })
  assert.equal(unban.status, 200)
  assert.equal((await post('/login', { password: 'fixture' })).status, 200)
})

test('email enrollment required on first enable, re-enable and changed delivery settings', () => {
  const disabled = { ENABLE_EMAIL_2FA: '0', AUTH_EMAIL: 'admin@example.test' }
  const enabled = { ...disabled, ENABLE_EMAIL_2FA: '1' }
  assert.equal(needsEmailEnrollment(disabled, enabled), true)
  assert.equal(needsEmailEnrollment(enabled, enabled), false)
  assert.equal(needsEmailEnrollment(enabled, { ...enabled, AUTH_EMAIL: 'other@example.test' }), true)
  assert.equal(needsEmailEnrollment(enabled, { ...enabled, SMTP_HOST: 'mail.example.test' }), true)
  assert.equal(needsEmailEnrollment(enabled, disabled), false)
})

test('email binding uses a five-minute, session-bound, one-time enrollment challenge', async () => {
  const { createEmailEnrollment } = await import('../security/email-enrollment.js')
  const fixture = { SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'from@example.test', AUTH_EMAIL: 'admin@example.test' }
  const req = { headers: { cookie: 'synthetic-session', origin: 'https://example.test' }, socket: { remoteAddress: '127.0.0.1' } }
  let clock = 100000
  let delivered
  const enrollment = createEmailEnrollment({
    now: () => clock,
    send: async (env, code) => {
      assert.equal(env.AUTH_EMAIL, fixture.AUTH_EMAIL)
      assert.match(code, /^[0-9]{6}$/)
      delivered = code
    }
  })
  const challenge = await enrollment.start(req, 3, fixture)
  assert.equal(challenge.status, 200)
  assert.equal(challenge.expiresIn, 300)
  assert.equal(Object.hasOwn(challenge, 'code'), false)
  assert.equal((await enrollment.start(req, 3, fixture)).status, 429)
  assert.equal(enrollment.verify(req, 4, fixture, challenge.id, delivered), false)
  assert.equal(enrollment.verify(req, 3, { ...fixture, AUTH_EMAIL: 'other@example.test' }, challenge.id, delivered), false)
  assert.equal(enrollment.verify(req, 3, fixture, challenge.id, delivered), true)
  enrollment.clear()
  assert.equal(enrollment.verify(req, 3, fixture, challenge.id, delivered), false)
  clock += 60001
  const next = await enrollment.start(req, 3, fixture)
  clock += 300001
  assert.equal(enrollment.verify(req, 3, fixture, next.id, delivered), false)
})
