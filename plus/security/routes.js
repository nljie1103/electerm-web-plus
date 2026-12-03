import { parseCaptchaTypes } from '../captcha/types.js'
import { createHash } from 'node:crypto'
import { createLoginMfa, createTotp } from '../../src/app/lib/login-mfa.js'
import { sendSmtpTest } from './smtp.js'
import { openSecurityStore } from './store.js'
import { credentialStatus, savedCommercialCredentials } from './credential-status.js'

// Settings are staged for restart; never mutate the running authentication policy.
export function mountSecuritySettings (app, auth, env, runningRevision, bootstrapEnv, { testEmail = sendSmtpTest, createCaptchaTest = createLoginMfa } = {}) {
  if (!env.PLUS_SECURITY_DIR || env.PLUS_SECURITY_RECOVERY === '1' || runningRevision === null) return
  const directory = env.PLUS_SECURITY_DIR
  let lastMailTest = 0
  let testingMail = false
  let captchaTest = null
  let lastCaptchaTest = 0
  const cookieBinding = req => createHash('sha256').update(req.headers.cookie || '').digest('hex')
  const testPath = '/api/plus/security-settings/captcha-test'
  app.post(testPath + '/challenge', auth.requireFreshManagementSession, async (req, res) => {
    if (!bootstrapEnv || !req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
      !Number.isSafeInteger(body.revision) || body.revision < 0) return res.sendStatus(400)
    if (Date.now() - lastCaptchaTest < 15000) return res.set('Retry-After', '15').sendStatus(429)
    let store
    let mfa
    try {
      store = openSecurityStore(directory)
      const saved = store.read()
      if (saved.revision !== body.revision) return res.sendStatus(409)
      const effective = { ...bootstrapEnv, ...saved.value }
      if (!parseCaptchaTypes(effective.CAPTCHA_TYPE).length) return res.sendStatus(400)
      mfa = createCaptchaTest(effective)
    } catch {
      return res.sendStatus(503)
    } finally { store?.close() }
    lastCaptchaTest = Date.now()
    captchaTest = { mfa, revision: body.revision, binding: cookieBinding(req), expires: Date.now() + 120000 }
    try { await mfa.challenge(req, res) } catch { captchaTest = null; if (!res.headersSent) res.sendStatus(503) }
  })
  app.post(testPath + '/verify', auth.requireManagementSession, async (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 3 ||
      !Object.hasOwn(body, 'captchaId') || !Object.hasOwn(body, 'captchaAnswer') ||
      !Number.isSafeInteger(body.revision)) return res.sendStatus(400)
    const entry = captchaTest
    if (!entry || entry.binding !== cookieBinding(req) || entry.expires <= Date.now() || entry.revision !== body.revision) return res.sendStatus(409)
    // Consume before asynchronous verification; a test never creates a login session.
    captchaTest = null
    let store
    try {
      store = openSecurityStore(directory)
      if (store.read().revision !== entry.revision) return res.sendStatus(409)
    } catch { return res.sendStatus(503) } finally { store?.close() }
    try {
      if (await entry.mfa.verifyCaptcha(req, Date.now()) !== true) return res.sendStatus(401)
      res.json({ verified: true, revision: entry.revision })
    } catch { res.sendStatus(503) }
  })
  app.get('/api/plus/security-settings', auth.requireManagementSession, (req, res) => {
    let store
    try {
      store = openSecurityStore(directory)
      const snapshot = store.read()
      const saved = store.publicSettings(snapshot)
      const effective = { ...bootstrapEnv, ...saved.settings }
      const policy = {
        CAPTCHA_TYPE: effective.CAPTCHA_TYPE || 'none',
        TIANAI_TYPE: effective.TIANAI_TYPE || 'SLIDER',
        TIANAI_MODE: effective.TIANAI_MODE ?? 'random',
        ENABLE_EMAIL_2FA: ['1', 'true'].includes(effective.ENABLE_EMAIL_2FA) ? '1' : '0',
        ENABLE_TOTP: ['1', 'true'].includes(effective.ENABLE_TOTP) ? '1' : '0',
        MFA_MODE: effective.MFA_MODE ?? 'all'
      }
      res.json({ ...saved, policy, credentialStatus: credentialStatus(bootstrapEnv, snapshot.value), hasPrevious: store.hasPrevious(), recoveryCount: store.recoveryCount(), runningRevision, restartRequired: saved.revision !== runningRevision })
    } catch {
      res.sendStatus(503)
    } finally {
      store?.close()
    }
  })
  app.post('/api/plus/security-settings/reveal-provider', auth.requireFreshManagementSession, (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 ||
      !Number.isSafeInteger(body.revision) || body.revision < 0 || typeof body.provider !== 'string') return res.sendStatus(400)
    let store
    try {
      store = openSecurityStore(directory)
      const saved = store.read()
      if (saved.revision !== body.revision) return res.sendStatus(409)
      const credentials = savedCommercialCredentials(body.provider, saved.value)
      store.recordAudit('provider-secret-reveal', saved.revision)
      res.set('Cache-Control', 'no-store')
      res.json({ credentials, revision: saved.revision })
    } catch (err) {
      res.sendStatus(err instanceof TypeError ? 400 : 503)
    } finally { store?.close() }
  })
  app.get('/api/plus/security-settings/audit', auth.requireManagementSession, (req, res) => {
    const before = req.query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(req.query.before)
    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit)
    if (Object.keys(req.query).some(key => !['before', 'limit'].includes(key)) ||
      (req.query.before !== undefined && typeof req.query.before !== 'string') ||
      (req.query.limit !== undefined && typeof req.query.limit !== 'string')) return res.sendStatus(400)
    let store
    try {
      store = openSecurityStore(directory)
      res.json({ entries: store.listAudit(before, limit) })
    } catch (err) {
      res.sendStatus(err instanceof TypeError ? 400 : 503)
    } finally {
      store?.close()
    }
  })
  function write (req, res, restore = false) {
    if (!bootstrapEnv || !req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !(restore ? ['revision'] : ['revision', 'patch', 'totpProof']).includes(key)) || !Object.hasOwn(body, 'revision') || (!restore && !Object.hasOwn(body, 'patch'))) return res.sendStatus(400)
    let store
    try {
      store = openSecurityStore(directory, {
        validateEffective: (value, previous) => {
          try {
            const effective = { ...bootstrapEnv, ...value }
            const before = { ...bootstrapEnv, ...previous }
            const nextMfa = createLoginMfa(effective)
            const wasEnabled = ['1', 'true'].includes(before.ENABLE_TOTP)
            if (!restore && nextMfa.totp && (!wasEnabled || effective.TOTP_SECRET !== before.TOTP_SECRET)) {
              const code = body.totpProof
              if (typeof code !== 'string' || code.length !== 6 || /[^0-9]/.test(code) ||
                createTotp(effective.TOTP_SECRET).validate({ token: code, window: 1 }) === null) throw new Error('TOTP proof required')
            }
          } catch { throw new TypeError('Invalid effective settings') }
        }
      })
      const revision = restore ? store.restore(body.revision) : store.save(body.revision, body.patch)
      res.json({ revision, runningRevision, restartRequired: revision !== runningRevision })
    } catch (err) {
      res.sendStatus(err instanceof TypeError ? 400 : ['PLUS_REVISION_CONFLICT', 'PLUS_NO_PREVIOUS'].includes(err.code) ? 409 : 503)
    } finally {
      store?.close()
    }
  }
  app.post('/api/plus/security-settings/smtp-test', auth.requireFreshManagementSession, async (req, res) => {
    if (!bootstrapEnv || !req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
      !Number.isSafeInteger(body.revision) || body.revision < 0) return res.sendStatus(400)
    if (testingMail || Date.now() - lastMailTest < 60000) return res.set('Retry-After', '60').sendStatus(429)
    let store
    let effective
    try {
      store = openSecurityStore(directory)
      const saved = store.read()
      if (saved.revision !== body.revision) return res.sendStatus(409)
      effective = { ...bootstrapEnv, ...saved.value }
      store.recordAudit('smtp-test-start', body.revision)
    } catch {
      return res.sendStatus(503)
    } finally {
      store?.close()
    }
    testingMail = true
    lastMailTest = Date.now()
    try {
      await testEmail(effective)
      let auditRecorded = true
      try {
        const auditStore = openSecurityStore(directory)
        try { auditStore.recordAudit('smtp-test-success', body.revision) } finally { auditStore.close() }
      } catch { auditRecorded = false }
      res.json({ accepted: true, revision: body.revision, ...(auditRecorded ? {} : { auditRecorded: false }) })
    } catch {
      try {
        const auditStore = openSecurityStore(directory)
        try { auditStore.recordAudit('smtp-test-failure', body.revision) } finally { auditStore.close() }
      } catch { /* Do not expose storage or transport errors. */ }
      res.sendStatus(503)
    } finally {
      testingMail = false
    }
  })
  app.post('/api/plus/security-settings/recovery-codes', auth.requireFreshManagementSession, (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415)
    if (!['1', 'true'].includes(env.ENABLE_TOTP) || !env.TOTP_SECRET) return res.sendStatus(409)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || body.revision !== runningRevision) return res.sendStatus(409)
    let store
    try {
      store = openSecurityStore(directory)
      const codes = store.generateRecoveryCodes(runningRevision, env.TOTP_SECRET)
      res.json({ codes })
    } catch (err) {
      res.sendStatus(err.code === 'PLUS_REVISION_CONFLICT' ? 409 : 503)
    } finally {
      store?.close()
    }
  })
  app.put('/api/plus/security-settings', auth.requireFreshManagementSession, (req, res) => write(req, res))
  app.post('/api/plus/security-settings/restore', auth.requireFreshManagementSession, (req, res) => write(req, res, true))
}
