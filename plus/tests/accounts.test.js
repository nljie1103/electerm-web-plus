import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openAccountStore } from '../auth/accounts.js'

function directory (t) {
  const dir = mkdtempSync(join(tmpdir(), 'plus-account-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('Argon2id account persists, password never returned and duplicate names rejected', async t => {
  const dir = directory(t)
  let store = await openAccountStore(dir)
  const password = 'fixture-password-one'
  const first = await store.create('player_one', password)
  assert.deepEqual(Object.keys(first).sort(), ['active', 'id', 'name', 'version'])
  await assert.rejects(store.create('player_one', 'different-fixture'))
  assert.equal(await store.authenticate('player_one', 'wrong-fixture-pass'), null)
  assert.equal(await store.authenticate('unknown', password), null)
  store.close()
  assert.equal(readFileSync(join(dir, 'accounts.sqlite')).includes(password), false)
  const db = new DatabaseSync(join(dir, 'accounts.sqlite'))
  assert.ok(db.prepare('SELECT password_hash FROM accounts').get().password_hash.startsWith('$argon2id$'))
  db.close()
  store = await openAccountStore(dir)
  t.after(() => store.close())
  assert.deepEqual(await store.authenticate('player_one', password), first)
})

test('disable and password reset revoke old account versions and audit atomically', async t => {
  const dir = directory(t)
  const store = await openAccountStore(dir)
  t.after(() => store.close())
  const first = await store.create('player_two', 'fixture-password-one')
  assert.equal(store.isCurrent(first), true)
  const disabled = store.setActive(first.id, first.version, false)
  assert.equal(store.isCurrent(first), false)
  assert.equal(await store.authenticate(first.name, 'fixture-password-one'), null)
  assert.throws(() => store.setActive(first.id, first.version, true), /conflict/)
  const enabled = store.setActive(first.id, disabled.version, true)
  const changed = await store.resetPassword(first.id, enabled.version, 'fixture-password-two')
  assert.equal(store.isCurrent(enabled), false)
  assert.equal(store.isCurrent(changed), true)
  assert.equal(await store.authenticate(first.name, 'fixture-password-one'), null)
  assert.deepEqual(await store.authenticate(first.name, 'fixture-password-two'), changed)
  const db = new DatabaseSync(join(dir, 'accounts.sqlite'))
  assert.deepEqual(db.prepare('SELECT event FROM account_audit ORDER BY seq').all().map(r => r.event), ['create', 'disable', 'enable', 'password-reset'])
  db.close()
})

test('invalid account data and insecure directory rejected', async t => {
  const dir = directory(t)
  const store = await openAccountStore(dir)
  await assert.rejects(store.create('Bad Name', 'fixture-password-one'), /Invalid/)
  await assert.rejects(store.create('valid' + String.fromCharCode(10), 'fixture-password-one'), /Invalid/)
  await assert.rejects(store.create('player', 'short'), /Invalid/)
  assert.equal(store.isCurrent(null), false)
  store.close()
  chmodSync(dir, 0o755)
  await assert.rejects(openAccountStore(dir), /private/)
})

test('legitimate concurrent sign-ins queue while a single account has bounded pending work', async t => {
  const dir = directory(t)
  const store = await openAccountStore(dir)
  t.after(() => store.close())
  const names = Array.from({ length: 12 }, (_, i) => 'fixture-' + i)
  for (const name of names) await store.create(name, 'fixture-password-one')
  const result = await Promise.all(names.map(name => store.authenticate(name, 'fixture-password-one')))
  assert.deepEqual(result.map(a => a.name), names)
  const pending = await Promise.allSettled(Array.from({ length: 10 }, () => store.authenticate(names[0], 'fixture-password-one')))
  assert.equal(pending.filter(r => r.status === 'fulfilled').length, 2)
  assert.equal(await store.authenticate(names[0], 'fixture-password-one').then(a => a.name), names[0])
  await assert.rejects(store.authenticate(names[0], 'fixture-password-one', () => false), /rate limited/)
})
