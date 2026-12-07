// Compatibility with legacy upstream pass-enc.js, not cryptographic encryption.
export function storedBookmarkPassword (row) {
  const password = row?.password
  if (!row?.passwordEncrypted || typeof password !== 'string') return password
  return password.split('').map((char, i) => String.fromCharCode((char.charCodeAt(0) - i - 1 + 65536) % 65536)).join('')
}
