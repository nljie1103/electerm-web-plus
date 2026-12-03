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
