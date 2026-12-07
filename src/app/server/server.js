import express from 'express'
import { dbAction, getDb, memberBookmarkWrite, memberBookmarkWriteAvailable } from '../db/index.js'
import { mountMemberRuntime } from '../../../plus/auth/member-runtime.js'
import { mountAccountManagement } from '../../../plus/auth/management.js'
import { assertSingleUserMode } from '../../../plus/auth/mode.js'
import { mountSecuritySettings } from '../../../plus/security/routes.js'
import { openSecurityStore, managedSecurityFields } from '../../../plus/security/store.js'
import { ensureTianai } from '../../../plus/tianai/managed.js'
import { captchaTestOrigin } from '../../../plus/captcha/test-origin.js'
import { parseCaptchaTypes } from '../../../plus/captcha/types.js'
import { loadSecuritySettings } from '../../../plus/security/bootstrap.js'
import { createBrowserAuth } from '../lib/browser-auth.js'
import pug from 'pug'
import { wsRoutes } from '../routes/ws.js'
import { index } from '../lib/view.js'
import { httpRoutes } from '../routes/http.js'
import { getConf } from '../lib/conf.js'
import { applyExtensions, getLoginExtension } from '../lib/extensions.js'
import morgan from 'morgan'
import {
  basePath,
  packInfo,
  isDev,
  cwd
} from '../common/runtime-constants.js'
import { stripBasePath } from './base-path.js'
import { resolve } from 'path'
import log from '../common/log.js'
import { applySystemCAsToGlobalAgent } from '../lib/system-ca.js'
import globalState from './global-state.js'
import { configure as configureCssBus } from '../widgets/css-bus.js'

export async function createApp () {
  assertSingleUserMode(process.env)
  captchaTestOrigin(process.env)
  const loadedCount = applySystemCAsToGlobalAgent()
  if (loadedCount > 0) {
    log.info(`[TLS] loaded ${loadedCount} system CA certificate(s) into main process`)
  }

  const bootstrapEnv = { ...process.env }
  let runningRevision = loadSecuritySettings(process.env)
  if (parseCaptchaTypes(process.env.CAPTCHA_TYPE).includes('tianai')) await ensureTianai(process.env)
  const recoveryDirectory = runningRevision === null ? null : process.env.PLUS_SECURITY_DIR
  if (['1', 'true'].includes(process.env.ENABLE_TOTP) && !recoveryDirectory) {
    throw new Error('Administrator TOTP requires PLUS_SECURITY_DIR for persistent replay protection; disable TOTP explicitly before host-only recovery')
  }
  // Fail startup before serving traffic if the data store cannot be opened.
  await getDb()
  const extensions = (await getConf()).extensions || []
  const loginExtension = getLoginExtension(extensions)
  const auth = createBrowserAuth(process.env, basePath, {
    loginExtension,
    recordAudit: recoveryDirectory
      ? event => {
        const store = openSecurityStore(recoveryDirectory)
        try { store.recordAudit(event, runningRevision) } finally { store.close() }
      }
      : undefined,
    mfaOptions: recoveryDirectory
      ? {
          consumeTotpStep: (secret, step) => {
            let store
            try {
              store = openSecurityStore(recoveryDirectory)
              return store.consumeTotpStep(secret, step)
            } catch { return false } finally { store?.close() }
          },
          consumeRecoveryCode: (code, recoverySecret) => {
            let store
            try {
              store = openSecurityStore(recoveryDirectory)
              return store.consumeRecoveryCode(recoverySecret, code)
            } catch { return false } finally { store?.close() }
          }
        }
      : undefined
  })
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    next()
  })
  // optional BASE_PATH sub-path, see ./base-path.js
  app.use(stripBasePath())
  app.get('/healthz', (req, res) => res.set('Cache-Control', 'no-store').status(app.locals.shuttingDown ? 503 : 200).json({ status: app.locals.shuttingDown ? 'stopping' : 'ok' }))
  // parse application/x-www-form-urlencoded
  app.use(express.urlencoded({ extended: true }))

  // parse application/json
  const parseJson = express.json()
  const parseCaptchaJson = express.json({ limit: '384kb' })
  const parseMemberUpload = express.json({ limit: '1400kb' })
  app.use((req, res, next) => {
    const isCaptchaSubmission = req.method === 'POST' && ['/api/login', '/api/login-captcha/verify', '/api/plus/security-settings/captcha-test/verify'].includes(req.path)
    const isMemberUpload = req.method === 'POST' && req.path === '/api/plus/member/sftp/upload'
    const isMemberCaptcha = req.method === 'POST' && ['/api/plus/member/login', '/api/plus/member/captcha/verify'].includes(req.path)
    return (isMemberUpload ? parseMemberUpload : (isCaptchaSubmission || isMemberCaptcha) ? parseCaptchaJson : parseJson)(req, res, next)
  })

  morgan.token('safe-url', req => String(req.originalUrl || req.url).replace(/(\/api\/widget-ui\/[^/]+\/)[a-f0-9]{64}(?=\/)/g, '$1[redacted]'))
  app.use(morgan(':method :safe-url :status :res[content-length] - :response-time ms'))
  app.set('view engine', 'pug')
  // Register the engine explicitly. Without this Express lazily `require('pug')`
  // at render time, which a bundler cannot see — the string is only produced at
  // runtime, so "pug" is missing from the bundle and GET / hangs forever.
  app.engine('pug', pug.__express)
  app.set(
    'views',
    process.env.VIEW_FOLDER ||
    (
      !isDev
        ? resolve(cwd, 'dist/views')
        : resolve(cwd, 'src/app/views')
    )
  )
  app.set('x-powered-by', false)

  mountSecuritySettings(app, auth, process.env, runningRevision, bootstrapEnv, {
    activatePolicy: (effective, revision, activate, req) => {
      // Replace all managed fields with the validated effective snapshot.
      for (const key of managedSecurityFields) {
        if (!Object.hasOwn(effective, key)) delete process.env[key]
        else process.env[key] = effective[key]
      }
      runningRevision = revision
      activate(req)
      memberRuntime?.invalidate()
    }
  })
  // Members use the restricted application, never upstream admin RPC.
  const accountStore = mountAccountManagement(app, auth, recoveryDirectory, dbAction, () => memberRuntime?.enabled() === true)
  const memberRuntime = mountMemberRuntime(app, auth, recoveryDirectory, accountStore, dbAction, process.env, basePath, { bookmarkWrite: memberBookmarkWrite, bookmarkWriteAvailable: memberBookmarkWriteAvailable })
  app.locals.closeMemberRuntime = () => memberRuntime?.invalidate()
  app.use((req, res, next) => {
    res.locals.memberModeEnabled = memberRuntime?.enabled() === true
    next()
  })
  app.get('/member', (req, res) => {
    if (!memberRuntime?.enabled()) return res.sendStatus(404)
    res.set('Cache-Control', 'no-store')
    if (auth.hasAdminSession(req)) return res.status(409).type('text/plain').send('请退出管理员账户，或在无痕窗口打开普通用户登录。 / Sign out of the administrator account or open member sign-in in a private browser window.')
    res.render('member', { isDev, basePath, version: packInfo.version })
  })
  app.get('/member/native', (req, res) => {
    if (!memberRuntime?.enabled()) return res.sendStatus(404)
    if (auth.hasAdminSession(req)) return res.sendStatus(409)
    res.locals.memberNativePreview = true
    return index(req, res)
  })
  httpRoutes(app, auth)
  wsRoutes(app, auth)
  // Widget stylesheets are applied in the renderer, so a widget's css has to
  // reach the browser: this is the web app's counterpart of the desktop
  // ipc broadcast (see ipc.js and client/common/widget-style-host.js). A tab
  // that loads while widgets are running asks getWidgetStyles instead.
  configureCssBus(payload => {
    const ws = globalState.getCommonWs()
    if (!ws || ws.readyState !== 1 || typeof ws.s !== 'function') {
      return
    }
    try {
      ws.s({ type: 'widget-css', ...payload })
    } catch (e) {
      log.error('widget css broadcast fails', e)
    }
  })
  await applyExtensions(app, auth.requireSession, extensions)
  return app
}
