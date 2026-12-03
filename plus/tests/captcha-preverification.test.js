import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'

const req = body => ({ body, socket: { remoteAddress: '192.0.2.10' }, headers: { origin: 'https://example.test' } })
const generate = async mfa => {
  let challenge
  await mfa.challenge(req({}), { json: value => { challenge = value } })
  assert.ok(challenge?.id)
  return challenge
}

test('all eight providers are verified before login; only complete batch issues one-time receipt', async () => {
  const calls = []
  const cloud = Object.fromEntries(['tencent', 'geetest', 'turnstile', 'hcaptcha', 'recaptcha'].map(type => [type, {
    publicConfig: {},
    verify: async () => { calls.push(type); return true }
  }]))
  const mfa = createLoginMfa({ ENABLE_AUTH: '1', CAPTCHA_TYPE: 'image,altcha,tianai,tencent,geetest,turnstile,hcaptcha,recaptcha' }, {
    characterFactory: async () => ({ answer: 'ABCD2', publicData: { type: 'image' } }),
    altchaProvider: { generate: async () => ({}), verify: async () => { calls.push('altcha'); return true } },
    tianaiProvider: { generate: async () => ({ id: 'fixture', data: {} }), verify: async () => { calls.push('tianai'); return true } },
    cloudProviders: cloud
  })
  const c = await generate(mfa)
  const proofs = { image: 'ABCD2', altcha: { payload: 'fixture' }, tianai: { track: [] }, tencent: { ticket: 'fixture-tencent' }, geetest: { lot_number: 'fixture-geetest' }, turnstile: { token: 'fixture-turnstile' }, hcaptcha: { token: 'fixture-hcaptcha' }, recaptcha: { token: 'fixture-recaptcha' } }
  let receipt
  for (const [i, part] of c.challenges.entries()) {
    const r = await mfa.verifyCaptchaPart(req({ captchaId: c.id, part: part.type, proof: proofs[part.type] }), Date.now())
    assert.equal(r.status, 200)
    assert.equal(r.verified, part.type)
    if (i < 7) {
      assert.equal(r.receipt, undefined)
      assert.equal(await mfa.verifyCaptcha(req({ captchaId: c.id, captchaReceipt: c.id }), Date.now()), false)
    } else receipt = r.receipt
  }
  assert.equal(calls.length, 7)
  assert.match(receipt, /^[a-f0-9]{64}$/)
  assert.notEqual(receipt, c.id)
  assert.equal(await mfa.verifyCaptcha(req({ captchaId: c.id, captchaAnswer: proofs }), Date.now()), false)
  const login = req({ captchaId: c.id, captchaReceipt: receipt })
  assert.equal(await mfa.verifyCaptcha({ ...login, headers: { origin: 'https://other.test' } }, Date.now()), false)
  assert.equal(await mfa.verifyCaptcha({ ...login, socket: { remoteAddress: '192.0.2.11' } }, Date.now()), false)
  assert.equal(await mfa.verifyCaptcha(login, Date.now()), true)
  assert.equal(await mfa.verifyCaptcha(login, Date.now()), false)
  assert.equal(calls.length, 7)
})

test('wrong Tianai proof fails immediately and invalidates batch without granting receipt', async () => {
  let calls = 0
  const mfa = createLoginMfa({ ENABLE_AUTH: '1', CAPTCHA_TYPE: 'tianai' }, {
    tianaiProvider: { generate: async () => ({ id: 'fixture', data: {} }), verify: async () => { calls++; return false } }
  })
  const c = await generate(mfa)
  const body = req({ captchaId: c.id, part: 'tianai', proof: { fixture: true } })
  assert.deepEqual(await mfa.verifyCaptchaPart(body, Date.now()), { status: 401 })
  assert.deepEqual(await mfa.verifyCaptchaPart(body, Date.now()), { status: 401 })
  assert.equal(calls, 1)
})

test('parallel submissions and unrecognized parts cannot issue extra receipts; original expiry remains', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const mfa = createLoginMfa({ ENABLE_AUTH: '1', CAPTCHA_TYPE: 'altcha' }, {
    altchaProvider: { generate: async () => ({}), verify: async () => { await gate; return true } }
  })
  const c = await generate(mfa)
  const body = req({ captchaId: c.id, part: 'altcha', proof: { payload: 'fixture' } })
  assert.equal((await mfa.verifyCaptchaPart(req({ ...body.body, part: 'unknown' }), Date.now())).status, 409)
  const pending = mfa.verifyCaptchaPart(body, Date.now())
  assert.equal((await mfa.verifyCaptchaPart(body, Date.now())).status, 409)
  assert.equal(await mfa.verifyCaptcha(req({ captchaId: c.id, captchaAnswer: body.body.proof }), Date.now()), false)
  release()
  const r = await pending
  assert.ok(r.receipt)
  assert.ok(r.expiresInMs <= 120000)
  assert.equal((await mfa.verifyCaptchaPart(body, Date.now())).status, 409)
  assert.equal(await mfa.verifyCaptcha(req({ captchaId: c.id, captchaReceipt: r.receipt }), Date.now() + 120001), false)
})
