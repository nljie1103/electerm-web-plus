import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'
import { parseTianaiTypes, parseTianaiMode, parseMfaMode } from '../captcha/tianai-policy.js'
import { Secret, TOTP } from 'otpauth'

const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture' }
const req = body => ({ body, socket: { remoteAddress: '127.0.0.1' }, headers: { origin: 'http://localhost' } })
function response () {
  return {
    statusCode: 200,
    status (n) { this.statusCode = n; return this },
    json (value) { this.value = value; return this },
    set () { return this },
    sendStatus (n) { this.statusCode = n; return this }
  }
}

test('nested policy defaults and validation', () => {
  assert.deepEqual(parseTianaiTypes(), ['SLIDER'])
  assert.equal(parseTianaiMode(), 'random')
  assert.equal(parseMfaMode(), 'all')
  assert.deepEqual(parseTianaiTypes('SLIDER,ROTATE'), ['SLIDER', 'ROTATE'])
  assert.throws(() => parseTianaiTypes('SLIDER,SLIDER'), /Invalid/)
  assert.throws(() => parseTianaiMode('unknown'), /Invalid/)
  assert.throws(() => parseMfaMode('unknown'), /Invalid/)
})

for (const mode of ['all', 'random']) {
  test('Tianai ' + mode + ' issues and verifies configured subtype challenges', async () => {
    const generated = []
    const checked = []
    const mfa = createLoginMfa({ ...env, CAPTCHA_TYPE: 'tianai', TIANAI_TYPE: 'SLIDER,ROTATE', TIANAI_MODE: mode }, {
      tianaiProvider: {
        generate: async type => { generated.push(type); return { id: type, data: { type } } },
        verify: async (id, proof) => { checked.push(id); return proof.fixture === id }
      }
    })
    const res = response()
    await mfa.challenge(req({}), res)
    const c = res.value
    assert.equal(generated.length, mode === 'all' ? 2 : 1)
    assert.ok(generated.every(type => ['SLIDER', 'ROTATE'].includes(type)))
    const proof = mode === 'all'
      ? Object.fromEntries(c.challenges.map(p => [p.answerKey, { fixture: p.challenge.type }]))
      : { fixture: c.challenge.type }
    assert.equal(await mfa.verifyCaptcha(req({ captchaId: c.id, captchaAnswer: proof }), Date.now()), true)
    assert.deepEqual(checked, generated)
  })
}

test('MFA choice mode supports either configured factor, with email sent on demand', async () => {
  const secret = new Secret({ size: 20 })
  let sent = 0
  let emailCode
  const mfa = createLoginMfa({
    ...env,
    ENABLE_TOTP: '1',
    TOTP_SECRET: secret.base32,
    ENABLE_EMAIL_2FA: '1',
    SMTP_HOST: 'mail.example',
    SMTP_FROM: 'login@example.com',
    AUTH_EMAIL: 'admin@example.com',
    MFA_MODE: 'any'
  }, { sendEmail: async value => { sent++; emailCode = value } })
  const a = response()
  await mfa.start(req({}), a, Date.now())
  assert.equal(a.value.mode, 'any')
  assert.equal(sent, 0)
  const totpCode = new TOTP({ secret, algorithm: 'SHA1', digits: 6, period: 30 }).generate()
  assert.equal(mfa.verify(req({ challengeId: a.value.challengeId, mfaMethod: 'totp', totpCode }), Date.now()), true)
  const b = response()
  await mfa.start(req({}), b, Date.now())
  const sentResponse = response()
  await mfa.sendAlternativeEmail(req({ challengeId: b.value.challengeId, mfaAction: 'send-email' }), sentResponse, Date.now())
  assert.equal(sentResponse.value.emailSent, true)
  assert.equal(sent, 1)
  assert.equal(mfa.verify(req({ challengeId: b.value.challengeId, mfaMethod: 'email', emailCode }), Date.now()), true)
})
