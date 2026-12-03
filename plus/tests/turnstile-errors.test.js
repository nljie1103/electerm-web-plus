import { test } from 'node:test'
import assert from 'node:assert/strict'
import { turnstileSdkError, turnstileErrorText } from '../../src/client/simple-auth/turnstile-errors.js'
import { createTurnstile } from '../captcha/turnstile.js'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'

test('Turnstile error categories distinguish actual failures from load errors', () => {
  for (const [code, text] of [[300001, '安全验证未通过'], ['600123', '安全验证未通过'], [200500, '验证框加载失败'], [110620, '验证超时'], [110200, '配置异常'], [200100, '时间或缓存异常']]) {
    const result = turnstileErrorText(turnstileSdkError(code), 'zh')
    assert.ok(result.includes(text))
    assert.ok(result.includes(String(code)))
  }
  assert.equal(turnstileSdkError({ secret: 'fixture' }), 'turnstile-widget-error')
  assert.equal(turnstileErrorText('turnstile-unknown', 'zh'), '')
  assert.match(turnstileErrorText('turnstile-sdk-unavailable', 'en'), /could not load/)
})
const config = { TURNSTILE_SITE_KEY: 'fixture-site-key', TURNSTILE_SECRET_KEY: 'fixture-secret-key', TURNSTILE_HOSTNAME: 'example.test' }
test('Turnstile Siteverify retains strict checks and returns only sanitized categories', async () => {
  const id = 'a'.repeat(64)
  for (const [result, category] of [
    [{ success: false, 'error-codes': ['timeout-or-duplicate'] }, 'turnstile-expired'],
    [{ success: false, 'error-codes': ['invalid-input-secret'] }, 'turnstile-config'],
    [{ success: false, 'error-codes': ['internal-error'] }, 'turnstile-service-unavailable'],
    [{ success: false, 'error-codes': ['untrusted text'] }, 'turnstile-rejected'],
    [{ success: true, hostname: 'wrong.test', action: 'login', cdata: id }, 'turnstile-rejected']
  ]) {
    let actual
    const adapter = createTurnstile(config, async () => ({ ok: true, json: async () => result }))
    assert.equal(await adapter.verify({ token: 'fixture' }, '192.0.2.1', id, code => { actual = code }), false)
    assert.equal(actual, category)
  }
  let actual
  const adapter = createTurnstile(config, async () => { throw Error('fixture-network-failure') })
  assert.equal(await adapter.verify({ token: 'fixture' }, '192.0.2.1', id, code => { actual = code }), false)
  assert.equal(actual, 'turnstile-service-unavailable')
})

test('Turnstile staged failure returns a sanitized category and no receipt', async () => {
  const mfa = createLoginMfa({ ENABLE_AUTH: '1', CAPTCHA_TYPE: 'turnstile' }, {
    cloudProvider: { publicConfig: {}, verify: async (proof, ip, id, diagnose) => { diagnose('turnstile-expired'); return false } }
  })
  const req = body => ({ body, socket: { remoteAddress: '127.0.0.1' }, headers: { origin: 'https://example.test' } })
  let c
  await mfa.challenge(req({}), { json: v => { c = v } }, 'fixture-browser')
  const result = await mfa.verifyCaptchaPart(req({ captchaId: c.id, part: 'turnstile', proof: { token: 'fixture' } }), Date.now())
  assert.deepEqual(result, { status: 401, error: 'turnstile-expired' })
  assert.equal(await mfa.verifyCaptcha(req({ captchaId: c.id, captchaReceipt: c.id }), Date.now()), false)
})
