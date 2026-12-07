import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { httpsOrigin } from './test-origin.js'

// Standalone, stateless process: no app imports, database, credentials, APIs,
// session cookies, arbitrary static paths or shared application volume.
export function createCaptchaTestHost ({ parentOrigin, publicOrigin, directory }) {
  const parent = httpsOrigin(parentOrigin)
  const host = httpsOrigin(publicOrigin)
  if (parent.hostname === host.hostname) throw new TypeError('CAPTCHA test host must use a separate hostname')
  const template = readFileSync(resolve(directory, 'test-frame.html'), 'utf8')
  const js = readFileSync(resolve(directory, 'test-frame.js'))
  const providers = {
    '/plus-captcha/test-frame.html': ['recaptcha', 'https://www.google.com https://www.recaptcha.net https://*.gstatic.com'],
    '/plus-captcha/tencent.html': ['tencent', 'https://*.captcha.qcloud.com https://*.qq.com https://*.tencent.com https://global.turing.captcha.gtimg.com https://turing.captcha.gtimg.com https://www.tycaptcha.com'],
    '/plus-captcha/geetest.html': ['geetest', 'https://*.geetest.com https://*.geevisit.com']
  }
  const csp = vendors => "sandbox allow-scripts allow-same-origin; default-src 'none'; script-src 'self' " + vendors +
    "; connect-src " + vendors + "; frame-src " + vendors +
    "; img-src data: blob: " + vendors + "; style-src 'unsafe-inline' " + vendors +
    "; font-src data: " + vendors + "; worker-src 'self' blob: " + vendors +
    "; base-uri 'none'; form-action 'none'; frame-ancestors " + parent.origin
  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin')
    res.setHeader('Content-Security-Policy', csp(''))
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return }
    // Never serve the application, a directory listing, or a proxy endpoint.
    const route = req.url
    const spec = Object.hasOwn(providers, route) ? providers[route] : null
    const data = spec
      ? template.replace('<head>', '<head><meta name="plus-test-parent-origin" content="' + parent.origin + '"><meta name="plus-test-provider" content="' + spec[0] + '">')
      : route === '/plus-captcha/test-frame.js' ? js : null
    if (spec) res.setHeader('Content-Security-Policy', csp(spec[1]))
    if (data === null) { res.writeHead(404).end(); return }
    res.setHeader('Content-Type', typeof data === 'string' ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8')
    res.writeHead(200).end(req.method === 'HEAD' ? undefined : data)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const directory = process.env.CAPTCHA_TEST_ASSETS || fileURLToPath(new URL('../../dist/assets/plus-captcha/', import.meta.url))
  const server = createCaptchaTestHost({ parentOrigin: process.env.CAPTCHA_TEST_PARENT_ORIGIN, publicOrigin: process.env.CAPTCHA_TEST_PUBLIC_ORIGIN, directory })
  const port = Number(process.env.CAPTCHA_TEST_PORT || 5579)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid CAPTCHA test port')
  server.listen(port, process.env.CAPTCHA_TEST_BIND || '127.0.0.1', () => console.log('Dedicated CAPTCHA test renderer listening on', port))
}
