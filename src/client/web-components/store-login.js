import { loginServiceError } from '../simple-auth/login-state.js'
import { memberRequest } from './member-native-bridge.js'
import Fetch from '../electerm-react/common/fetch.jsx'
import { initWsCommon } from '../electerm-react/common/fetch-from-server.js'

export default Store => {
  Store.prototype.getConstants = async function () {
    const { store } = window
    store.fetchingUser = true
    const res = window.et.memberNativePreview
      ? await memberRequest('/native/config').catch(() => null)
      : await Fetch.get(window.et.url('/api/get-constants'), null, {
        handleErr: err => {
          store.hasLoginForm = err.status === 401 ? err.headers?.get('X-Electerm-Login-Form') === '1' : undefined
          console.log(err)
        }
      })
    if (res) {
      Object.assign(window.pre, res)
      window.reqs.fs.constants = window.pre.fsConstants
      store.updateConfig(res.config)
      await initWsCommon()
      Object.assign(store, {
        logined: true,
        authChecked: true,
        fetchingUser: false,
        logining: false
      })
      return true
    } else {
      console.log('getConstants err')
      store.authChecked = true
      Object.assign(store, {
        authChecked: true,
        logined: false,
        fetchingUser: false
      })
      return false
    }
  }
  Store.prototype.login = async function (credentials) {
    const { store } = window
    store.logining = true
    store.loginRetryAfter = 0
    store.loginCaptchaConsumed = false
    try {
      const res = await window.fetch(window.et.url('/api/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(typeof credentials === 'string' ? { password: credentials } : credentials)
      })
      if (res.status === 202) return await res.json()
      if (res.status === 503) {
        const detail = await res.json().catch(() => null)
        return loginServiceError(detail?.error)
      }
      if (res.status === 401) {
        const detail = await res.json().catch(() => null)
        const messages = { 'password-invalid': 'incorrectPassword', 'captcha-invalid': 'incorrectCaptcha', 'mfa-invalid': 'incorrectMfa', 'mfa-expired': 'mfaExpired' }
        return Object.hasOwn(messages, detail?.error) ? messages[detail.error] : store.hasLoginForm ? 'incorrectPassword' : credentials?.challengeId ? 'incorrectMfa' : 'loginFailed'
      }
      if (res.status === 429) {
        const detail = await res.json().catch(() => null)
        store.loginCaptchaConsumed = detail?.captchaConsumed === true
        store.loginRetryAfter = Math.max(1, Math.min(86400, Number(res.headers.get('Retry-After')) || 1))
        return 'tooManyAttempts'
      }
      if (!res.ok) return 'loginFailed'
      if (window.__plusNativeCaptchaLoaded || store.hasLoginForm) {
        // A full navigation ends the pre-login third-party SDK lifecycle.
        window.location.reload()
        return ''
      }
      if (!await store.getConstants()) return 'loginFailed'
      return ''
    } catch {
      return 'loginFailed'
    } finally {
      store.logining = false
      store.fetchingUser = false
      store.authChecked = true
    }
  }
}
