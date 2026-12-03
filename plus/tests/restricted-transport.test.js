import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { generateKeyPairSync } from 'node:crypto'
import { Readable } from 'node:stream'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ssh2 from '@electerm/ssh2'
import { createRestrictedSsh } from '../auth/restricted-ssh.js'
import { createAccountSessions } from '../auth/sessions.js'
import { openAccountStore } from '../auth/accounts.js'
import { openPolicyStore } from '../auth/policy-store.js'
import { bookmarkResourceId } from '../auth/bookmark-management.js'

test('restricted transport unit: trusted key check, shell and file capability separation, expiry and revision revocation', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-transport-unit-'))
  const accounts = await openAccountStore(dir)
  const alice = await accounts.create('alice', 'fixture-account-password')
  const bob = await accounts.create('bobby', 'fixture-account-password')
  const policy = openPolicyStore(dir, { accounts })
  let now = Date.now()
  const sessions = createAccountSessions({ accounts, policy, clock: () => now, idleMs: 10000 })
  const origin = 'https://fixture.example'
  const sid = sessions.issue(alice, origin)
  const other = sessions.issue(bob, origin)
  const grantKey = Buffer.alloc(32, 6)
  const key = ssh2.utils.parseKey(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }))
  const publicKey = key.getPublicSSH()
  const knownHostsPath = join(dir, 'known_hosts')
  let bookmark = { _id: 'fixture', host: 'fixture.example.test', port: 22, username: 'fixture', password: 'fixture-value' }
  const resourceId = bookmarkResourceId(bookmark, grantKey)
  let shellCalls = 0
  let written = ''
  let fileWrites = 0
  let fileDeletes = 0
  let closed = 0
  // Event-emitter double only. This unit test performs no network I/O.
  class FakeClient extends EventEmitter {
    connect (options) {
      assert.equal(options.host, bookmark.host)
      assert.equal(options.password, bookmark.password)
      options.hostVerifier(publicKey, trusted => queueMicrotask(() => this.emit(trusted ? 'ready' : 'error', new Error('untrusted'))))
    }

    shell (options, cb) {
      shellCalls++
      const stream = new EventEmitter()
      stream.writableLength = 0
      stream.write = text => { written += text }
      stream.setWindow = () => {}
      stream.destroy = () => stream.emit('close')
      cb(null, stream)
      stream.emit('data', Buffer.from('fixture-output'))
    }

    sftp (cb) {
      cb(null, {
        readdir: (path, cb) => cb(null, [{ filename: 'fixture.txt', attrs: { isDirectory: () => false, size: 7, mtime: 1 } }]),
        stat: (path, cb) => cb(null, { isFile: () => true, size: 7 }),
        createReadStream: () => Readable.from([Buffer.from('fixture')]),
        writeFile: (path, data, opts, cb) => { assert.equal(opts.flag, 'wx'); fileWrites++; cb(null) },
        unlink: (path, cb) => { fileDeletes++; cb(null) },
        end: () => {}
      })
    }

    destroy () { this.emit('close') }
  }
  const runtime = createRestrictedSsh({ dbAction: async () => bookmark, grantKey, sessions, policy, knownHostsPath, createClient: () => new FakeClient(), pollMs: 50 })
  t.after(() => { runtime.closeAll(); sessions.revokeAll(); policy.close(); accounts.close(); rmSync(dir, { recursive: true, force: true }) })
  const grants = actions => ({ memberships: [], grants: actions.map(action => ({ kind: 'user', id: alice.id, resourceId, action })) })
  const basic = ['resource:view', 'resource:connect', 'terminal:input']
  await policy.replace(0, grants(basic))
  let output = ''
  const args = { sessionId: sid, origin, bookmarkId: bookmark._id, resourceId, onData: chunk => { output += chunk.toString() }, onClose: () => { closed++ } }
  await assert.rejects(runtime.open({ ...args, sessionId: other }), /denied/)
  await assert.rejects(runtime.open(args), /failed or denied/)
  assert.equal(shellCalls, 0)
  writeFileSync(knownHostsPath, bookmark.host + ' ' + key.type + ' ' + publicKey.toString('base64') + '\n', { mode: 0o600 })
  const id = await runtime.open(args)
  assert.equal(output, 'fixture-output')
  assert.equal(await runtime.input(other, origin, id, 'bad'), false)
  assert.equal(await runtime.input(sid, origin, id, 'fixture-input'), true)
  assert.equal(written, 'fixture-input')
  await assert.rejects(runtime.fileOperation(sid, origin, id, 'sftp:list', '.'), /denied/)
  await policy.replace(1, grants(['resource:view', 'resource:connect', 'sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete']))
  assert.equal(await runtime.active(sid, origin, id), false)
  const fileId = await runtime.open(args)
  assert.equal(shellCalls, 1)
  assert.equal(await runtime.input(sid, origin, fileId, 'denied'), false)
  assert.equal((await runtime.fileOperation(sid, origin, fileId, 'sftp:list', '.'))[0].name, 'fixture.txt')
  assert.equal(Buffer.from((await runtime.fileOperation(sid, origin, fileId, 'sftp:download', './fixture.txt')).data, 'base64').toString(), 'fixture')
  await runtime.fileOperation(sid, origin, fileId, 'sftp:upload', './new.txt', Buffer.from('fixture').toString('base64'))
  await runtime.fileOperation(sid, origin, fileId, 'sftp:delete', './new.txt')
  assert.equal(fileWrites, 1)
  assert.equal(fileDeletes, 1)
  bookmark = { ...bookmark, title: 'Changed' }
  assert.equal(await runtime.active(sid, origin, fileId), false)
  await assert.rejects(runtime.open(args), /denied/)
  bookmark = { ...bookmark }
  delete bookmark.title
  const last = await runtime.open(args)
  now += 10001
  assert.equal(await runtime.active(sid, origin, last), false)
  assert.ok(closed >= 4)
})
