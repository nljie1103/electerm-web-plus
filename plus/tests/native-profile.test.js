import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { algorithmChoices } from '../../src/app/server/ssh2-supported.js'
import { openNativeProfiles, nativeBookmarkProjection } from '../auth/native-profile.js'

test('native personal settings and data are isolated, durable and deny shared mutations and unrestricted RPC', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-native-profile-'))
  let store = openNativeProfiles(dir)
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const inventory = nativeBookmarkProjection({ bookmarks: [{ id: 'ssh-one', resourceId: 'resource-one', title: 'fixture', host: 'fixture.example.test', port: 22, username: 'fixture', terminal: true, authType: 'password', password: 'fixture-secret' }], groups: [] })
  const other = nativeBookmarkProjection({ bookmarks: [], groups: [] })
  const rpc = (owner, func, args = [], data = inventory) => store.rpc(owner, func, args, data)
  const choices = await rpc('alice', 'ssh-algorithms')
  assert.deepEqual(choices, algorithmChoices())
  for (const key of ['kex', 'serverHostKey', 'cipher', 'hmac', 'compress']) {
    assert.ok(choices.defaults[key].length)
    assert.ok(choices.defaults[key].every(name => choices.supported[key].includes(name)))
  }
  await assert.rejects(rpc('alice', 'ssh-algorithms', ['unexpected']))
  const init = await rpc('alice', 'loadInitData', [['bookmarks', 'bookmarkGroups', 'terminalThemes', 'quickCommands']])
  assert.equal(init.tables.bookmarks.rows.length, 1)
  assert.equal(JSON.stringify(init).includes('fixture-secret'), false)
  assert.equal(init.tables.terminalThemes.rows.length, 2)
  assert.deepEqual(init.tables.bookmarkGroups.rows[0].bookmarkIds, ['ssh-one'])
  await rpc('alice', 'saveUserConfig', [{ theme: 'defaultLight', fontSize: 19, enableGlobalProxy: true, host: 'other', tokenElecterm: 'not-stored' }])
  assert.equal(store.config('alice').theme, 'defaultLight')
  assert.equal(store.config('alice').fontSize, 19)
  assert.equal(store.config('alice').enableGlobalProxy, false)
  assert.equal(store.config('alice').tokenElecterm, undefined)
  assert.equal(store.config('bob').theme, 'default')
  await rpc('alice', 'dbAction', ['quickCommands', 'insert', { _id: 'private-cmd', name: 'Alice only', command: 'echo fixture' }])
  assert.equal((await rpc('bob', 'dbAction', ['quickCommands', 'findOne', { _id: 'private-cmd' }], other)), null)
  assert.deepEqual(await rpc('bob', 'dbAction', ['bookmarks', 'find', {}], other), [])
  await assert.rejects(rpc('alice', 'dbAction', ['bookmarks', 'remove', { _id: 'ssh-one' }]))
  await assert.rejects(rpc('alice', 'dbAction', ['data', 'update', { _id: 'userConfig' }, { $set: { value: 'bad' } }]))
  for (const name of ['AIchat', 'runWidget', 'watchFile', 'getStorageKey', 'constructor']) await assert.rejects(rpc('alice', name))
  store.close()
  store = openNativeProfiles(dir)
  assert.equal(store.config('alice').theme, 'defaultLight')
  assert.equal((await rpc('alice', 'dbAction', ['quickCommands', 'findOne', { _id: 'private-cmd' }])).name, 'Alice only')
})

test('native bookmark projection distinguishes SSH, view-only and SFTP-only permissions', () => {
  const { bookmarks } = nativeBookmarkProjection({ bookmarks: [
    { id: 'ssh', resourceId: 'a', terminal: true, sftp: [] },
    { id: 'view', resourceId: 'b', terminal: false, sftp: [] },
    { id: 'file', resourceId: 'c', terminal: false, sftp: ['sftp:list'] }
  ], groups: [] })
  assert.deepEqual(bookmarks.map(x => [x.plusCanConnect, x.plusHasSftp, x.plusCanEdit]), [[true, false, false], [false, false, false], [false, true, false]])
  assert.equal(bookmarks[2].enableSftp, false)
})

test('invalid personal configuration is normalized and reset is scoped to the owner', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-native-config-'))
  const store = openNativeProfiles(dir)
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  await store.rpc('alice', 'saveUserConfig', [{ fontSize: -100, language: {}, theme: [], zoom: 'invalid', opacity: 2, cursorStyle: 'invalid', fontFamily: 'fixture' }], {})
  const config = store.config('alice')
  assert.equal(config.fontSize, 16)
  assert.equal(config.theme, 'default')
  assert.equal(config.zoom, 1)
  assert.equal(config.opacity, 1)
  assert.equal(config.fontFamily, 'fixture')
  await store.rpc('bob', 'saveUserConfig', [{ fontSize: 21 }], {})
  await store.rpc('alice', 'resetUserConfig', [], {})
  assert.equal(store.config('alice').fontSize, 16)
  assert.equal(store.config('bob').fontSize, 21)
})
