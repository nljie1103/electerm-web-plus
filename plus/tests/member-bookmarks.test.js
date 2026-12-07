import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openAccountStore } from '../auth/accounts.js'
import { openPolicyStore } from '../auth/policy-store.js'
import { createAccountSessions } from '../auth/sessions.js'
import { createMemberBookmarkEditor, makeMemberBookmark } from '../auth/member-bookmarks.js'
import { bookmarkResourceId } from '../auth/bookmark-management.js'
import { bookmarkRoles, createBookmarkScope } from '../auth/bookmark-roles.js'

const connection = { title: 'Fixture', host: 'fixture.example.test', port: 22, username: 'fixture', authType: 'password', password: 'fixture-new-secret', privateKey: '', passphrase: '' }
const origin = 'https://fixture.example.test'

test('delegated bookmark mutations use atomic native SQLite writes, exact ACLs and no credential forwarding', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'plus-member-edit-'))
  process.env.DB_PATH = join(directory, 'native')
  const { dbAction, compareAndSwapBookmark } = await import('../../src/app/db/sqlite/index.js')
  const accounts = await openAccountStore(join(directory, 'accounts'))
  const policy = openPolicyStore(join(directory, 'accounts'), { accounts })
  const alice = await accounts.create('alice', 'fixture-account-password')
  const bob = await accounts.create('bobby', 'fixture-account-password')
  const sessions = createAccountSessions({ accounts, policy })
  const grantKey = Buffer.alloc(32, 4)
  const editor = createMemberBookmarkEditor(dbAction, compareAndSwapBookmark, grantKey)
  const state = principal => ({ accounts, policy, sessions, principal, origin, sid: sessions.issue(principal, origin), enabled: () => true })
  const a = state(alice)
  const b = state(bob)
  t.after(() => { sessions.revokeAll(); policy.close(); accounts.close(); rmSync(directory, { recursive: true, force: true }) })
  await assert.rejects(editor('create', { connection }, a), /denied/)
  await policy.replace(0, { memberships: [], grants: [{ kind: 'user', id: alice.id, resourceId: createBookmarkScope, action: 'resource:create' }] })
  assert.deepEqual(await editor('create', { connection }, a), { ok: true, needsReauthorization: false, editorGrantMigrated: true, otherGrantsRevoked: 0 })
  const original = (await dbAction('bookmarks', 'find', {}))[0]
  const resourceId = bookmarkResourceId(original, grantKey)
  assert.equal(original.password, connection.password)
  assert.equal(await policy.canAccess(alice, 'resource:update', resourceId), true)
  assert.equal(await policy.canAccess(bob, 'resource:view', resourceId), false)
  assert.deepEqual((await dbAction('bookmarkGroups', 'find', {}))[0].bookmarkIds, [original._id])
  const body = { bookmarkId: original._id, resourceId, connection: { ...connection, title: 'Renamed', password: '' } }
  await assert.rejects(editor('update', body, b), /denied/)
  assert.throws(() => makeMemberBookmark({ ...body.connection, host: 'changed.example.test' }, original), /credentials/)
  assert.throws(() => makeMemberBookmark({ ...body.connection, proxyCommand: 'fixture' }, original), /fields/)
  assert.throws(() => compareAndSwapBookmark(original._id, { ...original, title: 'stale' }, original, () => true), /conflict/)
  const snap = policy.read()
  await policy.replace(snap.revision, { ...snap.value, grants: [...snap.value.grants, ...bookmarkRoles.connect.map(action => ({ kind: 'user', id: bob.id, resourceId, action }))] })
  assert.equal(await policy.canAccess(bob, 'resource:connect', resourceId), true)
  const policyDb = new DatabaseSync(join(directory, 'accounts', 'policy.sqlite'))
  policyDb.exec("CREATE TRIGGER fixture_failure BEFORE INSERT ON policy_audit BEGIN SELECT RAISE(ABORT, 'fixture failure'); END")
  try {
    await assert.rejects(editor('update', body, a), /fixture failure/)
    assert.deepEqual(await dbAction('bookmarks', 'findOne', { _id: original._id }), original)
    assert.equal(await policy.canAccess(bob, 'resource:connect', resourceId), true)
    assert.equal(await policy.canAccess(alice, 'resource:update', resourceId), true)
  } finally { policyDb.exec('DROP TRIGGER fixture_failure'); policyDb.close() }
  assert.deepEqual(await editor('update', body, a), { ok: true, needsReauthorization: true, editorGrantMigrated: true, otherGrantsRevoked: 1 })
  const changed = await dbAction('bookmarks', 'findOne', { _id: original._id })
  assert.equal(changed.title, 'Renamed')
  assert.equal(changed.password, connection.password)
  const newId = bookmarkResourceId(changed, grantKey)
  assert.notEqual(resourceId, newId)
  assert.equal(await policy.canAccess(bob, 'resource:connect', resourceId), false)
  assert.equal(await policy.canAccess(bob, 'resource:connect', newId), false)
  assert.equal(await policy.canAccess(alice, 'resource:update', newId), true)
  await assert.rejects(editor('delete', { bookmarkId: original._id, resourceId }, a), /changed/)
  await assert.rejects(editor('delete', { bookmarkId: original._id, resourceId: newId }, b), /denied/)
  assert.equal((await editor('delete', { bookmarkId: original._id, resourceId: newId }, a)).ok, true)
  assert.equal(await dbAction('bookmarks', 'findOne', { _id: original._id }), null)
  assert.deepEqual((await dbAction('bookmarkGroups', 'find', {}))[0].bookmarkIds, [])
  assert.equal(await policy.canAccess(alice, 'resource:delete', newId), false)
})

test('member edits preserve both administrator protocol switches and normalize legacy passwords', () => {
  for (const enableSsh of [true, false]) for (const enableSftp of [true, false]) {
    const previous = { ...connection, _id: 'fixture', enableSsh, enableSftp }
    for (const body of [{ ...connection, title: 'Renamed', password: '' }, { ...connection, host: 'new.example.test' }, { ...connection, authType: 'privateKey', password: '', privateKey: 'fixture-key' }]) {
      const result = makeMemberBookmark(body, previous)
      assert.equal(result.enableSsh, enableSsh)
      assert.equal(result.enableSftp, enableSftp)
    }
  }
  const encoded = connection.password.split('').map((c, i) => String.fromCharCode((c.charCodeAt(0) + i + 1) % 65536)).join('')
  const result = makeMemberBookmark({ ...connection, password: '' }, { ...connection, password: encoded, passwordEncrypted: true })
  assert.equal(result.password, connection.password)
  assert.equal(result.passwordEncrypted, false)
})
