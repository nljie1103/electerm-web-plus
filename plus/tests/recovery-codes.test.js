import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TOTP, Secret } from 'otpauth'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { openSecurityStore } from '../security/store.js'
import { mountSecuritySettings } from '../security/routes.js'

test('recovery codes require full authentication, are shown once and cannot be replayed', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const secret = new Secret({ size: 20 })
  const env = {
    ENABLE_AUTH: '1',
    HOST: '127.0.0.1',
    SERVER_PASS: 'fixture-password',
    ENABLE_TOTP: '1',
    TOTP_SECRET: secret.base32,
    PLUS_SECURITY_DIR: dir,
    ENABLE_EMAIL_2FA: '1',
    SMTP_HOST: 'mail.example',
    SMTP_FROM: 'login@example.com',
    AUTH_EMAIL: 'admin@example.com'
  }
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  let emailCode
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '', {
    mfaOptions: {
      sendEmail: async code => { emailCode = code },
      consumeRecoveryCode: code => {
        const other = openSecurityStore(dir)
        try { return other.consumeRecoveryCode(secret.base32, code) } finally { other.close() }
      }
    }
  })
  app.post('/login', auth.login)
  mountSecuritySettings(app, auth, env, 0, { ...env })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/security-settings'
  const post = (route, body, cookie) => fetch(base + route, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  })
  assert.equal((await post(path + '/recovery-codes', { revision: 0 })).status, 401)
  const first = await (await post('/login', { password: env.SERVER_PASS })).json()
  assert.equal(first.recovery, true)
  const totpCode = new TOTP({ secret, algorithm: 'SHA1', digits: 6, period: 30 }).generate()
  const login = await post('/login', { challengeId: first.challengeId, totpCode, emailCode })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const generated = await post(path + '/recovery-codes', { revision: 0 }, cookie)
  assert.equal(generated.status, 200)
  assert.equal(generated.headers.get('cache-control'), 'no-store')
  const { codes } = await generated.json()
  assert.equal(new Set(codes).size, 10)
  assert.equal(store.recoveryCount(), 10)
  const replacement = await post(path + '/recovery-codes', { revision: 0 }, cookie)
  assert.equal(replacement.status, 200)
  const newCodes = (await replacement.json()).codes
  assert.equal(store.consumeRecoveryCode(secret.base32, codes[0]), false)
  codes.splice(0, codes.length, ...newCodes)
  const read = await (await fetch(base + path, { headers: { cookie } })).json()
  assert.equal(read.recoveryCount, 10)
  assert.equal(read.codes, undefined)
  assert.equal(JSON.stringify(read).includes(codes[0]), false)
  assert.equal(readFileSync(join(dir, 'settings.sqlite')).includes(codes[0]), false)
  assert.equal(store.consumeRecoveryCode('wrong-secret', codes[0]), false)
  // A separate process/instance sees the same durable one-use state.
  const other = openSecurityStore(dir)
  assert.equal(other.consumeRecoveryCode(secret.base32, codes[0]), true)
  assert.equal(store.consumeRecoveryCode(secret.base32, codes[0]), false)
  other.close()
  // Email resend is intentionally rate-limited; recreate the auth instance
  // for an isolated login test with the same durable store.
  const secondApp = express()
  secondApp.use(express.json())
  const secondAuth = createBrowserAuth(env, '', {
    mfaOptions: {
      sendEmail: async code => { emailCode = code },
      consumeRecoveryCode: code => store.consumeRecoveryCode(secret.base32, code)
    }
  })
  secondApp.post('/login', secondAuth.login)
  const secondServer = secondApp.listen(0, '127.0.0.1')
  await once(secondServer, 'listening')
  t.after(() => secondServer.close())
  const secondBase = 'http://127.0.0.1:' + secondServer.address().port
  const secondPost = body => fetch(secondBase + '/login', {
    method: 'POST',
    headers: { origin: secondBase, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  const pending = await (await secondPost({ password: env.SERVER_PASS })).json()
  assert.equal((await secondPost({ challengeId: pending.challengeId, totpCode: codes[1] })).status, 401)
  assert.equal(store.recoveryCount(), 9)
  assert.equal((await secondPost({ challengeId: pending.challengeId, totpCode: codes[0], emailCode })).status, 401)
  assert.equal((await secondPost({ challengeId: pending.challengeId, totpCode: codes[1], emailCode })).status, 200)
  assert.equal(store.recoveryCount(), 8)
  assert.equal(store.consumeRecoveryCode(secret.base32, codes[1]), false)
  store.save(0, { ENABLE_TOTP: '0' })
  assert.equal(store.recoveryCount(), 0)
  store.restore(1)
  assert.equal(store.recoveryCount(), 0)
})
