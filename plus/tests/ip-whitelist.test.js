import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { createIpSource, createIpWhitelist, normalizeIp, parseWhitelist } from '../security/ip-whitelist.js'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'

const req = (peer, forwarded) => ({
  socket: { remoteAddress: peer },
  headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
  rawHeaders: forwarded === undefined ? [] : ['X-Forwarded-For', forwarded]
})
const env = { ENABLE_AUTH: '1', ENABLE_IP_WHITELIST: '1', IP_WHITELIST: '192.0.2.10,198.51.100.0/24,2001:db8:1::/48' }

test('IP whitelist handles exact IPv4, mapped IPv4 and IPv6 networks; rejects malformed and universal ranges', () => {
  const rule = createIpWhitelist({ ...env, PLUS_LOGIN_IP_SOURCE: 'direct' })
  for (const ip of ['192.0.2.10', '::ffff:192.0.2.10', '198.51.100.99', '2001:db8:1::12']) assert.ok(rule.matches(req(ip)), ip)
  for (const ip of ['192.0.2.11', '198.51.101.1', '2001:db8:2::12', 'invalid']) assert.equal(rule.matches(req(ip)), null)
  assert.equal(normalizeIp('::ffff:c000:20a'), '192.0.2.10')
  for (const value of ['0.0.0.0/0', '::/0', '192.0.2.10/33', '2001:db8::/129', 'example.com', '192.0.2.1:80', '::ffff:192.0.2.1/120', 'fe80::1%eth0', '192.0.2.1,,192.0.2.2']) assert.throws(() => parseWhitelist(value), TypeError)
  assert.throws(() => createIpWhitelist(env), TypeError)
  assert.throws(() => createIpWhitelist({ ...env, IP_WHITELIST: '', PLUS_LOGIN_IP_SOURCE: 'direct' }), TypeError)
  assert.equal(createIpWhitelist({ ...env, ENABLE_IP_WHITELIST: '0' }).matches(req('192.0.2.10')), null)
  assert.equal(rule.matches(req('192.0.2.10', '192.0.2.10')), null)
})

test('trusted proxy requires exact peer and one overwritten literal header', () => {
  const source = createIpSource({ PLUS_LOGIN_IP_SOURCE: 'trusted-proxy', PLUS_TRUSTED_PROXY_IPS: '10.0.0.2' })
  const rule = createIpWhitelist(env, source)
  assert.equal(rule.matches(req('::ffff:10.0.0.2', '192.0.2.10')), '192.0.2.10')
  for (const request of [
    req('10.0.0.3', '192.0.2.10'),
    req('10.0.0.2'),
    req('10.0.0.2', '192.0.2.10, 192.0.2.11'),
    req('10.0.0.2', '192.0.2.10:1234'),
    req('10.0.0.2', '192.0.2.11'),
    { ...req('10.0.0.2', '192.0.2.10'), rawHeaders: ['X-Forwarded-For', '192.0.2.10', 'x-forwarded-for', '192.0.2.10'] }
  ]) assert.equal(rule.matches(request), null)
  assert.throws(() => createIpSource({ PLUS_LOGIN_IP_SOURCE: 'trusted-proxy', PLUS_TRUSTED_PROXY_IPS: '10.0.0.0/8' }))
})

test('whitelist skips all login factors only for matching IP with correct password; policy change revokes bypass session', async t => {
  const config = {
    ...env,
    PLUS_LOGIN_IP_SOURCE: 'trusted-proxy',
    PLUS_TRUSTED_PROXY_IPS: '127.0.0.1',
    HOST: '127.0.0.1',
    SERVER_PASS: 'fixture',
    CAPTCHA_TYPE: 'image',
    ENABLE_TOTP: '1',
    TOTP_SECRET: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    ENABLE_EMAIL_2FA: '1',
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'sender@example.test',
    AUTH_EMAIL: 'recipient@example.test'
  }
  const events = []
  let mailCalls = 0
  const auth = createBrowserAuth(config, '', {
    recordAudit: event => events.push(event),
    mfaOptions: {
      sendEmail: async () => { mailCalls++ },
      characterFactory: async () => ({ answer: 'ABCD2', publicData: { type: 'image', image: 'fixture' } })
    }
  })
  const app = express()
  app.use(express.json())
  app.post('/captcha', auth.captcha)
  app.post('/login', auth.login)
  app.get('/private', auth.requireSession, (req, res) => res.sendStatus(204))
  app.post('/disable', auth.requireManagementSession, (req, res) => {
    auth.prepareMfa({ ...config, ENABLE_IP_WHITELIST: '0' })(req)
    res.sendStatus(204)
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const post = (path, body, ip, cookie, origin = base) => fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...(ip ? { 'x-forwarded-for': ip } : {}), ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  })
  assert.deepEqual(await (await post('/captcha', {}, '192.0.2.10')).json(), { type: 'none', ipWhitelisted: true })
  assert.equal((await post('/login', { password: 'wrong', ipWhitelisted: true }, '192.0.2.10')).status, 401)
  assert.equal((await post('/login', { password: 'fixture' }, '192.0.2.10', null, 'https://other.example')).status, 403)
  assert.equal((await post('/login', { password: 'fixture', ipWhitelisted: true }, '192.0.2.11')).status, 401)
  assert.equal((await post('/login', { password: 'fixture' })).status, 401)
  assert.equal((await post('/login', { password: 'fixture' }, '192.0.2.10, 192.0.2.11')).status, 401)
  assert.equal((await (await post('/captcha', {}, '192.0.2.11')).json()).type, 'image')
  const login = await post('/login', { password: 'fixture' }, '192.0.2.10')
  assert.equal(login.status, 200)
  assert.equal(mailCalls, 0)
  assert.ok(events.includes('login-whitelist-success'))
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(base + '/private', { headers: { cookie, 'x-forwarded-for': '192.0.2.10' } })).status, 204)
  assert.equal((await post('/disable', {}, '192.0.2.10', cookie)).status, 204)
  assert.equal((await fetch(base + '/private', { headers: { cookie, 'x-forwarded-for': '192.0.2.10' } })).status, 401)
  assert.equal((await (await post('/captcha', {}, '192.0.2.10')).json()).type, 'image')
})
