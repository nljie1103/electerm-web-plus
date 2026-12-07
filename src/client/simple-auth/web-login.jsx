import { turnstileErrorText } from './turnstile-errors.js'
import { auto } from 'manate/react'
import React, { useState, useEffect, useRef, lazy, Suspense } from 'react'
import {
  Button,
  ConfigProvider,
  Input,
  Radio,
  Spin,
  Typography,
  theme as antdTheme
} from 'antd'
import {
  ArrowRightOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  Loading3QuartersOutlined
} from '@ant-design/icons'
import Main from '../electerm-react/components/main/main.jsx'
import UiTheme from '../electerm-react/components/main/ui-theme'
import LoginSceneBoundary from './login-scene-boundary.jsx'
import CaptchaGroup from './captcha-group.jsx'
import useCaptchaVerification from './use-captcha-verification.js'
import { canRefreshVerification, mfaExpiresAt } from './login-state.js'
import { loginLang, loginText, setLoginLang } from './login-i18n'
import { defaultTheme, defaultThemeLight } from '../electerm-react/common/theme-defaults'
import './web-login.styl'

// Everything decorative about this screen - starfield, hero (and with it the
// 3D wordmark), language picker, footer - is one lazy chunk. It is only mounted
// once we know a password is actually wanted, so an instance that has none
// (ENABLE_AUTH off) goes from the auth check straight to the app without ever
// downloading the scene: no three.js, no .glb, no starfield canvas.
const LoginShell = lazy(() => import('./login-shell.jsx'))

const ExtensionForm = lazy(async () => {
  const url = new URL(window.et.url('/api/login/form'), window.location.origin)
  const { createForm } = await import(/* @vite-ignore */ url.href)
  return { default: createForm({ React, Input, Button }) }
})

const themeKey = 'electermWebLoginTheme'

function readLoginTheme () {
  try {
    return window.localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function withLoginTheme (node, mode) {
  const { config, antd } = loginThemes[mode]
  return (
    <ConfigProvider theme={antd}>
      <UiTheme themeConfig={config} />
      {node}
    </ConfigProvider>
  )
}

function makeLoginTheme (config, algorithm) {
  return {
    config,
    antd: {
      algorithm,
      token: {
        borderRadius: 3,
        colorPrimary: config.primary,
        colorBgBase: config.main,
        colorBgContainer: config['main-light'],
        colorError: config.error,
        colorInfo: config.info,
        colorSuccess: config.success,
        colorWarning: config.warn,
        colorTextBase: config.text,
        colorLink: config['text-light'],
        motion: false
      }
    }
  }
}

const loginThemes = {
  dark: makeLoginTheme(defaultTheme().uiThemeConfig, antdTheme.darkAlgorithm),
  light: makeLoginTheme(defaultThemeLight().uiThemeConfig, antdTheme.defaultAlgorithm)
}

// window.translate() would be en_us on this screen whatever the visitor reads
// (the user config, and with it the language, is not loaded until the password
// is accepted), so the form's own strings come from the same place as the
// scene's.
export default auto(function Login ({ store }) {
  return <LoginForm store={store} authChecked={store.authChecked} logined={store.logined} logining={store.logining} fetchingUser={store.fetchingUser} />
})

function LoginForm ({ store, authChecked, logined, logining, fetchingUser }) {
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [error, setError] = useState('')
  const [captchaError, setCaptchaError] = useState('')
  const [captcha, setCaptcha] = useState(null)
  const [captchaAnswer, setCaptchaAnswer] = useState({})
  const [captchaLoading, setCaptchaLoading] = useState(false)
  const [captchaLoadFailed, setCaptchaLoadFailed] = useState(false)
  const [retryAt, setRetryAt] = useState(0)
  const [retrySeconds, setRetrySeconds] = useState(0)
  const [pending, setPending] = useState(null)
  const [emailCode, setEmailCode] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [mfaMethod, setMfaMethod] = useState('totp')
  const alternative = pending?.mode === 'any'
  const showEmail = pending?.email && (!alternative || mfaMethod === 'email')
  const showTotp = pending?.totp && (!alternative || mfaMethod === 'totp')
  const emailReady = showEmail && (!alternative || pending.emailSent)
  const validEmail = emailCode.length === 6 && !/[^0-9]/.test(emailCode)
  const validTotp = (totpCode.length === 6 && !/[^0-9]/.test(totpCode)) ||
    (pending?.recovery && totpCode.length === 32 && !/[^a-f0-9]/.test(totpCode))
  const mfaReady = (!showEmail || (emailReady && validEmail)) && (!showTotp || validTotp)

  const captchaEnabled = captcha ? captcha.type !== 'none' : window.et.captchaType && window.et.captchaType !== 'none'
  const [lang, setLang] = useState(loginLang)
  const [mode, setMode] = useState(readLoginTheme)
  const passwordInput = useRef(null)
  const submitting = useRef(false)
  const refreshing = useRef(false)
  const refreshAfterCooldown = useRef(false)
  const mfaDeadline = useRef(0)

  const t = loginText(lang)
  const captchaProgress = useCaptchaVerification(captcha, captchaAnswer, setCaptchaAnswer, () => {}, () => refreshCaptcha(true))
  const canRefresh = canRefreshVerification({ loading: captchaLoading, busy: logining, retryAt, retrySeconds, loadFailed: captchaLoadFailed, failed: captchaProgress.failed, challenge: captcha })
  useEffect(() => {
    const tick = () => setRetrySeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)))
    tick()
    if (!retryAt) return
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [retryAt])
  const captchaReady = !!captcha && !captchaLoading && (!captchaEnabled || (!!captchaProgress.receipt && captchaProgress.expires > Date.now()))

  useEffect(() => {
    window.localStorage.removeItem('tokenElecterm')
    store.getConstants()
  }, [])

  const handleLangChange = (next) => {
    setLoginLang(next)
    setLang(next)
  }

  const toggleTheme = () => {
    const next = mode === 'dark' ? 'light' : 'dark'
    setMode(next)
    try {
      window.localStorage.setItem(themeKey, next)
    } catch {
      // Storage may be unavailable. Keep the choice for this visit.
    }
  }

  const refreshCaptcha = async (force = false) => {
    if (refreshing.current || Date.now() < retryAt || (force !== true && !canRefresh)) return
    refreshing.current = true
    setCaptchaLoading(true)
    setCaptchaError('')
    setCaptchaLoadFailed(false)
    setCaptcha(null)
    setCaptchaAnswer({})
    try {
      const response = await window.fetch(window.et.url('/api/login-captcha'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      })
      if (response.status === 429) {
        setRetryAt(Date.now() + Math.max(1, Math.min(60, Number(response.headers.get('Retry-After')) || 60)) * 1000)
        setCaptchaError('captchaRateLimited')
        setCaptchaLoadFailed(true)
        return
      }
      if (!response.ok) throw new Error('CAPTCHA')
      const data = await response.json()
      setCaptcha(data)
      setCaptchaAnswer({})
    } catch {
      setCaptchaLoadFailed(true)
      setCaptchaError('captchaUnavailable')
    } finally {
      refreshing.current = false
      setCaptchaLoading(false)
    }
  }

  useEffect(() => {
    if (authChecked && !logined && window.et.authEnabled && !window.et.memberNativePreview && store.hasLoginForm === false) refreshCaptcha(true)
  }, [authChecked, logined, store.hasLoginForm])

  useEffect(() => {
    if (refreshAfterCooldown.current && !pending && !logining && !captchaLoading && retrySeconds === 0 && Date.now() >= retryAt) {
      refreshAfterCooldown.current = false
      refreshCaptcha(true)
    }
  }, [retrySeconds, retryAt, pending, logining, captchaLoading])

  const restart = (expired = false) => {
    mfaDeadline.current = 0
    setPending(null)
    setMfaMethod('totp')
    setPasswordVisible(false)
    setEmailCode('')
    setTotpCode('')
    setError(expired === true ? 'mfaExpired' : '')
    if (Date.now() < retryAt) refreshAfterCooldown.current = true
    else refreshCaptcha(true)
  }

  useEffect(() => {
    if (!pending || logining) return
    const expire = () => restart(true)
    const timer = setTimeout(expire, Math.max(0, mfaDeadline.current - Date.now()))
    return () => clearTimeout(timer)
  }, [pending, logining, retryAt])

  const requestEmail = async () => {
    if (!alternative || !pending || submitting.current || Date.now() < retryAt) return
    submitting.current = true
    setError('')
    try {
      const result = await store.login({ challengeId: pending.challengeId, mfaAction: 'send-email' })
      if (result && typeof result === 'object') {
        mfaDeadline.current = mfaExpiresAt(result.expiresInMs)
        setPending(result)
      }
      else {
        if (result === 'mfaExpired') restart(true)
        else setError(result || 'loginFailed')
        if (result === 'tooManyAttempts') setRetryAt(Date.now() + (store.loginRetryAfter || 1) * 1000)
      }
    } finally { submitting.current = false }
  }

  const handleSubmit = async () => {
    if (logining || fetchingUser || submitting.current || Date.now() < retryAt || (pending && !mfaReady)) return
    // Read the native field at submit time. Browser password managers may
    // autofill without dispatching input/change events. Never gate CAPTCHA
    // readiness on a cached password value.
    const password = pending ? '' : passwordInput.current?.value || ''
    if (!pending && !password) {
      return setError('passwordRequired')
    }
    if (!pending && !captchaReady) {
      return setError('captchaRequired')
    }
    submitting.current = true
    setError('')
    try {
      const result = await store.login(pending
        ? { challengeId: pending.challengeId, emailCode, totpCode, ...(alternative ? { mfaMethod } : {}) }
        : { password, captchaId: captcha?.id, captchaReceipt: captchaProgress.receipt })
      if (result && typeof result === 'object') {
        mfaDeadline.current = mfaExpiresAt(result.expiresInMs)
        setPending(result)
        setMfaMethod('totp')
        setPasswordVisible(false)
        setCaptcha(null)
        setCaptchaAnswer({})
      } else if (result) {
        setError(result)
        if (result === 'tooManyAttempts') setRetryAt(Date.now() + (store.loginRetryAfter || 1) * 1000)
        if (!pending && result === 'tooManyAttempts' && store.loginCaptchaConsumed) {
          setCaptcha(null)
          setCaptchaAnswer({})
          refreshAfterCooldown.current = true
        }
        if (pending && result === 'mfaExpired') restart(true)
        if (pending && result === 'incorrectMfa') { setEmailCode(''); setTotpCode('') }
        if (!pending && ['incorrectPassword', 'incorrectCaptcha'].includes(result)) {
          // The verified challenge was consumed (or is invalid). Request one
          // replacement immediately, subject to the existing server limits.
          await refreshCaptcha(true)
        } else if (!pending && result !== 'tooManyAttempts') {
          setCaptcha(null)
          setCaptchaLoadFailed(true)
        }
      }
    } finally {
      submitting.current = false
    }
  }

  // Shown while the auth check is in flight, and while the scene chunk is on
  // the wire. No hero/spinner-inside-a-page here: the point is that neither the
  // scene nor its chunk is referenced until we know we need it.
  const renderLoading = () => (
    <div className='login-loading'>
      <Loading3QuartersOutlined spin />
    </div>
  )

  // The form itself, kept separate from the scene around it: if the scene chunk
  // fails to load, this is what the fallback renders, so a password can still
  // be typed and the visitor is never stuck on a blank page.
  const renderForm = () => {
    const {
      logining,
      fetchingUser
    } = store

    if (store.hasLoginForm) {
      return (
        <LoginSceneBoundary fallback={<p role='alert'>{t.loadFailed} <Button onClick={() => window.location.reload()}>{t.retry}</Button></p>}>
          <Suspense fallback={renderLoading()}>
            <h2 className='login-form-title'>electerm-web</h2>
            <ExtensionForm
              lang={lang} text={t} busy={logining || fetchingUser}
              login={credentials => store.login(credentials)} url={window.et.url}
            />
          </Suspense>
        </LoginSceneBoundary>
      )
    }

    return (
      <>
        <h2 className='login-form-title'>electerm-web</h2>
        <div className='pd2x aligncenter'>
          {pending
            ? (
              <div className='login-verification'>
                {alternative && (
                  <Radio.Group value={mfaMethod} disabled={logining} onChange={e => { setMfaMethod(e.target.value); setError(''); setEmailCode(''); setTotpCode('') }}>
                    <Radio value='totp'>{lang === 'zh' ? '身份验证器' : 'Authenticator'}</Radio>
                    <Radio value='email'>{lang === 'zh' ? '邮箱验证' : 'Email'}</Radio>
                  </Radio.Group>
                )}
                {showEmail && alternative && !pending.emailSent && (
                  <Button block disabled={logining || retrySeconds > 0} onClick={requestEmail}>{lang === 'zh' ? '发送邮箱验证码' : 'Send email code'}</Button>
                )}
                {emailReady && (
                  <Input aria-label={t.emailCode} placeholder={t.emailCode} value={emailCode} inputMode='numeric' autoComplete='one-time-code' maxLength={6} onChange={e => setEmailCode(e.target.value)} onPressEnter={handleSubmit} />
                )}
                {showTotp && (
                  <Input aria-label={t.totpCode} placeholder={pending.recovery ? (lang === 'zh' ? '六位验证码或恢复码' : 'Authenticator or recovery code') : t.totpCode} value={totpCode} inputMode={pending.recovery ? 'text' : 'numeric'} autoComplete='one-time-code' maxLength={pending.recovery ? 32 : 6} onChange={e => setTotpCode(e.target.value)} onPressEnter={handleSubmit} />
                )}
                <Button type='primary' block disabled={logining || fetchingUser || !mfaReady || retrySeconds > 0} onClick={handleSubmit}>{t.signIn}</Button>
                <Button type='link' disabled={logining} onClick={restart}>{t.backToLogin}</Button>
              </div>
              )
            : (
              <>
                <form className='plus-password-form' onSubmit={event => { event.preventDefault(); handleSubmit() }}>
                  <div className='plus-password-field'>
                    <input
                      ref={passwordInput}
                      name='password'
                      type={passwordVisible ? 'text' : 'password'}
                      autoComplete='current-password'
                      aria-label={t.password}
                      aria-describedby={error ? 'login-error' : undefined}
                      aria-invalid={error === 'passwordRequired' || error === 'incorrectPassword'}
                      readOnly={logining || fetchingUser}
                      onInput={() => setError('')}
                      placeholder={t.password}
                    />
                    <button
                      type='button'
                      className='plus-password-visibility'
                      aria-label={passwordVisible ? (lang === 'zh' ? '隐藏密码' : 'Hide password') : (lang === 'zh' ? '显示密码' : 'Show password')}
                      aria-pressed={passwordVisible}
                      onClick={() => setPasswordVisible(value => !value)}
                    >{passwordVisible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                    </button>
                  </div>
                  <Button
                    htmlType='submit'
                    aria-label={t.signIn}
                    icon={<ArrowRightOutlined />}
                    disabled={logining || fetchingUser || !captchaReady || retrySeconds > 0}
                  />
                </form>
                {window.et.memberModeEnabled && <Button type='link' href={window.et.url('/member')}>{lang === 'zh' ? '普通用户登录（用户名和密码）' : 'Member sign-in (username and password)'}</Button>}
                {captcha?.ipWhitelisted === true && <Typography.Text type='secondary'>{lang === 'zh' ? '当前 IP 已命中白名单，仅需登录密码' : 'Trusted IP matched. Only the login password is required.'}</Typography.Text>}
                {!captcha && !captchaEnabled && canRefresh && <Button type='link' onClick={() => refreshCaptcha()}>{t.refreshCaptcha}</Button>}
                {captchaLoading && <Typography.Text type='secondary' role='status'><Spin size='small' /> {t.loadingCaptcha}</Typography.Text>}
                {captchaEnabled && (
                  <CaptchaGroup key={captcha?.id} allowRefresh={canRefresh} progress={captchaProgress} challenge={captcha} answers={captchaAnswer} setAnswers={setCaptchaAnswer} lang={lang} mode={mode} onError={code => { setCaptchaLoadFailed(true); setCaptchaError(turnstileErrorText(code, lang) || (typeof code === 'string' && /^tencent-10[0-9]{2}$/.test(code)) ? code : code === 'recaptcha-widget-error' ? code : 'captchaUnavailable') }} onRefresh={() => refreshCaptcha()} disabled={captchaLoading || logining} labels={t} />
                )}
              </>
              )}
          {retrySeconds > 0 && <Typography.Text type='secondary'>{lang === 'zh' ? '请等待 ' + retrySeconds + ' 秒再试' : 'Retry in ' + retrySeconds + ' seconds'}</Typography.Text>}
          {error && (
            <div id='login-error' role='alert'>
              <Typography.Text type='danger'>{t[error] || t.loginFailed}</Typography.Text>
            </div>
          )}
          {captchaError && (
            <div id='captcha-error' role='alert'>
              <Typography.Text type='danger'>{turnstileErrorText(captchaError, lang) || (captchaError === 'recaptcha-widget-error' ? (lang === 'zh' ? '谷歌组件加载失败，请核对 Checkbox 密钥及网络。' : 'Google widget failed. Check the Checkbox key and network.') : /^tencent-10[0-9]{2}$/.test(captchaError) ? (lang === 'zh' ? '腾讯验证码加载失败（' + captchaError.slice(8) + '），请刷新重试。' : 'Tencent verification failed (' + captchaError.slice(8) + '). Retry.') : t[captchaError])}</Typography.Text>
            </div>
          )}
        </div>

        <div>
          <Spin
            spinning={logining || fetchingUser}
          />
        </div>
      </>
    )
  }

  const renderLogin = () => {
    return (
      <LoginSceneBoundary fallback={<div className='login-plain'>{renderForm()}</div>}>
        <Suspense fallback={renderLoading()}>
          <LoginShell lang={lang} onLangChange={handleLangChange} mode={mode} onToggleTheme={toggleTheme}>
            {renderForm()}
          </LoginShell>
        </Suspense>
      </LoginSceneBoundary>
    )
  }

  if (!authChecked) {
    return withLoginTheme(renderLoading(), mode)
  } else if (!logined) {
    if (window.et.authEnabled && !window.et.memberNativePreview && store.hasLoginForm !== undefined) return withLoginTheme(renderLogin(), mode)
    return withLoginTheme(
      <div className='login-plain'>
        <p role='alert'>{t.loadFailed}</p>
        <Button onClick={() => store.getConstants()} disabled={fetchingUser}>{t.retry}</Button>
      </div>, mode
    )
  }

  return (
    <Main
      store={store}
    />
  )
}
