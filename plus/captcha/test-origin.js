// Host-only configuration. An isolated renderer must not share the application's
// hostname (even if the port differs, cookies are scoped to the hostname).
export function httpsOrigin (value) {
  if (typeof value !== 'string' || !URL.canParse(value)) throw new TypeError('Invalid CAPTCHA test HTTPS origin')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.origin !== value || !url.hostname || url.username || url.password) throw new TypeError('CAPTCHA test origins must be exact HTTPS origins')
  return url
}

export function captchaTestOrigin (env) {
  if (!env.PLUS_CAPTCHA_TEST_ORIGIN) return ''
  const app = httpsOrigin(env.PUBLIC_ORIGIN)
  const isolated = httpsOrigin(env.PLUS_CAPTCHA_TEST_ORIGIN)
  if (app.hostname === isolated.hostname) throw new TypeError('CAPTCHA test renderer requires a separate hostname')
  return isolated.origin
}

// Only management-test adapters may expect the dedicated test hostname.
// Ordinary login adapters continue to enforce their saved production hostname.
export function captchaTestEnvironment (env, mode = 'native') {
  const isolated = mode === 'isolated' ? captchaTestOrigin(env) : ''
  return isolated ? { ...env, RECAPTCHA_HOSTNAME: new URL(isolated).hostname } : env
}
