import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { bookmarkResourceId } from './bookmark-management.js'
import { versionBookmarkWrite } from './bookmark-revision.js'
import { storedBookmarkPassword } from './stored-password.js'
import { bookmarkRoles, createBookmarkScope } from './bookmark-roles.js'

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const text = (v, max) => typeof v === 'string' && Buffer.byteLength(v) <= max && !v.includes(String.fromCharCode(0))
function supported (row) {
  return row && (!row.type || row.type === 'ssh') && row.authType !== 'profiles' && !row.profile && !row.proxy && !row.proxyCommand && !row.privateKeyPath && !row.certificate && !row.certificatePath && !row.agentForward && !row.x11 && !row.connectionHoppings?.length && !row.sshTunnels?.length
}
export function makeMemberBookmark (input, previous) {
  if (!exact(input, ['title', 'host', 'port', 'username', 'authType', 'password', 'privateKey', 'passphrase'])) throw new TypeError('Invalid bookmark fields')
  const { title, host, port, username, authType, password, privateKey, passphrase } = input
  if (!text(title, 200) || !title.trim() || !text(host, 253) || !host || (!isIP(host) && !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) ||
      !Number.isInteger(port) || port < 1 || port > 65535 || !text(username, 256) || !username.trim() || !['password', 'privateKey'].includes(authType) ||
      !text(password, 65536) || !text(privateKey, 65536) || !text(passphrase, 65536)) throw new TypeError('Invalid SSH connection')
  if (previous && !supported(previous)) throw new TypeError('Advanced bookmarks require administrator editing')
  const sameEndpoint = previous && previous.host === host && Number(previous.port || 22) === port && previous.username === username
  const existingAuth = previous?.authType || (previous?.privateKey && !previous?.password ? 'privateKey' : 'password')
  const preserve = sameEndpoint && existingAuth === authType && !password && !privateKey && !passphrase
  if ((authType === 'password' && (privateKey || passphrase)) || (authType === 'privateKey' && password)) throw new TypeError('Invalid credential type')
  const credential = preserve ? (authType === 'password' ? storedBookmarkPassword(previous) : previous[authType]) : input[authType]
  if (!text(credential, 65536) || !credential) throw new TypeError('Provide credentials for the selected endpoint')
  const value = {
    // Preserve original settings only for an unchanged, supported endpoint.
    ...(sameEndpoint ? previous : {}),
    _id: previous?._id || randomUUID(),
    type: 'ssh',
    title: title.trim(),
    host,
    port,
    username,
    authType,
    password: authType === 'password' ? credential : '',
    privateKey: authType === 'privateKey' ? credential : '',
    passphrase: authType === 'privateKey' ? (preserve ? previous.passphrase || '' : passphrase) : '',
    useSshAgent: false,
    agentForward: false,
    x11: false,
    enableSsh: previous ? previous.enableSsh !== false : true,
    enableSftp: previous ? previous.enableSftp !== false : true,
    passwordEncrypted: false,
    term: previous?.term || 'xterm-256color'
  }
  return versionBookmarkWrite('bookmarks', 'insert', [value], true)[0]
}
export function createMemberBookmarkEditor (dbAction, bookmarkWrite, grantKey) {
  let writing = false
  return async function edit (operation, body, { accounts, policy, sessions, sid, origin, principal, enabled }) {
    if (writing) throw new Error('Concurrent bookmark edit')
    if (typeof bookmarkWrite !== 'function') throw new Error('Atomic database writes unavailable')
    writing = true
    try {
      const creating = operation === 'create'
      if (creating ? !exact(body, ['connection']) : !exact(body, operation === 'delete' ? ['bookmarkId', 'resourceId'] : ['bookmarkId', 'resourceId', 'connection'])) throw new TypeError('Invalid bookmark mutation')
      const revision = policy.read().revision
      let previous = null
      if (!creating) {
        if (typeof body.bookmarkId !== 'string' || body.bookmarkId.length > 256 || !body.bookmarkId) throw new TypeError('Invalid bookmark ID')
        previous = await dbAction('bookmarks', 'findOne', { _id: body.bookmarkId })
        if (!previous || (previous.type && previous.type !== 'ssh') || !previous.host || bookmarkResourceId(previous, grantKey) !== body.resourceId) throw new Error('Bookmark changed')
        if (!await policy.canAccess(principal, 'resource:view', body.resourceId) || !await policy.canAccess(principal, 'resource:' + operation, body.resourceId)) throw new Error('Bookmark permission denied')
      } else if (!await policy.canAccess(principal, 'resource:create', createBookmarkScope)) throw new Error('Bookmark creation denied')
      const next = operation === 'delete' ? null : makeMemberBookmark(body.connection, previous)
      const id = next?._id || previous._id
      const snap = policy.read()
      if (snap.revision !== revision || (!creating && snap.value.grants.some(g => g.kind === 'role' && g.resourceId === body.resourceId))) throw new Error('Policy changed or inherited grant')
      const guard = () => enabled() && accounts.isCurrent(principal) && !!sessions.principal(sid, origin, false) && policy.read().revision === revision
      const otherGrantsRevoked = creating ? 0 : new Set(snap.value.grants.filter(g => g.resourceId === body.resourceId && g.kind === 'user' && g.id !== principal.id).map(g => g.id)).size
      const grants = snap.value.grants.filter(g => creating || g.resourceId !== body.resourceId)
      if (next) {
        const resourceId = bookmarkResourceId(next, grantKey)
        const actions = creating ? bookmarkRoles.editor : snap.value.grants.filter(g => g.kind === 'user' && g.id === principal.id && g.resourceId === body.resourceId).map(g => g.action)
        for (const action of actions) grants.push({ kind: 'user', id: principal.id, resourceId, action })
      }
      // The original bookmark, group membership and permission snapshot commit
      // together using SQLite's attached-database rollback-journal transaction.
      const prepared = await policy.prepareAtomicWrite(revision, { memberships: snap.value.memberships, grants })
      try {
        await bookmarkWrite(id, previous, next, guard, creating ? { id: 'plus-member-' + principal.id, title: 'User · ' + accounts.get(principal.id).name } : undefined, prepared)
      } catch (cause) {
        const error = new Error('Atomic bookmark write failed: ' + cause.message, { cause })
        error.code = /conflict/i.test(cause.message) ? 'bookmark-conflict' : 'bookmark-storage-failure'
        throw error
      }
      return { ok: true, needsReauthorization: otherGrantsRevoked > 0, editorGrantMigrated: !!next, otherGrantsRevoked }
    } finally { writing = false }
  }
}
