import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { isIPv4 } from 'node:net'
import { createLoginMfa } from './login-mfa.js'
import { createLoginGuard, loginGuardPolicy } from '../../../plus/security/login-guard.js'
import { createIpSource, createIpWhitelist } from '../../../plus/security/ip-whitelist.js'

const minute = 60_000
const cookieName = 'electerm_session'
const interrupted = Symbol('verification interrupted')

function loopback (host) {
  return host === 'localhost' || host === '::1' || host === '[::1]' ||
    (isIPv4(host) && host.startsWith('127.'))
}

function digest (value) {
  return createHash('sha256').update(value).digest()
}

export function createBrowserAuth (env, basePath, { idleMs = 30 * minute, lifetimeMs = 12 * 60 * minute, mfaOptions, recordAudit, verificationTimeoutMs = 2 * minute, loginExtension } = {}) {
  const host = env.HOST
  const enabled = !!env.ENABLE_AUTH
  if (enabled && !env.SERVER_PASS?.trim()) {
    throw new Error('Set a unique SERVER_PASS before starting electerm-web')
  }
  if (env.PUBLIC_ORIGIN) {
    const url = new URL(env.PUBLIC_ORIGIN)
    if (url.protocol !== 'https:' || url.origin !== env.PUBLIC_ORIGIN) {
      throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a path or trailing slash')
    }
  }

  if (enabled && !env.PUBLIC_ORIGIN && !loopback(host)) {
    console.warn('PUBLIC_ORIGIN is unset. Checking browser origins against the request Host.')
  }

  if (loginExtension) {
    if (!enabled) throw new Error('Login extensions require ENABLE_AUTH')
    if (typeof loginExtension.verify !== 'function' ||
        (loginExtension.beforePassword !== undefined && typeof loginExtension.beforePassword !== 'function') ||
        (loginExtension.challenge !== undefined && typeof loginExtension.challenge !== 'function') ||
        (loginExtension.clientFile !== undefined && !isAbsolute(loginExtension.clientFile))) {
      throw new Error('Invalid login extension')
    }
  }

  const ipSource = createIpSource(env)
  let whitelist = createIpWhitelist(env, ipSource)
  const securityState = {}
  let mfa = createLoginMfa({ ...env }, { ...mfaOptions, securityState })
  function checkCompatible (engine, policy) {
    if (loginExtension && (engine.active || ['1','true'].includes(policy.ENABLE_IP_WHITELIST))) {
      throw new Error('External login extension cannot be combined with built-in Plus CAPTCHA, MFA or IP whitelist')
    }
  }
  checkCompatible(mfa, env)
  const password = enabled ? digest(env.SERVER_PASS) : null
  function cookieOptions (req) {
    return { httpOnly: true, sameSite: 'strict', secure: req.headers.origin.startsWith('https://'), path: basePath || '/' }
  }
  const sessions = new Map()
  const failures = new Map()
  let lastFailureAudit = 0
  function audit (event) {
    if (typeof recordAudit !== 'function') return true
    try { recordAudit(event); return true } catch {
      console.warn('Security audit unavailable')
      return false
    }
  }

  const loginGuard = createLoginGuard(env, { audit })
  // This wrapper is shared by administrator and member login routes.
  function guardLogin (handler) {
    return async (req, res, ...args) => {
      const attempt = loginGuard.admit(req, ipSource.resolve(req))
      if (attempt.retry) return res.set('Retry-After', String(attempt.retry)).status(429).json({ error: attempt.reason })
      try { return await handler(req, res, ...args) } finally {
        attempt.finish(res.headersSent && res.statusCode === 401)
      }
    }
  }
  function revoke (id) {
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    clearTimeout(session.timer)
    for (const ws of session.sockets) {
      ws.removeAllListeners('message')
      ws.close(4001, 'Session ended')
    }
  }

  function deadline (session) {
    return Math.min(session.expires, session.lastUsed + idleMs)
  }

  function scheduleExpiry (id, session) {
    const delay = deadline(session) - Date.now()
    if (delay <= 0) return revoke(id)
    session.timer = setTimeout(() => scheduleExpiry(id, session), delay).unref()
  }

  function sessionId (req) {
    const pair = (req.headers.cookie || '').split(';').map(s => s.trim())
      .find(s => s.startsWith(cookieName + '='))
    return pair?.slice(cookieName.length + 1)
  }

  function lookup (req, touch = true) {
    const id = sessionId(req)
    const session = sessions.get(id)
    if (!session) return
    if (Date.now() >= deadline(session) || (session.bypassIp && ipSource.resolve(req) !== session.bypassIp)) return revoke(id)
    if (touch) session.lastUsed = Date.now()
    return session
  }

  function validOrigin (req) {
    const origin = req.headers.origin
    if (env.PUBLIC_ORIGIN) return env.PUBLIC_ORIGIN === origin
    if (!URL.canParse(origin) || !req.headers.host) return false
    const url = new URL(origin)
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) return false
    if (req.socket.encrypted && url.protocol !== 'https:') return false
    const authority = req.headers.host.toLowerCase()
    const defaultPort = url.protocol === 'https:' ? '443' : '80'
    if (url.host === authority || (!url.port && authority === url.host + ':' + defaultPort)) return true
    // The Vite page opens sockets directly on the backend port.
    return env.NODE_ENV === 'development' &&
      url.port === String(env.DEV_PORT || 5570) &&
      authority === url.hostname + ':' + env.PORT
  }

  function captcha (req, res) {
    res.set('Cache-Control', 'no-store')
    if (!validOrigin(req)) return res.sendStatus(403)
    if (whitelist.matches(req)) return res.json({ type: 'none', ipWhitelisted: true })
    if (mfa.type === 'none') return mfa.challenge(req, res)
    // A short-lived pre-login browser cookie is only a challenge-reuse key,
    // never an authenticated session. Deleting it cannot evade peer/global caps.
    const existing = (req.headers.cookie || '').split(';').map(s => s.trim())
      .find(s => s.startsWith('electerm_captcha_browser='))?.slice('electerm_captcha_browser='.length)
    const browserKey = /^[a-f0-9]{64}$/.test(existing || '') ? existing : randomBytes(32).toString('hex')
    res.cookie('electerm_captcha_browser', browserKey, { ...cookieOptions(req), maxAge: 30 * minute })
    return mfa.challenge(req, res, browserKey)
  }

  async function verifyCaptchaPart (req, res) {
    res.set('Cache-Control', 'no-store')
    if (!validOrigin(req)) return res.sendStatus(403)
    if (!enabled || !req.is('application/json')) return res.sendStatus(400)
    const current = mfa
    const currentWhitelist = whitelist
    const result = await current.verifyCaptchaPart(req, Date.now())
    if (current !== mfa || currentWhitelist !== whitelist) return res.sendStatus(409)
    if (result.status !== 200) return result.error ? res.status(result.status).json({ error: result.error }) : res.sendStatus(result.status)
    const { status, ...data } = result
    res.json(data)
  }

  function challenge (req, res) {
    res.set('Cache-Control', 'no-store')
    if (!validOrigin(req)) return res.sendStatus(403)
    return loginExtension.challenge(req, res)
  }

  function matchesPassword (req) {
    const supplied = req.body?.password
    return typeof supplied === 'string' && timingSafeEqual(password, digest(supplied))
  }

  async function verifyExtension (req, res) {
    const controller = new AbortController()
    const { promise: stopped, resolve } = Promise.withResolvers()
    function stop () {
      resolve(interrupted)
      controller.abort()
    }
    function onClose () {
      if (!res.writableFinished) stop()
    }
    const timer = setTimeout(stop, verificationTimeoutMs).unref()
    res.once('close', onClose)
    try {
      if (res.destroyed) return interrupted
      if (loginExtension.beforePassword) {
        const ready = await Promise.race([stopped, loginExtension.beforePassword(req, controller.signal)])
        if (ready === interrupted) return interrupted
        if (ready !== true) return false
      }
      if (!matchesPassword(req)) return false
      return await Promise.race([stopped, loginExtension.verify(req, res, controller.signal)])
    } finally {
      clearTimeout(timer)
      res.off('close', onClose)
    }
  }

  async function loginImpl (req, res) {
    res.set('Cache-Control', 'no-store')
    if (!validOrigin(req)) return res.sendStatus(403)
    if (!enabled) return res.json({ ok: true })
    const current = mfa
    const currentWhitelist = whitelist
    const bypassIp = currentWhitelist.matches(req)
    // Bound memory even when requests come from many distinct addresses.
    // Behind a proxy the bucket covers that proxy; forwarded IPs are untrusted.
    const now = Date.now()
    const ip = ipSource.resolve(req) || req.socket.remoteAddress
    for (const [key, attempt] of failures) {
      if (!attempt.pending && attempt.until <= now) failures.delete(key)
    }
    const attempt = failures.get(ip)
    if (attempt?.pending) return res.set('Retry-After', '1').sendStatus(429)
    if (attempt?.retry > now || (!attempt && failures.size >= 4096)) {
      const seconds = Math.ceil(((attempt?.retry || now + minute) - now) / 1000)
      return res.set('Retry-After', String(seconds)).sendStatus(429)
    }
    const entry = attempt || { count: 0, until: 0 }
    entry.pending = true
    failures.set(ip, entry)
    const completing = req.body?.challengeId !== undefined
    try {
      if (loginExtension) {
        const verdict = await verifyExtension(req, res)
        if (verdict === interrupted && !res.headersSent && !res.destroyed) return res.status(503).json({ error: 'extension-unavailable' })
        if (res.headersSent && res.statusCode !== 401 && verdict !== false) return
        if (verdict !== true || res.headersSent || res.destroyed) {
          const failed = Date.now()
          entry.count = (entry.until > failed ? entry.count : 0) + 1
          entry.retry = failed + (entry.count < 5 ? 0 : Math.min(60, 2 ** Math.min(6, entry.count - 5)) * 1000)
          entry.until = failed + 15 * minute
          if (!res.headersSent && !res.destroyed) res.sendStatus(401)
          return
        }
        if (current !== mfa || currentWhitelist !== whitelist) return res.sendStatus(409)
        if (!audit('login-success')) return res.status(503).json({ error: 'audit-unavailable' })
        entry.count = 0
      } else {
        if (req.body?.mfaAction !== undefined) return await current.sendAlternativeEmail(req, res, now)
        const supplied = req.body?.password
        // Do not reveal password validity until the configured CAPTCHA passes.
        // Keep the same failure counters and consume each verified receipt once.
        let failure
        if (completing) {
          if (!(current.email || current.totp)) failure = 'mfa-invalid'
          else if (!current.hasPending(req, now)) failure = 'mfa-expired'
          else if (!current.verify(req, now)) failure = 'mfa-invalid'
        } else if (!bypassIp && !await current.verifyCaptcha(req, now)) {
          failure = 'captcha-invalid'
        } else if (typeof supplied !== 'string' || !timingSafeEqual(password, digest(supplied))) {
          failure = 'password-invalid'
        }
        if (current !== mfa || currentWhitelist !== whitelist) return res.sendStatus(409)
        if (failure) {
          const failed = Date.now()
          const count = (entry.until > failed ? entry.count : 0) + 1
          const delay = count < 5 ? 0 : Math.min(60, 2 ** Math.min(6, count - 5)) * 1000
          Object.assign(entry, { count, retry: failed + delay, until: failed + 15 * minute })
          if (now - lastFailureAudit >= 1000) {
            lastFailureAudit = now
            audit('login-failure')
          }
          console.warn('Login failed from', ip)
          return res.status(401).json({ error: failure })
        }
        if (!completing && !bypassIp && (current.email || current.totp)) return await current.start(req, res, now)
        if (!audit(!completing && bypassIp ? 'login-whitelist-success' : 'login-success')) return res.status(503).json({ error: 'audit-unavailable' })
        entry.count = 0

      }
    } finally {
      entry.pending = false
      if (!entry.count || entry.until <= Date.now()) failures.delete(ip)
    }
    if (res.destroyed || res.headersSent) return
    revoke(sessionId(req))
    const id = randomBytes(32).toString('hex')
    const issued = Date.now()
    const session = { ...(!completing && bypassIp ? { bypassIp } : {}), origin: req.headers.origin, expires: issued + lifetimeMs, lastUsed: issued, sockets: new Set() }
    sessions.set(id, session)
    scheduleExpiry(id, session)
    res.cookie(cookieName, id, cookieOptions(req)).json({ ok: true })
  }

  const guardedLogin = guardLogin(loginImpl)
  function login (req, res) {
    if (!validOrigin(req) || !enabled) return loginImpl(req, res)
    return guardedLogin(req, res)
  }
  function matchesSessionOrigin (req) {
    const session = sessions.get(sessionId(req))
    return !session || session.origin === req.headers.origin
  }

  function logout (req, res) {
    if (!validOrigin(req) || !matchesSessionOrigin(req)) return res.sendStatus(403)
    if (lookup(req)) audit('logout')
    revoke(sessionId(req))
    res.clearCookie(cookieName, cookieOptions(req)).set('Cache-Control', 'no-store').sendStatus(204)
  }

  function requireSession (req, res, next) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      (!validOrigin(req) || !matchesSessionOrigin(req))) return res.sendStatus(403)
    if (enabled && !lookup(req)) {
      if (loginExtension?.clientFile) res.set('X-Electerm-Login-Form', '1')
      return res.set('Cache-Control', 'no-store').sendStatus(401)
    }
    req.auth = { id: env.SERVER_USER || 'default_user' }
    res.set('Cache-Control', 'no-store')
    next()
  }

  // Management routes must never inherit the anonymous-mode bypass.
  function requireManagementSession (req, res, next) {
    res.set('Cache-Control', 'no-store')
    if (!enabled) return res.sendStatus(403)
    return requireSession(req, res, next)
  }

  // Construct the replacement before committing durable configuration.
  // No await between the SQLite commit and activating this prepared policy.
  function prepareMfa (effective) {
    const nextGuard = loginGuardPolicy(effective)
    const nextWhitelist = createIpWhitelist(effective, ipSource)
    const next = createLoginMfa({ ...effective }, { ...mfaOptions, securityState })
    checkCompatible(next, effective)
    return req => {
      loginGuard.configure(nextGuard)
      mfa = next
      whitelist = nextWhitelist
      const keep = sessionId(req)
      for (const id of sessions.keys()) {
        if (id !== keep || (sessions.get(id)?.bypassIp && !whitelist.matches(req))) revoke(id)
      }
    }
  }

  function verifyClient ({ req }, done) {
    if (!validOrigin(req) || !matchesSessionOrigin(req)) return done(false, 403)
    done(!enabled || !!lookup(req), 401)
  }

  function trackSocket (ws, req) {
    if (!enabled) return
    const session = lookup(req)
    if (!session) return ws.terminate()
    session.sockets.add(ws)
    ws.on('close', () => session.sockets.delete(ws))
    ws.on('message', () => { session.lastUsed = Date.now() })
  }

  // Widget iframe documents have an opaque origin and cannot rely on
  // SameSite cookies for their subresources. A scoped asset ticket stays
  // valid only while its issuing administrator session is valid.
  function widgetAssetSession (req) {
    if (!enabled) return () => true
    const id = sessionId(req)
    const session = lookup(req, false)
    if (!session) return () => false
    return (assetRequest) => sessions.get(id) === session && Date.now() < deadline(session) &&
      (!session.bypassIp || !assetRequest || ipSource.resolve(assetRequest) === session.bypassIp)
  }

  // Only the authenticated, server-issued session identity binds management tests.
  // Unrelated browser cookies and their order are not identity material.
  function managementSessionBinding (req) {
    if (!enabled || !lookup(req, false) || !validOrigin(req) || !matchesSessionOrigin(req)) return null
    return digest(sessionId(req)).toString('hex')
  }

  function ipWhitelistStatus (req) {
    return { source: ipSource.mode, currentIp: ipSource.resolve(req), matched: !!whitelist.matches(req) }
  }

  return { managementSessionBinding, challenge: loginExtension?.challenge && challenge, clientFile: loginExtension?.clientFile, guardLogin, widgetAssetSession, login, captcha, verifyCaptchaPart, logout, validOrigin, hasAdminSession: req => enabled && !!lookup(req, false), ipWhitelistStatus, auditWhitelistLogin: () => audit('login-whitelist-success'), requireSession, requireManagementSession, prepareMfa, verifyClient, trackSocket }
}
