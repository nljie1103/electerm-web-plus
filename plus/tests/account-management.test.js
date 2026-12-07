import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountAccountManagement } from '../auth/management.js'
import { openAccountStore } from '../auth/accounts.js'
import { openPolicyStore } from '../auth/policy-store.js'
import { createAccountSessions } from '../auth/sessions.js'

test('administrator can provision accounts but prepared credentials cannot access the original workspace', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-admin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const app = express()
  const auth = createBrowserAuth({ ENABLE_AUTH: '1', SERVER_PASS: 'fixture-admin-password', HOST: '127.0.0.1' }, '')
  app.use(express.json())
  app.post('/login', auth.login)
  app.post('/logout', auth.logout)
  mountAccountManagement(app, auth, dir)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/accounts'
  const req = (route, method = 'GET', body, cookie = '', origin = base) => fetch(base + route, { method, headers: { origin, cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  assert.equal((await req(path)).status, 401)
  assert.equal((await req(path, 'POST', { name: 'guest', password: 'fixture-user-password' })).status, 401)
  const login = await req('/login', 'POST', { password: 'fixture-admin-password' })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const create = { name: 'guest', password: 'fixture-user-password' }
  assert.equal((await req(path, 'POST', create, cookie, 'https://wrong.test')).status, 403)
  assert.equal((await req(path, 'POST', { ...create, role: 'admin' }, cookie)).status, 400)
  const made = await req(path, 'POST', create, cookie)
  assert.equal(made.status, 201)
  const account = await made.json()
  assert.deepEqual(Object.keys(account).sort(), ['active', 'id', 'name', 'version'])
  assert.equal((await req(path, 'POST', create, cookie)).status, 409)
  const list = await (await req(path, 'GET', undefined, cookie)).json()
  assert.deepEqual(list, { mode: 'preparation', loginEnabled: false, accounts: [account], next: null })
  assert.equal((await req('/login', 'POST', { username: 'guest', password: create.password })).status, 401)
  const changed = await (await req(path + '/' + account.id, 'PUT', { version: 1, active: false }, cookie)).json()
  assert.equal(changed.active, false)
  assert.equal(changed.version, 2)
  assert.equal((await req(path + '/' + account.id, 'PUT', { version: 1, active: true }, cookie)).status, 409)
  const reset = await (await req(path + '/' + account.id, 'PUT', { version: 2, password: 'fixture-new-password' }, cookie)).json()
  assert.equal(reset.version, 3)
  await req('/logout', 'POST', {}, cookie)
  assert.equal((await req(path, 'GET', undefined, cookie)).status, 401)
  const store = await openAccountStore(join(dir, 'multi-user'))
  try {
    assert.equal(await store.authenticate('guest', 'fixture-new-password'), null)
    assert.equal(store.setActive(account.id, 3, true).version, 4)
    assert.equal((await store.authenticate('guest', 'fixture-new-password')).id, account.id)
    assert.equal(await store.authenticate('guest', create.password), null)
  } finally { store.close() }
})

test('anonymous deployment cannot use preparation API', async t => {
  const app = express()
  app.use(express.json())
  mountAccountManagement(app, createBrowserAuth({ HOST: '127.0.0.1' }, ''), '/unused')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  assert.equal((await fetch('http://127.0.0.1:' + server.address().port + '/api/plus/accounts')).status, 403)
})

test('account sessions enforce origin, exact handle ownership, per-resource grants and revocation', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-sessions-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const accounts = await openAccountStore(dir)
  const policy = openPolicyStore(dir, { accounts })
  t.after(() => { policy.close(); accounts.close() })
  const a = await accounts.create('alice', 'fixture-password-alice')
  const b = await accounts.create('bobby', 'fixture-password-bobby')
  await policy.replace(0, {
    memberships: [],
    grants: [
      { kind: 'user', id: a.id, resourceId: 'server-a', action: 'resource:connect' },
      { kind: 'user', id: a.id, resourceId: 'server-a', action: 'terminal:input' },
      { kind: 'user', id: b.id, resourceId: 'server-b', action: 'resource:connect' }
    ]
  })
  const origin = 'https://example.test'
  let now = 1000
  const sessions = createAccountSessions({ accounts, policy, clock: () => now, idleMs: 500 })
  const sa = sessions.issue(a, origin)
  const sb = sessions.issue(b, origin)
  let closed = 0
  assert.equal(sessions.principal(sa, 'https://other.test'), null)
  assert.equal(await sessions.attach(sb, origin, 'server-a', 'handle-a', () => {}), false)
  assert.equal(await sessions.attach(sa, origin, 'server-a', 'handle-a', () => { closed++ }), true)
  assert.equal(sessions.owns(sb, origin, 'handle-a'), false)
  assert.equal(await sessions.authorizeHandle(sb, origin, 'handle-a', 'terminal:input'), false)
  assert.equal(await sessions.authorizeHandle(sa, origin, 'handle-a', 'terminal:input'), true)
  assert.equal(await sessions.authorizeHandle(sa, origin, 'handle-a', 'sftp:upload'), false)
  assert.equal(await sessions.authorizeHandle(sa, origin, 'handle-a', 'local:shell'), false)
  await policy.replace(1, { memberships: [], grants: [] })
  assert.equal(await sessions.authorizeHandle(sa, origin, 'handle-a', 'terminal:input'), false)
  assert.equal(closed, 1)
  assert.equal(sessions.principal(sa, origin).id, a.id)
  accounts.setActive(b.id, b.version, false)
  assert.equal(sessions.principal(sb, origin), null)
  assert.throws(() => sessions.issue(b, origin))
  const fresh = sessions.issue(a, origin)
  now += 501
  assert.equal(sessions.principal(fresh, origin), null)
})
