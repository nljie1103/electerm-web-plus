import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createCaptchaTestHost } from '../captcha/test-host.js'
import { captchaTestOrigin, captchaTestEnvironment } from '../captcha/test-origin.js'
const parent = 'https://admin.example.test'
const isolated = 'https://captcha.example.test'
const directory = fileURLToPath(new URL('../../src/client/statics/plus-captcha/', import.meta.url))

test('dedicated test host configuration rejects same hostname even on different ports, paths and non-HTTPS', () => {
  for (const value of ['https://admin.example.test:5579', 'http://captcha.example.test', 'https://captcha.example.test/', 'https://captcha.example.test/path', 'https://user@captcha.example.test']) {
    assert.throws(() => captchaTestOrigin({ PUBLIC_ORIGIN: parent, PLUS_CAPTCHA_TEST_ORIGIN: value }))
  }
  assert.throws(() => captchaTestOrigin({ PLUS_CAPTCHA_TEST_ORIGIN: isolated }))
  assert.equal(captchaTestOrigin({}), '')
  const env = { PUBLIC_ORIGIN: parent, PLUS_CAPTCHA_TEST_ORIGIN: isolated, RECAPTCHA_HOSTNAME: 'admin.example.test' }
  assert.equal(captchaTestOrigin(env), isolated)
  assert.equal(captchaTestEnvironment(env).RECAPTCHA_HOSTNAME, 'admin.example.test')
  assert.equal(captchaTestEnvironment(env, 'native').RECAPTCHA_HOSTNAME, 'admin.example.test')
  assert.equal(captchaTestEnvironment(env, 'isolated').RECAPTCHA_HOSTNAME, 'captcha.example.test')
  assert.equal(env.RECAPTCHA_HOSTNAME, 'admin.example.test')
})

test('dedicated test service is static only, exact parent CSP and no cookie or CORS API', async t => {
  const server = createCaptchaTestHost({ parentOrigin: parent, publicOrigin: isolated, directory })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const html = await fetch(base + '/plus-captcha/test-frame.html')
  assert.equal(html.status, 200)
  const csp = html.headers.get('content-security-policy')
  assert.match(csp, /sandbox allow-scripts allow-same-origin;/)
  assert.match(csp, /frame-ancestors https:\/\/admin\.example\.test$/)
  assert.match(csp, /form-action 'none'/)
  assert.doesNotMatch(csp, /unsafe-eval|allow-top-navigation|allow-popups/)
  assert.equal(html.headers.get('set-cookie'), null)
  assert.equal(html.headers.get('access-control-allow-origin'), null)
  assert.match(await html.text(), /name="plus-test-parent-origin" content="https:\/\/admin\.example\.test"/)
  assert.equal((await fetch(base + '/plus-captcha/test-frame.js')).status, 200)
  for (const [provider, host] of [['tencent', 'captcha.qcloud.com'], ['geetest', 'geetest.com']]) {
    const frame = await fetch(base + '/plus-captcha/' + provider + '.html')
    assert.equal(frame.status, 200)
    assert.ok(frame.headers.get('content-security-policy').includes(host))
    assert.ok(!frame.headers.get('content-security-policy').includes('www.google.com'))
    assert.ok((await frame.text()).includes('name="plus-test-provider" content="' + provider + '"'))
  }

  for (const path of ['/', '/api/login', '/api/plus/security-settings', '/package.json', '/plus-captcha/test-frame.html?other=1']) assert.equal((await fetch(base + path)).status, 404)
  assert.equal((await fetch(base + '/plus-captcha/test-frame.html', { method: 'POST' })).status, 405)
  assert.throws(() => createCaptchaTestHost({ parentOrigin: parent, publicOrigin: parent, directory }))
})
