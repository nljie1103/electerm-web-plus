import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountAccountManagement } from '../auth/management.js'
import { openAccountStore } from '../auth/accounts.js'
import { openPolicyStore } from '../auth/policy-store.js'
import { openVault } from '../vault/store.js'
import { validateResourceActions, resourceRoles } from '../auth/resource-roles.js'

test('resource templates enforce dependency rules and never grant administrative or credential access', () => {
  for (const actions of Object.values(resourceRoles)) assert.deepEqual(validateResourceActions(actions), actions)
  for (const actions of [['credential:read'], ['local:shell'], ['resource:view', 'sftp:upload'], ['resource:view', 'resource:connect', 'sftp:download'], ['resource:view', 'resource:view'], ['resource:view', 'user:manage']]) {
    assert.throws(() => validateResourceActions(actions), TypeError)
  }
})
test('admin provisions encrypted shared SSH resources, assigns exact user grants, revokes and retires safely', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-resource-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'multi-user')
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth({ ENABLE_AUTH: '1', SERVER_PASS: 'fixture-admin-password', HOST: '127.0.0.1' }, '')
  app.post('/login', auth.login)
  mountAccountManagement(app, auth, root)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/resources'
  let cookie = ''
  const req = (route, method = 'GET', body, origin = base) => fetch(base + route, { method, headers: { origin, cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const config = { label: 'Shared staging', host: 'server.example.test', port: 22, username: 'remote-user', hostKeySha256: 'SHA256:' + Buffer.alloc(32, 1).toString('base64').replace(/=$/, ''), password: 'fixture-vault-password-not-returned' }
  assert.equal((await req(path)).status, 401)
  assert.equal((await req(path, 'POST', config)).status, 401)
  cookie = (await req('/login', 'POST', { password: 'fixture-admin-password' })).headers.get('set-cookie').split(';')[0]
  const createUser = async name => (await (await req('/api/plus/accounts', 'POST', { name, password: 'fixture-account-password' })).json())
  const alice = await createUser('alice')
  const bob = await createUser('bobby')
  assert.equal((await req(path, 'POST', config, 'https://other.test')).status, 403)
  for (const invalid of [{ ...config, host: 'https://server.test/path' }, { ...config, hostKeySha256: '' }, { ...config, privateKey: 'both' }, { ...config, username: 'bad\nname' }]) {
    assert.equal((await req(path, 'POST', invalid)).status, 400)
  }
  const made = await req(path, 'POST', config)
  assert.equal(made.status, 201)
  const resource = await made.json()
  const id = resource.resourceId
  assert.equal(resource.revision, 1)
  const second = await (await req(path, 'POST', { ...config, label: 'Other server' })).json()
  const list = await (await req(path)).json()
  assert.equal(list.resources.length, 2)
  assert.equal(JSON.stringify(list).includes(config.password), false)
  assert.equal(readFileSync(join(dir, 'vault.sqlite')).includes(config.password), false)
  assert.equal(list.resources.find(r => r.resourceId === id).hostKeySha256, config.hostKeySha256)
  const accounts = await openAccountStore(dir)
  const policy = openPolicyStore(dir, { accounts })
  const vault = openVault(dir, { accounts, policy })
  t.after(() => { vault.close(); policy.close(); accounts.close() })
  assert.equal(await vault.resolveConnection(alice, id), null)
  const access = path + '/' + id + '/access'
  const grant = (revision, userId, role, actions = [], resourceRevision = 1) => req(access, 'PUT', { revision, resourceRevision, userId, role, actions })
  assert.equal((await grant(0, alice.id, 'admin')).status, 400)
  assert.equal((await grant(0, alice.id, 'custom', ['resource:view', 'credential:read'])).status, 400)
  assert.equal((await grant(0, alice.id, 'connect', [], 99)).status, 409)
  assert.equal((await grant(0, alice.id, 'connect')).status, 200)
  assert.equal((await grant(0, bob.id, 'operator')).status, 409)
  assert.equal((await grant(1, bob.id, 'viewer')).status, 200)
  assert.equal(await policy.canAccess(alice, 'terminal:input', id), true)
  assert.equal(await policy.canAccess(alice, 'sftp:upload', id), false)
  assert.equal(await policy.canAccess(alice, 'resource:connect', second.resourceId), false)
  assert.equal(await policy.canAccess(bob, 'resource:view', id), true)
  assert.equal(await vault.resolveConnection(bob, id), null)
  assert.deepEqual(await vault.resolveConnection(alice, id), config)
  const assignments = await (await req(access)).json()
  assert.deepEqual(assignments.assignments.map(a => a.role), ['connect', 'viewer'])
  assert.equal((await req(path + '/' + id, 'PUT', { revision: 1, connection: config })).status, 409)
  assert.equal((await req(path + '/' + id, 'DELETE', { revision: 1 })).status, 409)
  assert.equal((await grant(2, alice.id, 'none')).status, 200)
  assert.equal(await vault.resolveConnection(alice, id), null)
  assert.equal((await grant(3, bob.id, 'none')).status, 200)
  assert.equal((await req(path + '/' + id, 'PUT', { revision: 1, connection: { ...config, label: 'Changed name' } })).status, 200)
  assert.equal((await req(path + '/' + id, 'DELETE', { revision: 1 })).status, 409)
  assert.equal((await req(path + '/' + id, 'DELETE', { revision: 2 })).status, 200)
  assert.equal((await req(access)).status, 404)
  assert.throws(() => vault.save(id, 'plus-admin', 0, config), /Retired/)
  assert.equal((await req(path)).status, 200)
})
