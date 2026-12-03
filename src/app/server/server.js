import express from 'express'
import { dbAction } from '../db/index.js'
import { mountAccountManagement } from '../../../plus/auth/management.js'
import { assertSingleUserMode } from '../../../plus/auth/mode.js'
import { mountSecuritySettings } from '../../../plus/security/routes.js'
import { openSecurityStore, managedSecurityFields } from '../../../plus/security/store.js'
import { loadSecuritySettings } from '../../../plus/security/bootstrap.js'
import { createBrowserAuth } from '../lib/browser-auth.js'
import pug from 'pug'
import { wsRoutes } from '../routes/ws.js'
import { httpRoutes } from '../routes/http.js'
import { applyExtensions } from '../lib/extensions.js'
import morgan from 'morgan'
import {
  basePath,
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
  const loadedCount = applySystemCAsToGlobalAgent()
  if (loadedCount > 0) {
    log.info(`[TLS] loaded ${loadedCount} system CA certificate(s) into main process`)
  }

  const bootstrapEnv = { ...process.env }
  let runningRevision = loadSecuritySettings(process.env)
  const recoveryDirectory = runningRevision === null ? null : process.env.PLUS_SECURITY_DIR
  const auth = createBrowserAuth(process.env, basePath, {
    recordAudit: recoveryDirectory
      ? event => {
        const store = openSecurityStore(recoveryDirectory)
        try { store.recordAudit(event, runningRevision) } finally { store.close() }
      }
      : undefined,
    mfaOptions: recoveryDirectory
      ? {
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
  // optional BASE_PATH sub-path, see ./base-path.js
  app.use(stripBasePath())
  // parse application/x-www-form-urlencoded
  app.use(express.urlencoded({ extended: true }))

  // parse application/json
  const parseJson = express.json()
  const parseCaptchaJson = express.json({ limit: '384kb' })
  app.use((req, res, next) => {
    const isCaptchaSubmission = req.method === 'POST' && ['/api/login', '/api/login-captcha/verify', '/api/plus/security-settings/captcha-test/verify'].includes(req.path)
    return (isCaptchaSubmission ? parseCaptchaJson : parseJson)(req, res, next)
  })

  app.use(morgan(
    ':method :url :status :res[content-length] - :response-time ms'
  ))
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
    }
  })
  // Preparation only: new accounts have no upstream login or RPC access.
  mountAccountManagement(app, auth, recoveryDirectory, dbAction)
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
  await applyExtensions(app, auth.requireSession)
  return app
}
