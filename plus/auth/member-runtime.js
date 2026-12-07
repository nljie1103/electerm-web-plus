import { openNativeProfiles, nativeBookmarkProjection } from './native-profile.js'
// A separate restricted member application. No member cookie is accepted
// by the administrator's legacy HTTP, WebSocket or global RPC dispatchers.
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'
import { createIpSource } from '../security/ip-whitelist.js'
import { createAccountSessions } from './sessions.js'
import { openPolicyStore } from './policy-store.js'
import { createBookmarkCatalog, loadBookmarkGrantKey } from './bookmark-management.js'
import { createRestrictedSsh } from './restricted-ssh.js'
import { createMemberBookmarkEditor } from './member-bookmarks.js'
import { createBookmarkScope } from './bookmark-roles.js'
import { openMemberFactors } from './member-factors.js'

const path = '/api/plus/member'
const cookie = 'electerm_member'
const challengeCookie = 'electerm_member_challenge'
const minute = 60000
const token = () => randomBytes(32).toString('hex')
const flag = value => ['1', 'true'].includes(value)
const uuid = value => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key))
const getCookie = (req, name) => (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))?.slice(name.length + 1)

export function mountMemberRuntime (app, auth, directory, accountStore, dbAction, env, basePath = '', { runtimeFactory = createRestrictedSsh, mfaOptions, bookmarkWrite, bookmarkWriteAvailable = async () => !!bookmarkWrite, terminalLeaseMs = 120000 } = {}) {
  if (!directory || !accountStore) return null
  if (!Number.isInteger(terminalLeaseMs) || terminalLeaseMs < 100 || terminalLeaseMs > 600000) throw new TypeError('Invalid terminal lease')
  const maxConnections = Number(env.PLUS_MAX_CONNECTIONS || 64)
  const maxPerAccount = Number(env.PLUS_MAX_CONNECTIONS_PER_ACCOUNT || 4)
  if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 256 ||
      !Number.isInteger(maxPerAccount) || maxPerAccount < 1 || maxPerAccount > 16) throw new Error('Invalid member connection limits')
  const modeFile = resolve(directory, 'member-mode.json')
  let enabled = false
  if (existsSync(modeFile)) {
    const stat = lstatSync(modeFile)
    if (!stat.isFile() || (stat.mode & 0o077)) throw new Error('Private member mode file required')
    const saved = JSON.parse(readFileSync(modeFile, 'utf8'))
    if (!exact(saved, ['enabled']) || typeof saved.enabled !== 'boolean') throw new Error('Invalid member mode file')
    enabled = saved.enabled
  }
  const dataDirectory = resolve(directory, 'multi-user')
  let opening
  const stores = () => {
    opening ??= (async () => {
      const accounts = await accountStore()
      const grantKey = loadBookmarkGrantKey(dataDirectory)
      const policy = openPolicyStore(dataDirectory, { accounts })
      const factors = openMemberFactors(dataDirectory, grantKey)
      const sessions = createAccountSessions({ accounts, policy })
      const catalog = createBookmarkCatalog(dbAction, grantKey)
      const runtime = runtimeFactory({ dbAction, grantKey, sessions, policy, maxConnections })
      const nativeProfiles = openNativeProfiles(dataDirectory)
      return { accounts, policy, factors, sessions, catalog, runtime, nativeProfiles, edit: createMemberBookmarkEditor(dbAction, bookmarkWrite, grantKey) }
    })().catch(err => { opening = undefined; throw err })
    return opening
  }
  let mfa
  let epoch = 0
  const securityState = {}
  const pending = new Map()
  const enrollments = new Map()
  const failures = new Map()
  const loginPending = new Map()
  const terminals = new Map()
  const ipSource = createIpSource(env)
  // Use the live administrator policy and its trusted IP resolver, not a second whitelist.
  const whitelistIp = req => {
    const status = auth.ipWhitelistStatus(req)
    return status.matched ? status.currentIp : null
  }
  const requireTotp = () => flag(env.ENABLE_EMAIL_2FA) || flag(env.ENABLE_TOTP)
  function captchaEngine () {
    mfa ??= createLoginMfa({ ...env, ENABLE_EMAIL_2FA: '0', ENABLE_TOTP: '0' }, { ...mfaOptions, securityState })
    return mfa
  }
  function invalidate () {
    epoch++
    mfa = undefined
    pending.clear()
    enrollments.clear()
    if (opening) opening.then(({ sessions, runtime }) => { sessions.revokeAll(); runtime.closeAll() }).catch(() => {})
    for (const entry of terminals.values()) { clearTimeout(entry.drainTimer); clearTimeout(entry.leaseTimer) }
    terminals.clear()
  }
  function persistMode (value) {
    const temp = modeFile + '.' + token()
    try {
      writeFileSync(temp, JSON.stringify({ enabled: value }), { flag: 'wx', mode: 0o600 })
      renameSync(temp, modeFile)
    } finally { if (existsSync(temp)) unlinkSync(temp) }
    enabled = value
    invalidate()
  }
  const protect = auth.requireManagementSession
  const safe = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try { await fn(req, res) } catch { if (!res.headersSent) res.sendStatus(503) }
  }
  const member = fn => safe(async (req, res) => {
    if (!enabled) return res.sendStatus(404)
    if (!auth.validOrigin(req)) return res.sendStatus(403)
    if (auth.hasAdminSession(req)) return res.status(409).json({ error: 'admin-session-active' })
    if (!req.is('application/json')) return res.sendStatus(415)
    await fn(req, res, await stores())
  })
  const options = req => ({ httpOnly: true, sameSite: 'strict', secure: req.headers.origin.startsWith('https://'), path: basePath + path })
  const modeInfo = () => ({ enabled, requiresTotp: requireTotp() })
  app.get('/api/plus/member-mode', protect, safe((req, res) => res.json(modeInfo())))
  app.put('/api/plus/member-mode', protect, safe(async (req, res) => {
    if (!req.is('application/json') || !exact(req.body, ['enabled']) || typeof req.body.enabled !== 'boolean') return res.sendStatus(400)
    if (req.body.enabled) { await stores(); captchaEngine() }
    persistMode(req.body.enabled)
    res.json(modeInfo())
  }))
  app.get('/api/plus/member-factors/:id', protect, safe(async (req, res) => {
    const { accounts, factors } = await stores()
    if (!uuid(req.params.id) || !accounts.get(req.params.id)) return res.sendStatus(404)
    res.json({ enrolled: factors.has(req.params.id), required: requireTotp() })
  }))
  app.post('/api/plus/member-factors/:id', protect, safe(async (req, res) => {
    if (!req.is('application/json') || !exact(req.body, ['action'])) return res.sendStatus(400)
    const { accounts, factors, sessions } = await stores()
    const account = accounts.get(req.params.id)
    if (!account?.active) return res.sendStatus(404)
    if (req.body.action === 'remove') {
      if (requireTotp()) return res.sendStatus(409)
      factors.remove(account.id)
      sessions.revokeAccount(account.id)
      for (const [id, entry] of pending) if (entry.account.id === account.id) pending.delete(id)
      enrollments.delete(account.id)
      return res.json({ enrolled: false, required: requireTotp() })
    }
    if (req.body.action !== 'start') return res.sendStatus(400)
    for (const [id, row] of enrollments) if (row.expires <= Date.now()) enrollments.delete(id)
    if (enrollments.size >= 1024 && !enrollments.has(account.id)) return res.sendStatus(429)
    const secret = factors.generate()
    const id = token()
    enrollments.set(account.id, { id, secret, expires: Date.now() + 5 * minute, version: account.version, attempts: 0 })
    res.json({ id, secret, expiresInMs: 5 * minute })
  }))
  app.put('/api/plus/member-factors/:id', protect, safe(async (req, res) => {
    if (!req.is('application/json') || !exact(req.body, ['id', 'code'])) return res.sendStatus(400)
    const { accounts, factors, sessions } = await stores()
    const account = accounts.get(req.params.id)
    const entry = enrollments.get(req.params.id)
    if (!account?.active || !entry || entry.id !== req.body.id || entry.expires <= Date.now() || entry.version !== account.version) return res.sendStatus(409)
    if (++entry.attempts > 5) { enrollments.delete(account.id); return res.sendStatus(429) }
    const step = factors.check(entry.secret, req.body.code)
    if (step === null) return res.sendStatus(401)
    factors.save(account.id, entry.secret, step)
    enrollments.delete(account.id)
    sessions.revokeAccount(account.id)
    for (const [id, entry] of pending) if (entry.account.id === account.id) pending.delete(id)
    res.json({ enrolled: true, required: requireTotp() })
  }))
  app.post(path + '/captcha', member((req, res) => {
    if (whitelistIp(req)) return res.json({ type: 'none', ipWhitelisted: true })
    const engine = captchaEngine()
    if (engine.type === 'none') return engine.challenge(req, res)
    const existing = getCookie(req, challengeCookie)
    const browser = /^[a-f0-9]{64}$/.test(existing || '') ? existing : token()
    res.cookie(challengeCookie, browser, { ...options(req), maxAge: 30 * minute })
    return engine.challenge(req, res, browser)
  }))
  app.post(path + '/captcha/verify', member(async (req, res) => {
    const engine = captchaEngine()
    const result = await engine.verifyCaptchaPart(req, Date.now())
    if (!enabled || engine !== mfa) return res.sendStatus(409)
    const { status, ...data } = result
    res.status(status).json(data)
  }))
  function issue (req, res, sessions, account, bypassIp = null) {
    sessions.revoke(getCookie(req, cookie))
    res.cookie(cookie, sessions.issue(account, req.headers.origin, bypassIp), options(req)).json({ ok: true })
  }
  app.post(path + '/login', member((auth.guardLogin || (fn => fn))(async (req, res, { accounts, factors, sessions }) => {
    const now = Date.now()
    const ip = ipSource.resolve(req) || req.socket.remoteAddress
    const generation = epoch
    for (const [key, row] of failures) if (row.until <= now) failures.delete(key)
    for (const [key, row] of pending) if (row.expires <= now) pending.delete(key)
    const failure = failures.get(ip)
    if (failure?.retry > now || (!failure && failures.size >= 4096)) return res.set('Retry-After', '10').sendStatus(429)
    const fail = reason => {
      const count = (failures.get(ip)?.count || 0) + 1
      failures.set(ip, { count, until: now + 15 * minute, retry: now + (count < 5 ? 0 : Math.min(60, 2 ** Math.min(6, count - 5)) * 1000) })
      console.warn('[member-auth] login rejected:', reason)
      return res.status(401).json({ error: reason })
    }
    if (req.body?.challengeId !== undefined) {
      const entry = pending.get(req.body.challengeId)
      if (!entry || entry.expires <= now || entry.origin !== req.headers.origin || entry.ip !== ip || entry.browser !== getCookie(req, challengeCookie) || !accounts.isCurrent(entry.account)) return fail('member-challenge-expired')
      if (!factors.verify(entry.account.id, req.body.code, now)) return fail('member-totp-invalid')
      pending.delete(req.body.challengeId)
      failures.delete(ip)
      return issue(req, res, sessions, entry.account)
    }
    if (typeof req.body?.username !== 'string' || typeof req.body?.password !== 'string' || Buffer.byteLength(req.body.password) > 1024) return fail('member-credentials-invalid')
    const engine = captchaEngine()
    const bypassIp = whitelistIp(req)
    if (!bypassIp && !await engine.verifyCaptcha(req, now)) return fail('member-captcha-invalid')
    let account
    // Bound queued credentials globally and per source; do not weaken the
    // existing CAPTCHA and failure backoff when draining the queue.
    if ((loginPending.get(ip) || 0) >= 128 || (!loginPending.has(ip) && loginPending.size >= 256)) return res.set('Retry-After', '2').status(429).json({ error: 'member-login-busy', captchaConsumed: !bypassIp && engine.type !== 'none' })
    loginPending.set(ip, (loginPending.get(ip) || 0) + 1)
    try {
      account = await accounts.authenticate(req.body.username, req.body.password, () => !res.destroyed && enabled && generation === epoch && !(failures.get(ip)?.retry > Date.now()))
    } catch { return res.set('Retry-After', '2').status(429).json({ error: 'member-login-busy', captchaConsumed: !bypassIp && engine.type !== 'none' }) } finally {
      const count = loginPending.get(ip) - 1
      if (count) loginPending.set(ip, count)
      else loginPending.delete(ip)
    }
    if (!enabled || generation !== epoch || engine !== mfa) return res.sendStatus(409)
    if (!account || !accounts.isCurrent(account)) return fail('member-credentials-invalid')
    if (bypassIp) {
      if (whitelistIp(req) !== bypassIp) return res.sendStatus(409)
      if (!auth.auditWhitelistLogin()) return res.sendStatus(503)
      failures.delete(ip)
      return issue(req, res, sessions, account, bypassIp)
    }
    if (factors.has(account.id)) {
      if (pending.size >= 1024) return res.set('Retry-After', '2').status(429).json({ error: 'member-login-busy', captchaConsumed: engine.type !== 'none' })
      const browser = getCookie(req, challengeCookie) || token()
      res.cookie(challengeCookie, browser, { ...options(req), maxAge: 5 * minute })
      const challengeId = token()
      pending.set(challengeId, { account, origin: req.headers.origin, ip, browser, expires: now + 5 * minute })
      return res.json({ totp: true, challengeId, expiresInMs: Math.max(0, now + 5 * minute - Date.now()) })
    }
    if (requireTotp()) return res.status(409).json({ error: 'totp-enrollment-required' })
    failures.delete(ip)
    issue(req, res, sessions, account)
  })))
  const authorized = (fn, touch = true) => member(async (req, res, state) => {
    const sid = getCookie(req, cookie)
    const origin = req.headers.origin
    if (!state.sessions.checkIp(sid, origin, whitelistIp(req))) return res.sendStatus(401)
    const principal = state.sessions.principal(sid, origin, touch)
    if (!principal || !enabled) return res.sendStatus(401)
    await fn(req, res, { ...state, sid, origin, principal })
  })
  async function memberInventory ({ accounts, policy, sessions, catalog, sid, origin, principal }) {
    const revision = policy.read().revision
    const inventory = await catalog()
    const bookmarks = []
    const writable = await bookmarkWriteAvailable()
    const canCreate = writable && await policy.canAccess(principal, 'resource:create', createBookmarkScope)
    for (const row of inventory.bookmarks) {
      if (!await policy.canAccess(principal, 'resource:view', row.resourceId)) continue
      const canConnect = await policy.canAccess(principal, 'resource:connect', row.resourceId)
      const terminal = canConnect && row.supportsTerminal && await policy.canAccess(principal, 'terminal:input', row.resourceId)
      const sftp = []
      for (const action of ['sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete']) {
        if (canConnect && row.supportsSftp && await policy.canAccess(principal, action, row.resourceId)) sftp.push(action)
      }
      bookmarks.push({ ...row, connect: terminal || sftp.includes('sftp:list'), terminal, sftp, canEdit: writable && await policy.canAccess(principal, 'resource:update', row.resourceId), canDelete: writable && await policy.canAccess(principal, 'resource:delete', row.resourceId) })
    }
    if (!enabled || !sessions.principal(sid, origin, false) || revision !== policy.read().revision) throw new Error('Member inventory changed')
    const ids = new Set(bookmarks.map(row => row.resourceId))
    const groups = inventory.groups.map(row => ({ ...row, resourceIds: row.resourceIds.filter(id => ids.has(id)) }))
    // Show group names only when they contain an authorized bookmark.
    const visible = new Set(groups.filter(row => row.resourceIds.length).map(row => row.id))
    let changed = true
    while (changed) {
      changed = false
      for (const row of groups) if (!visible.has(row.id) && row.childIds.some(id => visible.has(id))) { visible.add(row.id); changed = true }
    }
    return { username: accounts.get(principal.id).name, canCreate, bookmarks, groups: groups.filter(row => visible.has(row.id)).map(row => ({ ...row, childIds: row.childIds.filter(id => visible.has(id)) })) }
  }
  app.post(path + '/status', authorized(async (req, res, state) => {
    res.json(await memberInventory(state))
  }, false))
  app.post(path + '/native/config', authorized((req, res, state) => {
    res.json({ config: state.nativeProfiles.config(state.principal.id), fsConstants: {}, env: {}, osInfoData: [], sep: '/', transferKeys: [] })
  }))
  app.post(path + '/native/rpc', authorized(async (req, res, state) => {
    if (!exact(req.body, ['func', 'args']) || typeof req.body.func !== 'string' || !Array.isArray(req.body.args)) return res.sendStatus(400)
    try {
      const inventory = ['loadInitData', 'dbAction'].includes(req.body.func) ? nativeBookmarkProjection(await memberInventory(state)) : { bookmarks: [], bookmarkGroups: [] }
      const data = await state.nativeProfiles.rpc(state.principal.id, req.body.func, req.body.args, inventory)
      if (!enabled || !state.sessions.principal(state.sid, state.origin, false)) return res.sendStatus(401)
      res.json({ data })
    } catch { res.status(403).json({ error: 'native-operation-unavailable' }) }
  }))
  for (const operation of ['create', 'update', 'delete']) {
    app.post(path + '/bookmarks/' + operation, authorized(async (req, res, state) => {
      if (!await bookmarkWriteAvailable()) return res.sendStatus(409)
      try {
        const result = await state.edit(operation, req.body, { ...state, enabled: () => enabled })
        res.json(result)
      } catch (err) {
        if (err.code === 'bookmark-storage-failure') return res.status(503).json({ error: 'bookmark-storage-failure' })
        if (err.code === 'bookmark-conflict' || /revision conflict/i.test(err.message)) return res.status(409).json({ error: 'bookmark-changed' })
        res.status(err instanceof TypeError ? 400 : 403).json({ error: 'bookmark-mutation-denied' })
      }
    }))
  }
  app.post(path + '/logout', member((req, res, { sessions }) => {
    sessions.revoke(getCookie(req, cookie))
    res.clearCookie(cookie, options(req)).sendStatus(204)
  }))
  const getTerminal = (body, sid) => {
    const entry = terminals.get(body?.id)
    return entry?.sid === sid ? entry : null
  }
  app.post(path + '/terminal/open', authorized(async (req, res, { runtime, sid, origin, principal }) => {
    if (!(exact(req.body, ['bookmarkId', 'resourceId', 'cols', 'rows']) || (exact(req.body, ['bookmarkId', 'resourceId', 'cols', 'rows', 'mode']) && ['auto', 'ssh', 'sftp'].includes(req.body.mode)))) return res.sendStatus(400)
    if (terminals.size >= maxConnections || [...terminals.values()].filter(t => t.sid === sid || t.owner === principal.id).length >= maxPerAccount) return res.set('Retry-After', '2').sendStatus(429)
    const id = token()
    const entry = { sid, owner: principal.id, bookmarkId: req.body.bookmarkId, resourceId: req.body.resourceId, buffer: [], bytes: 0, runtimeId: null, closed: false }
    terminals.set(id, entry)
    const close = (graceful = false) => {
      clearTimeout(entry.leaseTimer)
      entry.closed = true
      clearTimeout(entry.drainTimer)
      if (graceful && terminals.get(id) === entry) {
        entry.draining = true
        entry.drainTimer = setTimeout(() => terminals.delete(id), 10000).unref()
      } else {
        entry.draining = false
        terminals.delete(id)
      }
    }
    entry.renew = () => {
      clearTimeout(entry.leaseTimer)
      if (entry.closed) return
      entry.leaseTimer = setTimeout(() => {
        close()
        if (entry.runtimeId) runtime.disconnect(sid, origin, entry.runtimeId)
      }, terminalLeaseMs).unref()
    }
    res.once('close', () => {
      if (res.writableEnded) return
      close()
      if (entry.runtimeId) runtime.disconnect(sid, origin, entry.runtimeId)
    })
    try {
      entry.runtimeId = await runtime.open({
        ...req.body,
        sessionId: sid,
        origin,
        onData (data) {
          if (entry.closed) return
          entry.bytes += data.length
          if (entry.bytes > 1024 * 1024) {
            close()
            if (entry.runtimeId) runtime.disconnect(sid, origin, entry.runtimeId)
          } else entry.buffer.push(data)
        },
        onClose: close
      })
      if ((entry.closed && !entry.draining) || !enabled || terminals.get(id) !== entry) { runtime.disconnect(sid, origin, entry.runtimeId); close(); return res.sendStatus(409) }
      entry.renew()
      res.json({ id })
    } catch { close(); res.status(403).json({ error: 'ssh-denied-or-host-untrusted' }) }
  }))
  app.post(path + '/terminal/poll', authorized(async (req, res, { runtime, sid, origin, policy, sessions, catalog }) => {
    const entry = getTerminal(req.body, sid)
    if (!entry) return res.sendStatus(404)
    const active = !entry.closed && await runtime.active(sid, origin, entry.runtimeId)
    if (!active) {
      const revision = policy.read().revision
      if (!entry.draining ||
        !await sessions.allowed(sid, origin, 'resource:view', entry.resourceId, false) ||
        !await sessions.allowed(sid, origin, 'terminal:input', entry.resourceId, false) ||
        !await sessions.allowed(sid, origin, 'resource:connect', entry.resourceId, false) ||
        !(await catalog()).bookmarks.some(row => row.id === entry.bookmarkId && row.resourceId === entry.resourceId) ||
        policy.read().revision !== revision || !sessions.principal(sid, origin, false) ||
        terminals.get(req.body.id) !== entry) {
        clearTimeout(entry.drainTimer)
        terminals.delete(req.body.id)
        return res.sendStatus(404)
      }
    }
    if (active) entry.renew()
    const output = Buffer.concat(entry.buffer).toString('base64')
    entry.buffer = []
    entry.bytes = 0
    if (entry.draining) {
      clearTimeout(entry.drainTimer)
      terminals.delete(req.body.id)
      return res.json({ output, closed: true })
    }
    res.json({ output })
  }, false))
  app.post(path + '/terminal/input', authorized(async (req, res, { runtime, sid, origin }) => {
    const entry = getTerminal(req.body, sid)
    if (!entry || !exact(req.body, ['id', 'data']) || !await runtime.input(sid, origin, entry.runtimeId, req.body.data)) return res.sendStatus(403)
    res.json({ ok: true })
  }))
  app.post(path + '/terminal/resize', authorized(async (req, res, { runtime, sid, origin }) => {
    const entry = getTerminal(req.body, sid)
    if (!entry || !exact(req.body, ['id', 'cols', 'rows']) || !await runtime.resize(sid, origin, entry.runtimeId, req.body.cols, req.body.rows)) return res.sendStatus(403)
    res.json({ ok: true })
  }))
  app.post(path + '/terminal/close', authorized((req, res, { runtime, sid, origin }) => {
    const entry = getTerminal(req.body, sid)
    if (!entry || (!entry.draining && !runtime.disconnect(sid, origin, entry.runtimeId))) return res.sendStatus(404)
    clearTimeout(entry.drainTimer)
    clearTimeout(entry.leaseTimer)
    terminals.delete(req.body.id)
    res.sendStatus(204)
  }))
  for (const operation of ['list', 'download', 'upload', 'delete']) {
    app.post(path + '/sftp/' + operation, authorized(async (req, res, { runtime, sid, origin }) => {
      const entry = getTerminal(req.body, sid)
      const keys = operation === 'upload' ? ['id', 'path', 'data'] : ['id', 'path']
      if (!entry || !exact(req.body, keys)) return res.sendStatus(400)
      try {
        entry.renew()
        const result = await runtime.fileOperation(sid, origin, entry.runtimeId, 'sftp:' + operation, req.body.path, req.body.data)
        res.json(result)
      } catch { res.status(403).json({ error: 'sftp-denied-or-failed' }) }
    }))
  }
  return Object.freeze({ enabled: () => enabled, invalidate, modeInfo })
}
