import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac, randomBytes, generateKeyPairSync } from 'node:crypto'
import ssh2 from '@electerm/ssh2'
import { checkKnownHosts } from '../../src/app/server/ssh-known-hosts.js'

test('known_hosts isolates ports and prioritizes revocation independent of order', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'plus-trust-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const knownHostsPath = join(dir, 'known_hosts')
  const key = ssh2.utils.parseKey(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }))
  const hostKey = key.getPublicSSH()
  const suffix = ' ' + key.type + ' ' + hostKey.toString('base64')
  const check = async (host, port, lines) => {
    writeFileSync(knownHostsPath, lines.join('\n') + '\n')
    return (await checkKnownHosts({ host, port, hostKey, knownHostsPath })).status
  }
  const plain = 'fixture.example' + suffix
  assert.equal(await check('fixture.example', 22, [plain]), 'match')
  assert.equal(await check('fixture.example', 2222, [plain]), 'not-found')
  assert.equal(await check('fixture.example', 2222, ['[fixture.example]:2222' + suffix]), 'match')
  assert.equal(await check('fixture.example', 2223, ['[fixture.example]:2222' + suffix]), 'not-found')
  for (const lines of [[plain, '@revoked ' + plain], ['@revoked ' + plain, plain]]) assert.equal(await check('fixture.example', 22, lines), 'revoked')
  const salt = randomBytes(20)
  const hash = name => '|1|' + salt.toString('base64') + '|' + createHmac('sha1', salt).update(name).digest('base64')
  assert.equal(await check('::1', 2222, [hash('[::1]:2222') + suffix]), 'match')
  assert.equal(await check('::1', 2223, [hash('[::1]:2222') + suffix]), 'not-found')
  assert.equal(await check('fixture.example', 22, ['*.example' + suffix]), 'match')
  assert.equal(await check('fixture.example', 22, ['!fixture.example,*.example' + suffix]), 'not-found')
})
