import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { createMailer, smtpOptions } from '../security/smtp.js'
import { openSecurityStore } from '../security/store.js'
import { mountSecuritySettings } from '../security/routes.js'

const settings = { SMTP_HOST: 'mail.example', SMTP_FROM: 'login@example.com', AUTH_EMAIL: 'admin@example.com', SMTP_USER: 'fixture', SMTP_PASS: 'fixture-secret' }

test('SMTP transport requires TLS, accepts one recipient, rejects failure and closes each transport', async () => {
  let opened = 0
  let closed = 0
  const send = createMailer(settings, options => {
    opened++
    assert.equal(options.requireTLS, true)
    assert.equal(options.secure, false)
    assert.equal(options.disableFileAccess, true)
    assert.equal(options.disableUrlAccess, true)
    return {
      sendMail: async message => {
        assert.equal(message.to, settings.AUTH_EMAIL)
        assert.equal(message.from, settings.SMTP_FROM)
        return { accepted: opened === 1 ? [message.to] : [], rejected: opened === 1 ? [] : [message.to] }
      },
      close: () => { closed++ }
    }
  })
  await send('fixture', 'test')
  await assert.rejects(send('fixture', 'test'), /rejected/)
  assert.equal(opened, 2)
  assert.equal(closed, 2)
  assert.equal(smtpOptions({ ...settings, SMTP_PORT: '465' }).secure, true)
  assert.throws(() => smtpOptions({ ...settings, AUTH_EMAIL: 'a@example.com,b@example.com' }), /Invalid/)
  assert.throws(() => smtpOptions({ ...settings, SMTP_FROM: 'a@example.com' + String.fromCharCode(10) + 'bcc: b@example.com' }), /Invalid/)
})

test('SMTP test endpoint uses saved revision, a valid session and a bounded send rate', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-smtp-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  store.save(0, settings)
  store.close()
  const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', PLUS_SECURITY_DIR: dir }
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '')
  app.post('/login', auth.login)
  let calls = 0
  mountSecuritySettings(app, auth, env, 0, { ...env }, {
    testEmail: async effective => {
      calls++
      assert.equal(effective.AUTH_EMAIL, settings.AUTH_EMAIL)
      assert.equal(effective.SMTP_PASS, settings.SMTP_PASS)
    }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/security-settings/smtp-test'
  const post = (route, body, cookie) => fetch(base + route, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  })
  const login = async () => {
    const response = await post('/login', { password: env.SERVER_PASS })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie').split(';')[0]
  }
  assert.equal((await post(path, { revision: 1 })).status, 401)
  assert.equal((await post(path, { revision: 0 }, await login())).status, 409)
  assert.equal((await post(path, { revision: 1, to: 'other@example.com' }, await login())).status, 400)
  const cookie = await login()
  const response = await post(path, { revision: 1 }, cookie)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { accepted: true, revision: 1 })
  assert.equal((await post(path, { revision: 1 }, cookie)).status, 429)
  assert.equal((await post(path, { revision: 1 }, await login())).status, 429)
  assert.equal(calls, 1)
})

test('SMTP error messages distinguish configuration, DNS, refused port and authentication without exposing details', async () => {
  const { smtpFailure } = await import('../security/smtp.js')
  assert.equal(smtpFailure({ code: 'ESOCKET', message: 'connect ECONNREFUSED' }), 'smtp-refused')
  assert.equal(smtpFailure({ code: 'EAUTH', responseCode: 535 }), 'smtp-auth')
  assert.equal(smtpFailure({ code: 'EDNS' }), 'smtp-dns')
  assert.equal(smtpFailure({ message: 'Invalid SMTP_PORT' }), 'smtp-config')
  assert.equal(smtpFailure({ message: 'certificate expired' }), 'smtp-tls')
})
