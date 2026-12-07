import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'
import { openSecurityStore } from '../security/store.js'
import { mountSecuritySettings } from '../security/routes.js'

for (const type of ['tencent', 'geetest', 'tianai']) {
  test(type + ' independent CAPTCHA test is session-bound, single-use and never changes active login', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'plus-provider-test-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const store = openSecurityStore(dir)
    store.save(0, { CAPTCHA_TYPE: 'none' })
    store.close()
    const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', PLUS_SECURITY_DIR: dir }
    const app = express()
    app.use(express.json())
    const auth = createBrowserAuth(env, '')
    app.post('/login', auth.login)
    let checks = 0
    mountSecuritySettings(app, auth, env, 0, { ...env }, {
      createCaptchaTest: effective => {
        assert.equal(effective.CAPTCHA_TYPE, type)
        return createLoginMfa(effective, {
          cloudProvider: {
            publicConfig: type === 'tencent' ? { captchaAppId: '123' } : { captchaId: 'fixture' },
            verify: async proof => { checks++; return proof.fixture === true }
          },
          tianaiProvider: {
            generate: async () => ({ id: 'fixture-id', data: { type: 'SLIDER' } }),
            verify: async (id, proof) => { checks++; return id === 'fixture-id' && proof.fixture === true }
          }
        })
      }
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const base = 'http://127.0.0.1:' + server.address().port
    const path = '/api/plus/security-settings/captcha-test'
    const post = (route, body, cookie, origin = base) => fetch(base + route, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body)
    })
    async function login () {
      const response = await post('/login', { password: env.SERVER_PASS })
      assert.equal(response.status, 200)
      return response.headers.get('set-cookie').split(';')[0]
    }
    assert.equal((await post(path + '/challenge', { revision: 1, provider: type })).status, 401)
    assert.equal((await post(path + '/challenge', { revision: 0, provider: type }, await login())).status, 409)
    const cookie = await login()
    const challenge = await post(path + '/challenge', { revision: 1, provider: type }, cookie)
    assert.equal(challenge.status, 200)
    const data = await challenge.json()
    assert.equal(data.type, type)
    const proof = { fixture: true, ...(type === 'tencent' ? { ticket: 'fixture-ticket' } : type === 'geetest' ? { lot_number: 'fixture-lot' } : {}) }
    const body = { revision: 1, captchaId: data.id, captchaAnswer: proof }
    assert.equal((await post(path + '/challenge', { revision: 1, provider: type }, cookie)).status, 429)
    assert.equal((await post(path + '/verify', body)).status, 401)
    const other = await login()
    assert.equal((await post(path + '/verify', body, other)).status, 409)
    assert.equal((await post(path + '/verify', body, cookie, 'https://other.example')).status, 403)
    assert.equal((await post(path + '/verify', { ...body, revision: 0 }, cookie)).status, 409)
    const verified = await post(path + '/verify', body, cookie)
    assert.equal(verified.status, 200)
    assert.equal(verified.headers.get('set-cookie'), null)
    assert.deepEqual(await verified.json(), { verified: true, revision: 1 })
    assert.equal((await post(path + '/verify', body, cookie)).status, 409)
    assert.equal(checks, 1)
    await login()
    assert.equal(env.CAPTCHA_TYPE, undefined)
  })
}

test('different providers can be tested consecutively without shared cooldown; errors are specific', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-provider-rate-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  store.save(0, { CAPTCHA_TYPE: 'none' })
  store.close()
  const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', PLUS_SECURITY_DIR: dir }
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '')
  app.post('/login', auth.login)
  mountSecuritySettings(app, auth, env, 0, { ...env }, {
    createCaptchaTest: effective => {
      assert.equal(effective.ENABLE_EMAIL_2FA, '0')
      assert.equal(effective.ENABLE_TOTP, '0')
      if (effective.CAPTCHA_TYPE === 'turnstile') throw new TypeError('fixture configuration error')
      return createLoginMfa(effective, {
        cloudProvider: { publicConfig: {}, verify: async () => true }
      })
    }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/security-settings/captcha-test'
  const post = (route, body, cookie) => fetch(base + route, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  })
  const login = async () => (await post('/login', { password: env.SERVER_PASS })).headers.get('set-cookie').split(';')[0]
  const first = await login()
  const second = await login()
  const challenge = (provider, cookie = first) => post(path + '/challenge', { revision: 1, provider }, cookie)
  for (const provider of ['tencent', 'recaptcha', 'hcaptcha']) {
    const response = await challenge(provider, provider === 'recaptcha' ? second : first)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).type, provider)
  }
  const rapid = await challenge('hcaptcha')
  assert.equal(rapid.status, 429)
  assert.ok(Number(rapid.headers.get('retry-after')) <= 2)
  assert.equal((await rapid.json()).error, 'test-rate-limited')
  const missing = await challenge('turnstile')
  assert.equal(missing.status, 400)
  assert.deepEqual(await missing.json(), { error: 'test-config-missing', fields: ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_HOSTNAME'] })
  const stale = await post(path + '/challenge', { revision: 0, provider: 'geetest' }, first)
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).error, 'test-revision-conflict')
})

test('cancel is scoped to the requesting session and exact test instance', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-cancel-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', PLUS_SECURITY_DIR: dir }
  const store = openSecurityStore(dir)
  store.close()
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '')
  app.post('/login', auth.login)
  mountSecuritySettings(app, auth, env, 0, { ...env }, {
    createCaptchaTest: effective => createLoginMfa(effective, { characterFactory: async () => ({ answer: 'ABCD2', publicData: { type: 'image' } }) })
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/security-settings/captcha-test'
  const post = (route, body, cookie) => fetch(base + route, { method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) })
  const login = async () => (await post('/login', { password: env.SERVER_PASS })).headers.get('set-cookie').split(';')[0]
  const cookie = await login()
  const other = await login()
  const id = 'a'.repeat(32)
  const challenge = await post(path + '/challenge', { revision: 0, provider: 'image', requestId: id }, cookie)
  assert.equal(challenge.status, 200)
  const c = await challenge.json()
  assert.equal((await post(path + '/cancel', { revision: 0, requestId: id })).status, 401)
  assert.equal((await post(path + '/cancel', { revision: 0, requestId: id }, other)).status, 204)
  assert.equal((await post(path + '/cancel', { revision: 0, requestId: 'b'.repeat(32) }, cookie)).status, 204)
  const proof = { revision: 0, requestId: id, captchaId: c.id, captchaAnswer: 'ABCD2' }
  assert.equal((await post(path + '/verify', { ...proof, requestId: 'b'.repeat(32) }, cookie)).status, 409)
  assert.equal((await post(path + '/cancel', { revision: 0, requestId: id }, cookie)).status, 204)
  assert.equal((await post(path + '/verify', proof, cookie)).status, 409)
  // A cancellation sent before generation must not resurrect the test.
  const earlier = { revision: 0, requestId: 'c'.repeat(32) }
  assert.equal((await post(path + '/cancel', earlier, cookie)).status, 204)
  const cancelled = await post(path + '/challenge', { ...earlier, provider: 'altcha' }, cookie)
  assert.equal(cancelled.status, 409)
  assert.equal((await cancelled.json()).error, 'test-expired')
})

test('commercial management test defaults to the saved hostname; isolated mode alone selects dedicated hostname', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-captcha-test-mode-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  store.save(0, { CAPTCHA_TYPE: 'none', RECAPTCHA_HOSTNAME: 'admin.example.test' })
  store.close()
  const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', PLUS_SECURITY_DIR: dir, PUBLIC_ORIGIN: 'https://admin.example.test', PLUS_CAPTCHA_TEST_ORIGIN: 'https://captcha.example.test' }
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '')
  app.post('/login', auth.login)
  const hosts = []
  mountSecuritySettings(app, auth, env, 0, { ...env }, {
    createCaptchaTest: effective => {
      hosts.push(effective.RECAPTCHA_HOSTNAME)
      assert.equal(effective.ENABLE_EMAIL_2FA, '0')
      assert.equal(effective.ENABLE_TOTP, '0')
      return createLoginMfa(effective, {
        cloudProvider: {
          publicConfig: { sitekey: 'fixture-site-key' },
          verify: async proof => proof.fixture === true
        }
      })
    }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/security-settings/captcha-test'
  const post = (route, body, cookie) => fetch(base + route, {
    method: 'POST',
    headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  })
  const login = await post('/login', { password: env.SERVER_PASS })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const body = { revision: 1, provider: 'recaptcha' }
  assert.equal((await post(path + '/challenge', { ...body, mode: 'invalid' }, cookie)).status, 400)
  assert.equal((await post(path + '/challenge', { ...body, mode: 'isolated' })).status, 401)
  const first = await post(path + '/challenge', { ...body, requestId: 'a'.repeat(32) }, cookie)
  assert.equal(first.status, 200)
  assert.deepEqual(hosts, ['admin.example.test'])
  const challenge = await first.json()
  assert.equal((await post(path + '/verify', { revision: 1, requestId: 'a'.repeat(32), captchaId: challenge.id, captchaAnswer: { fixture: true, token: 'fixture-token' } }, cookie)).status, 200)
  await new Promise(resolve => setTimeout(resolve, 2050))
  const second = await post(path + '/challenge', { ...body, mode: 'isolated', requestId: 'b'.repeat(32) }, cookie)
  assert.equal(second.status, 200)
  assert.deepEqual(hosts, ['admin.example.test', 'captcha.example.test'])
  assert.equal((await post(path + '/cancel', { revision: 1, requestId: 'b'.repeat(32) }, cookie)).status, 204)
  const check = openSecurityStore(dir)
  try {
    assert.equal(check.read().value.RECAPTCHA_HOSTNAME, 'admin.example.test')
    assert.equal(check.read().value.CAPTCHA_TYPE, 'none')
  } finally { check.close() }
})
