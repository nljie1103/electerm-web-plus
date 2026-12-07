import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import express from 'express'
import expressWs from 'express-ws'
import WebSocket from 'ws'
import pug from 'pug'
import { getLoginExtension } from '../../src/app/lib/extensions.js'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { generateCharacterCaptcha } from '../../plus/captcha/character.js'
import { solveChallenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'
import { TOTP, Secret } from 'otpauth'

const env = { ENABLE_AUTH: '1', HOST: '127.0.0.1', PORT: '5577', SERVER_PASS: '1', PUBLIC_ORIGIN: 'https://terminal.example' }

async function fixture (t, options, overrides) {
  const app = express()
  const server = createServer(app).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const auth = createBrowserAuth({ ...env, PORT: port, ...overrides }, '/app', options)
  const { getWss } = expressWs(app, server, { wsOptions: { verifyClient: auth.verifyClient } })
  getWss().prependListener('connection', auth.trackSocket)
  app.use(express.json())
  app.post('/app/login', auth.login)
  if (auth.challenge) app.post('/app/login/challenge', auth.challenge)
  app.post('/app/login-captcha', auth.captcha)
  app.post('/app/login-captcha/verify', auth.verifyCaptchaPart)
  app.post('/app/logout', auth.logout)
  app.get('/app/private', auth.requireSession, (req, res) => res.json(req.auth))
  app.post('/app/management', auth.requireManagementSession, (req, res) => res.sendStatus(204))
  app.ws('/app/socket', ws => ws.on('message', data => ws.send(data)))
  t.after(() => {
    for (const ws of getWss().clients) ws.terminate()
    server.close()
  })
  const origin = 'http://127.0.0.1:' + port
  const url = origin + '/app'
  function post (path, body, headers = {}) {
    return fetch(url + path, {
      method: 'POST',
      headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body)
    })
  }
  async function login () {
    const res = await post('/login', { password: env.SERVER_PASS })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
    const header = res.headers.get('set-cookie')
    for (const attr of ['Path=/app', 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(header.includes(attr))
    return header.split(';')[0]
  }
  async function socket (cookie, origin = env.PUBLIC_ORIGIN) {
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/socket', { origin, headers: { cookie } })
    await once(ws, 'open')
    return ws
  }
  async function status (cookie) {
    return (await fetch(url + '/private', { headers: { cookie } })).status
  }
  return { post, login, socket, status, origin }
}

test('enabled authentication requires a password and validates the configured origin', () => {
  for (const password of [undefined, '', ' ']) {
    assert.throws(() => createBrowserAuth({ ...env, SERVER_PASS: password }), /SERVER_PASS/)
  }
  assert.throws(() => createBrowserAuth({ ...env, PUBLIC_ORIGIN: 'http://terminal.example' }))
})

test('legacy configurations keep their password and ignore retired JWT settings', async t => {
  for (const flag of ['1', 'true', 'false', '0']) {
    const legacy = {
      ENABLE_AUTH: flag,
      SERVER_PASS: 'some-login-pass-word',
      SERVER_SECRET: 'retired fixture key',
      TOKEN_EXPIRED_TIME: '120y',
      PUBLIC_ORIGIN: ''
    }
    const f = await fixture(t, undefined, legacy)
    const headers = { origin: f.origin }
    assert.equal((await f.post('/login', {}, headers)).status, 401)
    const res = await f.post('/login', { password: legacy.SERVER_PASS }, headers)
    assert.equal(res.status, 200)
    assert.equal(await f.status(res.headers.get('set-cookie').split(';')[0]), 200)
  }
})

test('remote login without a pinned origin checks host and port and sets Secure for HTTPS', async t => {
  const f = await fixture(t, undefined, { HOST: '0.0.0.0', PUBLIC_ORIGIN: '' })
  const body = { password: env.SERVER_PASS }
  for (const origin of [f.origin, f.origin.replace('http:', 'https:')]) {
    const res = await f.post('/login', body, { origin })
    assert.equal(res.status, 200)
    const header = res.headers.get('set-cookie')
    assert.equal(header.includes('Secure'), origin.startsWith('https:'))
    const cookie = header.split(';')[0]
    const ws = await f.socket(cookie, origin)
    ws.close()
    const otherScheme = origin === f.origin ? origin.replace('http:', 'https:') : f.origin
    await assert.rejects(f.socket(cookie, otherScheme), /403/)
    await assert.rejects(f.socket(cookie, 'https://other.example'), /403/)
    assert.equal((await f.post('/logout', {}, { cookie, origin })).status, 204)
  }
  for (const origin of ['null', 'https://other.example', f.origin + '0']) {
    assert.equal((await f.post('/login', body, { origin })).status, 403)
  }
})

test('unset or empty ENABLE_AUTH opens HTTP and WebSockets without login', async t => {
  for (const flag of [undefined, '']) {
    const f = await fixture(t, undefined, { ENABLE_AUTH: flag, HOST: '0.0.0.0', SERVER_PASS: '', PUBLIC_ORIGIN: '' })
    assert.equal(await f.status(''), 200)
    const ws = await f.socket('', f.origin)
    const echo = once(ws, 'message')
    ws.send('open')
    assert.equal((await echo)[0].toString(), 'open')
    ws.close()
    await assert.rejects(f.socket('', 'https://other.example'), /403/)
  }
})

test('logout revokes only its session across HTTP, upgrades and open sockets', async t => {
  const f = await fixture(t)
  const cookie = await f.login()
  const other = await f.login()
  assert.equal(await f.status(cookie), 200)
  await assert.rejects(f.socket(cookie, 'https://other.example'), /403/)
  const ws = await f.socket(cookie)
  const closed = once(ws, 'close')
  assert.equal((await f.post('/logout', {}, { cookie, origin: 'null' })).status, 403)
  assert.equal((await f.post('/logout', {}, { cookie })).status, 204)
  await closed
  assert.equal(await f.status(cookie), 401)
  await assert.rejects(f.socket(cookie), /401/)
  assert.equal(await f.status(other), 200)
})

for (const timeout of ['idleMs', 'lifetimeMs']) {
  test(timeout + ' expires existing sockets and rejects subsequent requests', { timeout: 5000 }, async t => {
    const f = await fixture(t, { [timeout]: 250 })
    const cookie = await f.login()
    const ws = await f.socket(cookie)
    const closed = once(ws, 'close')
    if (timeout === 'lifetimeMs') {
      const interval = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('active') }, 25)
      t.after(() => clearInterval(interval))
    }
    await closed
    assert.equal(await f.status(cookie), 401)
    await assert.rejects(f.socket(cookie), /401/)
  })
}

test('failed password attempts are throttled and omitted passwords are rejected', async t => {
  const f = await fixture(t)
  for (let i = 0; i < 5; i++) assert.equal((await f.post('/login', {})).status, 401)
  const res = await f.post('/login', { password: env.SERVER_PASS })
  assert.equal(res.status, 429)
  assert.ok(Number(res.headers.get('retry-after')) > 0)
})

test('page bootstrap preserves text without emitting literal HTML delimiters', () => {
  const html = pug.renderFile('src/app/views/index.pug', { _global: { label: '<label>' } })
  const line = html.match(/window\.et = (\{[^\n]*?\})/)[1]
  assert.equal(JSON.parse(line).label, '<label>')
  assert.ok(!line.includes('<'))
})

const totpSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const totpEnv = { ENABLE_TOTP: '1', TOTP_SECRET: totpSecret }
const emailEnv = { ENABLE_EMAIL_2FA: '1', SMTP_HOST: 'mail.example', SMTP_FROM: 'login@example.com', AUTH_EMAIL: 'admin@example.com' }
const testTotp = new TOTP({ secret: Secret.fromBase32(totpSecret), digits: 6, period: 30, algorithm: 'SHA1' })
const currentTotp = () => testTotp.generate()

test('TOTP matches RFC 6238 SHA-1 test vector (six digits)', () => {
  assert.equal(testTotp.generate({ timestamp: 59000 }), '287082')
  assert.throws(() => createBrowserAuth({ ...env, ...totpEnv, TOTP_SECRET: 'ABC' }), /TOTP_SECRET/)
  assert.throws(() => createBrowserAuth({ ...env, ...totpEnv, ENABLE_AUTH: '' }), /ENABLE_AUTH/)
  assert.throws(() => createBrowserAuth({ ...env, ENABLE_EMAIL_2FA: 'true' }), /SMTP_HOST/)
  assert.throws(() => createBrowserAuth({ ...env, CAPTCHA_TYPE: 'unknown' }), /CAPTCHA_TYPE/)
})

test('real character PNG and server-held answer are mandatory for login', async t => {
  let answer
  const f = await fixture(t, {
    mfaOptions: {
      characterFactory: async () => {
        const result = await generateCharacterCaptcha()
        answer = result.answer
        return result
      }
    }
  }, { CAPTCHA_TYPE: 'image' })
  assert.equal((await f.post('/login', { password: '1' })).status, 401)
  const response = await f.post('/login-captcha', {})
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const c = await response.json()
  assert.match(c.image, /^data:image\/png;base64,/)
  assert.equal(c.answer, undefined)
  const body = { password: '1', captchaId: c.id, captchaAnswer: answer.toLowerCase() }
  assert.equal((await f.post('/login', body, { origin: 'https://other.example' })).status, 403)
  const success = await f.post('/login', body)
  assert.equal(success.status, 200)
  assert.equal(await f.status(success.headers.get('set-cookie').split(';')[0]), 200)
  assert.equal((await f.post('/login', body)).status, 401)
})

test('retired CAPTCHA types fail closed at startup', () => {
  for (const type of ['slider', 'image,slider', 'image,image']) assert.throws(() => createBrowserAuth({ ...env, CAPTCHA_TYPE: type }), /CAPTCHA_TYPE/)
})

const mockAltcha = { generate: async () => ({ signature: 'fixture' }), verify: async (challenge, proof) => proof?.payload === 'fixture' }

test('both factors are required and pending challenge cannot authenticate HTTP or WebSocket', async t => {
  let emailCode
  const f = await fixture(t, { mfaOptions: { sendEmail: async code => { emailCode = code } } }, { ...totpEnv, ...emailEnv })
  assert.equal((await f.post('/login', { password: 'bad' })).status, 401)
  assert.equal(emailCode, undefined)
  const start = await f.post('/login', { password: '1' })
  assert.equal(start.status, 202)
  assert.equal(start.headers.get('set-cookie'), null)
  const pending = await start.json()
  assert.equal(pending.email, true)
  assert.equal(pending.totp, true)
  const { challengeId } = pending
  assert.equal(await f.status('electerm_session=' + challengeId), 401)
  await assert.rejects(f.socket('electerm_session=' + challengeId), /401/)
  assert.equal((await f.post('/login', { challengeId, emailCode })).status, 401)
  assert.equal((await f.post('/login', { challengeId, totpCode: currentTotp() })).status, 401)
  const credentials = { challengeId, emailCode, totpCode: currentTotp() }
  const done = await f.post('/login', credentials)
  assert.equal(done.status, 200)
  const cookie = done.headers.get('set-cookie').split(';')[0]
  assert.equal(await f.status(cookie), 200)
  const ws = await f.socket(cookie)
  ws.close()
  assert.equal((await f.post('/login', credentials)).status, 401)
})

test('TOTP-only mode rejects reuse across different pending challenges', async t => {
  const f = await fixture(t, undefined, totpEnv)
  const a = await (await f.post('/login', { password: '1' })).json()
  const b = await (await f.post('/login', { password: '1' })).json()
  const code = currentTotp()
  assert.equal((await f.post('/login', { challengeId: a.challengeId, totpCode: code })).status, 200)
  assert.equal((await f.post('/login', { challengeId: b.challengeId, totpCode: code })).status, 401)
})

test('email-only mode fails closed on SMTP errors and throttles resend', async t => {
  const f = await fixture(t, { mfaOptions: { sendEmail: async () => { throw new Error('SMTP offline') } } }, emailEnv)
  const failed = await f.post('/login', { password: '1' })
  assert.equal(failed.status, 503)
  assert.equal((await failed.json()).error, 'email-unavailable')
  assert.equal(failed.headers.get('set-cookie'), null)
  assert.equal((await f.post('/login', { password: '1' })).status, 429)
  assert.equal(await f.status(''), 401)
})

test('email-only mode accepts the issued code exactly once', async t => {
  let emailCode
  const f = await fixture(t, { mfaOptions: { sendEmail: async code => { emailCode = code } } }, emailEnv)
  const start = await f.post('/login', { password: '1' })
  const { challengeId } = await start.json()
  assert.equal(start.status, 202)
  assert.match(emailCode, /^\d{6}$/)
  const wrong = emailCode === '000000' ? '000001' : '000000'
  assert.equal((await f.post('/login', { challengeId, emailCode: wrong })).status, 401)
  assert.equal((await f.post('/login', { challengeId, emailCode })).status, 200)
  assert.equal((await f.post('/login', { challengeId, emailCode })).status, 401)
})

test('CAPTCHA and TOTP must both pass, even across different origins', async t => {
  const f = await fixture(t, { mfaOptions: { altchaProvider: mockAltcha } }, { ...totpEnv, CAPTCHA_TYPE: 'altcha' })
  assert.equal((await f.post('/login', { password: '1', totpCode: currentTotp() })).status, 401)
  const captcha = await (await f.post('/login-captcha', {})).json()
  const start = await f.post('/login', { password: '1', captchaId: captcha.id, captchaAnswer: { payload: 'fixture' } })
  assert.equal(start.status, 202)
  assert.equal(start.headers.get('set-cookie'), null)
  const { challengeId } = await start.json()
  assert.equal((await f.post('/login', { challengeId, totpCode: currentTotp() }, { origin: 'https://other.example' })).status, 403)
  assert.equal((await f.post('/login', { challengeId, totpCode: currentTotp() })).status, 200)
})

test('expired CAPTCHA and second-factor challenges are rejected', async t => {
  const f = await fixture(t, { mfaOptions: { altchaProvider: mockAltcha } }, { ...totpEnv, CAPTCHA_TYPE: 'altcha' })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const expired = await (await f.post('/login-captcha', {})).json()
  now += 120001
  assert.equal((await f.post('/login', { password: '1', captchaId: expired.id, captchaAnswer: { payload: 'fixture' } })).status, 401)
  const fresh = await (await f.post('/login-captcha', {})).json()
  const start = await f.post('/login', { password: '1', captchaId: fresh.id, captchaAnswer: { payload: 'fixture' } })
  assert.equal(start.status, 202)
  const { challengeId } = await start.json()
  now += 300001
  assert.equal((await f.post('/login', { challengeId, totpCode: currentTotp() })).status, 401)
  assert.equal(await f.status('electerm_session=' + challengeId), 401)
})

test('ALTCHA real library proof, origin binding, wrong proof and replay', async t => {
  const f = await fixture(t, undefined, { CAPTCHA_TYPE: 'altcha' })
  assert.equal((await f.post('/login-captcha', {}, { origin: 'https://wrong.example' })).status, 403)
  assert.equal((await f.post('/login', { password: '1' })).status, 401)
  const response = await f.post('/login-captcha', {})
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const c = await response.json()
  assert.equal(c.type, 'altcha')
  assert.equal(c.answer, undefined)
  const solution = await solveChallenge({ challenge: c.challenge, deriveKey })
  assert.ok(solution)
  const proof = { payload: Buffer.from(JSON.stringify({ challenge: c.challenge, solution })).toString('base64') }
  const body = { password: '1', captchaId: c.id, captchaAnswer: proof }
  assert.equal((await f.post('/login', body, { origin: 'https://wrong.example' })).status, 403)
  const ok = await f.post('/login', body)
  assert.equal(ok.status, 200)
  assert.equal(await f.status(ok.headers.get('set-cookie').split(';')[0]), 200)
  assert.equal((await f.post('/login', body)).status, 401)
  const fresh = await (await f.post('/login-captcha', {})).json()
  assert.equal((await f.post('/login', { ...body, captchaId: fresh.id })).status, 401)
})

test('CAPTCHA generation failure is fail-closed', async t => {
  const f = await fixture(t, { mfaOptions: { altchaProvider: { generate: async () => { throw new Error('unavailable') } } } }, { CAPTCHA_TYPE: 'altcha' })
  assert.equal((await f.post('/login-captcha', {})).status, 503)
  assert.equal((await f.post('/login', { password: '1' })).status, 401)
  assert.equal(await f.status(''), 401)
})

for (const type of ['tencent', 'geetest']) {
  test(type + ' login requires verified one-use cloud proof', async t => {
    let calls = 0
    const f = await fixture(t, {
      mfaOptions: {
        cloudProvider: {
          publicConfig: { provider: type, captchaId: 'test-public-id' },
          verify: async proof => { calls++; return proof.valid === true }
        }
      }
    }, { CAPTCHA_TYPE: type })
    const getChallenge = async () => {
      const response = await f.post('/login-captcha', {})
      assert.equal(response.status, 200)
      return response.json()
    }
    const first = await getChallenge()
    const makeProof = ticket => type === 'tencent' ? { ticket, valid: true } : { lot_number: ticket, valid: true }
    const body = { password: '1', captchaId: first.id, captchaAnswer: makeProof('one-use') }
    assert.equal(first.type, type)
    assert.equal((await f.post('/login', body)).status, 200)
    const second = await getChallenge()
    assert.equal((await f.post('/login', { ...body, captchaId: second.id })).status, 401)
    assert.equal(calls, 1)
    const third = await getChallenge()
    const denied = await f.post('/login', {
      ...body,
      captchaId: third.id,
      captchaAnswer: { ...makeProof('denied'), valid: false }
    })
    assert.equal(denied.status, 401)
    assert.equal(denied.headers.get('set-cookie'), null)
  })
}

test('management authorization is origin-bound, reusable within a valid session and requires login', async t => {
  const f = await fixture(t)
  assert.equal((await f.post('/management', {})).status, 401)
  const cookie = await f.login()
  assert.equal((await f.post('/management', {}, { cookie, origin: 'https://evil.example' })).status, 403)
  const results = await Promise.all([f.post('/management', {}, { cookie }), f.post('/management', {}, { cookie })])
  assert.deepEqual(results.map(r => r.status).sort(), [204, 204])
  assert.equal(await f.status(cookie), 200)
  const renewed = await f.post('/login', { password: env.SERVER_PASS }, { cookie })
  assert.equal(renewed.status, 200)
  assert.equal((await f.post('/management', {}, { cookie })).status, 401)
  assert.equal((await f.post('/management', {}, { cookie: renewed.headers.get('set-cookie').split(';')[0] })).status, 204)
})

test('anonymous mode cannot authorize sensitive management', async t => {
  const f = await fixture(t, undefined, { ENABLE_AUTH: '' })
  assert.equal((await f.post('/management', {})).status, 403)
})

test('public browser CAPTCHA reuses active challenge, fails on wrong length, and cannot be bypassed with JavaScript disabled', async t => {
  let renders = 0
  const f = await fixture(t, {
    mfaOptions: {
      characterFactory: async () => {
        renders++
        return { answer: 'ABCD2', publicData: { type: 'image', image: 'fixture' } }
      }
    }
  }, { CAPTCHA_TYPE: 'image' })
  const response = await f.post('/login-captcha', {})
  const cookie = response.headers.get('set-cookie').split(';')[0]
  assert.match(cookie, /^electerm_captcha_browser=[a-f0-9]{64}$/)
  assert.ok(response.headers.get('set-cookie').includes('HttpOnly'))
  const c = await response.json()
  const headers = { cookie }
  for (let i = 0; i < 12; i++) {
    const reused = await (await f.post('/login-captcha', {}, headers)).json()
    assert.equal(reused.id, c.id)
    assert.equal(reused.image, c.image)
  }
  assert.equal(renders, 1)
  assert.equal((await f.post('/login', { password: '1', captchaId: c.id, captchaReceipt: c.id, captchaVerified: true }, headers)).status, 401)
  assert.equal((await f.post('/login', { password: '1' }, headers)).status, 401)
  assert.equal((await f.post('/login-captcha/verify', { captchaId: c.id, part: 'image', proof: 'ABCD' }, headers)).status, 401)
  const next = await (await f.post('/login-captcha', {}, headers)).json()
  assert.notEqual(next.id, c.id)
  assert.equal((await f.post('/login-captcha/verify', { captchaId: next.id, part: 'image', proof: 'ABCD22' }, headers)).status, 401)
  const third = await (await f.post('/login-captcha', {}, headers)).json()
  const verified = await (await f.post('/login-captcha/verify', { captchaId: third.id, part: 'image', proof: 'ABCD2' }, headers)).json()
  assert.match(verified.receipt, /^[a-f0-9]{64}$/)
  const resumed = await (await f.post('/login-captcha', {}, headers)).json()
  assert.notEqual(resumed.id, third.id)
  assert.deepEqual(resumed.verifiedParts, [])
  assert.equal(resumed.receipt, undefined)
  assert.equal((await f.post('/login', { password: '1', captchaId: third.id, captchaReceipt: verified.receipt }, headers)).status, 401)
  const fresh = await (await f.post('/login-captcha/verify', { captchaId: resumed.id, part: 'image', proof: 'ABCD2' }, headers)).json()
  assert.equal((await f.post('/login', { password: '1', captchaId: resumed.id, captchaReceipt: fresh.receipt }, headers)).status, 200)
  assert.equal((await f.post('/login', { password: '1', captchaId: resumed.id, captchaReceipt: fresh.receipt }, headers)).status, 401)
  assert.equal(renders, 4)
})

test('CAPTCHA generation limits apply even when cookies are discarded', async t => {
  let renders = 0
  const f = await fixture(t, {
    mfaOptions: {
      characterFactory: async () => {
        renders++
        return { answer: 'ABCD2', publicData: { type: 'image', image: 'fixture' } }
      }
    }
  }, { CAPTCHA_TYPE: 'image' })
  for (let i = 0; i < 8; i++) assert.equal((await f.post('/login-captcha', {})).status, 200)
  const limited = await f.post('/login-captcha', {})
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '60')
  assert.equal(renders, 8)
})

test('login distinguishes CAPTCHA from password failure and a rejected password consumes its receipt', async t => {
  const f = await fixture(t, {
    mfaOptions: {
      characterFactory: async () => ({
        answer: 'ABCD2', publicData: { type: 'image', image: 'fixture' }
      })
    }
  }, { CAPTCHA_TYPE: 'image' })
  const initial = await f.post('/login-captcha', {})
  const cookie = initial.headers.get('set-cookie').split(';')[0]
  const headers = { cookie }
  const challenge = await initial.json()
  const rejected = await f.post('/login', { password: 'wrong' }, headers)
  assert.equal(rejected.status, 401)
  assert.deepEqual(await rejected.json(), { error: 'captcha-invalid' })
  const result = await (await f.post('/login-captcha/verify', { captchaId: challenge.id, part: 'image', proof: 'ABCD2' }, headers)).json()
  const badPassword = await f.post('/login', { password: 'wrong', captchaId: challenge.id, captchaReceipt: result.receipt }, headers)
  assert.equal(badPassword.status, 401)
  assert.deepEqual(await badPassword.json(), { error: 'password-invalid' })
  const replay = await f.post('/login', { password: '1', captchaId: challenge.id, captchaReceipt: result.receipt }, headers)
  assert.equal(replay.status, 401)
  assert.deepEqual(await replay.json(), { error: 'captcha-invalid' })
  const replacement = await (await f.post('/login-captcha', {}, headers)).json()
  assert.notEqual(replacement.id, challenge.id)
  assert.deepEqual(replacement.verifiedParts, [])
  assert.equal(replacement.receipt, undefined)
  const mfa = await f.post('/login', { challengeId: 'expired' }, headers)
  assert.equal(mfa.status, 401)
  assert.deepEqual(await mfa.json(), { error: 'mfa-invalid' })
})

test('configured temporary IP ban blocks even a correct new login but leaves existing session active', async t => {
  const f = await fixture(t, undefined, { ENABLE_LOGIN_IP_BAN: '1', LOGIN_IP_FAILURE_LIMIT: '2', LOGIN_IP_BAN_SECONDS: '30' })
  const cookie = await f.login()
  for (let i = 0; i < 2; i++) assert.equal((await f.post('/login', { password: 'wrong' })).status, 401)
  const blocked = await f.post('/login', { password: env.SERVER_PASS })
  assert.equal(blocked.status, 429)
  assert.equal((await blocked.json()).error, 'ip-login-banned')
  assert.ok(Number(blocked.headers.get('retry-after')) >= 29)
  assert.equal(await f.status(cookie), 200)
})

test('global pause combines failures from verified distinct proxy sources', async t => {
  const f = await fixture(t, undefined, {
    PLUS_LOGIN_IP_SOURCE: 'trusted-proxy',
    PLUS_TRUSTED_PROXY_IPS: '127.0.0.1',
    ENABLE_LOGIN_GLOBAL_PAUSE: '1',
    LOGIN_GLOBAL_FAILURE_LIMIT: '5',
    LOGIN_GLOBAL_PAUSE_SECONDS: '30'
  })
  const cookie = await f.login()
  for (let i = 1; i <= 5; i++) {
    assert.equal((await f.post('/login', { password: 'wrong' }, { 'x-forwarded-for': '192.0.2.' + i })).status, 401)
  }
  const blocked = await f.post('/login', { password: env.SERVER_PASS }, { 'x-forwarded-for': '192.0.2.99' })
  assert.equal(blocked.status, 429)
  assert.equal((await blocked.json()).error, 'global-login-paused')
  assert.equal(await f.status(cookie), 200)
})

test('login extension configuration requires one verifier and enabled password authentication', () => {
  assert.equal(getLoginExtension([{ appExtend () {} }]), undefined)
  assert.throws(() => getLoginExtension([{ login: {} }, { login: {} }]), /only one/)
  assert.throws(() => getLoginExtension([{ login: null }]), /Missing/)
  assert.throws(() => createBrowserAuth(env, '', { loginExtension: {} }), /Invalid/)
  assert.throws(() => createBrowserAuth({ ...env, ENABLE_AUTH: '' }, '', {
    loginExtension: { verify: () => true }
  }), /ENABLE_AUTH/)
})

test('only an explicit extension approval after the password can issue a session', async t => {
  let checks = 0
  const loginExtension = {
    challenge: (req, res) => res.json({ prompt: 'test' }),
    beforePassword: req => req.body.ready === true,
    async verify (req, res) {
      checks++
      if (req.body.step === 'begin') return res.status(202).json({ next: 'confirm' })
      return req.body.approved
    }
  }
  const f = await fixture(t, { loginExtension })
  assert.equal((await f.post('/login/challenge', {}, { origin: 'https://other.example' })).status, 403)
  const challenge = await f.post('/login/challenge', {})
  assert.equal(challenge.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await challenge.json(), { prompt: 'test' })
  const submit = data => f.post('/login', { password: env.SERVER_PASS, ready: true, ...data })
  for (const data of [{ password: 'bad' }, { ready: false }]) {
    assert.equal((await submit({ approved: true, ...data })).status, 401)
  }
  assert.equal(checks, 0)
  const pending = await submit({ step: 'begin' })
  assert.equal(pending.status, 202)
  assert.equal(pending.headers.get('set-cookie'), null)
  assert.equal(await f.status(''), 401)
  await assert.rejects(f.socket(''), /401/)
  assert.equal((await submit({})).status, 401)
  assert.equal((await submit({ approved: 'true' })).status, 401)
  const complete = await submit({ approved: true })
  assert.equal(complete.status, 200)
  assert.equal(await f.status(complete.headers.get('set-cookie').split(';')[0]), 200)
})

test('async verification reserves the address and starts the cooldown when it finishes', async t => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.after(() => release.resolve(false))
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const f = await fixture(t, {
    loginExtension: {
      async verify () {
        entered.resolve()
        return release.promise
      }
    }
  })
  for (let i = 0; i < 4; i++) assert.equal((await f.post('/login', {})).status, 401)
  const fifth = f.post('/login', { password: env.SERVER_PASS })
  await entered.promise
  assert.equal((await f.post('/login', {})).status, 429)
  now += 2000
  release.resolve(false)
  assert.equal((await fifth).status, 401)
  const cooldown = await f.post('/login', {})
  assert.equal(cooldown.status, 429)
  assert.equal(cooldown.headers.get('retry-after'), '1')
  now += 1000
  assert.equal((await f.post('/login', {})).status, 401)
})

test('a timeout releases the peer and a late hook cannot finish login', async t => {
  const late = Promise.withResolvers()
  let firstSignal
  let checks = 0
  const f = await fixture(t, {
    verificationTimeoutMs: 60,
    loginExtension: {
      beforePassword (req, signal) {
        if (!firstSignal) {
          firstSignal = signal
          return late.promise
        }
        return true
      },
      verify () {
        checks++
        return true
      }
    }
  })
  const credentials = { password: env.SERVER_PASS }
  const timeout = await f.post('/login', credentials)
  assert.equal(timeout.status, 503)
  assert.equal((await timeout.json()).error, 'extension-unavailable')
  assert.equal(timeout.headers.get('set-cookie'), null)
  assert.equal(firstSignal.aborted, true)
  late.resolve(true)
  assert.equal((await f.post('/login', credentials)).status, 200)
  assert.equal(checks, 1)
})

test('a disconnected login cancels verification and releases its peer address', async t => {
  const entered = Promise.withResolvers()
  const stopped = Promise.withResolvers()
  const late = Promise.withResolvers()
  const f = await fixture(t, {
    loginExtension: {
      verify (req, res, signal) {
        if (req.body.wait) {
          signal.addEventListener('abort', stopped.resolve, { once: true })
          entered.resolve()
          return late.promise
        }
        return true
      }
    }
  })
  const controller = new AbortController()
  const request = fetch(f.origin + '/app/login', {
    method: 'POST',
    signal: controller.signal,
    headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ password: env.SERVER_PASS, wait: true })
  })
  await entered.promise
  controller.abort()
  await assert.rejects(request, { name: 'AbortError' })
  await stopped.promise
  assert.equal((await f.post('/login', { password: env.SERVER_PASS })).status, 200)
  late.resolve(true)
})

test('extension 401 responses and explicit false verdicts count towards cooldown', async t => {
  const f = await fixture(t, {
    loginExtension: {
      verify (req, res) {
        if (req.body.custom) {
          res.status(403).json({ reason: 'declined' })
          return false
        }
        return res.status(401).json({ reason: 'declined' })
      }
    }
  })
  for (let i = 0; i < 5; i++) {
    const custom = i % 2 === 1
    const result = await f.post('/login', { password: env.SERVER_PASS, custom })
    assert.equal(result.status, custom ? 403 : 401)
    assert.deepEqual(await result.json(), { reason: 'declined' })
    assert.equal(result.headers.get('set-cookie'), null)
  }
  assert.equal((await f.post('/login', { password: env.SERVER_PASS })).status, 429)
})

test('external login extensions cannot silently replace a configured Plus verification policy', () => {
  const loginExtension = { verify: () => true }
  assert.throws(() => createBrowserAuth({ ...env, CAPTCHA_TYPE: 'image' }, '', { loginExtension }), /cannot be combined/)
  const auth = createBrowserAuth(env, '', { loginExtension })
  assert.throws(() => auth.prepareMfa({ ...env, CAPTCHA_TYPE: 'image' }), /cannot be combined/)
})

test('email cooldown explicitly invalidates consumed receipts and MFA advertises expiry', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const f = await fixture(t, { mfaOptions: { characterFactory: async () => ({ answer: 'ABCD2', publicData: { type: 'image' } }), sendEmail: async () => {} } }, { ...emailEnv, CAPTCHA_TYPE: 'image' })
  async function verified () {
    const c = await (await f.post('/login-captcha', {})).json()
    const r = await f.post('/login-captcha/verify', { captchaId: c.id, part: 'image', partId: c.id, proof: 'ABCD2' })
    assert.equal(r.status, 200)
    return { password: env.SERVER_PASS, captchaId: c.id, captchaReceipt: (await r.json()).receipt }
  }
  const first = await f.post('/login', await verified())
  assert.equal(first.status, 202)
  const pending = await first.json()
  assert.ok(pending.expiresInMs > 0 && pending.expiresInMs <= 300000)
  const second = await verified()
  const blocked = await f.post('/login', second)
  assert.equal(blocked.status, 429)
  assert.deepEqual(await blocked.json(), { error: 'mfa-rate-limited', captchaConsumed: true })
  now += 61000
  assert.equal((await f.post('/login', second)).status, 401)
  assert.equal((await f.post('/login', await verified())).status, 202)
  now += 300001
  const expired = await f.post('/login', { challengeId: pending.challengeId, emailCode: '000000' })
  assert.equal(expired.status, 401)
  assert.equal((await expired.json()).error, 'mfa-expired')
  assert.equal(await f.status(''), 401)
})

test('audit storage failure reports its own safe error and issues no session', async t => {
  const f = await fixture(t, { recordAudit: () => { throw new Error('private fixture detail') } })
  const response = await f.post('/login', { password: env.SERVER_PASS })
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'audit-unavailable' })
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(await f.status(''), 401)
})
