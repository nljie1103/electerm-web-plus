import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const script = readFileSync(new URL('../../src/client/statics/plus-captcha/frame.js', import.meta.url), 'utf8')
const origin = 'https://example.test'
function fixture (provider) {
  const messages = []
  const parent = { postMessage: (data, target) => messages.push({ data, target }) }
  const start = { disabled: true, click () { if (!this.disabled) this.onclick?.() } }
  let listener
  let loaded
  let launches = 0
  let cancel
  const window = {
    parent,
    location: { origin },
    addEventListener (_, fn) { listener = fn },
    removeEventListener () { listener = null }
  }
  const document = {
    getElementById: id => id === 'start' ? start : {},
    createElement: () => ({}),
    head: { appendChild: element => { loaded = element } }
  }
  runInNewContext(script, {
    window,
    document,
    setTimeout: () => 1,
    clearTimeout: () => {},
    TencentCaptcha: class {
      constructor (id, deliver) { cancel = () => deliver({ ret: 2 }) }
      show () { launches++ }
    },
    initGeetest4: (options, ready) => ready({
      onReady: fn => fn(),
      onSuccess: () => {},
      onError: () => {},
      onClose: fn => { cancel = fn },
      showCaptcha: () => { launches++ }
    })
  })
  const data = { kind: 'plus-captcha-init', provider, id: 'fixture-id', nonce: 'a'.repeat(32), autoLaunch: true }
  return {
    messages,
    get launches () { return launches },
    get loaded () { return loaded },
    init (source = parent, eventOrigin = origin, override = {}) { listener?.({ source, origin: eventOrigin, data: { ...data, ...override } }) },
    cancel () { cancel() }
  }
}

for (const provider of ['tencent', 'geetest']) {
  test(provider + ' opens its native challenge automatically after a valid initialization; cancellation is not a proof', () => {
    const f = fixture(provider)
    f.init({}, origin)
    f.init(undefined, 'https://other.test')
    f.init(undefined, origin, { nonce: 'invalid' })
    assert.equal(f.loaded, undefined)
    f.init()
    assert.ok(f.loaded)
    f.loaded.onload()
    assert.equal(f.launches, 1)
    assert.equal(f.messages[0].data.kind, 'ready')
    f.cancel()
    assert.equal(f.messages[1].data.kind, 'cancel')
    assert.equal(f.messages[1].data.proof, undefined)
    assert.ok(f.messages.every(m => m.target === origin))
  })
}

test('hosted popup rejects embedded-provider initialization', () => {
  const f = fixture('hcaptcha')
  f.init()
  assert.equal(f.loaded, undefined)
})
