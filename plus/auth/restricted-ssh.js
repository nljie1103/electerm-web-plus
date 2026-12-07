// Internal restricted SSH transport. It never accepts a host, username,
// credential, command-to-execute or filesystem path from the browser.
// It is NOT registered with the legacy process-global dispatcher.
import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import ssh2 from '@electerm/ssh2'
import { checkKnownHosts, normalizeHost } from '../../src/app/server/ssh-known-hosts.js'
import { storedBookmarkPassword } from './stored-password.js'
import { bookmarkResourceId } from './bookmark-management.js'

const { Client } = ssh2
const idValid = id => typeof id === 'string' && /^bm_[a-f0-9]{64}_[a-f0-9]{48}$/.test(id)
const bookmarkIdValid = id => typeof id === 'string' && id.length > 0 && id.length <= 256
const validSize = (cols, rows) => Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && cols <= 500 && rows >= 1 && rows <= 300
const bytes = (value, max) => typeof value === 'string' && Buffer.byteLength(value) <= max && !value.includes(String.fromCharCode(0))

function connectionOptions (row) {
  if (!row || (row.type && row.type !== 'ssh') ||
    row.profile || row.authType === 'profiles' || row.proxy || row.proxyCommand || row.privateKeyPath ||
    row.certificate || row.certificatePath || row.agentForward || row.x11 ||
    row.connectionHoppings?.length || row.sshTunnels?.length) throw new Error('Unsupported restricted SSH bookmark')
  const host = normalizeHost(row.host)
  if (!host || (!isIP(host) && (host.length > 253 || !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))))) throw new Error('Invalid SSH host')
  const port = row.port === undefined || row.port === '' ? 22 : Number(row.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !bytes(row.username, 256) || !row.username.trim()) throw new Error('Invalid SSH endpoint')
  const options = { host, port, username: row.username, readyTimeout: 15000, keepaliveInterval: 15000, keepaliveCountMax: 2 }
  const password = storedBookmarkPassword(row)
  if (row.authType !== 'privateKey' && bytes(password, 65536) && password) options.password = password
  if (row.authType !== 'password' && bytes(row.privateKey, 65536) && row.privateKey) {
    options.privateKey = row.privateKey
    if (row.passphrase !== undefined && row.passphrase !== '') {
      if (!bytes(row.passphrase, 65536)) throw new Error('Invalid key passphrase')
      options.passphrase = row.passphrase
    }
  }
  if (!options.password && !options.privateKey) throw new Error('Missing stored SSH credentials')
  return options
}

export function createRestrictedSsh ({ dbAction, grantKey, sessions, policy, knownHostsPath, createClient = () => new Client(), maxConnections = 64, getMaxConnections = () => maxConnections, pollMs = 1000, openTimeoutMs = 20000 } = {}) {
  if (typeof dbAction !== 'function' || !Buffer.isBuffer(grantKey) || grantKey.length !== 32 || typeof sessions?.attach !== 'function' || typeof policy?.read !== 'function' || typeof getMaxConnections !== 'function' || !Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 256 || !Number.isInteger(pollMs) || pollMs < 50 || pollMs > 5000 || !Number.isInteger(openTimeoutMs) || openTimeoutMs < 50 || openTimeoutMs > 60000) throw new TypeError('Restricted SSH dependencies required')
  const handles = new Map()
  async function currentBookmark (bookmarkId, resourceId) {
    const row = await dbAction('bookmarks', 'findOne', { _id: bookmarkId })
    if (!row || row._id !== bookmarkId || bookmarkResourceId(row, grantKey) !== resourceId) return null
    return row
  }
  async function current (entry, touch) {
    const owned = () => !entry.closed && handles.get(entry.id) === entry &&
      sessions.owns(entry.sessionId, entry.origin, entry.id, false)
    // A global revision is only a consistency fence for this check, not a
    // lifetime binding. Re-evaluate the actual resource and capabilities.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!owned()) return false
      const revision = policy.read().revision
      const fileAction = entry.fileAction
      const required = ['resource:view', 'resource:connect']
      if (entry.terminalEnabled) required.push('terminal:input')
      if (entry.sftpEnabled) required.push('sftp:list')
      if (fileAction && !required.includes(fileAction)) required.push(fileAction)
      let allowed = !!await currentBookmark(entry.bookmarkId, entry.resourceId)
      for (const action of required) {
        if (!allowed) break
        allowed = await sessions.allowed(entry.sessionId, entry.origin, action, entry.resourceId, touch)
      }
      if (!owned()) return false
      if (policy.read().revision !== revision || entry.fileAction !== fileAction) continue
      return allowed
    }
    return false
  }
  function close (entry, graceful = false) {
    if (entry.closed) return
    entry.closed = true
    entry.graceful = graceful
    handles.delete(entry.id)
    clearInterval(entry.timer)
    clearTimeout(entry.openTimer)
    entry.rejectOpen?.(new Error('SSH connection closed'))
    try { entry.stream?.destroy() } catch { /* transport cleanup */ }
    try { entry.client?.destroy() } catch { /* transport cleanup */ }
    sessions.detach(entry.sessionId, entry.origin, entry.id)
    try { entry.onClose(graceful) } catch { /* notification is not the boundary */ }
  }
  async function checked (entry, touch = false) {
    try {
      if (await current(entry, touch)) return true
    } catch { /* fail closed */ }
    close(entry)
    return false
  }
  async function open ({ sessionId, origin, bookmarkId, resourceId, cols = 80, rows = 24, mode = 'auto', onData, onClose }) {
    if (!['auto', 'ssh', 'sftp'].includes(mode) || !bookmarkIdValid(bookmarkId) || !idValid(resourceId) || !validSize(cols, rows) || typeof onData !== 'function' || typeof onClose !== 'function' || handles.size >= getMaxConnections()) throw new Error('SSH connection denied')
    const revision = policy.read().revision
    if (!await sessions.allowed(sessionId, origin, 'resource:view', resourceId) ||
      !await sessions.allowed(sessionId, origin, 'resource:connect', resourceId)) throw new Error('SSH connection denied')
    const row = await currentBookmark(bookmarkId, resourceId)
    if (!row) throw new Error('SSH connection denied')
    const options = connectionOptions(row)
    const terminalEnabled = mode !== 'sftp' && row.enableSsh !== false && await sessions.allowed(sessionId, origin, 'terminal:input', resourceId)
    const sftpEnabled = mode !== 'ssh' && row.enableSftp !== false && await sessions.allowed(sessionId, origin, 'sftp:list', resourceId)
    if (!terminalEnabled && !sftpEnabled) throw new Error('SSH connection denied')
    if (handles.size >= getMaxConnections() || policy.read().revision !== revision) throw new Error('SSH connection denied')
    const id = randomUUID()
    const entry = { id, sessionId, origin, bookmarkId, resourceId, onClose, closed: false, terminalEnabled, sftpEnabled }
    handles.set(id, entry)
    try {
      if (!await sessions.attach(sessionId, origin, resourceId, id, () => close(entry))) throw new Error('SSH connection denied')
      if (!await checked(entry)) throw new Error('SSH connection denied')
      const client = createClient()
      entry.client = client
      entry.timer = setInterval(async () => {
        if (entry.checking || entry.closed) return
        entry.checking = true
        try { await checked(entry) } finally { entry.checking = false }
      }, pollMs).unref()
      await new Promise((resolve, reject) => {
        entry.rejectOpen = reject
        entry.openTimer = setTimeout(() => { reject(new Error('SSH setup timed out')); close(entry) }, openTimeoutMs).unref()
        client.on('error', () => { reject(new Error('SSH connection failed')); close(entry) })
        client.once('close', () => { reject(new Error('SSH connection closed')); close(entry) })
        client.once('ready', async () => {
          if (!await checked(entry)) return reject(new Error('SSH authorization changed'))
          if (!entry.terminalEnabled) { entry.rejectOpen = null; resolve(); return }
          client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
            if (err || entry.closed) {
              stream?.destroy()
              reject(new Error('SSH shell failed'))
              return close(entry)
            }
            entry.stream = stream
            stream.on('error', () => close(entry))
            stream.on('close', () => close(entry, !entry.rejectOpen))
            stream.on('data', chunk => {
              if (entry.closed) return
              try { onData(Buffer.from(chunk)) } catch { close(entry) }
            })
            stream.stderr?.on('data', chunk => {
              if (entry.closed) return
              try { onData(Buffer.from(chunk)) } catch { close(entry) }
            })
            entry.rejectOpen = null
            resolve()
          })
        })
        // Only reuse explicitly trusted keys from the existing administrator
        // known_hosts. No trust-on-first-use or prompts from restricted users.
        client.connect({
          ...options,
          hostVerifier: (hostKey, verify) => {
            checkKnownHosts({ host: options.host, port: options.port, hostKey, knownHostsPath }).then(result => verify(!entry.closed && result.status === 'match'), () => verify(false))
          }
        })
      })
      clearTimeout(entry.openTimer)
      if (!await checked(entry)) {
        const drainRevision = policy.read().revision
        if (!entry.graceful ||
          !await sessions.allowed(sessionId, origin, 'resource:view', resourceId, false) ||
          !await sessions.allowed(sessionId, origin, 'resource:connect', resourceId, false) ||
          !await sessions.allowed(sessionId, origin, 'terminal:input', resourceId, false) ||
          !await currentBookmark(bookmarkId, resourceId) ||
          !sessions.principal(sessionId, origin, false) ||
          policy.read().revision !== drainRevision) throw new Error('SSH authorization changed')
      }
      return id
    } catch {
      close(entry)
      throw new Error('SSH connection failed or denied')
    }
  }
  function owned (sessionId, origin, id) {
    const entry = handles.get(id)
    return entry?.sessionId === sessionId && entry.origin === origin ? entry : null
  }
  async function fileOperation (sessionId, origin, id, action, path, data) {
    const entry = owned(sessionId, origin, id)
    if (!entry || !entry.sftpEnabled || entry.fileBusy || !bytes(path, 4096) || !path || !await checked(entry, true) ||
      !await sessions.authorizeHandle(sessionId, origin, id, 'sftp:list') ||
      !await sessions.authorizeHandle(sessionId, origin, id, action)) throw new Error('SFTP permission denied')
    if (entry.closed || entry.fileBusy) throw new Error('SFTP unavailable')
    entry.fileBusy = true
    entry.fileAction = action
    let sftp
    let timer
    const call = (fn, ...args) => new Promise((resolve, reject) => fn(...args, (err, result) => err ? reject(err) : resolve(result)))
    try {
      const result = await Promise.race([
        (async () => {
          sftp = await call(entry.client.sftp.bind(entry.client))
          if (entry.closed || !await checked(entry) || !await sessions.authorizeHandle(sessionId, origin, id, action, false)) throw new Error('SFTP permission denied')
          if (action === 'sftp:list') {
            const list = await call(sftp.readdir.bind(sftp), path)
            if (!Array.isArray(list) || list.length > 5000) throw new Error('Directory too large')
            return list.map(item => ({ name: String(item.filename).slice(0, 1024), directory: item.attrs.isDirectory(), size: item.attrs.size, modified: item.attrs.mtime }))
          }
          if (action === 'sftp:download') {
            const attrs = await call(sftp.stat.bind(sftp), path)
            if (!attrs.isFile() || attrs.size > 1024 * 1024) throw new Error('File too large or not a regular file')
            if (!await checked(entry)) throw new Error('SFTP permission changed')
            const chunks = []
            let total = 0
            const stream = sftp.createReadStream(path)
            for await (const chunk of stream) {
              total += chunk.length
              if (total > 1024 * 1024) { stream.destroy(); throw new Error('File too large') }
              chunks.push(chunk)
            }
            return { data: Buffer.concat(chunks).toString('base64') }
          }
          if (action === 'sftp:upload') {
            if (typeof data !== 'string' || data.length > 1398104 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('Invalid upload')
            const buffer = Buffer.from(data, 'base64')
            if (buffer.length > 1024 * 1024 || buffer.toString('base64') !== data) throw new Error('Invalid upload')
            await call(sftp.writeFile.bind(sftp), path, buffer, { flag: 'wx', mode: 0o600 })
            return { ok: true }
          }
          if (action === 'sftp:delete') {
            await call(sftp.unlink.bind(sftp), path)
            return { ok: true }
          }
          throw new Error('Unknown SFTP operation')
        })(),
        new Promise((resolve, reject) => { timer = setTimeout(() => { close(entry); reject(new Error('SFTP timeout')) }, 15000).unref() })
      ])
      if (!await checked(entry) || !await sessions.authorizeHandle(sessionId, origin, id, action, false)) throw new Error('SFTP permission changed')
      return result
    } finally {
      clearTimeout(timer)
      entry.fileBusy = false
      entry.fileAction = null
      try { sftp?.end() } catch { /* cleanup */ }
    }
  }
  return Object.freeze({
    open,
    fileOperation,
    async active (sessionId, origin, id) {
      const entry = owned(sessionId, origin, id)
      return !!entry && await checked(entry)
    },
    async input (sessionId, origin, id, data) {
      const entry = owned(sessionId, origin, id)
      if (!entry?.terminalEnabled || typeof data !== 'string' || Buffer.byteLength(data) > 16384 || !await checked(entry, true) || !entry.stream) return false
      if (entry.stream.writableLength > 65536) { close(entry); return false }
      entry.stream.write(data)
      return true
    },
    async resize (sessionId, origin, id, cols, rows) {
      const entry = owned(sessionId, origin, id)
      if (!entry?.terminalEnabled || !validSize(cols, rows) || !await checked(entry, true) || !entry.stream) return false
      entry.stream.setWindow(rows, cols, 0, 0)
      return true
    },
    disconnect (sessionId, origin, id) {
      const entry = owned(sessionId, origin, id)
      if (!entry) return false
      close(entry)
      return true
    },
    closeAll () { for (const entry of handles.values()) close(entry) }
  })
}
