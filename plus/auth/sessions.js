import { randomBytes } from 'node:crypto'

// Internal session/ownership boundary for the future restricted dispatcher.
// Only trusted server authentication code may call issue after all factors
// pass. Never register issue as a public RPC or accept a principal from JSON.
export function createAccountSessions ({ accounts, policy, idleMs = 30 * 60000, lifetimeMs = 12 * 3600000, clock = Date.now, maxSessions = 1024 } = {}) {
  if (typeof accounts?.isCurrent !== 'function' || typeof policy?.canAccess !== 'function') throw new TypeError('Account and policy checks required')
  const sessions = new Map()
  function revoke (id) {
    const entry = sessions.get(id)
    if (!entry) return
    sessions.delete(id)
    for (const { close } of entry.resources.values()) {
      try { close() } catch { /* revoke remains effective */ }
    }
    entry.resources.clear()
  }
  function lookup (id, origin, touch = true) {
    const entry = sessions.get(id)
    if (!entry || entry.origin !== origin) return null
    const now = clock()
    if (now >= entry.expires || now >= entry.lastUsed + idleMs || !accounts.isCurrent(entry.principal)) {
      revoke(id)
      return null
    }
    if (touch) entry.lastUsed = now
    return entry
  }
  async function allowed (id, origin, action, resourceId, touch = true) {
    const entry = lookup(id, origin, touch)
    if (!entry) return false
    try {
      return await policy.canAccess(entry.principal, action, resourceId) === true && lookup(id, origin, false) === entry
    } catch { return false }
  }
  return Object.freeze({
    issue (principal, origin, bypassIp = null) {
      if (!accounts.isCurrent(principal) || typeof origin !== 'string' || !URL.canParse(origin) || new URL(origin).origin !== origin || !/^https?:/.test(origin)) throw new Error('Invalid authenticated principal')
      for (const [id, entry] of sessions) lookup(id, entry.origin, false)
      if (sessions.size >= maxSessions) throw new Error('Session capacity reached')
      const id = randomBytes(32).toString('hex')
      const now = clock()
      sessions.set(id, { principal: Object.freeze({ id: principal.id, version: principal.version, active: true }), origin, bypassIp, expires: now + lifetimeMs, lastUsed: now, resources: new Map() })
      return id
    },
    checkIp (id, origin, matchedIp) {
      const entry = lookup(id, origin, false)
      if (!entry) return false
      if (entry.bypassIp && entry.bypassIp !== matchedIp) {
        revoke(id)
        return false
      }
      return true
    },
    principal (id, origin, touch = true) {
      return lookup(id, origin, touch)?.principal || null
    },
    allowed,
    async attach (id, origin, resourceId, handleId, close) {
      const entry = lookup(id, origin)
      if (!entry || typeof handleId !== 'string' || !handleId || typeof close !== 'function' || entry.resources.size >= 128 || entry.resources.has(handleId)) return false
      if (!await allowed(id, origin, 'resource:connect', resourceId) || lookup(id, origin, false) !== entry || entry.resources.has(handleId) || entry.resources.size >= 128) return false
      entry.resources.set(handleId, { resourceId, close })
      return true
    },
    owns (id, origin, handleId, touch = true) {
      return lookup(id, origin, touch)?.resources.has(handleId) === true
    },
    async authorizeHandle (id, origin, handleId, action, touch = true) {
      const entry = lookup(id, origin, touch)
      const handle = entry?.resources.get(handleId)
      if (!handle || !['terminal:input', 'sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete'].includes(action)) return false
      // Recheck on concurrent policy changes before treating a denial as
      // final. A transient revision conflict must not detach an unrelated
      // resource, and an unstable policy must never authorize an operation.
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = policy.read?.().revision
        const connect = await allowed(id, origin, 'resource:connect', handle.resourceId, touch)
        const permitted = connect && await allowed(id, origin, action, handle.resourceId, touch)
        if (lookup(id, origin, false)?.resources.get(handleId) !== handle) return false
        if (policy.read?.().revision !== revision) continue
        if (!connect) {
          // A resource grant is not an account-wide login grant.
          entry.resources.delete(handleId)
          try { handle.close() } catch { /* ownership removed */ }
        }
        return permitted
      }
      return false
    },
    detach (id, origin, handleId) {
      const entry = lookup(id, origin)
      if (!entry) return false
      const handle = entry.resources.get(handleId)
      if (!handle) return false
      entry.resources.delete(handleId)
      try { handle.close() } catch { /* ownership removed */ }
      return true
    },
    revoke,
    revokeAccount (accountId) {
      for (const [id, entry] of sessions) if (entry.principal.id === accountId) revoke(id)
    },
    // Global security settings or member-mode changes still revoke all sessions.
    revokeAll () { for (const id of sessions.keys()) revoke(id) }
  })
}
