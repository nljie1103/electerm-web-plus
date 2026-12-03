import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountAccountManagement } from '../auth/management.js'
import { openAccountStore } from '../auth/accounts.js'
import { openPolicyStore } from '../auth/policy-store.js'
import { createBookmarkCatalog } from '../auth/bookmark-management.js'

test('native bookmark grants use existing SQLite documents, redact credentials, and bind exact revisions', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-bookmark-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  process.env.DB_PATH = join(root, 'upstream')
  const { dbAction } = await import('../../src/app/db/sqlite/index.js')
  const dir = join(root, 'multi-user')
  const a = { _id: 'ssh-a', type: 'ssh', title: 'Fixture A', host: 'a.example.test', port: 22, username: 'fixture', password: 'fixture-native-ssh-secret' }
  const b = { _id: 'ssh-b', title: 'Fixture B', host: 'b.example.test', privateKey: 'fixture-key-contents', port: '2222' }
  await dbAction('bookmarks', 'insert', [a, b, { _id: 'local-1', type: 'local', title: 'Local' }, { _id: 'rdp-1', type: 'rdp', host: 'r.example.test' }])
  await dbAction('bookmarkGroups', 'insert', [
    { _id: 'root-group', title: 'Root', bookmarkIds: ['ssh-a', 'local-1'], bookmarkGroupIds: ['child-group'] },
    { _id: 'child-group', title: 'Child', bookmarkIds: ['ssh-b', 'rdp-1'], bookmarkGroupIds: [] }
  ])
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth({ ENABLE_AUTH: '1', SERVER_PASS: 'fixture-admin-password', HOST: '127.0.0.1' }, '')
  app.post('/login', auth.login)
  mountAccountManagement(app, auth, root, dbAction)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/plus/bookmarks'
  let cookie = ''
  const req = (route, method = 'GET', body, origin = base) => fetch(base + route, { method, headers: { origin, cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  assert.equal((await req(path)).status, 401)
  assert.equal((await req(path + '/access', 'PUT', {})).status, 401)
  cookie = (await req('/login', 'POST', { password: 'fixture-admin-password' })).headers.get('set-cookie').split(';')[0]
  const createUser = async name => (await (await req('/api/plus/accounts', 'POST', { name, password: 'fixture-account-password' })).json())
  const alice = await createUser('alice')
  const bob = await createUser('bobby')
  const list = async user => {
    const response = await req(path + '?userId=' + user.id)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  const before = await list(alice)
  assert.equal(before.bookmarks.length, 2)
  assert.equal(before.bookmarks.every(row => row.role === 'none'), true)
  assert.equal(JSON.stringify(before).includes(a.password), false)
  assert.equal(JSON.stringify(before).includes(b.privateKey), false)
  assert.equal(JSON.stringify(before).includes('local-1'), false)
  assert.equal(JSON.stringify(before).includes('rdp-1'), false)
  assert.equal(statSync(join(dir, 'bookmark-grant.key')).mode & 0o777, 0o600)
  const first = before.bookmarks.find(row => row.id === a._id).resourceId
  const second = before.bookmarks.find(row => row.id === b._id).resourceId
  assert.deepEqual(before.groups.find(row => row.id === 'root-group').resourceIds, [first])
  assert.deepEqual(before.groups.find(row => row.id === 'root-group').childIds, ['child-group'])
  assert.deepEqual(before.groups.find(row => row.id === 'child-group').resourceIds, [second])
  const put = (revision, user, resources, role, actions = [], origin = base) => req(path + '/access', 'PUT', { revision, userId: user.id, resources, role, actions }, origin)
  assert.equal((await put(0, alice, [first], 'connect', [], 'https://other.test')).status, 403)
  assert.equal((await put(0, alice, ['ssh-a'], 'connect')).status, 400)
  assert.equal((await put(0, alice, [first], 'custom', ['credential:read'])).status, 400)
  assert.equal((await put(0, alice, [first, second], 'connect')).status, 200)
  assert.equal((await put(0, bob, [second], 'viewer')).status, 409)
  assert.equal((await put(1, bob, [second], 'viewer')).status, 200)
  const accounts = await openAccountStore(dir)
  const policy = openPolicyStore(dir, { accounts })
  t.after(() => { policy.close(); accounts.close() })
  assert.equal(await policy.canAccess(alice, 'terminal:input', first), true)
  assert.equal(await policy.canAccess(alice, 'sftp:upload', first), false)
  assert.equal(await policy.canAccess(bob, 'resource:connect', first), false)
  assert.equal(await policy.canAccess(bob, 'resource:view', second), true)
  assert.deepEqual(await dbAction('bookmarks', 'findOne', { _id: a._id }), a)
  await dbAction('bookmarks', 'update', { _id: a._id }, { ...a, host: 'changed.example.test' })
  const changed = await list(alice)
  const next = changed.bookmarks.find(row => row.id === a._id).resourceId
  assert.notEqual(next, first)
  assert.equal(changed.bookmarks.find(row => row.id === a._id).role, 'none')
  assert.equal(changed.staleGrantCount, 1)
  assert.equal(await policy.canAccess(alice, 'resource:connect', next), false)
  assert.equal((await put(2, alice, [first], 'connect')).status, 409)
  assert.equal((await put(2, alice, [next], 'connect')).status, 200)
  assert.equal(await policy.canAccess(alice, 'resource:connect', first), false)
  assert.equal(await policy.canAccess(alice, 'resource:connect', next), true)
  await dbAction('bookmarks', 'remove', { _id: b._id })
  assert.equal((await list(alice)).staleGrantCount, 1)
  assert.equal((await req(path + '/stale-access', 'PUT', { revision: 3, userId: alice.id })).status, 200)
  assert.equal(await policy.canAccess(alice, 'resource:connect', second), false)
  assert.equal(await policy.canAccess(bob, 'resource:view', second), true)
  assert.equal((await list(bob)).staleGrantCount, 1)
  assert.equal((await put(4, alice, [next], 'none')).status, 200)
  assert.equal(await policy.canAccess(alice, 'resource:connect', next), false)
})

test('bookmark catalog is stable across key ordering, fail-closed on duplicate IDs, and no raw credentials escape', async () => {
  let rows = [{ _id: 'native', host: 'fixture.test', title: 'Fixture', password: 'fixture-secret', nested: { b: 2, a: 1 } }]
  const catalog = createBookmarkCatalog(async table => table === 'bookmarks' ? rows : [], Buffer.alloc(32, 7))
  const first = (await catalog()).bookmarks[0].resourceId
  rows = [{ nested: { a: 1, b: 2 }, password: 'fixture-secret', title: 'Fixture', host: 'fixture.test', _id: 'native' }]
  assert.equal((await catalog()).bookmarks[0].resourceId, first)
  rows.push({ ...rows[0] })
  await assert.rejects(catalog(), /duplicate/)
})
