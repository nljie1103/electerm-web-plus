import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'
import { parseCaptchaTypes } from '../captcha/types.js'
import { createTurnstile } from '../captcha/turnstile.js'
import { openSecurityStore } from '../security/store.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cf = { TURNSTILE_SITE_KEY: 'fixture-public-key', TURNSTILE_SECRET_KEY: 'fixture-private-key', TURNSTILE_HOSTNAME: 'example.com' }
const challengeId = 'a'.repeat(64)
const proof = { token: 'fixture-token' }

test('Turnstile verifies only official Siteverify success for expected hostname action and challenge', async () => {
  const good = { success: true, hostname: 'example.com', action: 'login', cdata: challengeId }
  const adapter = createTurnstile(cf, async (url, options) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
    assert.equal(options.body.get('secret'), cf.TURNSTILE_SECRET_KEY)
    assert.equal(options.body.get('response'), proof.token)
    assert.equal(options.body.get('remoteip'), '192.0.2.1')
    assert.equal(options.redirect, 'error')
    assert.equal(options.method, 'POST')
    return { ok: true, json: async () => good }
  })
  assert.equal(adapter.publicConfig.secret, undefined)
  assert.equal(await adapter.verify(proof, '192.0.2.1', challengeId), true)
  assert.equal(await adapter.verify({ ...proof, success: true }, '192.0.2.1', challengeId), false)
  for (const result of [{ ...good, hostname: 'other.example' }, { ...good, action: 'other' }, { ...good, cdata: 'wrong' }, { ...good, success: false }, { success: true }]) {
    assert.equal(await createTurnstile(cf, async () => ({ ok: true, json: async () => result })).verify(proof, '192.0.2.1', challengeId), false)
  }
  assert.equal(await createTurnstile(cf, async () => { throw new Error('offline') }).verify(proof, '192.0.2.1', challengeId), false)
  assert.throws(() => createTurnstile({ ...cf, TURNSTILE_SITE_KEY: '1x00000000000000000000AA' }), /Invalid/)
  assert.throws(() => createTurnstile({ ...cf, TURNSTILE_HOSTNAME: 'example.com/path' }), /Invalid/)
})

test('combined policy rejects duplicates unknown types and mixed none; secret remains redacted', t => {
  assert.deepEqual(parseCaptchaTypes('altcha,turnstile'), ['altcha', 'turnstile'])
  for (const bad of ['none,altcha', 'altcha,altcha', 'altcha,unknown', 'altcha,', 'altcha, hcaptcha', 'image,image', 'slider']) assert.throws(() => parseCaptchaTypes(bad), /Invalid/)
  assert.throws(() => createLoginMfa({ ENABLE_AUTH: '1', CAPTCHA_TYPE: 'altcha,turnstile' }), /Invalid Turnstile/)
  const dir = mkdtempSync(join(tmpdir(), 'plus-combined-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  store.save(0, { CAPTCHA_TYPE: 'altcha,turnstile', ...cf })
  const saved = store.publicSettings()
  assert.equal(saved.settings.CAPTCHA_TYPE, 'altcha,turnstile')
  assert.equal(saved.settings.TURNSTILE_SECRET_KEY, undefined)
  assert.equal(saved.configuredSecrets.TURNSTILE_SECRET_KEY, true)
})

test('multi CAPTCHA requires exact configured set, each proof and a fresh batch before issuing session', async t => {
  const app = express()
  app.use(express.json())
  let calls = 0
  const auth = createBrowserAuth({ ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', CAPTCHA_TYPE: 'altcha,hcaptcha,turnstile' }, '', {
    mfaOptions: {
      altchaProvider: { generate: async () => ({ signature: 'fixture' }), verify: async (c, p) => p.payload === 'fixture' },
      cloudProviders: { hcaptcha: { publicConfig: {}, verify: async p => p.token.startsWith('hc-') }, turnstile: { publicConfig: { sitekey: 'fixture-public-key' }, verify: async (p, ip, id) => { calls++; return p.token === 'valid-' + id } } }
    }
  })
  app.post('/captcha', auth.captcha)
  app.post('/login', auth.login)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const challenge = async () => {
    const r = await post('/captcha', {})
    assert.equal(r.status, 200)
    const c = await r.json()
    assert.deepEqual(c.challenges.map(p => p.type), ['altcha', 'hcaptcha', 'turnstile'])
    assert.equal(c.challenges[2].cdata, c.id)
    assert.notEqual(c.challenges[0].id, c.challenges[1].id)
    return c
  }
  const login = (c, answers) => post('/login', { password: 'fixture-password', captchaId: c.id, captchaAnswer: answers })
  const good = c => ({ altcha: { payload: 'fixture' }, hcaptcha: { token: 'hc-' + c.id }, turnstile: { token: 'valid-' + c.id } })
  let c = await challenge()
  assert.equal((await login(c, { altcha: { payload: 'fixture' } })).status, 401)
  assert.equal((await login(c, good(c))).status, 401)
  c = await challenge()
  assert.equal((await login(c, { ...good(c), altcha: { payload: 'wrong' } })).status, 401)
  assert.equal(calls, 0)
  c = await challenge()
  assert.equal((await login(c, { ...good(c), turnstile: { token: 'wrong' } })).status, 401)
  c = await challenge()
  const ok = await login(c, good(c))
  assert.equal(ok.status, 200)
  assert.ok(ok.headers.get('set-cookie'))
  assert.equal((await login(c, good(c))).status, 401)
  assert.equal(calls, 2)
})
