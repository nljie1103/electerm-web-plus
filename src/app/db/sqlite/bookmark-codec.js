// Encrypt the stored JSON, not the upstream API representation. AAD binds
// the ciphertext to its table and primary key, preserving logical grant IDs.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const encryptedTables = ['bookmarks', 'profiles']
const prefix = 'plus-aes-gcm-v1:'
export const encryptedRow = data => typeof data === 'string' && data.startsWith(prefix)

export function createBookmarkCodec (directory, required, hasEncrypted) {
  if (!required && !hasEncrypted) return null
  if (!directory) throw new Error('Bookmark encryption requires PLUS_SECURITY_DIR')
  const dir = lstatSync(directory)
  if (!dir.isDirectory() || (process.platform !== 'win32' && (dir.mode & 0o077))) throw new Error('Private bookmark key directory required')
  const path = resolve(directory, 'bookmark-data.key')
  if (!existsSync(path)) {
    if (hasEncrypted) throw new Error('Bookmark encryption key missing; restore the matching backup')
    writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077))) throw new Error('Private bookmark key required')
  const key = readFileSync(path)
  if (key.length !== 32) throw new Error('Invalid bookmark encryption key')
  const aad = (table, id) => Buffer.from(JSON.stringify([table, id]))
  return Object.freeze({
    encode (table, id, data) {
      if (!encryptedTables.includes(table)) return data
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(aad(table, id))
      return prefix + Buffer.concat([iv, cipher.update(data, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64')
    },
    decode (table, id, data) {
      if (!encryptedRow(data)) return data
      if (!encryptedTables.includes(table)) throw new Error('Unexpected encrypted row')
      const buffer = Buffer.from(data.slice(prefix.length), 'base64')
      if (buffer.length < 28) throw new Error('Invalid encrypted bookmark')
      const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12))
      decipher.setAAD(aad(table, id))
      decipher.setAuthTag(buffer.subarray(-16))
      return Buffer.concat([decipher.update(buffer.subarray(12, -16)), decipher.final()]).toString('utf8')
    }
  })
}
