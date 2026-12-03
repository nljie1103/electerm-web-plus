import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Radio, Space } from 'antd'
import CaptchaGroup, { captchaComplete, captchaPayload } from './captcha-group.jsx'

export default function SecurityReauth ({ zh, onSuccess, onCancel }) {
  const t = (en, cn) => zh ? cn : en
  const [password, setPassword] = useState('')
  const [captcha, setCaptcha] = useState(null)
  const [answers, setAnswers] = useState({})
  const [pending, setPending] = useState(null)
  const [method, setMethod] = useState('totp')
  const [emailCode, setEmailCode] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const post = (path, body) => fetch(window.et.url(path), {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const refresh = async () => {
    setCaptcha(null)
    setAnswers({})
    try {
      const res = await post('/api/login-captcha', {})
      if (!res.ok) throw new Error('CAPTCHA')
      setCaptcha(await res.json())
    } catch { setError(t('Cannot load verification. Retry.', '验证码加载失败，请重试。')) }
  }
  useEffect(() => { refresh() }, [])
  const submit = async (sendEmail = false) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      const body = pending
        ? sendEmail
          ? { challengeId: pending.challengeId, mfaAction: 'send-email' }
          : { challengeId: pending.challengeId, emailCode, totpCode, ...(pending.mode === 'any' ? { mfaMethod: method } : {}) }
        : { password, captchaId: captcha?.id, captchaAnswer: captchaPayload(captcha, answers) }
      const response = await post('/api/plus/security-settings/reauth', body)
      if (response.status === 202) {
        setPending(await response.json())
        setPassword('')
        setCaptcha(null)
        setAnswers({})
      } else if (response.ok) {
        onSuccess()
      } else {
        setError(response.status === 429
          ? t('Too many attempts or email requests. Wait and retry.', '操作过于频繁，请稍后重试。')
          : t('Verification failed or expired. For TOTP, use a new current code.', '验证失败或已过期。身份验证器请使用下一组有效动态码。'))
        if (!pending) await refresh()
      }
    } catch { setError(t('Request failed. Retry.', '请求失败，请重试。')) } finally {
      running.current = false
      setBusy(false)
    }
  }
  const email = pending?.email && (pending.mode !== 'any' || method === 'email')
  const totp = pending?.totp && (pending.mode !== 'any' || method === 'totp')
  const emailReady = email && (pending.mode !== 'any' || pending.emailSent)
  const ready = pending
    ? (!email || (emailReady && /^[0-9]{6}$/.test(emailCode))) && (!totp || /^[0-9]{6}$/.test(totpCode) || (pending.recovery && /^[a-f0-9]{32}$/.test(totpCode)))
    : !!password && !!captcha && (captcha.type === 'none' || captchaComplete(captcha, answers))
  return (
    <div className='plus-security-subsection plus-security-reauth'>
      <h3>{t('Verify your identity to continue', '确认身份后继续操作')}</h3>
      <p>{t('Your unsaved settings are preserved. Complete the current login policy; existing terminal sessions stay open.', '未保存的设置已保留。请完成当前登录验证，验证成功自动继续原操作，无须退出登录。')}</p>
      {!pending
        ? (
          <>
            <Input.Password aria-label={t('Login password', '登录密码')} autoComplete='current-password' value={password} disabled={busy} onChange={e => setPassword(e.target.value)} placeholder={t('Enter current login password', '请输入当前登录密码')} />
            {captcha && captcha.type !== 'none' && <CaptchaGroup challenge={captcha} answers={answers} setAnswers={setAnswers} lang={zh ? 'zh' : 'en'} onError={() => setError(t('Verification unavailable', '验证码不可用'))} onRefresh={refresh} disabled={busy} labels={{ refreshCaptcha: t('Refresh CAPTCHA', '刷新验证码') }} />}
            {!captcha && <Button disabled={busy} onClick={refresh}>{t('Reload verification', '重新加载验证码')}</Button>}
          </>
          )
        : (
          <>
            {pending.mode === 'any' && <Radio.Group value={method} disabled={busy} onChange={e => setMethod(e.target.value)}><Radio value='totp'>{t('Authenticator', '身份验证器')}</Radio><Radio value='email'>{t('Email', '邮箱验证')}</Radio></Radio.Group>}
            {email && !emailReady && <Button disabled={busy} onClick={() => submit(true)}>{t('Send email code', '发送邮箱验证码')}</Button>}
            {emailReady && <Input aria-label={t('Current email code', '当前邮箱验证码')} autoComplete='one-time-code' inputMode='numeric' maxLength={6} value={emailCode} onChange={e => setEmailCode(e.target.value)} disabled={busy} />}
            {totp && <Input aria-label={t('Current authenticator code', '当前身份验证器验证码')} autoComplete='one-time-code' value={totpCode} maxLength={pending.recovery ? 32 : 6} disabled={busy} onChange={e => setTotpCode(e.target.value)} placeholder={t('Authenticator or recovery code', '动态验证码或恢复码')} />}
          </>
          )}
      {error && <Alert type='error' showIcon message={error} />}
      <Space wrap>
        <Button type='primary' disabled={!ready || busy} loading={busy} onClick={() => submit()}>{t('Verify and continue', '验证并继续')}</Button>
        {pending && <Button disabled={busy} onClick={() => { setPending(null); setEmailCode(''); setTotpCode(''); refresh() }}>{t('Start again', '重新验证')}</Button>}
        <Button disabled={busy} onClick={onCancel}>{t('Cancel', '取消')}</Button>
      </Space>
    </div>
  )
}
