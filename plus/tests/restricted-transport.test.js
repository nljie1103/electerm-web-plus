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
  class StalledClient extends FakeClient {
    shell () {}
  }
  const stalled = createRestrictedSsh({ dbAction: async () => bookmark, grantKey, sessions, policy, knownHostsPath, createClient: () => new StalledClient(), pollMs: 50, openTimeoutMs: 100 })
  const keepAlive = setTimeout(() => {}, 300)
  try { await assert.rejects(stalled.open(args), /failed or denied/) } finally { clearTimeout(keepAlive); stalled.closeAll() }
  const id = await runtime.open(args)
  assert.equal(output, 'fixture-output')
  assert.equal(await runtime.input(other, origin, id, 'bad'), false)
  assert.equal(await runtime.input(sid, origin, id, 'fixture-input'), true)
  assert.equal(written, 'fixture-input')
  const first = policy.read()
  await policy.replace(first.revision, { ...first.value, grants: [...first.value.grants, { kind: 'user', id: bob.id, resourceId, action: 'resource:view' }] })
  assert.equal(await runtime.active(sid, origin, id), true)
  assert.equal(await runtime.input(sid, origin, id, '-after-unrelated-grant'), true)
  assert.equal(written, 'fixture-input-after-unrelated-grant')

  await assert.rejects(runtime.fileOperation(sid, origin, id, 'sftp:list', '.'), /denied/)
  await policy.replace(2, grants(['resource:view', 'resource:connect', 'sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete']))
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

test('real SSH SFTP subsystem works without requesting a shell, including repeated file operations', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-sftp-real-'))
  const hostKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' })
  const key = ssh2.utils.parseKey(hostKey)
  const { STATUS_CODE } = ssh2.utils.sftp
  const files = new Map([['fixture.txt', Buffer.from('fixture')]])
  const peers = new Set()
  let shells = 0
  const server = new ssh2.Server({ hostKeys: [hostKey] }, peer => {
    peers.add(peer)
    peer.on('error', () => {}).on('close', () => peers.delete(peer))
    peer.on('authentication', ctx => ctx.method === 'password' && ctx.username === 'fixture' && ctx.password === 'fixture-password' ? ctx.accept() : ctx.reject())
    peer.on('ready', () => peer.on('session', accept => {
      const session = accept()
      session.on('pty', accept => accept())
      session.on('shell', (accept, reject) => { shells++; reject() })
      session.on('sftp', accept => {
        const sftp = accept()
        let listed = false
        const handles = new Map()
        let n = 0
        const attrs = data => ({ mode: 0o100600, size: data.length, uid: 1000, gid: 1000, atime: 1, mtime: 1 })
        const handle = (id, name) => { const h = Buffer.alloc(4); h.writeUInt32BE(++n); handles.set(n, name); sftp.handle(id, h) }
        sftp.on('OPENDIR', (id, path) => handle(id, '.'))
        sftp.on('READDIR', (id) => {
          if (listed) return sftp.status(id, STATUS_CODE.EOF)
          listed = true
          sftp.name(id, [...files].map(([filename, data]) => ({ filename, longname: filename, attrs: attrs(data) })))
        })
        sftp.on('STAT', (id, path) => files.has(path) ? sftp.attrs(id, attrs(files.get(path))) : sftp.status(id, STATUS_CODE.NO_SUCH_FILE))
        sftp.on('OPEN', (id, path, flags) => {
          const { OPEN_MODE } = ssh2.utils.sftp
          if (flags & OPEN_MODE.CREAT) {
            if (files.has(path) && (flags & OPEN_MODE.EXCL)) return sftp.status(id, STATUS_CODE.FAILURE)
            files.set(path, Buffer.alloc(0))
          }
          if (!files.has(path)) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
          handle(id, path)
        })
        sftp.on('FSTAT', (id, h) => sftp.attrs(id, attrs(files.get(handles.get(h.readUInt32BE())))))
        sftp.on('READ', (id, h, offset, len) => {
          const data = files.get(handles.get(h.readUInt32BE()))
          if (offset >= data.length) return sftp.status(id, STATUS_CODE.EOF)
          sftp.data(id, data.subarray(offset, offset + len))
        })
        sftp.on('WRITE', (id, h, offset, data) => {
          const name = handles.get(h.readUInt32BE())
          const old = files.get(name)
          const next = Buffer.alloc(Math.max(old.length, offset + data.length))
          old.copy(next); data.copy(next, offset); files.set(name, next)
          sftp.status(id, STATUS_CODE.OK)
        })
        sftp.on('REMOVE', (id, path) => { files.delete(path); sftp.status(id, STATUS_CODE.OK) })
        sftp.on('CLOSE', (id, h) => { handles.delete(h.readUInt32BE()); sftp.status(id, STATUS_CODE.OK) })
      })
    }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { for (const peer of peers) peer.end(); server.close(); rmSync(dir, { recursive: true, force: true }) })
  const port = server.address().port
  const accounts = await openAccountStore(dir)
  const user = await accounts.create('fixture', 'fixture-account-password')
  const policy = openPolicyStore(dir, { accounts })
  const sessions = createAccountSessions({ accounts, policy })
  const origin = 'https://fixture.example'
  const sid = sessions.issue(user, origin)
  const grantKey = Buffer.alloc(32, 7)
  const bookmark = { _id: 'fixture', host: '127.0.0.1', port, username: 'fixture', password: 'fixture-password' }
  const resourceId = bookmarkResourceId(bookmark, grantKey)
  const knownHostsPath = join(dir, 'known_hosts')
  writeFileSync(knownHostsPath, '[127.0.0.1]:' + port + ' ' + key.type + ' ' + key.getPublicSSH().toString('base64') + '\n', { mode: 0o600 })
  await policy.replace(0, { memberships: [], grants: ['resource:view', 'resource:connect', 'terminal:input', 'sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete'].map(action => ({ kind: 'user', id: user.id, resourceId, action })) })
  const runtime = createRestrictedSsh({ dbAction: async () => bookmark, grantKey, sessions, policy, knownHostsPath })
  t.after(() => { runtime.closeAll(); sessions.revokeAll(); policy.close(); accounts.close() })
  const args = { sessionId: sid, origin, bookmarkId: bookmark._id, resourceId, onData: () => {}, onClose: () => {} }
  await assert.rejects(runtime.open(args), /failed or denied/)
  assert.equal(shells, 1)
  const id = await runtime.open({ ...args, mode: 'sftp' })
  assert.equal(shells, 1)
  assert.equal(await runtime.input(sid, origin, id, 'denied'), false)
  const op = (action, path, data) => runtime.fileOperation(sid, origin, id, 'sftp:' + action, path, data)
  assert.equal((await op('list', '.'))[0].name, 'fixture.txt')
  assert.equal(Buffer.from((await op('download', 'fixture.txt')).data, 'base64').toString(), 'fixture')
  await op('upload', 'new.txt', Buffer.from('hello').toString('base64'))
  assert.equal(files.get('new.txt').toString(), 'hello')
  await assert.rejects(op('upload', 'new.txt', Buffer.from('other').toString('base64')))
  await op('delete', 'new.txt')
  assert.equal(files.has('new.txt'), false)
  assert.equal((await op('list', '.')).length, 1)
  const snap = policy.read()
  await policy.replace(snap.revision, { ...snap.value, grants: snap.value.grants.filter(g => g.action !== 'sftp:upload') })
  assert.equal(await runtime.active(sid, origin, id), true)
  assert.equal((await op('list', '.')).length, 1)
  await assert.rejects(op('upload', 'revoked.txt', Buffer.from('denied').toString('base64')))
  assert.equal(files.has('revoked.txt'), false)
  const next = policy.read()
  await policy.replace(next.revision, { ...next.value, grants: next.value.grants.filter(g => g.action !== 'sftp:list') })
  assert.equal(await runtime.active(sid, origin, id), false)
  assert.equal(sessions.principal(sid, origin).id, user.id)

  runtime.disconnect(sid, origin, id)
})
