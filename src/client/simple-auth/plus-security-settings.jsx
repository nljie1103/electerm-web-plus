import { useState, useRef, useEffect } from 'react'
import { Alert, Button, Checkbox, Collapse, Input, QRCode, Radio, Select, Space, Tag, Switch } from 'antd'
import { Secret, TOTP } from 'otpauth'
import './plus-security-settings.styl'
import SecurityReauth from './security-reauth.jsx'
import CaptchaGroup, { captchaComplete, captchaPayload } from './captcha-group.jsx'

import { providers, providerFields, emailFields, requiresTotpConfirmation, validTotpProof, providerProgress } from './security-form-fields.js'

export default function SecuritySettings () {
  const [data, setData] = useState(null)
  const [reauth, setReauth] = useState(false)
  const retryAction = useRef(null)
  const reauthPanel = useRef(null)
  const [emailEnrollment, setEmailEnrollment] = useState(null)
  const [emailProof, setEmailProof] = useState('')
  const [chooseMfa, setChooseMfa] = useState(false)
  const [revealed, setRevealed] = useState(null)
  const [patch, setPatch] = useState({})
  const [totpProof, setTotpProof] = useState('')
  const [showManualSecret, setShowManualSecret] = useState(false)
  const [recoveryCodes, setRecoveryCodes] = useState([])
  const [auditEntries, setAuditEntries] = useState(null)
  const [captchaTest, setCaptchaTest] = useState(null)
  const [captchaProof, setCaptchaProof] = useState({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const pending = useRef(false)
  const clearCaptchaTest = () => { setCaptchaTest(null); setCaptchaProof({}) }
  const clearDraft = () => { setEmailEnrollment(null); setEmailProof(''); setChooseMfa(false); setRevealed(null); setPatch({}); setTotpProof(''); setShowManualSecret(false); clearCaptchaTest() }
  let enrollmentUri = ''
  if (patch.TOTP_SECRET && patch.ENABLE_TOTP !== '0') {
    try {
      const secret = Secret.fromBase32(patch.TOTP_SECRET.toUpperCase())
      if (secret.buffer.byteLength >= 20) enrollmentUri = new TOTP({ issuer: 'Electerm Web Plus', label: 'Administrator', secret, algorithm: 'SHA1', digits: 6, period: 30 }).toString()
    } catch { /* Incomplete manual secret. */ }
  }
  const zh = /^zh/i.test(String(window.store?.config?.language || navigator.language))
  const t = (en, cn) => zh ? cn : en
  const url = window.et.url('/api/plus/security-settings')
  const request = (path, method = 'GET', body) => window.fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
  const load = async () => {
    const response = await request(url)
    if (!response.ok) throw new Error('load')
    setData(await response.json())
  }
  const run = async fn => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setRevealed(null)
    setMessage(null)
    try { await fn() } catch {
      setMessage({ type: 'error', text: t('Request failed. Check the server and sign-in state.', '请求失败，请检查服务及登录状态。') })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  // The upstream drawer only mounts this component on the active tab.
  // Leaving the tab discards unsaved drafts and one-time recovery codes.
  useEffect(() => {
    run(load)
  }, [])
  useEffect(() => {
    if (!revealed) return
    const timer = setTimeout(() => setRevealed(null), 30000)
    const hide = () => setRevealed(null)
    window.addEventListener('blur', hide)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('blur', hide)
    }
  }, [revealed])
  const update = (key, value) => {
    if (key === 'ENABLE_EMAIL_2FA' || emailFields.some(([field]) => field === key)) {
      setEmailEnrollment(null)
      setEmailProof('')
    }
    setRevealed(null)
    setPatch(previous => ({ ...previous, [key]: value }))
  }
  const policy = { ...data?.policy, ...patch }
  const selectedProviders = (policy.CAPTCHA_TYPE || 'none').split(',').filter(p => p !== 'none')
  const selectedTianai = (policy.TIANAI_TYPE ?? 'SLIDER').split(',').filter(Boolean)
  const invalidTianai = !selectedTianai.length
  const bothFactors = policy.ENABLE_EMAIL_2FA === '1' && policy.ENABLE_TOTP === '1'

  const mfaEnabled = chooseMfa || policy.ENABLE_EMAIL_2FA === '1' || policy.ENABLE_TOTP === '1'
  const needsEmailProof = policy.ENABLE_EMAIL_2FA === '1' && (data?.policy.ENABLE_EMAIL_2FA !== '1' || emailFields.some(([key, , , , secret]) => Object.hasOwn(patch, key) && (secret || patch[key] !== (data?.credentialStatus?.[key]?.value ?? ''))))
  const emailReady = !!emailEnrollment && /^[0-9]{6}$/.test(emailProof)
  const requestReauth = action => {
    retryAction.current = action
    setReauth(true)
    setMessage(null)
  }
  useEffect(() => {
    if (reauth) reauthPanel.current?.scrollIntoView({ block: 'start' })
  }, [reauth])
  const needsTotpProof = requiresTotpConfirmation(data?.policy, patch)
  const dirty = Object.keys(patch).length > 0
  const canSave = !!data && dirty && !busy && (!selectedProviders.includes('tianai') || !invalidTianai) &&
    (!mfaEnabled || policy.ENABLE_EMAIL_2FA === '1' || policy.ENABLE_TOTP === '1') && (!needsEmailProof || emailReady) &&
    (!needsTotpProof || (validTotpProof(totpProof) && (!Object.hasOwn(patch, 'TOTP_SECRET') || !!enrollmentUri)))
  const resetField = key => {
    if (emailFields.some(([field]) => field === key)) {
      setEmailEnrollment(null)
      setEmailProof('')
    }
    setPatch(previous => {
      const next = { ...previous }
      delete next[key]
      return next
    })
  }
  const renderField = ([key, en, cn, example, secret]) => {
    const edited = Object.hasOwn(patch, key)
    const info = data.credentialStatus?.[key]
    const stored = info?.configured ?? (secret ? !!data.configuredSecrets[key] : !!data.settings[key])
    const source = info?.source
    const visible = !edited && secret && revealed?.credentials?.[key]
    const label = t(en, cn) + (key === 'RECAPTCHA_MIN_SCORE' ? t(' (optional, default 0.5)', '（可选，默认 0.5）') : '')
    const InputComponent = secret ? Input.Password : Input
    return (
      <div key={key} className='plus-security-field'>
        <label className='plus-security-label' htmlFor={'plus-' + key}>{label}</label>
        <InputComponent
          id={'plus-' + key} aria-label={label} disabled={busy} maxLength={4096}
          autoComplete={secret ? 'new-password' : 'off'} value={edited ? patch[key] : (secret ? '' : info?.value ?? data.settings[key] ?? '')}
          placeholder={secret && stored ? t('Configured; enter a new value to replace', '已配置，输入新密钥即可替换') : t('Enter ' + en + (example ? ' (' + example + ')' : ''), '请输入' + cn + (example ? '（' + example + '）' : ''))}
          onChange={e => {
            if (secret && !e.target.value) resetField(key)
            else update(key, e.target.value)
          }}
        />
        {visible && <Input readOnly value={visible} aria-label={label + t(' (revealed)', '（已显示）')} autoComplete='off' />}
        <div className='plus-security-field-meta'>
          <Tag color={edited ? 'orange' : stored ? 'green' : undefined}>{edited
            ? (patch[key] ? t('Pending save', '待保存') : t('Pending removal', '待清除'))
            : stored
              ? (source === 'environment' ? t('From environment', '启动环境已配置') : t('Saved', '已保存'))
              : t('Not configured', '未配置')}
          </Tag>
          {edited && <Button type='link' size='small' disabled={busy} onClick={() => resetField(key)}>{t('Undo', '撤销修改')}</Button>}
          {secret && stored && source !== 'environment' && !edited && (
            <Button
              type='link' size='small' danger disabled={busy} onClick={() => {
                if (window.confirm(t('Clear this saved secret on save?', '保存时清除此密钥？启用的服务可能无法使用。'))) update(key, '')
              }}
            >{t('Clear', '清除密钥')}
            </Button>
          )}
        </div>
      </div>
    )
  }
  const revealProvider = provider => run(async () => {
    setRevealed(null)
    const response = await request(url + '/reveal-provider', 'POST', { revision: data.revision, provider })
    if (response.status === 403) return requestReauth(() => revealProvider(provider))
    if (!response.ok) {
      setMessage({ type: 'error', text: t('Sign in again to view saved credentials. One fresh sign-in permits one sensitive action.', '请重新完整登录后查看密钥，每次完整验证仅授权一次敏感操作。') })
      return
    }
    const result = await response.json()
    setRevealed({ provider, credentials: result.credentials })
  })
  const providerTitle = ([id, en, cn]) => {
    const { total, filled } = providerProgress(id, data.credentialStatus, patch)
    return (
      <div className='plus-security-provider-title'>
        <strong>{t(en, cn)}</strong>
        <Space wrap size={4}>
          <Tag color={selectedProviders.includes(id) ? 'blue' : undefined}>{selectedProviders.includes(id) ? t('Selected', '已选用') : t('Not selected', '未选用')}</Tag>
          <Tag color={filled === total ? 'green' : filled ? 'orange' : undefined}>{filled === total ? t('Fields complete (not tested)', '字段齐全（未验证）') : filled ? t('Incomplete', '配置不完整') : t('Not configured', '未配置')} · {filled}/{total}</Tag>
        </Space>
      </div>
    )
  }
  const renderProvider = id => {
    const fields = providerFields[id]
    const revealable = fields.some(([key, , , , secret]) => secret && data.credentialStatus?.[key]?.configured && data.credentialStatus[key].source === 'saved')
    return (
      <div className='plus-security-provider-fields'>
        {id === 'tencent'
          ? (
            <>
              <h4>{t('CAPTCHA console credentials', '一、验证码控制台凭据')}</h4>
              <div className='plus-security-grid'>{fields.slice(0, 2).map(renderField)}</div>
              <h4>{t('Tencent Cloud API credentials (CAM)', '二、腾讯云 API 凭据（访问管理）')}</h4>
              <p className='plus-security-muted'>{t('The official server-side ticket API also requires a signed request. Use a dedicated least-privilege CAM key.', '腾讯云官方服务端票据核查接口还需 API 签名。请使用仅授权验证码核查的专用子账号密钥。')}</p>
              <div className='plus-security-grid'>{fields.slice(2).map(renderField)}</div>
              <a href='https://console.cloud.tencent.com/cam/capi' target='_blank' rel='noreferrer'>{t('Open CAM API key management', '前往腾讯云 API 密钥管理')}</a>
            </>
            )
          : <div className='plus-security-grid'>{fields.map(renderField)}</div>}
        {revealable && (
          <Space wrap>
            <Button disabled={busy || dirty} onClick={() => revealed?.provider === id ? setRevealed(null) : revealProvider(id)}>{revealed?.provider === id ? t('Hide saved credentials', '隐藏已保存密钥') : t('View saved credentials', '查看已保存密钥')}</Button>
            <span className='plus-security-muted'>{t('Fresh sign-in required; hidden after 30 seconds or leaving the window.', '需重新登录授权；30 秒后或离开窗口自动隐藏。')}</span>
          </Space>
        )}
      </div>
    )
  }
  const write = restore => run(async () => {
    if (!restore && !canSave) return
    // Keep server-side verification mandatory. When a new local QR secret is
    // present, catch obvious typing errors before consuming fresh authorization.
    if (!restore && needsTotpProof && enrollmentUri) {
      const authenticator = new TOTP({ secret: Secret.fromBase32(patch.TOTP_SECRET.toUpperCase()), algorithm: 'SHA1', digits: 6, period: 30 })
      if (authenticator.validate({ token: totpProof, window: 1 }) === null) {
        setMessage({ type: 'error', text: t('The code does not match. Enter the current six-digit code and try again.', '验证码不匹配，请输入身份验证器当前的六位验证码后重试。') })
        return
      }
    }
    setRecoveryCodes([])
    const response = await request(restore ? url + '/restore' : url, restore ? 'POST' : 'PUT', restore
      ? { revision: data.revision }
      : {
          revision: data.revision,
          patch,
          ...(totpProof ? { totpProof } : {}),
          ...(needsEmailProof ? { emailEnrollmentId: emailEnrollment.id, emailProof } : {})
        })
    if (response.status === 403) return requestReauth(() => write(restore))
    if (!response.ok) {
      const messages = {
        400: t('Invalid configuration. Check the fields and sign in again.', '配置不合法，请检查字段后重新登录。'),
        401: t('Sign in again.', '请重新登录。'),
        403: t('A fresh complete sign-in is required.', '需要重新完成登录及验证。'),
        409: t('Settings changed or no history is available. Reload and sign in again.', '配置版本冲突或没有历史记录，请刷新并重新登录。')
      }
      const detail = response.status === 400 ? await response.json().catch(() => null) : null
      setMessage({
        type: 'error',
        text: detail?.error === 'email-proof-required'
          ? t('Email verification is required or invalid. Check the code or resend. Restore cannot activate unverified email.', '邮箱验证码错误、过期或配置已改变，请重新发码验证。恢复旧版不能直接启用未经验证的邮箱。')
          : messages[response.status] || t('Save failed.', '保存失败。')
      })
      return
    }
    clearDraft()
    await load()
    setMessage({ type: 'success', text: t('Saved and active. The next login uses the new policy.', '保存成功，配置已生效，下次登录立即使用新验证策略。') })
  })
  const sendBindingCode = () => run(async () => {
    const mailPatch = Object.fromEntries(emailFields.filter(([key]) => Object.hasOwn(patch, key)).map(([key]) => [key, patch[key]]))
    const response = await request(url + '/email-enrollment', 'POST', { revision: data.revision, patch: mailPatch })
    if (response.status === 403) return requestReauth(sendBindingCode)
    if (!response.ok) {
      setMessage({ type: 'error', text: response.status === 429 ? t('Please wait 60 seconds before resending.', '请等待60秒后重新发送。') : t('Email delivery failed. Check SMTP and recipient configuration.', '验证码邮件发送失败，请检查 SMTP 配置及收件邮箱。') })
      return
    }
    setEmailEnrollment(await response.json())
    setEmailProof('')
    setMessage({ type: 'success', text: t('Code sent. Check your inbox and enter the six-digit code within five minutes.', '验证码已发送，请在5分钟内输入邮件中的六位验证码并确认绑定。') })
  })
  const showAudit = () => run(async () => {
    const response = await request(url + '/audit?limit=50')
    if (!response.ok) throw new Error('audit')
    setAuditEntries((await response.json()).entries)
  })
  const beginCaptchaTest = () => run(async () => {
    clearCaptchaTest()
    const response = await request(url + '/captcha-test/challenge', 'POST', { revision: data.revision })
    if (response.status === 403) return requestReauth(beginCaptchaTest)
    if (!response.ok) {
      setMessage({ type: 'error', text: t('CAPTCHA test unavailable. Check saved provider settings and sign in again.', '验证码测试不可用，请检查已保存的提供商配置并重新登录。') })
      return
    }
    const challenge = await response.json()
    setCaptchaTest({ ...challenge, revision: data.revision })
  })
  const verifyCaptchaTest = () => run(async () => {
    const challenge = captchaTest
    const proof = captchaProof
    clearCaptchaTest()
    const response = await request(url + '/captcha-test/verify', 'POST', { revision: challenge.revision, captchaId: challenge.id, captchaAnswer: captchaPayload(challenge, proof) })
    setMessage(response.ok
      ? { type: 'success', text: t('Provider server verified the CAPTCHA. Current configuration tested.', '提供商服务端验证通过，已测试当前配置。') }
      : { type: 'error', text: t('Provider verification failed. Check provider credentials and network.', '提供商验证失败，请检查平台密钥及网络。') })
  })
  const captchaTestError = () => {
    clearCaptchaTest()
    setMessage({ type: 'error', text: t('CAPTCHA SDK failed or challenge expired. Sign in again to retry.', '验证码 SDK 加载失败或挑战过期，请重新登录后再试。') })
  }
  const testMail = () => run(async () => {
    if (!window.confirm(t('Send a test message to the saved recipient? This consumes fresh sign-in authorization.', '向已保存的收件地址发送测试邮件？此操作消耗一次重新登录授权。'))) return
    const response = await request(url + '/smtp-test', 'POST', { revision: data.revision })
    if (response.status === 403) return requestReauth(testMail)
    if (!response.ok) {
      setMessage({ type: 'error', text: t('SMTP test failed. Check settings, revision and fresh sign-in.', 'SMTP 测试失败，请检查配置、版本及重新登录状态。') })
      return
    }
    const result = await response.json()
    setMessage(result.auditRecorded === false
      ? { type: 'warning', text: t('SMTP accepted the message, but recording the audit outcome failed. Check server storage.', 'SMTP 已接受邮件，但审计结果保存失败，请检查服务端存储。') }
      : { type: 'success', text: t('SMTP accepted the message. Confirm delivery in your inbox.', 'SMTP 已接受邮件，请确认实际收到。') })
  })
  const generateRecovery = () => run(async () => {
    if (!window.confirm(t('Replace all recovery codes? Existing codes stop working.', '生成新恢复码？现有恢复码将立即失效。'))) return
    setRecoveryCodes([])
    const response = await request(url + '/recovery-codes', 'POST', { revision: data.revision })
    if (response.status === 403) return requestReauth(generateRecovery)
    if (!response.ok) {
      setMessage({ type: 'error', text: t('Requires active TOTP and fresh authentication.', '需要已生效的 TOTP 和身份验证。') })
      return
    }
    setRecoveryCodes((await response.json()).codes)
    await load()
  })
  const relogin = () => run(async () => {
    if (!window.confirm(t('Sign out and discard unsaved changes? Open terminal sessions may close.', '退出并丢弃未保存修改？当前终端会话可能关闭。'))) return
    clearDraft()
    setRecoveryCodes([])
    const response = await request(window.et.url('/api/logout'), 'POST', {})
    if (!response.ok) throw new Error('logout')
    window.location.reload()
  })
  return (
    <div className='setting-tabs-login-security'>
      <div className='setting-row plus-security-native-content'>
        <div className='plus-security-page'>
          {reauth && (
            <div ref={reauthPanel}>
              <SecurityReauth
                zh={zh} onSuccess={() => {
                  const action = retryAction.current
                  retryAction.current = null
                  setReauth(false)
                  action?.()
                }} onCancel={() => { retryAction.current = null; setReauth(false) }}
              />
            </div>
          )}
          <div inert={reauth}>
            <div className='plus-security-header'>
              <div>
                <h2>{t('Login security', '登录安全')}</h2>
                <div className='plus-security-muted'>{t('Manage login verification and account protection.', '管理登录验证方式与账户安全保护。')}</div>
              </div>
              <Space wrap>
                {data && <Tag color={data.restartRequired ? 'orange' : 'green'}>{data.restartRequired ? t('Restart required', '等待重启') : t('Settings active', '配置已生效')}</Tag>}
                <Button disabled={busy} onClick={() => { clearDraft(); run(load) }}>{t('Reload', '刷新')}</Button>
              </Space>
            </div>
            <Alert type='warning' showIcon message={t('Changes apply to the next login immediately.', '保存后立即生效，下次登录采用新验证策略。')} description={t('Sensitive operations require full verification. Reauthenticate in this page without losing drafts. Keep host recovery access; test external providers.', '敏感操作需要完整身份验证；授权过期时会在当前页面重新验证，未保存内容不会丢失。请保留主机恢复权限，商业验证码需实际测试。')} />
            {busy && !data && <div role='status'>{t('Loading security settings…', '正在加载安全设置…')}</div>}
            {data && (
              <>
                <section className='plus-security-section'>
                  <div className='plus-security-heading'><h3>{t('Human verification', '人机验证码')}</h3><Tag>{selectedProviders.length ? t(selectedProviders.length + ' selected', '已选择 ' + selectedProviders.length + ' 种') : t('Off', '未启用')}</Tag></div>
                  <p className='plus-security-muted'>{t('All selected providers must pass. No selection disables CAPTCHA.', '支持多选，所选平台必须全部通过；不选择则关闭验证码。')}</p>
                  <Select
                    mode='multiple' aria-label={t('CAPTCHA providers', '验证码平台')} disabled={busy} style={{ width: '100%' }} value={selectedProviders}
                    placeholder={t('Select CAPTCHA providers', '请选择验证码平台')}
                    options={providers.map(([value, en, cn]) => ({ value, label: t(en, cn) }))} onChange={values => {
                      setPatch(previous => {
                        const next = { ...previous, CAPTCHA_TYPE: values.join(',') || 'none' }
                        if (!values.includes('tianai') && next.TIANAI_TYPE === '') delete next.TIANAI_TYPE
                        return next
                      })
                    }}
                  />
                  {selectedProviders.includes('tianai') && (
                    <div className='plus-security-subsection'>
                      <h4>{t('Tianai challenge types', '天爱验证码类型')}</h4>
                      <Checkbox.Group
                        disabled={busy} value={selectedTianai} options={[
                          { value: 'SLIDER', label: t('Slider puzzle', '滑块拼图') },
                          { value: 'ROTATE', label: t('Rotation', '旋转验证') },
                          { value: 'CONCAT', label: t('Reconstruction', '滑动还原') },
                          { value: 'WORD_IMAGE_CLICK', label: t('Word click', '文字点选') },
                          { value: 'POW', label: t('Proof of work', '工作量证明') }
                        ]} onChange={values => update('TIANAI_TYPE', values.join(','))}
                      />
                      {invalidTianai && <Alert type='error' message={t('Choose at least one type', '至少选择一种天爱验证码')} />}
                      <Radio.Group disabled={busy} value={policy.TIANAI_MODE || 'random'} onChange={e => update('TIANAI_MODE', e.target.value)}>
                        <Radio value='random'>{t('Random one', '随机一种')}</Radio>
                        <Radio value='all'>{t('All selected', '全部通过')}</Radio>
                      </Radio.Group>
                      <p className='plus-security-muted'>{t('The Java service is configured by the host administrator.', '天爱 Java 服务地址及共享密钥由服务器管理员配置。')}</p>
                    </div>
                  )}
                  {providers.filter(([id]) => selectedProviders.includes(id) && providerFields[id]).map(provider => (
                    <div className='plus-security-subsection' key={provider[0]}>
                      {providerTitle(provider)}
                      {renderProvider(provider[0])}
                    </div>
                  ))}
                  <Collapse
                    ghost items={providers.filter(([id]) => !selectedProviders.includes(id) && providerFields[id]).map(provider => ({
                      key: provider[0],
                      label: providerTitle(provider),
                      children: renderProvider(provider[0])
                    }))} onChange={() => setRevealed(null)}
                  />
                  <p className='plus-security-muted'>{t('Configured means values are present, not that verification succeeded. Host environment secrets remain hidden.', '字段齐全仅表示已填写，不代表验证成功。启动环境中的密钥不通过网页显示。')}</p>
                  <Button disabled={busy || dirty || !!captchaTest} onClick={beginCaptchaTest}>{t('Test saved CAPTCHA', '测试已保存验证码')}</Button>
                  {captchaTest && (
                    <div className='plus-security-subsection'>
                      <Alert type='info' message={t('Complete the challenge and test server verification.', '完成验证码后测试服务端验证，不改变当前登录策略。')} />
                      <CaptchaGroup key={captchaTest.id} challenge={captchaTest} answers={captchaProof} setAnswers={setCaptchaProof} lang={zh ? 'zh' : 'en'} onError={captchaTestError} onRefresh={captchaTestError} disabled={busy} labels={{ refreshCaptcha: t('Retry', '重试') }} />
                      <Space wrap>
                        <Button type='primary' disabled={busy || !captchaComplete(captchaTest, captchaProof)} onClick={verifyCaptchaTest}>{t('Verify provider response', '测试服务端验证')}</Button>
                        <Button disabled={busy} onClick={clearCaptchaTest}>{t('Cancel test', '取消测试')}</Button>
                      </Space>
                    </div>
                  )}
                </section>
                <section className='plus-security-section'>
                  <div className='plus-security-heading'><h3>{t('Two-factor authentication', '二次身份验证')}</h3><Switch
                    aria-label={t('Enable two-factor authentication', '启用二次验证')} checked={mfaEnabled} disabled={busy} onChange={v => {
                      setChooseMfa(v)
                      if (!v) {
                        update('ENABLE_EMAIL_2FA', '0')
                        update('ENABLE_TOTP', '0')
                        resetField('TOTP_SECRET')
                        setTotpProof('')
                        setShowManualSecret(false)
                      }
                    }}
                                                                                                            />
                  </div>
                  {!mfaEnabled && <p className='plus-security-muted'>{t('Disabled. Only password and selected CAPTCHA are required.', '已关闭二次验证，仅需密码及所选人机验证码。')}</p>}
                  {mfaEnabled && (
                    <>
                      <div className='plus-security-toggle'><span>{t('Email verification', '邮箱验证码')}</span><Switch aria-label={t('Email verification', '邮箱验证码')} checked={policy.ENABLE_EMAIL_2FA === '1'} disabled={busy} onChange={v => update('ENABLE_EMAIL_2FA', v ? '1' : '0')} /></div>
                      <div className='plus-security-toggle'><span>{t('Authenticator (TOTP)', '身份验证器（TOTP）')}</span><Switch
                        aria-label={t('Authenticator (TOTP)', '身份验证器（TOTP）')} checked={policy.ENABLE_TOTP === '1'} disabled={busy} onChange={v => {
                          update('ENABLE_TOTP', v ? '1' : '0')
                          if (!v) { resetField('TOTP_SECRET'); setTotpProof(''); setShowManualSecret(false) }
                        }}
                                                                                                                   />
                      </div>
                      {mfaEnabled && policy.ENABLE_EMAIL_2FA !== '1' && policy.ENABLE_TOTP !== '1' && <Alert type='warning' message={t('Choose at least one verification method.', '请至少选择一种二次验证方式。')} />}
                      {bothFactors && (
                        <div className='plus-security-subsection'>
                          <h4>{t('Verification strategy', '二次验证策略')}</h4>
                          <Radio.Group disabled={busy} value={policy.MFA_MODE || 'all'} onChange={e => update('MFA_MODE', e.target.value)}>
                            <Radio value='all'>{t('Require both', '两种都要通过')}</Radio>
                            <Radio value='any'>{t('User chooses either', '任选一种通过')}</Radio>
                          </Radio.Group>
                          {policy.MFA_MODE === 'any' && <Alert type='warning' message={t('The weaker factor determines security.', '任选模式的安全性取决于较弱的验证方式。')} />}
                        </div>
                      )}
                    </>
                  )}
                </section>
                <section className='plus-security-section'>
                  <div className='plus-security-heading'><h3>{t('Email configuration', '邮箱与 SMTP 配置')}</h3><Tag>{policy.ENABLE_EMAIL_2FA === '1' ? t('Enabled', '已选择启用') : t('Off', '未启用')}</Tag></div>
                  <p className='plus-security-muted'>{t('Use STARTTLS on port 587 or TLS on port 465.', '使用 587 端口的 STARTTLS 或 465 端口的 TLS，收件邮箱为管理员固定地址。')}</p>
                  <div className='plus-security-grid'>{emailFields.map(renderField)}</div>
                  {needsEmailProof && (
                    <div className='plus-security-subsection'>
                      <h4>{t('Verify email before enabling', '首次绑定 / 更换邮箱验证')}</h4>
                      <p>{t('A real six-digit code is sent to the configured recipient using the current SMTP draft. Enter it before saving.', '使用当前 SMTP 配置向收件邮箱发送真实六位验证码，验证通过后才能启用或更换邮箱。')}</p>
                      <Button disabled={busy} onClick={sendBindingCode}>{emailEnrollment ? t('Resend binding code', '重新发送绑定验证码') : t('Send binding code', '发送绑定验证码')}</Button>
                      {emailEnrollment && (
                        <>
                          <Input aria-label={t('Email binding code', '邮箱绑定验证码')} autoComplete='one-time-code' inputMode='numeric' maxLength={6} value={emailProof} disabled={busy} onChange={e => setEmailProof(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} placeholder={t('Enter six-digit code from email', '请输入邮件中的六位验证码')} />
                          <Button type='primary' disabled={!canSave} onClick={() => write(false)}>{t('Confirm email binding and save', '确认邮箱绑定并保存')}</Button>
                        </>
                      )}
                    </div>
                  )}
                  <Button disabled={busy || dirty} onClick={testMail}>{t('Send SMTP test email', '发送 SMTP 测试邮件')}</Button>
                </section>
                <section className='plus-security-section'>
                  <div className='plus-security-heading'><h3>{t('Authenticator enrollment', '身份验证器绑定')}</h3><Tag>{data.configuredSecrets.TOTP_SECRET || data.policy.ENABLE_TOTP === '1' ? t('Existing configuration', '已有配置') : t('Not enrolled', '未绑定')}</Tag></div>
                  <p className='plus-security-muted'>{t('Generate a new secret, scan with an authenticator app, enter the current code, then confirm and save.', '生成密钥后使用身份验证器扫码，再输入当前六位动态验证码，确认并保存。')}</p>
                  <Space wrap>
                    <Button
                      disabled={busy} onClick={() => {
                        if (data.policy.ENABLE_TOTP === '1' && !window.confirm(t('Replace the existing authenticator? Keep it until the new binding is verified.', '更换已有身份验证器？请在新绑定验证成功之前保留原绑定。'))) return
                        setTotpProof('')
                        setShowManualSecret(false)
                        setPatch(previous => ({ ...previous, ENABLE_TOTP: '1', TOTP_SECRET: new Secret({ size: 20 }).base32 }))
                      }}
                    >{enrollmentUri ? t('Regenerate QR code', '重新生成二维码') : t('Generate enrollment QR code', '生成绑定二维码')}
                    </Button>
                    <Button disabled={busy} onClick={() => setShowManualSecret(v => !v)}>{t('Manual secret entry', '手动输入密钥')}</Button>
                  </Space>
                  {showManualSecret && (
                    <div className='plus-security-field'>
                      <label htmlFor='plus-manual-totp'>{t('Authenticator Base32 secret', '身份验证器 Base32 密钥')}</label>
                      <Input.Password
                        id='plus-manual-totp' aria-label={t('Authenticator Base32 secret', '身份验证器 Base32 密钥')} autoComplete='new-password' value={patch.TOTP_SECRET || ''} disabled={busy} onChange={e => {
                          setTotpProof('')
                          setPatch(previous => ({ ...previous, ENABLE_TOTP: '1', TOTP_SECRET: e.target.value.trim().toUpperCase() }))
                        }} placeholder={t('Enter a Base32 secret (at least 20 random bytes)', '请输入 Base32 密钥（至少20字节随机数据）')}
                      />
                    </div>
                  )}
                  {needsTotpProof && (
                    <div className='plus-security-enrollment'>
                      {enrollmentUri && <div className='plus-security-qr'><h4>{t('1. Scan the QR code', '1. 扫描绑定二维码')}</h4><QRCode value={enrollmentUri} bgColor='#fff' color='#111' size={160} /></div>}
                      <div className='plus-security-enroll-form'>
                        <h4>{t('Confirm your authenticator', '输入动态验证码并确认绑定')}</h4>
                        <p className='plus-security-muted'>{t('Enter the current six-digit code from your authenticator.', '请输入扫码后身份验证器显示的当前六位验证码。')}</p>
                        <Input aria-label={t('Six-digit authenticator code', '六位动态验证码')} autoComplete='one-time-code' inputMode='numeric' maxLength={6} value={totpProof} disabled={busy} onChange={e => setTotpProof(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} placeholder={t('Enter six-digit code', '请输入六位动态验证码')} />
                        <Space wrap>
                          <Button type='primary' disabled={!canSave} onClick={() => write(false)}>{t('Confirm enrollment and save', '确认绑定并保存')}</Button>
                          <Button disabled={busy} onClick={() => { resetField('TOTP_SECRET'); resetField('ENABLE_TOTP'); setTotpProof(''); setShowManualSecret(false) }}>{t('Cancel enrollment', '取消绑定')}</Button>
                        </Space>
                        <p className='plus-security-muted'>{t('This saves all pending changes. The server verifies the code; the next login uses the new policy.', '此操作保存所有待保存修改，动态验证码由服务器校验，保存成功后下次登录立即生效。')}</p>
                      </div>
                    </div>
                  )}
                </section>
                <section className='plus-security-section'>
                  <div className='plus-security-heading'><h3>{t('Recovery codes', '一次性恢复码')}</h3><Tag>{data.recoveryCount} {t('unused', '个未使用')}</Tag></div>
                  <p className='plus-security-muted'>{t('Available after TOTP is active. Replacing codes invalidates the old ones.', '身份验证器绑定生效后可生成，替换会使旧恢复码失效。')}</p>
                  <Button disabled={busy || data.restartRequired || data.policy.ENABLE_TOTP !== '1' || dirty} onClick={generateRecovery}>{t('Generate / replace recovery codes', '生成 / 替换恢复码')}</Button>
                  {recoveryCodes.length > 0 && <Alert type='warning' message={t('Copy these codes now; shown once and each works once.', '请立即保存恢复码，仅展示一次，每个仅可使用一次。')} description={<pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{recoveryCodes.join(String.fromCharCode(10))}</pre>} />}
                </section>
                <section className='plus-security-section'>
                  <div className='plus-security-heading'><h3>{t('Security audit and recovery', '安全审计与配置恢复')}</h3></div>
                  <p className='plus-security-muted'>{t('Saved revision', '已保存版本')}: {data.revision} · {t('Running revision', '运行版本')}: {data.runningRevision}</p>
                  <Space wrap>
                    <Button disabled={busy} onClick={showAudit}>{t('Recent security audit', '近期安全审计')}</Button>
                    <Button danger disabled={busy || !data.hasPrevious} onClick={() => { if (window.confirm(t('Restore previous saved settings?', '恢复上一版已保存配置？'))) write(true) }}>{t('Restore previous', '恢复上一版')}</Button>
                  </Space>
                  {auditEntries && <div className='plus-security-audit'>{auditEntries.length ? auditEntries.map(entry => <div key={entry.seq}>{new Date(entry.at).toLocaleString()} · {entry.event} · #{entry.revision}</div>) : t('No audit entries', '暂无审计记录')}</div>}
                </section>
              </>
            )}
            <div className='plus-security-footer'>
              {message && <Alert type={message.type} showIcon message={message.text} />}
              <div className='plus-security-footer-row'>
                <span className='plus-security-muted'>{dirty ? t('Unsaved changes', '有未保存的修改') : t('No unsaved changes', '暂无未保存修改')}</span>
                <Space wrap>
                  <Button onClick={relogin} disabled={busy}>{t('Sign out / sign in again', '退出并重新登录')}</Button>
                  <Button disabled={busy || !dirty} onClick={clearDraft}>{t('Discard changes', '放弃修改')}</Button>
                  <Button type='primary' disabled={!canSave} onClick={() => write(false)}>{t('Save settings', '保存设置')}</Button>
                </Space>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
