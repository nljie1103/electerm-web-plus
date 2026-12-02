import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowserAuth } from '../../src/app/lib/browser-auth.js'
import { mountSecuritySettings } from '../security/routes.js'
import { openSecurityStore } from '../security/store.js'

test('management settings require real authentication and redact secrets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-routes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  store.save(0, { CAPTCHA_TYPE: 'none', SMTP_PASS: 'fixture-secret', TENCENT_SECRET_ID: 'fixture-id' })
  for (const enabled of ['', '1']) {
    const env = { PLUS_SECURITY_DIR: dir, ENABLE_AUTH: enabled, SERVER_PASS: 'fixture', HOST: '127.0.0.1' }
    const app = express()
    app.use(express.json())
    const auth = createBrowserAuth(env, '')
    app.post('/login', auth.login)
    mountSecuritySettings(app, auth, env, 0)
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const base = 'http://127.0.0.1:' + server.address().port
    const path = base + '/api/plus/security-settings'
    assert.equal((await fetch(path)).status, enabled ? 401 : 403)
    if (!enabled) continue
    const login = await fetch(base + '/login', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'fixture' }) })
    assert.equal(login.status, 200)
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0] }
    const response = await fetch(path, { headers })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const data = await response.json()
    assert.deepEqual(data, { revision: 1, settings: { CAPTCHA_TYPE: 'none' }, configuredSecrets: { SMTP_PASS: true, TENCENT_SECRET_ID: true }, runningRevision: 0, restartRequired: true })
    assert.equal((await fetch(path, { method: 'POST', headers })).status, 404)
  }
  assert.throws(() => store.save(1, { SMTP_HOST: 'bad\nvalue' }), /Invalid/)
  assert.equal(store.save(1, { SMTP_HOST: 'mail.example' }), 2)
})
