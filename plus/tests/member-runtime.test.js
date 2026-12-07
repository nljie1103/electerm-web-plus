import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TOTP, Secret } from 'otpauth'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountAccountManagement } from '../auth/management.js'
import { mountMemberRuntime } from '../auth/member-runtime.js'
import { bookmarkResourceId } from '../auth/bookmark-management.js'
import { versionBookmarkWrite } from '../auth/bookmark-revision.js'
import { openMemberFactors } from '../auth/member-factors.js'

test('member application uses independent login, real ACLs, scoped cookies, TOTP and mode revocation', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-member-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = express()
  app.use(express.json())
  const env = { ENABLE_AUTH: '1', HOST: '127.0.0.1', CAPTCHA_TYPE: 'image' }
  const adminAuth = createBrowserAuth({ ...env, CAPTCHA_TYPE: 'none', SERVER_PASS: 'fixture-admin-password' }, '')
  app.post('/api/login', adminAuth.login)
  app.get('/api/legacy-admin', adminAuth.requireSession, (req, res) => res.json({ admin: true }))
  const bookmarks = [
    { _id: 'one', host: 'one.example.test', username: 'fixture', type: 'ssh', password: 'fixture-bookmark-password' },
    { _id: 'two', host: 'two.example.test', username: 'fixture', type: 'ssh', privateKey: 'fixture-bookmark-private-key' }
  ]
  const dbAction = async (table, op, query) => {
    const rows = table === 'bookmarks' ? bookmarks : [{ _id: 'group', title: 'Group', bookmarkIds: ['one', 'two'], bookmarkGroupIds: [] }]
    return op === 'findOne' ? rows.find(row => row._id === query._id) : rows
  }
  const accountStore = mountAccountManagement(app, adminAuth, root, dbAction)
  let closed = 0
  let connectionSequence = 0
  // Pure transport double. All auth, storage, role enforcement and HTTP are real.
  const runtimeFactory = ({ sessions }) => {
    const connections = new Map()
    return {
      async open (request) {
        const { sessionId, origin, resourceId, onClose, onData } = request
        if (!await sessions.allowed(sessionId, origin, 'resource:connect', resourceId) || !await sessions.allowed(sessionId, origin, 'terminal:input', resourceId)) throw new Error('Denied')
        const id = 'fixture-' + (++connectionSequence)
        const close = () => { connections.delete(id); closed++; onClose() }
        if (!await sessions.attach(sessionId, origin, resourceId, id, close)) throw new Error('Denied')
        connections.set(id, { close, onData, sessionId, origin })
        onData(Buffer.from('fixture-output'))
        return id
      },
      active: async (sid, origin, id) => sessions.authorizeHandle(sid, origin, id, 'terminal:input', false),
      async input (sid, origin, id, data) {
        if (!await sessions.authorizeHandle(sid, origin, id, 'terminal:input')) return false
        connections.get(id).onData(Buffer.from(data))
        return true
      },
      async resize (sid, origin, id) { return sessions.authorizeHandle(sid, origin, id, 'terminal:input') },
      disconnect: (sid, origin, id) => sessions.detach(sid, origin, id),
      async fileOperation (sid, origin, id, action) {
        if (!await sessions.authorizeHandle(sid, origin, id, action)) throw new Error('Denied')
        return [{ name: 'fixture.txt' }]
      },
      closeAll () { for (const row of connections.values()) row.close() }
    }
  }
  const member = mountMemberRuntime(app, adminAuth, root, accountStore, dbAction, env, '', {
    runtimeFactory,
    terminalLeaseMs: 1500,
    mfaOptions: { characterFactory: async () => ({ answer: 'ABCD2', publicData: { type: 'image' } }) }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { member.invalidate(); server.close() })
  const base = 'http://127.0.0.1:' + server.address().port
  const memberPath = '/api/plus/member'
  const adminPath = '/api/plus/member-mode'
  let adminCookie = ''
  const request = (path, method, body, cookie = '', origin = base) => fetch(base + path, { method, headers: { origin, cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const admin = (path, method = 'GET', body) => request(path, method, body, adminCookie)
  assert.equal((await request(adminPath, 'PUT', { enabled: true })).status, 401)
  assert.equal((await request(memberPath + '/captcha', 'POST', {})).status, 404)
  adminCookie = (await request('/api/login', 'POST', { password: 'fixture-admin-password' })).headers.get('set-cookie').split(';')[0]
  const create = async name => (await (await admin('/api/plus/accounts', 'POST', { name, password: 'fixture-account-password' })).json())
  const alice = await create('alice')
  const bob = await create('bobby')
  assert.equal((await admin(adminPath, 'PUT', { enabled: true })).status, 200)
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'member-mode.json'))), { enabled: true })
  const inventory = await (await admin('/api/plus/bookmarks?userId=' + alice.id)).json()
  const first = inventory.bookmarks.find(row => row.id === 'one')
  const second = inventory.bookmarks.find(row => row.id === 'two')
  const grant = (revision, userId, resourceId, role) => admin('/api/plus/bookmarks/access', 'PUT', { revision, userId, resources: [resourceId], role, actions: [] })
  assert.equal((await grant(0, alice.id, first.resourceId, 'connect')).status, 200)
  assert.equal((await grant(1, bob.id, second.resourceId, 'viewer')).status, 200)
  async function login (username, password = 'fixture-account-password') {
    const challenge = await request(memberPath + '/captcha', 'POST', {})
    assert.equal(challenge.status, 200)
    const cc = challenge.headers.get('set-cookie').split(';')[0]
    const captcha = await challenge.json()
    const verified = await request(memberPath + '/captcha/verify', 'POST', { captchaId: captcha.id, part: 'image', proof: 'ABCD2' }, cc)
    assert.equal(verified.status, 200)
    const proof = await verified.json()
    const response = await request(memberPath + '/login', 'POST', { username, password, captchaId: captcha.id, captchaReceipt: proof.receipt }, cc)
    return { response, cc }
  }
  const withoutCaptcha = await request(memberPath + '/login', 'POST', { username: 'alice', password: 'fixture-account-password' })
  assert.equal(withoutCaptcha.status, 401)
  assert.equal((await withoutCaptcha.json()).error, 'member-captcha-invalid')
  const wrongPassword = await login('alice', 'fixture-wrong-password')
  assert.equal(wrongPassword.response.status, 401)
  assert.equal((await wrongPassword.response.json()).error, 'member-credentials-invalid')
  assert.equal((await request(memberPath + '/captcha', 'POST', {}, adminCookie)).status, 409)
  const logged = await login('alice')
  assert.equal(logged.response.status, 200)
  const aliceCookie = logged.response.headers.get('set-cookie')
  assert.match(aliceCookie, /^electerm_member=/)
  assert.match(aliceCookie, /HttpOnly/)
  assert.match(aliceCookie, /SameSite=Strict/)
  assert.match(aliceCookie, /Path=\/api\/plus\/member/)
  const aCookie = aliceCookie.split(';')[0]
  const a = (path, body = {}) => request(memberPath + path, 'POST', body, aCookie)
  const data = await (await a('/status')).json()
  assert.equal(data.username, 'alice')
  assert.deepEqual(data.bookmarks.map(row => row.id), ['one'])
  assert.equal(data.bookmarks[0].connect, true)
  assert.equal(JSON.stringify(data).includes('fixture-bookmark-password'), false)
  assert.equal(JSON.stringify(data).includes('fixture-bookmark-private-key'), false)
  assert.equal((await request('/api/legacy-admin', 'GET', undefined, aCookie)).status, 401)
  assert.equal((await request('/api/plus/accounts', 'GET', undefined, aCookie)).status, 401)
  assert.equal((await request(memberPath + '/status', 'POST', {}, aCookie, 'https://other.test')).status, 403)
  assert.equal((await a('/terminal/open', { bookmarkId: 'two', resourceId: second.resourceId, cols: 80, rows: 24 })).status, 403)
  const opened = await a('/terminal/open', { bookmarkId: 'one', resourceId: first.resourceId, cols: 80, rows: 24 })
  assert.equal(opened.status, 200)
  const handle = (await opened.json()).id
  const poll = await (await a('/terminal/poll', { id: handle })).json()
  assert.equal(Buffer.from(poll.output, 'base64').toString(), 'fixture-output')
  assert.equal((await a('/terminal/input', { id: handle, data: 'fixture-input' })).status, 200)
  assert.equal((await a('/sftp/list', { id: handle, path: '.' })).status, 403)
  // The account-level limit also applies across separate authenticated sessions.
  const otherAlice = await login('alice')
  const otherCookie = otherAlice.response.headers.get('set-cookie').split(';')[0]
  const otherSession = (path, body) => request(memberPath + path, 'POST', body, otherCookie)
  const openBody = { bookmarkId: 'one', resourceId: first.resourceId, cols: 80, rows: 24 }
  const extra = []
  for (let i = 0; i < 3; i++) {
    const response = await otherSession('/terminal/open', openBody)
    assert.equal(response.status, 200)
    extra.push((await response.json()).id)
  }
  assert.equal((await otherSession('/terminal/open', openBody)).status, 429)
  for (const id of extra) assert.equal((await otherSession('/terminal/close', { id })).status, 204)
  // Unpolled sessions are reclaimed even if the browser never sends close.
  await new Promise(resolve => setTimeout(resolve, 1600))
  assert.equal((await a('/terminal/poll', { id: handle })).status, 404)
  const afterLease = await a('/terminal/open', openBody)
  assert.equal(afterLease.status, 200)
  const replacementHandle = (await afterLease.json()).id

  const bobLogin = await login('bobby')
  const bCookie = bobLogin.response.headers.get('set-cookie').split(';')[0]
  const b = (path, body = {}) => request(memberPath + path, 'POST', body, bCookie)
  assert.deepEqual((await (await b('/status')).json()).bookmarks.map(row => row.id), ['two'])
  assert.equal((await b('/terminal/input', { id: replacementHandle, data: 'fixture-other' })).status, 403)
  assert.equal((await b('/terminal/poll', { id: replacementHandle })).status, 404)
  assert.equal((await grant(2, alice.id, first.resourceId, 'none')).status, 200)
  assert.equal((await a('/terminal/poll', { id: replacementHandle })).status, 404)
  assert.equal((await a('/status')).status, 200)
  assert.ok(closed > 0)
  // Enroll an independent user TOTP. The administrator's factor is never used.
  const enrollment = await (await admin('/api/plus/member-factors/' + alice.id, 'POST', { action: 'start' })).json()
  const authenticator = new TOTP({ secret: Secret.fromBase32(enrollment.secret), algorithm: 'SHA1', digits: 6, period: 30 })
  assert.equal((await admin('/api/plus/member-factors/' + alice.id, 'PUT', { id: enrollment.id, code: authenticator.generate() })).status, 200)
  const secondLogin = await login('alice')
  const pending = await secondLogin.response.json()
  assert.equal(pending.totp, true)
  assert.equal((await request(memberPath + '/login', 'POST', { challengeId: pending.challengeId, code: authenticator.generate() }, secondLogin.cc)).status, 401)
  const nextCode = authenticator.generate({ timestamp: Date.now() + 30000 })
  const completed = await request(memberPath + '/login', 'POST', { challengeId: pending.challengeId, code: nextCode }, secondLogin.cc)
  assert.equal(completed.status, 200)
  const finalCookie = completed.headers.get('set-cookie').split(';')[0]
  assert.equal((await admin(adminPath, 'PUT', { enabled: false })).status, 200)
  assert.equal((await request(memberPath + '/status', 'POST', {}, finalCookie)).status, 404)
  assert.equal((await admin(adminPath, 'PUT', { enabled: true })).status, 200)
  assert.equal((await request(memberPath + '/status', 'POST', {}, finalCookie)).status, 401)
  assert.equal((await admin('/api/legacy-admin')).status, 200)
})

test('native bookmark writes cannot resurrect an earlier resource identity', () => {
  const original = { _id: 'fixture', host: 'fixture.example', password: 'fixture-secret' }
  const key = Buffer.alloc(32, 1)
  const first = versionBookmarkWrite('bookmarks', 'insert', [original], true)[0]
  const second = versionBookmarkWrite('bookmarks', 'insert', [first], true)[0]
  const third = versionBookmarkWrite('bookmarks', 'update', [{ _id: 'fixture' }, { $set: second }], true)[1].$set
  assert.notEqual(bookmarkResourceId(first, key), bookmarkResourceId(second, key))
  assert.notEqual(bookmarkResourceId(second, key), bookmarkResourceId(third, key))
  assert.equal(original._plusGrantVersion, undefined)
  assert.equal(versionBookmarkWrite('bookmarkGroups', 'insert', [original], true)[0], original)
})

test('member authenticator secret is encrypted and consumed steps cannot replay', t => {
  const directory = mkdtempSync(join(tmpdir(), 'plus-factor-'))
  const factors = openMemberFactors(directory, Buffer.alloc(32, 1))
  t.after(() => { factors.close(); rmSync(directory, { recursive: true, force: true }) })
  const secret = factors.generate()
  const totp = new TOTP({ secret: Secret.fromBase32(secret), algorithm: 'SHA1', digits: 6, period: 30 })
  const now = 1800000000000
  const code = totp.generate({ timestamp: now })
  const step = factors.check(secret, code, now)
  factors.save('fixture', secret, step)
  assert.equal(readFileSync(join(directory, 'member-factors.sqlite')).includes(secret), false)
  assert.equal(factors.verify('fixture', code, now), false)
  assert.equal(factors.verify('fixture', totp.generate({ timestamp: now + 30000 }), now + 30000), true)
  assert.equal(factors.verify('fixture', totp.generate({ timestamp: now + 30000 }), now + 30000), false)
})

test('member combined cloud CAPTCHA receipts distinguish incorrect credentials from missing or reused proof', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-member-combination-'))
  const app = express()
  app.use(express.json())
  const env = { ENABLE_AUTH: '1', HOST: '127.0.0.1', CAPTCHA_TYPE: 'hcaptcha,recaptcha' }
  const auth = createBrowserAuth({ ...env, CAPTCHA_TYPE: 'none', SERVER_PASS: 'fixture-admin-password' }, '')
  app.post('/api/login', auth.login)
  const db = async () => []
  const accountStore = mountAccountManagement(app, auth, root, db)
  const calls = []
  const member = mountMemberRuntime(app, auth, root, accountStore, db, env, '', {
    mfaOptions: {
      cloudProviders: Object.fromEntries(['hcaptcha', 'recaptcha'].map(provider => [provider, {
        publicConfig: { sitekey: 'fixture' },
        verify: async () => { calls.push(provider); return true }
      }]))
    }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { member.invalidate(); server.close(); rmSync(root, { recursive: true, force: true }) })
  const base = 'http://127.0.0.1:' + server.address().port
  const req = (path, method, body, cookie = '') => fetch(base + path, {
    method, headers: { origin: base, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body)
  })
  const admin = (await req('/api/login', 'POST', { password: 'fixture-admin-password' })).headers.get('set-cookie').split(';')[0]
  assert.equal((await req('/api/plus/accounts', 'POST', { name: 'fixture', password: 'fixture-account-password' }, admin)).status, 201)
  assert.equal((await req('/api/plus/member-mode', 'PUT', { enabled: true }, admin)).status, 200)
  const path = '/api/plus/member'
  let browser = ''
  const post = (suffix, body) => req(path + suffix, 'POST', body, browser)
  async function proof () {
    const response = await post('/captcha', {})
    assert.equal(response.status, 200)
    browser = response.headers.get('set-cookie').split(';')[0]
    const batch = await response.json()
    assert.equal(batch.type, 'multiple')
    let receipt
    for (const [index, part] of batch.challenges.entries()) {
      const result = await post('/captcha/verify', { captchaId: batch.id, part: part.answerKey || part.type, partId: part.id, proof: { token: 'fixture-' + part.type + '-' + calls.length } })
      assert.equal(result.status, 200)
      const data = await result.json()
      if (!index) assert.equal(data.receipt, undefined)
      else receipt = data.receipt
    }
    assert.match(receipt, /^[a-f0-9]{64}$/)
    return { captchaId: batch.id, captchaReceipt: receipt }
  }
  const payload = { username: 'fixture', password: 'fixture-account-password' }
  const first = await proof()
  const wrong = await post('/login', { ...first, ...payload, password: 'fixture-wrong-password' })
  assert.equal(wrong.status, 401)
  assert.equal((await wrong.json()).error, 'member-credentials-invalid')
  const replay = await post('/login', { ...first, ...payload })
  assert.equal(replay.status, 401)
  assert.equal((await replay.json()).error, 'member-captcha-invalid')
  const second = await proof()
  const success = await post('/login', { ...second, ...payload })
  assert.equal(success.status, 200)
  assert.match(success.headers.get('set-cookie'), /^electerm_member=/)
  assert.deepEqual(calls, ['hcaptcha', 'recaptcha', 'hcaptcha', 'recaptcha'])
})

test('member whitelist shares live trusted IP policy, requires password, skips factors and binds sessions', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-member-ip-'))
  const app = express()
  app.use(express.json())
  const env = {
    ENABLE_AUTH: '1', HOST: '127.0.0.1', SERVER_PASS: 'fixture-admin-password',
    CAPTCHA_TYPE: 'image', ENABLE_TOTP: '1', TOTP_SECRET: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    ENABLE_IP_WHITELIST: '1', IP_WHITELIST: '198.51.100.0/24',
    PLUS_LOGIN_IP_SOURCE: 'trusted-proxy', PLUS_TRUSTED_PROXY_IPS: '127.0.0.1'
  }
  const audit = []
  const options = { characterFactory: async () => ({ answer: 'ABCD2', publicData: { type: 'image' } }) }
  const auth = createBrowserAuth(env, '', { mfaOptions: options, recordAudit: event => audit.push(event) })
  app.post('/api/login', auth.login)
  const db = async () => []
  const accounts = mountAccountManagement(app, auth, root, db)
  const member = mountMemberRuntime(app, auth, root, accounts, db, env, '', { mfaOptions: options })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { member.invalidate(); server.close(); rmSync(root, { recursive: true, force: true }) })
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/member'
  const trusted = '198.51.100.10'
  const outside = '203.0.113.10'
  const req = (route, body, ip = trusted, cookie = '', method = 'POST', extra = {}) => fetch(base + route, {
    method, headers: { origin: base, cookie, 'content-type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}), ...extra },
    body: JSON.stringify(body)
  })
  const post = (route, body = {}, ip = trusted, cookie = '', extra = {}) => req(path + route, body, ip, cookie, 'POST', extra)
  const admin = (await req('/api/login', { password: env.SERVER_PASS })).headers.get('set-cookie').split(';')[0]
  const created = await req('/api/plus/accounts', { name: 'fixture', password: 'fixture-account-password' }, trusted, admin)
  assert.equal(created.status, 201)
  assert.equal((await req('/api/plus/member-mode', { enabled: true }, trusted, admin, 'PUT')).status, 200)
  const credentials = { username: 'fixture', password: 'fixture-account-password' }
  assert.deepEqual(await (await post('/captcha')).json(), { type: 'none', ipWhitelisted: true })
  assert.equal((await post('/login', { ...credentials, password: 'wrong-password' })).status, 401)
  assert.equal((await post('/login', credentials, outside)).status, 401)
  assert.equal((await post('/login', credentials, null, '', { 'x-real-ip': trusted })).status, 401)
  assert.equal((await post('/login', credentials, trusted + ', ' + outside)).status, 401)
  const login = await post('/login', credentials)
  assert.equal(login.status, 200)
  assert.deepEqual(await login.json(), { ok: true })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal((await post('/status', {}, trusted, cookie)).status, 200)
  assert.equal((await post('/native/config', {}, '198.51.100.11', cookie)).status, 401)
  assert.equal((await post('/status', {}, trusted, cookie)).status, 401)
  assert.equal(audit.filter(event => event === 'login-whitelist-success').length, 2)
  // Outside the whitelist, CAPTCHA is still required and the configured TOTP
  // enrollment requirement is enforced after a valid password and proof.
  const challenge = await post('/captcha', {}, outside)
  const cc = challenge.headers.get('set-cookie').split(';')[0]
  const batch = await challenge.json()
  assert.notEqual(batch.ipWhitelisted, true)
  const proof = await post('/captcha/verify', { captchaId: batch.id, part: 'image', proof: 'ABCD2' }, outside, cc)
  assert.equal(proof.status, 200)
  const result = await post('/login', { ...credentials, captchaId: batch.id, captchaReceipt: (await proof.json()).receipt }, outside, cc)
  assert.equal(result.status, 409)
  assert.equal((await result.json()).error, 'totp-enrollment-required')
  const login2 = await post('/login', credentials)
  const cookie2 = login2.headers.get('set-cookie').split(';')[0]
  const disabled = { ...env, ENABLE_IP_WHITELIST: '0' }
  auth.prepareMfa(disabled)({ headers: { cookie: admin } })
  member.invalidate()
  assert.equal((await post('/status', {}, trusted, cookie2)).status, 401)
  assert.notEqual((await (await post('/captcha')).json()).ipWhitelisted, true)
  assert.equal((await post('/login', credentials)).status, 401)
})

test('member and administrator failures share the same global pause budget', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-guard-member-'))
  const env = { ENABLE_AUTH: '1', SERVER_PASS: 'fixture-admin-password', HOST: '127.0.0.1', CAPTCHA_TYPE: 'none', ENABLE_LOGIN_GLOBAL_PAUSE: '1', LOGIN_GLOBAL_FAILURE_LIMIT: '5', LOGIN_GLOBAL_PAUSE_SECONDS: '30', PLUS_LOGIN_IP_SOURCE: 'trusted-proxy', PLUS_TRUSTED_PROXY_IPS: '127.0.0.1' }
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '')
  app.post('/api/login', auth.login)
  app.get('/private', auth.requireSession, (req, res) => res.json({ ok: true }))
  const db = async () => []
  const accounts = mountAccountManagement(app, auth, root, db)
  const member = mountMemberRuntime(app, auth, root, accounts, db, env, '')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { member.invalidate(); server.close(); rmSync(root, { recursive: true, force: true }) })
  const base = 'http://127.0.0.1:' + server.address().port
  const request = (path, body, ip, cookie = '', method = 'POST') => fetch(base + path, { method, headers: { origin: base, cookie, 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) })
  const admin = await request('/api/login', { password: env.SERVER_PASS }, '192.0.2.1')
  assert.equal(admin.status, 200)
  const cookie = admin.headers.get('set-cookie').split(';')[0]
  assert.equal((await request('/api/plus/member-mode', { enabled: true }, '192.0.2.1', cookie, 'PUT')).status, 200)
  for (let i = 2; i < 5; i++) assert.equal((await request('/api/login', { password: 'wrong' }, '192.0.2.' + i)).status, 401)
  for (let i = 5; i < 7; i++) assert.equal((await request('/api/plus/member/login', {}, '192.0.2.' + i)).status, 401)
  assert.equal((await request('/api/login', { password: env.SERVER_PASS }, '192.0.2.20')).status, 429)
  assert.equal((await request('/api/plus/member/login', {}, '192.0.2.21')).status, 429)
  assert.equal((await fetch(base + '/private', { headers: { cookie } })).status, 200)
})
