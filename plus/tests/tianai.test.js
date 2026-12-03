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

test('Tianai login binds the server challenge and consumes it once, even on failure', async t => {
  let calls = 0
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth({ ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1', CAPTCHA_TYPE: 'tianai' }, '', {
    mfaOptions: {
      tianaiProvider: {
        generate: async () => ({ id: 'SLIDER_fixture', data: sample.data }),
        verify: async (id, track) => { calls++; assert.equal(id, 'SLIDER_fixture'); return track?.data === 'fixture' }
      }
    }
  })
  app.post('/captcha', auth.captcha)
  app.post('/login', auth.login)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const post = (path, body, origin = base) => fetch(base + path, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  const c = await (await post('/captcha', {})).json()
  assert.equal(c.type, 'tianai')
  assert.notEqual(c.id, c.challenge.id)
  const login = (challenge, data, origin) => post('/login', { password: 'fixture-password', captchaId: challenge.id, captchaAnswer: { data } }, origin)
  assert.equal((await login(c, 'fixture', 'https://other.example')).status, 403)
  assert.equal((await login(c, 'wrong')).status, 401)
  assert.equal((await login(c, 'fixture')).status, 401)
  const next = await (await post('/captcha', {})).json()
  assert.equal((await login(next, 'fixture')).status, 200)
  assert.equal((await login(next, 'fixture')).status, 401)
  assert.equal(calls, 2)
})
