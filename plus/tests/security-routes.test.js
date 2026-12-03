import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { TOTP, Secret } from 'otpauth'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountSecuritySettings } from '../security/routes.js'
import { openSecurityStore } from '../security/store.js'

test('management settings require real authentication and redact secrets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-routes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  store.save(0, { CAPTCHA_TYPE: 'none', SMTP_PASS: 'fixture-secret', TENCENT_SECRET_ID: 'fixture-id' })
  for (const enabled of ['', '1']) {
    const env = { PLUS_SECURITY_DIR: dir, ENABLE_AUTH: enabled, SERVER_PASS: 'fixture', HOST: '127.0.0.1' }
    const app = express()
    app.use(express.json())
    const auth = createBrowserAuth(env, '')
    app.post('/login', auth.login)
    mountSecuritySettings(app, auth, env, 0, { ...env })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const base = 'http://127.0.0.1:' + server.address().port
    const path = base + '/api/plus/security-settings'
    assert.equal((await fetch(path)).status, enabled ? 401 : 403)
    assert.equal((await fetch(path, { method: 'PUT', headers: { origin: base } })).status, enabled ? 401 : 403)
    if (!enabled) continue
    const login = await fetch(base + '/login', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'fixture' }) })
    assert.equal(login.status, 200)
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0] }
    const response = await fetch(path, { headers })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const data = await response.json()
    const { credentialStatus, ...original } = data
    assert.deepEqual(credentialStatus.SMTP_PASS, { configured: true, source: 'saved' })
    assert.deepEqual(credentialStatus.TENCENT_SECRET_ID, { configured: true, source: 'saved' })
    assert.deepEqual(original, { revision: 1, settings: { CAPTCHA_TYPE: 'none' }, configuredSecrets: { SMTP_PASS: true, TENCENT_SECRET_ID: true }, policy: { CAPTCHA_TYPE: 'none', TIANAI_TYPE: 'SLIDER', TIANAI_MODE: 'random', ENABLE_EMAIL_2FA: '0', ENABLE_TOTP: '0', MFA_MODE: 'all' }, hasPrevious: true, recoveryCount: 0, runningRevision: 0, restartRequired: true })
    assert.equal((await fetch(path, { method: 'POST', headers })).status, 404)
    const put = (revision, patch, origin = base, totpProof) => fetch(path, {
      method: 'PUT',
      headers: { ...headers, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ revision, patch, ...(totpProof === undefined ? {} : { totpProof }) })
    })
    const relogin = async () => {
      const response = await fetch(base + '/login', { method: 'POST', headers: { ...headers, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'fixture' }) })
      assert.equal(response.status, 200)
      headers.cookie = response.headers.get('set-cookie').split(';')[0]
    }
    const reveal = (revision, provider, origin = base, authenticated = true) => fetch(path + '/reveal-provider', {
      method: 'POST',
      headers: { ...(authenticated ? headers : {}), origin, 'content-type': 'application/json' },
      body: JSON.stringify({ revision, provider })
    })
    assert.equal((await reveal(1, 'tencent', base, false)).status, 401)
    assert.equal((await reveal(1, 'tencent', 'https://invalid.example')).status, 403)
    const revealed = await reveal(1, 'tencent')
    assert.equal(revealed.status, 200)
    assert.equal(revealed.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await revealed.json(), { revision: 1, credentials: { TENCENT_SECRET_ID: 'fixture-id' } })
    assert.equal((await reveal(1, 'tencent')).status, 403)
    assert.ok(store.listAudit(Number.MAX_SAFE_INTEGER, 50).some(entry => entry.event === 'provider-secret-reveal'))
    await relogin()
    assert.equal((await reveal(0, 'tencent')).status, 409)
    await relogin()
    assert.equal((await reveal(1, 'smtp')).status, 400)
    await relogin()
    assert.equal((await put(1, { CAPTCHA_TYPE: 'altcha' }, 'https://invalid.example')).status, 403)
    assert.equal((await put(1, { ENABLE_TOTP: '1' })).status, 400)
    assert.equal(store.read().revision, 1)
    assert.equal((await put(1, { CAPTCHA_TYPE: 'altcha' })).status, 403)
    await relogin()
    assert.equal((await put(0, { CAPTCHA_TYPE: 'altcha' })).status, 409)
    await relogin()
    assert.equal((await put(1, { ENABLE_AUTH: '0' })).status, 400)
    await relogin()
    const saved = await put(1, { CAPTCHA_TYPE: 'altcha' })
    assert.equal(saved.status, 200)
    assert.deepEqual(await saved.json(), { revision: 2, runningRevision: 0, restartRequired: true })
    assert.equal(store.read().value.SMTP_PASS, 'fixture-secret')
    assert.equal(store.read().value.CAPTCHA_TYPE, 'altcha')
    assert.equal(env.CAPTCHA_TYPE, undefined)
    const restore = revision => fetch(path + '/restore', {
      method: 'POST',
      headers: { ...headers, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ revision })
    })
    assert.equal((await restore(2)).status, 403)
    await relogin()
    assert.equal((await restore(1)).status, 409)
    await relogin()
    const restored = await restore(2)
    assert.equal(restored.status, 200)
    assert.deepEqual(await restored.json(), { revision: 3, runningRevision: 0, restartRequired: true })
    assert.equal(store.read().value.CAPTCHA_TYPE, 'none')
    const secret = new Secret({ size: 20 })
    const enrollment = { ENABLE_TOTP: '1', TOTP_SECRET: secret.base32 }
    await relogin()
    assert.equal((await put(3, enrollment)).status, 400)
    assert.equal(store.read().revision, 3)
    await relogin()
    const proof = new TOTP({ secret, algorithm: 'SHA1', digits: 6, period: 30 }).generate()
    assert.equal((await put(3, enrollment, base, proof)).status, 200)
    assert.equal(store.read().revision, 4)
  }
  assert.throws(() => store.save(4, { SMTP_HOST: 'bad' + String.fromCharCode(10) + 'value' }), /Invalid/)
  assert.equal(store.save(4, { SMTP_HOST: 'mail.example' }), 5)
})
