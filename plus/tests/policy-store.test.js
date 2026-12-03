import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPolicyStore } from '../auth/policy-store.js'
import { openAccountStore } from '../auth/accounts.js'
import { openVault } from '../vault/store.js'

test('persistent policies enforce resource grants, revocation and account versions across store handles', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-policy-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const accounts = await openAccountStore(dir)
  const alice = await accounts.create('alice', 'fixture-password-one')
  const bob = await accounts.create('bob', 'fixture-password-two')
  const a = openPolicyStore(dir, { accounts })
  const b = openPolicyStore(dir, { accounts })
  const vault = openVault(dir, { accounts, policy: b })
  t.after(() => { vault.close(); a.close(); b.close(); accounts.close() })
  const fixture = { host: 'host.example', port: 22, username: 'fixture', password: 'fixture-secret' }
  vault.save('res1', bob.id, 0, fixture)
  assert.equal(await b.canAccess(alice, 'resource:connect', 'res1'), false)
  const snapshot = {
    memberships: [{ userId: alice.id, roleId: 'operator' }],
    grants: [{ kind: 'role', id: 'operator', resourceId: 'res1', action: 'resource:connect' }]
  }
  assert.equal(await a.replace(0, snapshot), 1)
  assert.deepEqual(b.read(), { revision: 1, value: snapshot })
  assert.deepEqual(await vault.resolveConnection(alice, 'res1'), fixture)
  assert.equal(await vault.resolveConnection(bob, 'res1'), null)
  assert.equal(await b.canAccess(alice, 'credential:read', 'res1'), false)
  await assert.rejects(b.replace(0, snapshot), /conflict/)
  await assert.rejects(a.replace(1, { ...snapshot, grants: [{ ...snapshot.grants[0], resourceId: '*' }] }), /Invalid/)
  assert.equal(await a.replace(1, { memberships: [], grants: [] }), 2)
  assert.equal(await vault.resolveConnection(alice, 'res1'), null)
  await a.replace(2, snapshot)
  accounts.setActive(alice.id, alice.version, false)
  assert.equal(await vault.resolveConnection(alice, 'res1'), null)
})
