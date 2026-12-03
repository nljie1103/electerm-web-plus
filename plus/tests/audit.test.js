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

test('audit records only bounded metadata and rejects invalid events/pages', t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-audit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  store.save(0, { SMTP_PASS: 'fixture-secret' })
  const codes = store.generateRecoveryCodes(1, 'fixture-secret')
  assert.equal(store.consumeRecoveryCode('fixture-secret', codes[0]), true)
  assert.equal(store.consumeRecoveryCode('fixture-secret', codes[0]), false)
  store.restore(1)
  assert.throws(() => store.recordAudit('unrecognized', 2), /Invalid/)
  assert.throws(() => store.listAudit(10, 101), /Invalid/)
  const page = store.listAudit(Number.MAX_SAFE_INTEGER, 2)
  assert.deepEqual(page.map(row => row.event), ['settings-restore', 'recovery-use'])
  const older = store.listAudit(page[1].seq, 2)
  assert.deepEqual(older.map(row => row.event), ['recovery-generate', 'settings-save'])
  assert.deepEqual(Object.keys(page[0]).sort(), ['at', 'event', 'revision', 'seq'])
  assert.equal(JSON.stringify([...page, ...older]).includes('fixture-secret'), false)
  assert.equal(JSON.stringify([...page, ...older]).includes(codes[0]), false)
})

test('authenticated audit read and full-login/logout events', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-audit-http-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = openSecurityStore(dir)
  t.after(() => store.close())
  const env = { PLUS_SECURITY_DIR: dir, ENABLE_AUTH: '1', SERVER_PASS: 'fixture-password', HOST: '127.0.0.1' }
  const app = express()
  app.use(express.json())
  const auth = createBrowserAuth(env, '', { recordAudit: event => store.recordAudit(event, 0) })
  app.post('/login', auth.login)
  app.post('/logout', auth.logout)
  mountSecuritySettings(app, auth, env, 0, { ...env })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const path = base + '/api/plus/security-settings/audit'
  const post = (route, body, cookie) => fetch(base + route, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  })
  assert.equal((await fetch(path)).status, 401)
  assert.equal((await post('/login', { password: 'wrong' })).status, 401)
  const login = await post('/login', { password: env.SERVER_PASS })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const headers = { cookie }
  assert.equal((await fetch(path + '?limit=101', { headers })).status, 400)
  const response = await fetch(path, { headers })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual((await response.json()).entries.map(row => row.event), ['login-success', 'login-failure'])
  assert.equal((await post('/logout', {}, cookie)).status, 204)
  assert.equal((await fetch(path, { headers })).status, 401)
  assert.equal(store.listAudit()[0].event, 'logout')
})
