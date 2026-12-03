import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { createTianai } from '../captcha/tianai.js'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'

const env = { TIANAI_TOKEN: 'fixture-token-not-for-real-use-1234', TIANAI_URL: 'http://127.0.0.1:8081' }
const sample = { code: 200, data: { id: 'SLIDER_fixture', type: 'SLIDER', backgroundImage: 'data:image/png;base64,AAAA', backgroundImageWidth: 600, extra: 'not-public' } }
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

test('Tianai uses fixed private service, bearer authentication and strict response validation', async () => {
  let calls = 0
  const provider = createTianai(env, async (url, options) => {
    assert.equal(url.origin, 'http://127.0.0.1:8081')
    assert.equal(options.headers.Authorization, 'Bearer ' + env.TIANAI_TOKEN)
    assert.equal(options.redirect, 'error')
    assert.equal(options.method, 'POST')
    calls++
    if (url.pathname === '/generate') {
      assert.deepEqual(JSON.parse(options.body), { type: 'SLIDER' })
      return json(sample)
    }
    assert.equal(url.pathname, '/verify')
    assert.deepEqual(JSON.parse(options.body), { id: 'SLIDER_fixture', data: { trackList: [] } })
    return json({ ok: true })
  })
  const generated = await provider.generate()
  assert.equal(generated.id, 'SLIDER_fixture')
  assert.equal(generated.data.extra, undefined)
  assert.equal(await provider.verify(generated.id, { trackList: [] }), true)
  assert.equal(await provider.verify(generated.id, { unexpected: true }), false)
  assert.equal(calls, 2)
  for (const url of ['https://example.com', 'http://127.0.0.1:8081/private', 'http://user:pass@127.0.0.1']) {
    assert.throws(() => createTianai({ ...env, TIANAI_URL: url }), /Invalid/)
  }
  assert.throws(() => createTianai({ ...env, TIANAI_TOKEN: 'short' }), /Invalid/)
  assert.throws(() => createTianai({ ...env, TIANAI_TYPE: 'unknown' }), /Invalid/)
})

test('Tianai denies malformed data, external image URLs and provider errors', async () => {
  await assert.rejects(createTianai(env, async () => json({ ...sample, data: { ...sample.data, backgroundImage: 'https://example.com/image' } })).generate(), /Invalid/)
  await assert.rejects(createTianai(env, async () => new Response('unavailable', { status: 503 })).generate(), /unavailable/)
  const broken = createTianai(env, async () => { throw new Error('offline') })
  assert.equal(await broken.verify('SLIDER_fixture', {}), false)
  assert.equal(await createTianai(env, async () => json({ ok: 'true' })).verify('SLIDER_fixture', {}), false)
})

test('Tianai browser waits without generation, starts on click and requires a one-use verified receipt', async t => {
  let calls = 0
  let generated = 0
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth({ ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', CAPTCHA_TYPE: 'tianai' }, '', {
    mfaOptions: {
      tianaiProvider: {
        generate: async () => { generated++; return { id: 'SLIDER_fixture', data: sample.data } },
        verify: async (id, track) => { calls++; assert.equal(id, 'SLIDER_fixture'); return track?.data === 'fixture' }
      }
    }
  })
  app.post('/captcha', auth.captcha)
  app.post('/verify', auth.verifyCaptchaPart)
  app.post('/login', auth.login)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  let cookie = ''
  const post = async (path, body, origin = base) => {
    const response = await fetch(base + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', cookie }, body: JSON.stringify(body)
    })
    if (path === '/captcha' && response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return response
  }
  const c = await (await post('/captcha', {})).json()
  assert.equal(c.type, 'multiple')
  assert.equal(c.challenges.length, 1)
  assert.equal(c.challenges[0].deferred, true)
  assert.equal(c.challenges[0].challenge, undefined)
  assert.equal(c.partExpiresInMs.tianai, undefined)
  assert.equal(generated, 0)
  const resumed = await (await post('/captcha', {})).json()
  assert.equal(resumed.id, c.id)
  assert.equal(generated, 0)
  const verify = (part, data) => post('/verify', { captchaId: c.id, part: 'tianai', partId: part.id, proof: { data } })
  const login = (receipt, origin) => post('/login', { password: 'fixture-password', captchaId: c.id, captchaReceipt: receipt }, origin)
  assert.equal((await verify(c.challenges[0], 'fixture')).status, 409)
  assert.equal((await login(c.id, 'https://other.example')).status, 403)
  assert.equal((await login(c.id)).status, 401)
  assert.equal(calls, 0)
  assert.equal(generated, 0)
  const start = async () => (await (await post('/captcha', { captchaId: c.id, retryPart: 'tianai' })).json())
  const first = await start()
  assert.equal(generated, 1)
  assert.equal(first.part.challenge.type, 'SLIDER')
  assert.ok(first.partExpiresInMs.tianai > 0 && first.partExpiresInMs.tianai <= 120000)
  assert.equal((await verify(first.part, 'wrong')).status, 422)
  assert.equal((await verify(first.part, 'fixture')).status, 422)
  const second = await start()
  assert.notEqual(second.part.id, first.part.id)
  assert.equal((await verify(first.part, 'fixture')).status, 409)
  const proof = await (await verify(second.part, 'fixture')).json()
  assert.match(proof.receipt, /^[a-f0-9]{64}$/)
  assert.equal((await login(proof.receipt)).status, 200)
  assert.equal((await login(proof.receipt)).status, 401)
  assert.equal(calls, 2)
  assert.equal(generated, 2)
})
