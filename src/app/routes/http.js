import express from 'express'
import { index } from '../lib/view.js'
import { getConstants } from '../lib/get-constants.js'
import { relative, resolve, sep } from 'path'
import {
  cwd,
  isDev
} from '../common/runtime-constants.js'
import { fileTransferRoutes } from './file-transfer.js'
import { mountWidgetAssets } from '../widgets/client-assets.js'
import { widgetUIRoutes } from './widget-ui.js'
import { iconRoutes } from './icon.js'

export function httpRoutes (app, auth) {
  app.get('/', index)
  app.post('/api/login', auth.login)
  app.post('/api/login-captcha', auth.captcha)
  app.post('/api/login-captcha/verify', auth.verifyCaptchaPart)
  if (auth.challenge) app.post('/api/login/challenge', auth.challenge)
  if (auth.clientFile) {
    app.get('/api/login/form', (req, res) => {
      res.set('Cache-Control', 'no-store').type('js').sendFile(auth.clientFile, { dotfiles: 'allow' })
    })
  }
  app.post('/api/logout', auth.logout)
  app.get('/api/get-constants', auth.requireSession, getConstants)
  fileTransferRoutes(app, auth.requireSession)
  // downloaded bookmark icons, `<data dir>/icons`; an <img> is the client, so
  // authorized via the administrator's same-origin cookie
  iconRoutes(app, auth.requireSession)
  // a widget's own <iframe> document and session-scoped asset tickets
  widgetUIRoutes(app, auth)
  mountWidgetAssets(app, auth.requireSession)
  // A distinct document for commercial management tests. Enforce opacity
  // even when the URL is opened directly, not just via the iframe attribute.
  app.get('/plus-captcha/test-frame.html', (req, res) => {
    const vendors = 'https://*.captcha.qcloud.com https://*.qq.com https://*.tencent.com https://global.turing.captcha.gtimg.com https://www.tycaptcha.com https://turing.captcha.gtimg.com https://*.geetest.com https://*.geevisit.com https://challenges.cloudflare.com https://*.hcaptcha.com https://www.google.com https://www.recaptcha.net https://*.gstatic.com'
    res.set('Cache-Control', 'no-store')
    res.set('Content-Security-Policy', "sandbox allow-scripts; default-src 'none'; script-src 'self' " + vendors +
      "; connect-src " + vendors + "; frame-src " + vendors + "; img-src data: blob: " + vendors +
      "; style-src 'unsafe-inline' " + vendors + "; font-src data: " + vendors +
      "; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
    res.sendFile(resolve(cwd, isDev ? 'src/client/statics' : 'dist/assets', 'plus-captcha/test-frame.html'))
  })
  if (isDev) {
    app.use(express.static(
      resolve(cwd, 'node_modules')
    ))
    app.use(express.static(
      resolve(cwd, 'src/client/statics')
    ))
  } else {
    const assets = resolve(cwd, 'dist/assets')
    app.get(/^\/css\/_temp_[^/]*\.css$/, (req, res) => res.set('Cache-Control', 'no-store').type('css').send(''))
    app.use(express.static(assets, {
      setHeaders (res, file) {
        const name = relative(assets, file).split(sep).join('/')
        const hashed = /^(?:chunk|assets)\/[^/]+-[\w-]{8}\.\w+$/.test(name)
        res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-store')
      }
    }))
  }
}
