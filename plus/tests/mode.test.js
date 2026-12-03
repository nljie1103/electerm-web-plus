import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertSingleUserMode } from '../auth/mode.js'

test('multi-user enablement fails closed; default remains single-user', () => {
  for (const value of [undefined, '', '0', 'false']) assert.doesNotThrow(() => assertSingleUserMode({ PLUS_MULTI_USER: value }))
  for (const value of ['1', 'true', 'yes', 'FALSE', 'unexpected']) assert.throws(() => assertSingleUserMode({ PLUS_MULTI_USER: value }), /unavailable/)
})
