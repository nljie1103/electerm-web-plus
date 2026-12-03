import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openVault } from '../vault/store.js'
import { buildPolicy } from '../auth/policy.js'

const principal = { id: 'alice', active: true, version: 1 }
const fixture = { host: 'host.example', port: 22, username: 'fixture', password: 'unique-vault-fixture' }
function directory (t) {
  const dir = mkdtempSync(join(tmpdir(), 'plus-vault-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('vault encrypts SSH credentials and resolves only explicit authorized resources', async t => {
  const dir = directory(t)
  let current = true
  const accounts = { isCurrent: p => current && p?.id === 'alice' && p.version === 1 }
  const policy = await buildPolicy({ grants: [{ kind: 'user', id: 'alice', resourceId: 'resource1', action: 'resource:connect' }] })
  let vault = openVault(dir, { accounts, policy })
  assert.deepEqual(vault.save('resource1', 'owner1', 0, fixture), { resourceId: 'resource1', ownerId: 'owner1', revision: 1 })
  vault.save('resource2', 'owner1', 0, fixture)
  assert.throws(() => vault.save('resource1', 'owner1', 0, fixture), /conflict/)
  assert.throws(() => vault.save('resource1', 'other', 1, fixture), /conflict/)
  assert.throws(() => vault.save('resource3', 'owner1', 0, { ...fixture, extra: 'bad' }), /Unknown/)
  vault.close()
  assert.equal(readFileSync(join(dir, 'vault.sqlite')).includes(fixture.password), false)
  vault = openVault(dir, { accounts, policy })
  t.after(() => vault.close())
  assert.equal(await vault.resolveConnection({ ...principal, id: 'bob' }, 'resource1'), null)
  assert.equal(await vault.resolveConnection(principal, 'resource2'), null)
  assert.deepEqual(await vault.resolveConnection(principal, 'resource1'), fixture)
  current = false
  assert.equal(await vault.resolveConnection(principal, 'resource1'), null)
  assert.throws(() => vault.delete('resource1', 'owner1', 0), /conflict/)
  vault.delete('resource1', 'owner1', 1)
  assert.throws(() => vault.save('resource1', 'owner1', 0, fixture), /Retired/)
  current = true
  assert.equal(await vault.resolveConnection(principal, 'resource1'), null)
})

test('vault rejects ciphertext substitution and missing key', async t => {
  const dir = directory(t)
  const opts = { accounts: { isCurrent: () => true }, policy: { canAccess: async () => true } }
  let vault = openVault(dir, opts)
  vault.save('resource1', 'owner1', 0, fixture)
  vault.save('resource2', 'owner1', 0, { ...fixture, password: 'different' })
  vault.close()
  const db = new DatabaseSync(join(dir, 'vault.sqlite'))
  db.exec("UPDATE connections SET data=(SELECT data FROM connections WHERE resource_id='resource1') WHERE resource_id='resource2'")
  db.close()
  vault = openVault(dir, opts)
  await assert.rejects(vault.resolveConnection(principal, 'resource2'))
  vault.close()
  unlinkSync(join(dir, 'vault.key'))
  assert.throws(() => openVault(dir, opts), /Missing/)
})

test('vault rechecks account after asynchronous authorization', async t => {
  let current = true
  const vault = openVault(directory(t), {
    accounts: { isCurrent: () => current },
    policy: { canAccess: async () => { current = false; return true } }
  })
  t.after(() => vault.close())
  vault.save('resource1', 'owner1', 0, fixture)
  assert.equal(await vault.resolveConnection(principal, 'resource1'), null)
})
