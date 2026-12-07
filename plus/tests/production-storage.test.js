import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, statSync, readFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { inputBytes, inputChunk } from '../../src/client/common/member-input.js'
import { DatabaseSync } from 'node:sqlite'

test('terminal chunking preserves exact UTF-8 bytes across both UI limits', () => {
  for (const limit of [3000, 4000]) {
    const text = 'a'.repeat(limit - 1) + '😀Z中文é𠮷'.repeat(1000)
    let rest = text
    const chunks = []
    while (rest) {
      const chunk = inputChunk(rest, limit)
      assert.ok(chunk.length && inputBytes(chunk) <= limit)
      chunks.push(Buffer.from(chunk))
      rest = rest.slice(chunk.length)
    }
    assert.deepEqual(Buffer.concat(chunks), Buffer.from(text))
  }
})

test('existing SQLite bookmark credentials migrate to authenticated encryption without logical data changes', t => {
  const root = mkdtempSync(join(tmpdir(), 'plus-encrypted-db-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const db = join(root, 'db'), security = join(root, 'security')
  mkdirSync(security, { mode: 0o700 })
  const env = { ...process.env, DB_PATH: db, PLUS_SECURITY_DIR: security, PLUS_BOOKMARK_ENCRYPTION: '0' }
  const execute = (code, enabled) => spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, PLUS_BOOKMARK_ENCRYPTION: enabled }, encoding: 'utf8' })
  const init = "import { dbAction } from './src/app/db/sqlite/index.js';"
  const secret = 'fixture-password-not-for-production'
  const put = execute(init + "await dbAction('bookmarks','insert',{_id:'fixture',password:'" + secret + "',host:'fixture.example'});", '0')
  assert.equal(put.status, 0, put.stderr)
  const path = join(db, 'sqlite', 'electerm.db')
  const check = init + "const item=await dbAction('bookmarks','findOne',{_id:'fixture'});if(item.password!=='" + secret + "')process.exit(1);"
  const migrated = execute(check, '1')
  assert.equal(migrated.status, 0, migrated.stderr)
  assert.equal(readFileSync(path).includes(secret), false)
  const raw = new DatabaseSync(path)
  assert.match(raw.prepare('SELECT data FROM bookmarks').get().data, /^plus-aes-gcm-v1:/)
  raw.close()
  if (process.platform !== 'win32') {
    assert.equal(statSync(join(db, 'sqlite')).mode & 0o777, 0o700)
    assert.equal(statSync(path).mode & 0o777, 0o600)
    assert.equal(statSync(join(security, 'bookmark-data.key')).mode & 0o777, 0o600)
  }
  assert.equal(execute(check, '0').status, 0)
  renameSync(join(security, 'bookmark-data.key'), join(security, 'fixture-backup'))
  assert.notEqual(execute(check, '1').status, 0)
  renameSync(join(security, 'fixture-backup'), join(security, 'bookmark-data.key'))
  assert.equal(execute(check, '1').status, 0)
})
