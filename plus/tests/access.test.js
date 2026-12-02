import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAccessCheck } from '../auth/access.js'

const user = { id: 'u1', active: true }
const check = createAccessCheck({
  enforce: async (subject, resource, action) =>
    subject === 'u1' && resource === 'r1' && action === 'resource:connect'
})

test('policy contract permits only explicit resource and action', async () => {
  assert.equal(await check(user, 'resource:connect', 'r1'), true)
  assert.equal(await check(user, 'resource:update', 'r1'), false)
  assert.equal(await check(user, 'resource:connect', 'r2'), false)
  assert.equal(await check({ ...user, id: 'u2' }, 'resource:connect', 'r1'), false)
})
test('missing, disabled and unrecognized inputs fail closed', async () => {
  assert.equal(await check(null, 'resource:connect', 'r1'), false)
  assert.equal(await check({ ...user, active: false }, 'resource:connect', 'r1'), false)
  assert.equal(await check(user, 'future:unreviewed', 'r1'), false)
  assert.equal(await check(user, 'resource:connect', ''), false)
})
test('policy backend failure never grants access', async () => {
  const broken = createAccessCheck({ enforce: async () => { throw new Error('offline') } })
  assert.equal(await broken(user, 'resource:connect', 'r1'), false)
})
