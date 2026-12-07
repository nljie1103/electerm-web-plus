import { ensureTianai, tianaiStatus, isExternalTianai } from '../tianai/managed.js'
import { loginGuardPolicy } from './login-guard.js'
import { captchaTestEnvironment } from '../captcha/test-origin.js'
import { memberConnectionLimits } from '../auth/connection-limits.js'
import { deploymentFieldStatus } from './deployment-fields.js'
import { parseCaptchaTypes } from '../captcha/types.js'
import { createLoginMfa, createTotp } from '../../src/app/lib/login-mfa.js'
import { sendSmtpTest, smtpFailure } from './smtp.js'
import { openSecurityStore } from './store.js'
import { createEmailEnrollment, mailFields, needsEmailEnrollment } from './email-enrollment.js'
import { createIpWhitelist } from './ip-whitelist.js'
import { credentialStatus, savedCommercialCredentials } from './credential-status.js'

// Validate and prepare the full policy before committing; the production
// activation callback applies it synchronously after a successful transaction.
export function mountSecuritySettings (app, auth, env, runningRevision, bootstrapEnv, { testEmail = sendSmtpTest, createCaptchaTest = createLoginMfa, activatePolicy, sendEnrollment } = {}) {
  if (!env.PLUS_SECURITY_DIR || env.PLUS_SECURITY_RECOVERY === '1' || runningRevision === null) return
  const directory = env.PLUS_SECURITY_DIR
  const enrollment = createEmailEnrollment({ send: sendEnrollment })
  app.post('/api/plus/security-settings/email-enrollment', auth.requireManagementSession, async (req, res) => {
    if (!bootstrapEnv || !req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || Object.keys(body).length !== 2 || !Number.isSafeInteger(body.revision) ||
      !body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch) ||
      Object.entries(body.patch).some(([key, value]) => !mailFields.includes(key) || typeof value !== 'string' || value.length > 4096 || [0, 10, 13].some(code => value.includes(String.fromCharCode(code))))) return res.sendStatus(400)
    let store
    let effective
    try {
      store = openSecurityStore(directory)
      const saved = store.read()
      if (saved.revision !== body.revision) return res.sendStatus(409)
      effective = { ...bootstrapEnv, ...saved.value, ...body.patch }
      store.recordAudit('email-enrollment-send', saved.revision)
    } catch { return res.sendStatus(503) } finally { store?.close() }
    try {
      const result = await enrollment.start(req, body.revision, effective)
      if (result.status !== 200) return res.set('Retry-After', '60').sendStatus(result.status)
      res.json({ id: result.id, expiresIn: result.expiresIn })
    } catch (err) { res.status(503).json({ error: smtpFailure(err) }) }
  })
  let lastMailTest = 0
  let testingMail = false
  // Separate provider cooldowns, plus a bounded aggregate budget. A test
  // cannot interfere with login or another administrator browser's test.
  const captchaTests = new Map()
  // A cancellation can arrive before its generation request (pagehide,
  // network reordering). Retain only bounded, short-lived request markers.
  const cancelledTests = new Map()
  const cancellationKey = (binding, body) => binding + ':' + body.revision + ':' + body.requestId
  const cleanCancelledTests = now => {
    for (const [key, expires] of cancelledTests) if (expires <= now) cancelledTests.delete(key)
  }
  const lastCaptchaTests = new Map()
  const testRequests = []
  let generatingTests = 0
  const cookieBinding = req => auth.managementSessionBinding(req)
  const testPath = '/api/plus/security-settings/captcha-test'
  const commercialFields = {
    tencent: ['TENCENT_APP_ID', 'TENCENT_APP_SECRET', 'TENCENT_SECRET_ID', 'TENCENT_SECRET_KEY'],
    geetest: ['GEETEST_ID', 'GEETEST_KEY'],
    turnstile: ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_HOSTNAME'],
    hcaptcha: ['HCAPTCHA_SITE_KEY', 'HCAPTCHA_SECRET_KEY'],
    recaptcha: ['RECAPTCHA_PROJECT_ID', 'RECAPTCHA_SITE_KEY', 'RECAPTCHA_API_KEY', 'RECAPTCHA_HOSTNAME'],
    tianai: []
  }
  const testError = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra })
  const rateLimited = (res, milliseconds) => {
    const seconds = Math.max(1, Math.ceil(milliseconds / 1000))
    return testError(res.set('Retry-After', String(seconds)), 429, 'test-rate-limited', { retryAfter: seconds })
  }
  app.post(testPath + '/challenge', auth.requireManagementSession, async (req, res) => {
    if (!bootstrapEnv || !req.is('application/json')) return testError(res, 415, 'invalid-test-request')
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['revision', 'provider', 'requestId', 'mode'].includes(key)) ||
      !Number.isSafeInteger(body.revision) || body.revision < 0 ||
      (body.mode !== undefined && !['native', 'isolated'].includes(body.mode)) ||
      (body.requestId !== undefined && (typeof body.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(body.requestId))) ||
      (body.provider !== undefined && !['image', 'altcha', 'tianai', 'tencent', 'geetest', 'turnstile', 'hcaptcha', 'recaptcha'].includes(body.provider))) return testError(res, 400, 'invalid-test-request')
    const now = Date.now()
    for (const [key, entry] of captchaTests) if (entry.expires <= now) captchaTests.delete(key)
    while (testRequests.length && testRequests[0] <= now - 60000) testRequests.shift()
    const binding = cookieBinding(req)
    if (!binding) return res.sendStatus(401)
    cleanCancelledTests(now)
    if (body.requestId && cancelledTests.has(cancellationKey(binding, body))) return testError(res, 409, 'test-expired')
    if (captchaTests.get(binding)?.generating || generatingTests >= 4) return rateLimited(res, 1000)
    if (testRequests.length >= 30) return rateLimited(res, testRequests[0] + 60000 - now)
    if (!captchaTests.has(binding) && captchaTests.size >= 64) return rateLimited(res, 2000)
    let store
    let effective
    try {
      store = openSecurityStore(directory)
      const saved = store.read()
      if (saved.revision !== body.revision) return testError(res, 409, 'test-revision-conflict')
      effective = { ...bootstrapEnv, ...saved.value }
    } catch {
      return testError(res, 503, 'test-storage-unavailable')
    } finally { store?.close() }
    if (body.provider) effective.CAPTCHA_TYPE = body.provider
    // Independent CAPTCHA testing must not initialize unrelated MFA services.
    effective.ENABLE_EMAIL_2FA = '0'
    effective.ENABLE_TOTP = '0'
    let types
    try { types = parseCaptchaTypes(effective.CAPTCHA_TYPE) } catch { return testError(res, 400, 'test-config-invalid') }
    if (!types.length) return testError(res, 400, 'test-no-provider')
    // Single-provider and current-combination selections containing the same
    // platform share the same cooldown, but different providers do not.
    const cooldown = Math.max(0, ...types.map(type => (lastCaptchaTests.get(type) || 0) + 2000 - now))
    if (cooldown > 0) return rateLimited(res, cooldown)
    for (const type of types) lastCaptchaTests.set(type, now)
    testRequests.push(now)
    let mfa
    try {
      mfa = createCaptchaTest(types.includes('recaptcha') ? captchaTestEnvironment(effective, body.mode) : effective)
    } catch {
      const missing = types.flatMap(type => commercialFields[type] || []).filter(key => !String(effective[key] || '').trim())
      return testError(res, 400, missing.length ? 'test-config-missing' : 'test-config-invalid', { ...(missing.length ? { fields: missing } : {}) })
    }
    const entry = { mfa, revision: body.revision, requestId: body.requestId, binding, expires: now + 120000, generating: true }
    captchaTests.set(binding, entry)
    generatingTests++
    try {
      await mfa.challenge(req, res)
    } catch {
      if (!res.headersSent) testError(res, 503, 'test-provider-unavailable')
    } finally {
      generatingTests--
      entry.generating = false
      if (captchaTests.get(binding) === entry && res.statusCode !== 200) captchaTests.delete(binding)
    }
  })
  app.post(testPath + '/cancel', auth.requireManagementSession, (req, res) => {
    const body = req.body
    if (!req.is('application/json') || !body || Object.keys(body).length !== 2 ||
        !Number.isSafeInteger(body.revision) || typeof body.requestId !== 'string' ||
        !/^[a-f0-9]{32}$/.test(body.requestId)) return testError(res, 400, 'invalid-test-request')
    const binding = cookieBinding(req)
    if (!binding) return res.sendStatus(401)
    const entry = captchaTests.get(binding)
    if (entry?.requestId === body.requestId && entry.revision === body.revision) captchaTests.delete(binding)
    const now = Date.now()
    cleanCancelledTests(now)
    if (cancelledTests.size >= 256) cancelledTests.delete(cancelledTests.keys().next().value)
    cancelledTests.set(cancellationKey(binding, body), now + 120000)
    return res.sendStatus(204)
  })
  app.post(testPath + '/verify', auth.requireManagementSession, async (req, res) => {
    if (!req.is('application/json')) return testError(res, 415, 'invalid-test-request')
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['revision', 'requestId', 'captchaId', 'captchaAnswer'].includes(key)) ||
      (body.requestId !== undefined && (typeof body.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(body.requestId))) ||
      !Object.hasOwn(body, 'captchaId') || !Object.hasOwn(body, 'captchaAnswer') ||
      !Number.isSafeInteger(body.revision)) return testError(res, 400, 'invalid-test-request')
    const binding = cookieBinding(req)
    if (!binding) return res.sendStatus(401)
    const entry = captchaTests.get(binding)
    if (!entry || entry.generating || entry.expires <= Date.now() || entry.revision !== body.revision || entry.requestId !== body.requestId) return testError(res, 409, 'test-expired')
    // Consume before asynchronous verification; a test never creates a login session.
    captchaTests.delete(binding)
    let store
    try {
      store = openSecurityStore(directory)
      if (store.read().revision !== entry.revision) return testError(res, 409, 'test-revision-conflict')
    } catch { return testError(res, 503, 'test-storage-unavailable') } finally { store?.close() }
    try {
      const verified = await entry.mfa.verifyCaptcha(req, Date.now())
      // The provider is asynchronous: cancellation, logout, timeout or a
      // settings change may have occurred while the provider was responding.
      if (cookieBinding(req) !== binding) return res.sendStatus(401)
      cleanCancelledTests(Date.now())
      if (entry.expires <= Date.now() || (entry.requestId && cancelledTests.has(cancellationKey(binding, entry)))) return testError(res, 409, 'test-expired')
      let latest
      try {
        latest = openSecurityStore(directory)
        if (latest.read().revision !== entry.revision) return testError(res, 409, 'test-revision-conflict')
      } catch { return testError(res, 503, 'test-storage-unavailable') } finally { latest?.close() }
      if (verified !== true) return testError(res, 401, 'test-proof-rejected')
      res.json({ verified: true, revision: entry.revision })
    } catch { testError(res, 503, 'test-provider-unavailable') }
  })
  app.get('/api/plus/security-settings', auth.requireManagementSession, (req, res) => {
    let store
    try {
      store = openSecurityStore(directory)
      const snapshot = store.read()
      const saved = store.publicSettings(snapshot)
      const effective = { ...bootstrapEnv, ...saved.settings }
      const limits = memberConnectionLimits(effective)
      const policy = {
        PLUS_MAX_CONNECTIONS: String(limits.maxConnections),
        PLUS_MAX_CONNECTIONS_PER_ACCOUNT: String(limits.maxPerAccount),
        ...loginGuardPolicy(effective),
        ENABLE_IP_WHITELIST: ['1', 'true'].includes(effective.ENABLE_IP_WHITELIST) ? '1' : '0',
        IP_WHITELIST: effective.IP_WHITELIST || '',
        CAPTCHA_TYPE: effective.CAPTCHA_TYPE || 'none',
        TIANAI_TYPE: effective.TIANAI_TYPE || 'SLIDER',
        TIANAI_MODE: effective.TIANAI_MODE ?? 'random',
        ENABLE_EMAIL_2FA: ['1', 'true'].includes(effective.ENABLE_EMAIL_2FA) ? '1' : '0',
        ENABLE_TOTP: ['1', 'true'].includes(effective.ENABLE_TOTP) ? '1' : '0',
        MFA_MODE: effective.MFA_MODE ?? 'all'
      }
      res.json({ ...saved, policy, deployment: deploymentFieldStatus(bootstrapEnv), ipWhitelist: auth.ipWhitelistStatus(req), credentialStatus: credentialStatus(bootstrapEnv, snapshot.value), tianaiService: tianaiStatus(bootstrapEnv), hasPrevious: store.hasPrevious(), recoveryCount: store.recoveryCount(), runningRevision, restartRequired: saved.revision !== runningRevision })
    } catch {
      res.sendStatus(503)
    } finally {
      store?.close()
    }
  })
  app.post('/api/plus/security-settings/reveal-provider', auth.requireManagementSession, (req, res) => {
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
  async function write (req, res, restore = false) {
    if (!bootstrapEnv || !req.is('application/json')) return res.sendStatus(415)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !(restore ? ['revision'] : ['revision', 'patch', 'totpProof', 'emailEnrollmentId', 'emailProof']).includes(key)) || !Object.hasOwn(body, 'revision') || (!restore && !Object.hasOwn(body, 'patch'))) return res.sendStatus(400)
    // Start embedded service before changing durable policy. The transaction
    // below rechecks the revision after the asynchronous preflight.
    let preview
    try {
      preview = openSecurityStore(directory)
      const saved = preview.read()
      if (saved.revision !== body.revision) return res.sendStatus(409)
      const value = restore ? preview.previewPrevious() : { ...saved.value, ...body.patch }
      if (!value) return res.sendStatus(409)
      const candidate = { ...bootstrapEnv, ...value }
      preview.close()
      preview = null
      if (parseCaptchaTypes(candidate.CAPTCHA_TYPE).includes('tianai') && !isExternalTianai(candidate)) {
        try { await ensureTianai(candidate) } catch { return res.status(503).json({ error: 'tianai-not-configured' }) }
      }
    } catch (error) {
      return res.sendStatus(error instanceof TypeError ? 400 : 503)
    } finally { preview?.close() }
    let store
    let prepared
    let effectivePolicy
    let emailVerified = false
    let proofRequired = false
    let configError = ''
    try {
      store = openSecurityStore(directory, {
        validateEffective: (value, previous) => {
          try {
            const effective = { ...bootstrapEnv, ...value }
            const before = { ...bootstrapEnv, ...previous }
            if (parseCaptchaTypes(effective.CAPTCHA_TYPE).includes('tianai') && !tianaiStatus(effective).available) {
              configError = 'tianai-not-configured'
              throw new Error('Tianai service configuration missing')
            }
            try { createIpWhitelist(effective) } catch (err) {
              configError = 'invalid-ip-whitelist'
              throw err
            }
            loginGuardPolicy(effective)
            memberConnectionLimits(effective)
            const nextMfa = createLoginMfa(effective)
            if (needsEmailEnrollment(before, effective)) {
              proofRequired = true
              if (restore || !enrollment.verify(req, body.revision, effective, body.emailEnrollmentId, body.emailProof)) throw new Error('Email proof required')
              emailVerified = true
            }
            if (activatePolicy) {
              effectivePolicy = effective
              prepared = auth.prepareMfa(effective)
            }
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
      if (activatePolicy) {
        activatePolicy(effectivePolicy, revision, prepared, req)
        runningRevision = revision
        captchaTests.clear()
      }
      enrollment.clear()
      if (emailVerified) {
        try { store.recordAudit('email-enrollment-verified', revision) } catch { /* Settings already committed. */ }
      }
      res.json({ revision, runningRevision, restartRequired: revision !== runningRevision })
    } catch (err) {
      if (err instanceof TypeError && configError) return res.status(400).json({ error: configError })
      if (err instanceof TypeError && proofRequired && !emailVerified) return res.status(400).json({ error: 'email-proof-required' })
      res.sendStatus(err instanceof TypeError ? 400 : ['PLUS_REVISION_CONFLICT', 'PLUS_NO_PREVIOUS'].includes(err.code) ? 409 : 503)
    } finally {
      store?.close()
    }
  }
  app.post('/api/plus/security-settings/smtp-test', auth.requireManagementSession, async (req, res) => {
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
  app.post('/api/plus/security-settings/recovery-codes', auth.requireManagementSession, (req, res) => {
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
  app.put('/api/plus/security-settings', auth.requireManagementSession, (req, res) => write(req, res))
  app.post('/api/plus/security-settings/restore', auth.requireManagementSession, (req, res) => write(req, res, true))
}
