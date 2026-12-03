import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPolicy } from '../auth/policy.js'

const active = id => ({ id, active: true })
const grants = [
  { kind: 'role', id: 'operator', resourceId: 'vps1', action: 'resource:connect' },
  { kind: 'user', id: 'alice', resourceId: 'vps2', action: 'resource:update' }
]
const memberships = [{ userId: 'alice', roleId: 'operator' }]

test('Casbin grants only authorized resource/action and rejects role impersonation', async () => {
  const { canAccess } = await buildPolicy({ memberships, grants })
  assert.equal(await canAccess(active('alice'), 'resource:connect', 'vps1'), true)
  assert.equal(await canAccess(active('alice'), 'resource:update', 'vps1'), false)
  assert.equal(await canAccess(active('alice'), 'resource:update', 'vps2'), true)
  assert.equal(await canAccess(active('bob'), 'resource:connect', 'vps1'), false)
  assert.equal(await canAccess(active('operator'), 'resource:connect', 'vps1'), false)
  assert.equal(await canAccess({ id: 'bob', active: true, role: 'operator' }, 'resource:connect', 'vps1'), false)
  assert.equal(await canAccess({ id: 'alice', active: false }, 'resource:connect', 'vps1'), false)
  assert.equal(await canAccess(active('alice'), 'future:action', 'vps1'), false)
})
test('new snapshot removes revoked grants and defaults to deny', async () => {
  const before = await buildPolicy({ memberships, grants })
  const after = await buildPolicy({ grants })
  assert.equal(await before.canAccess(active('alice'), 'resource:connect', 'vps1'), true)
  assert.equal(await after.canAccess(active('alice'), 'resource:connect', 'vps1'), false)
  assert.equal(await after.canAccess(active('alice'), 'resource:update', 'vps2'), true)
})
test('policy builder refuses malformed or wildcard policy entries', async () => {
  await assert.rejects(buildPolicy({ grants: [{ ...grants[0], resourceId: '*' }] }), /Invalid policy grant/)
  await assert.rejects(buildPolicy({ grants: [{ ...grants[0], resourceId: 'vps1' + String.fromCharCode(10) }] }), /Invalid policy grant/)
  await assert.rejects(buildPolicy({ grants: [{ ...grants[0], action: 'unknown' }] }), /Invalid policy grant/)
  await assert.rejects(buildPolicy({ memberships: [{ userId: 'role:operator', roleId: 'operator' }] }), /Invalid policy subject/)
})
