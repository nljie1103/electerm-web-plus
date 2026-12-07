import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const script = readFileSync(new URL('../../src/client/statics/plus-captcha/test-frame.js', import.meta.url), 'utf8')
const origin = 'https://example.test'

function fixture (provider, sdk = {}, parentOrigin = '') {
  const messages = []
  const listeners = new Map()
  const start = { hidden: true, disabled: true }
  const parent = { postMessage: (data, target) => messages.push({ data, target }) }
  const status = {}
  let loaded
  const window = {
    ...sdk, parent,
    addEventListener (name, fn) { listeners.set(name, fn) },
    removeEventListener (name) { listeners.delete(name) }
  }
  const document = {
    documentElement: { dataset: {} },
    querySelector: selector => parentOrigin ? { content: selector.includes('plus-test-provider') ? provider : parentOrigin } : null,
    getElementById: id => id === 'start' ? start : id === 'status' ? status : {},
    createElement: () => ({}),
    head: { appendChild: element => { loaded = element } }
  }
  runInNewContext(script, { window, document, location: { origin }, innerWidth: 350, setTimeout: () => 1, clearTimeout: () => {} })
  const data = { kind: 'plus-isolated-test-init', provider, id: 'fixture-id', nonce: 'a'.repeat(32) }
  return {
    start, messages, ready: () => window.plusTestReady?.(),
    get loaded () { return loaded },
    init (override = {}, eventOrigin = origin, source = parent) {
      listeners.get('message')?.({ source, origin: eventOrigin, data: { ...data, ...override } })
    }
  }
}

test('isolated GeeTest bind flow waits for readiness and explicit launch', () => {
  let launchCount = 0
  let close
  const f = fixture('geetest', {
    initGeetest4 (options, cb) {
      assert.equal(options.product, 'bind')
      cb({
        onReady: fn => fn(),
        onClose: fn => { close = fn },
        onSuccess () {},
        onError () {},
        showCaptcha () { launchCount++ }
      })
    }
  })
  f.init({}, 'https://unrelated.test')
  f.init({ nonce: 'bad' })
  assert.equal(f.loaded, undefined)
  f.init()
  f.loaded.onload()
  assert.equal(f.start.hidden, false)
  assert.equal(f.start.disabled, false)
  assert.equal(f.messages[0].data.kind, 'ready')
  assert.equal(launchCount, 0)
  f.start.onclick()
  assert.equal(launchCount, 1)
  close()
  assert.equal(f.start.disabled, true)
  assert.equal(f.messages[1].data.kind, 'error')
  assert.equal(f.messages[1].data.code, 'challenge-closed')
  assert.ok(f.messages.every(m => m.target === origin && m.data.proof === undefined))
})

test('isolated Google initialization failure is classified without reporting success', () => {
  const f = fixture('recaptcha', {
    grecaptcha: { enterprise: { render () { throw Object.assign(new Error('fixture'), { name: 'SecurityError' }) } } }
  })
  f.init()
  f.loaded.onload()
  assert.equal(f.messages.length, 0)
  f.ready()
  assert.equal(f.messages.length, 1)
  assert.equal(f.messages[0].data.kind, 'error')
  assert.equal(f.messages[0].data.code, 'isolated-origin-unsupported')
})

test('isolated Turnstile SDK error preserves numeric provider category', () => {
  const f = fixture('turnstile', {
    turnstile: { render (root, options) { options['error-callback'](110200) } }
  })
  f.init()
  f.loaded.onload()
  assert.equal(f.messages.length, 1)
  assert.equal(f.messages[0].data.kind, 'error')
  assert.equal(f.messages[0].data.code, 'turnstile-sdk-110200')
})

test('dedicated test renderer accepts only its explicitly configured parent and Google provider', () => {
  let rendered = 0
  const parent = 'https://admin.example.test'
  const f = fixture('recaptcha', { grecaptcha: { enterprise: { render () { rendered++ } } } }, parent)
  f.init({}, origin)
  f.init({ provider: 'geetest' }, parent)
  assert.equal(f.loaded, undefined)
  f.init({}, parent)
  f.loaded.onload()
  assert.equal(rendered, 0)
  f.ready()
  f.ready()
  assert.equal(rendered, 1)
  assert.equal(f.messages[0].target, parent)
})


test('dedicated Tencent opens its official popup only on explicit user launch', () => {
  let launches = 0
  const parent = 'https://admin.example.test'
  const f = fixture('tencent', { TencentCaptcha: class {
    constructor (id, callback) { assert.equal(id, 'fixture-id'); assert.equal(typeof callback, 'function') }
    show () { launches++ }
  } }, parent)
  f.init({}, parent)
  f.loaded.onload()
  assert.equal(f.start.hidden, false)
  assert.equal(launches, 0)
  f.start.onclick()
  assert.equal(launches, 1)
  assert.equal(f.messages[0].data.kind, 'ready')
  assert.equal(f.messages[0].data.proof, undefined)
})

test('dedicated GeeTest uses native popup and mounts it before waiting for readiness', () => {
  let appended = 0
  let ready
  const parent = 'https://admin.example.test'
  const f = fixture('geetest', { initGeetest4 (options, cb) {
    assert.equal(options.product, 'popup')
    cb({ onError () {}, onClose () {}, onSuccess () {}, onReady (fn) { ready = fn }, appendTo () { appended++ } })
  } }, parent)
  f.init({}, parent)
  f.loaded.onload()
  assert.equal(appended, 1)
  assert.equal(f.messages.length, 0)
  ready()
  assert.equal(f.messages[0].data.kind, 'ready')
  assert.equal(f.messages[0].target, parent)
})
