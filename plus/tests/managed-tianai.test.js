import test from 'node:test'
import assert from 'node:assert/strict'
import { createManagedTianai, tianaiStatus, getTianai } from '../tianai/managed.js'
import { createTianai } from '../captcha/tianai.js'

test('external Tianai configuration remains explicit and never falls back to embedded mode', () => {
  assert.equal(tianaiStatus({ TIANAI_URL: 'http://tianai:8081' }).mode, 'external')
  assert.throws(() => getTianai({ TIANAI_URL: 'http://tianai:8081' }), /Invalid/)
  assert.equal(typeof createTianai({ TIANAI_TOKEN: 'a'.repeat(32), TIANAI_URL: 'http://tianai:8081' }).generate, 'function')
})
test('embedded Tianai lazily starts and generates every type, rejects invalid or consumed proofs', { timeout: 30000, skip: !tianaiStatus({}).available && process.env.REQUIRE_EMBEDDED_TIANAI !== '1' }, async t => {
  assert.equal(tianaiStatus({}).available, true)
  const service = createManagedTianai()
  t.after(() => service.stop())
  const types = ['SLIDER', 'ROTATE', 'CONCAT', 'WORD_IMAGE_CLICK', 'POW']
  const challenges = await Promise.all(types.map(type => service.generate(type)))
  for (let i = 0; i < types.length; i++) {
    const c = challenges[i]
    assert.equal(c.data.type, types[i])
    assert.equal(await service.verify(c.id, { trackList: [] }), false)
    assert.equal(await service.verify(c.id, { trackList: [] }), false)
  }
  service.stop()
  await assert.rejects(service.ensure(), /stopped/)
  assert.equal(await service.verify(challenges[0].id, {}), false)
})
