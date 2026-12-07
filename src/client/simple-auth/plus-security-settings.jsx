import { turnstileErrorText } from './turnstile-errors.js'
import { useState, useRef, useEffect } from 'react'
import { Alert, Button, Checkbox, Collapse, Input, QRCode, Radio, Select, Space, Tag, Switch, Modal } from 'antd'
import { Secret, TOTP } from 'otpauth'
import './plus-security-settings.styl'
import './plus-security-console.styl'
import { Glyph, sections, Overview } from './plus-security-console.jsx'
import CaptchaGroup, { captchaComplete, captchaPayload } from './captcha-group.jsx'

import { providers, providerFields, emailFields, requiresTotpConfirmation, validTotpProof, providerProgress } from './security-form-fields.js'

export default function SecuritySettings () {
  const [data, setData] = useState(null)
  const [activeSection, setActiveSection] = useState('overview')
  const [modal, modalContext] = Modal.useModal()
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
  const [testProvider, setTestProvider] = useState('')
  const [testMode, setTestMode] = useState('native')
  const [nativeTestStarted, setNativeTestStarted] = useState(!!window.__plusNativeCaptchaLoaded)
  const [testMessage, setTestMessage] = useState(null)
  const [captchaProof, setCaptchaProof] = useState({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const pending = useRef(false)
  const activeTest = useRef(null)
  const sendTestCancellation = current => {
    if (!current) return
    return window.fetch(window.et.url('/api/plus/security-settings/captcha-test/cancel'), {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(current)
    }).catch(() => {})
  }
  const cancelTest = () => {
    const current = activeTest.current
    activeTest.current = null
    sendTestCancellation(current)
  }
  const clearCaptchaTest = (cancel = true) => {
    if (cancel !== false) cancelTest()
    else activeTest.current = null
    setCaptchaTest(null); setCaptchaProof({})
  }
  const clearDraft = () => { setTestMessage(null); setEmailEnrollment(null); setEmailProof(''); setChooseMfa(false); setRevealed(null); setPatch({}); setTotpProof(''); setShowManualSecret(false); clearCaptchaTest() }
  let enrollmentUri = ''
  if (patch.TOTP_SECRET && patch.ENABLE_TOTP !== '0') {
    try {
      const secret = Secret.fromBase32(patch.TOTP_SECRET.toUpperCase())
      if (secret.buffer.byteLength >= 20) enrollmentUri = new TOTP({ issuer: 'Electerm Web Plus', label: 'Administrator', secret, algorithm: 'SHA1', digits: 6, period: 30 }).toString()
    } catch { /* Incomplete manual secret. */ }
  }
  const zh = /^zh/i.test(String(window.store?.config?.language || navigator.language))
  const t = (en, cn) => zh ? cn : en
  const confirmAction = (title, danger = false) => modal.confirm({ title, centered: true, maskClosable: false, okText: t('Confirm', '确认'), cancelText: t('Cancel', '取消'), okButtonProps: { danger } })
  const navigate = id => {
    if (busy || id === activeSection) return
    if (activeSection === 'captcha') clearCaptchaTest()
    setRevealed(null)
    setActiveSection(id)
  }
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
    window.addEventListener('pagehide', cancelTest)
    return () => { window.removeEventListener('pagehide', cancelTest); cancelTest() }
  }, [])
  useEffect(() => {
    if (!captchaTest) return
    const timer = setTimeout(() => {
      clearCaptchaTest()
      setTestMessage({ type: 'error', text: t('Test challenge expired. Start a new test.', '测试验证码已过期，请重新测试。') })
    }, Math.min(120000, Math.max(0, captchaTest.expiresInMs ?? 120000)))
    return () => clearTimeout(timer)
  }, [captchaTest])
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
  const whitelistEnabled = policy.ENABLE_IP_WHITELIST === '1'
  const whitelistEntries = (policy.IP_WHITELIST || '').split(',').filter(Boolean)
  const ipSourceReady = data?.ipWhitelist?.source !== 'disabled' && !!data?.ipWhitelist
  const selectedProviders = (policy.CAPTCHA_TYPE || 'none').split(',').filter(p => p !== 'none')
  const commercialTest = (testProvider ? [testProvider] : (data?.policy?.CAPTCHA_TYPE || 'none').split(',')).some(p => ['tencent', 'geetest', 'turnstile', 'hcaptcha', 'recaptcha'].includes(p))
  const isolationNeedsReload = testMode === 'isolated' && commercialTest && (nativeTestStarted || !!window.__plusNativeCaptchaLoaded)
  const selectedTianai = (policy.TIANAI_TYPE ?? 'SLIDER').split(',').filter(Boolean)
  const invalidTianai = !selectedTianai.length
  const bothFactors = policy.ENABLE_EMAIL_2FA === '1' && policy.ENABLE_TOTP === '1'

  const mfaEnabled = chooseMfa || policy.ENABLE_EMAIL_2FA === '1' || policy.ENABLE_TOTP === '1'
  const needsEmailProof = policy.ENABLE_EMAIL_2FA === '1' && (data?.policy.ENABLE_EMAIL_2FA !== '1' || emailFields.some(([key, , , , secret]) => Object.hasOwn(patch, key) && (secret || patch[key] !== (data?.credentialStatus?.[key]?.value ?? ''))))
  const emailReady = !!emailEnrollment && /^[0-9]{6}$/.test(emailProof)
  const needsTotpProof = requiresTotpConfirmation(data?.policy, patch)
  const dirty = Object.keys(patch).length > 0
  const connectionLimits = [['PLUS_MAX_CONNECTIONS', 1, 256, 64, 'Total member connections', '成员连接总上限'], ['PLUS_MAX_CONNECTIONS_PER_ACCOUNT', 1, 16, 4, 'Connections per member', '每个成员连接上限']]
  const limitsValid = connectionLimits.every(([key, min, max]) => /^[0-9]{1,3}$/.test(policy[key]) && Number(policy[key]) >= min && Number(policy[key]) <= max)
  const canSave = !!data && dirty && !busy && limitsValid && (!whitelistEnabled || (ipSourceReady && whitelistEntries.length > 0)) && (!selectedProviders.includes('tianai') || !invalidTianai) &&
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
              type='link' size='small' danger disabled={busy} onClick={async () => {
                if (await confirmAction(t('Clear this saved secret on save?', '保存时清除此密钥？启用的服务可能无法使用。'), true)) update(key, '')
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
    if (!response.ok) {
      setMessage({ type: 'error', text: t('Unable to view saved credentials. Check your session and settings revision.', '无法查看密钥，请检查登录状态及配置版本。') })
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
              <div className='plus-security-field'>
                <label htmlFor='plus-tencent-region'>{t('Tencent Cloud account region', '腾讯云账号所属站点')}</label>
                <Select
                  id='plus-tencent-region' aria-label={t('Tencent Cloud account region', '腾讯云账号所属站点')} disabled={busy} value={patch.TENCENT_REGION ?? data.credentialStatus?.TENCENT_REGION?.value ?? 'cn'} onChange={value => update('TENCENT_REGION', value)} options={[
                    { value: 'cn', label: t('China mainland (cloud.tencent.com)', '中国站（cloud.tencent.com）') },
                    { value: 'intl', label: t('International (tencentcloud.com)', '国际站（tencentcloud.com）') }
                  ]}
                />
                <span className='plus-security-muted'>{t('Match your account console. Save before testing. Refresh this page if changing regions after loading a Tencent widget.', '必须与申请验证码的账号站点一致。先保存再测试；若已加载腾讯组件后切换站点，请刷新页面。')}</span>
              </div>
              <h4>{t('CAPTCHA console credentials', '一、验证码控制台凭据')}</h4>
              <div className='plus-security-grid'>{fields.slice(0, 2).map(renderField)}</div>
              <h4>{t('Tencent Cloud API credentials (CAM)', '二、腾讯云 API 凭据（访问管理）')}</h4>
              <p className='plus-security-muted'>{t('The official server-side ticket API also requires a signed request. Use a dedicated least-privilege CAM key.', '腾讯云官方服务端票据核查接口还需 API 签名。请使用仅授权验证码核查的专用子账号密钥。')}</p>
              <div className='plus-security-grid'>{fields.slice(2).map(renderField)}</div>
              <a href={(patch.TENCENT_REGION ?? data.credentialStatus?.TENCENT_REGION?.value) === 'intl' ? 'https://console.tencentcloud.com/cam/capi' : 'https://console.cloud.tencent.com/cam/capi'} target='_blank' rel='noreferrer'>{t('Open CAM API key management', '前往腾讯云 API 密钥管理')}</a>
            </>
            )
          : <div className='plus-security-grid'>{fields.map(renderField)}</div>}
        {revealable && (
          <Space wrap>
            <Button disabled={busy || dirty} onClick={() => revealed?.provider === id ? setRevealed(null) : revealProvider(id)}>{revealed?.provider === id ? t('Hide saved credentials', '隐藏已保存密钥') : t('View saved credentials', '查看已保存密钥')}</Button>
            <span className='plus-security-muted'>{t('Hidden after 30 seconds or leaving the window.', '30 秒后或离开窗口自动隐藏。')}</span>
          </Space>
        )}
      </div>
    )
  }
  const write = restore => run(async () => {
    if (!restore && !canSave) return
    // Keep server-side verification mandatory. When a new local QR secret is
    // present, catch obvious typing errors before submitting the configuration.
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
    if (!response.ok) {
      const messages = {
        400: t('Invalid configuration. Check the fields and retry.', '配置不合法，请检查字段后重试。'),
        401: t('Sign in again.', '请重新登录。'),
        403: t('Request denied. Check the access origin and authentication configuration.', '请求被拒绝，请检查访问域名及认证配置。'),
        409: t('Settings changed or no history is available. Reload settings.', '配置版本冲突或没有历史记录，请刷新配置。')
      }
      const detail = response.status === 400 ? await response.json().catch(() => null) : null
      setMessage({
        type: 'error',
        text: detail?.error === 'invalid-ip-whitelist'
          ? t('Invalid IP whitelist or missing trusted IP source. Check the addresses and server configuration.', 'IP 白名单地址或网段不合法，或服务器未配置可信 IP 来源，请检查后重试。')
          : detail?.error === 'tianai-not-configured'
            ? t('Tianai runtime unavailable. Check the built-in runtime or external service.', '天爱运行环境不可用，请检查内置组件或外部服务。')
            : detail?.error === 'email-proof-required'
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
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      const errors = {
        'smtp-refused': t('SMTP port refused the TCP connection. Check the server or hosting network restrictions.', 'SMTP 端口拒绝 TCP 连接，请检查邮件服务器或云电脑出站限制。'),
        'smtp-connection': t('SMTP connection failed before authentication.', 'SMTP 网络连接失败，尚未完成邮件认证。'),
        'smtp-auth': t('SMTP authentication failed.', 'SMTP 账号或授权码认证失败。'),
        'smtp-dns': t('SMTP hostname lookup failed.', 'SMTP 服务器域名解析失败。'),
        'smtp-timeout': t('SMTP connection timed out.', 'SMTP 连接超时，请检查网络。'),
        'smtp-tls': t('SMTP TLS negotiation failed.', 'SMTP TLS 握手失败，请检查端口和证书。'),
        'smtp-config': t('Incomplete or invalid SMTP configuration.', 'SMTP 配置不完整或格式错误。'),
        'smtp-rejected': t('SMTP server rejected the message.', '邮件服务器拒绝发送或收件人。')
      }
      setMessage({ type: 'error', text: response.status === 429 ? t('Please wait 60 seconds before resending.', '请等待60秒后重新发送。') : errors[detail?.error] || t('Email delivery failed. Check SMTP and recipient configuration.', '验证码邮件发送失败，请检查 SMTP 配置及收件邮箱。') })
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
  const captchaTestFailure = async (response, verifying = false) => {
    const detail = await response.json().catch(() => null)
    const seconds = Math.max(1, Math.min(60, Number(detail?.retryAfter || response.headers.get('Retry-After')) || 2))
    const errors = {
      'test-rate-limited': t('Testing too quickly. Retry in ' + seconds + ' seconds.', '测试过于频繁，请等待 ' + seconds + ' 秒再试。'),
      'test-config-missing': t('Missing required settings: ', '缺少必填配置：') + (Array.isArray(detail?.fields)
        ? detail.fields.map(key => {
          const field = Object.values(providerFields).flat().find(([id]) => id === key)
          return field ? t(field[1], field[2]) : key === 'TIANAI_TOKEN' ? t('Tianai shared service key', '天爱服务共享密钥') : ''
        }).filter(Boolean).join('、')
        : ''),
      'test-config-invalid': t('Saved provider configuration has an invalid format. Check the provider fields.', '已保存的平台配置格式不合法，请检查对应字段。'),
      'test-no-provider': t('Choose a CAPTCHA provider to test.', '请先选择一个要测试的验证码平台。'),
      'test-revision-conflict': t('Settings have changed. Refresh the settings and retry.', '配置版本已变化，请刷新配置后重新测试。'),
      'test-expired': t('Test challenge expired or was already used. Start a new test.', '测试验证码已过期或已使用，请重新测试。'),
      'test-storage-unavailable': t('Unable to read saved security settings.', '服务端无法读取已保存的安全配置。'),
      'test-provider-unavailable': t('The server could not initialize or contact the CAPTCHA provider.', '服务端无法初始化或连接验证码平台。'),
      'test-proof-rejected': t('Server verification failed. Check the challenge, keys, domain and network.', '服务端核验失败，请检查验证码、密钥、域名和网络。')
    }
    const fallback = response.status === 429
      ? errors['test-rate-limited']
      : response.status === 401
        ? t('Your administrator session is no longer valid.', '管理员登录会话已失效，请正常登录。')
        : response.status === 403
          ? t('Request denied. Check the access origin.', '请求被拒绝，请检查访问域名。')
          : response.status === 409
            ? errors['test-revision-conflict']
            : response.status === 503
              ? errors['test-provider-unavailable']
              : t('CAPTCHA test request failed (HTTP ' + response.status + ').', '验证码测试请求失败（HTTP ' + response.status + '）。')
    setTestMessage({ type: 'error', text: errors[detail?.error] || (verifying && response.status === 401 ? errors['test-proof-rejected'] : fallback) })
  }
  const beginCaptchaTest = () => run(async () => {
    if (isolationNeedsReload) return
    const mode = testMode
    clearCaptchaTest()
    setTestMessage(null)
    const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
    const current = { revision: data.revision, requestId }
    activeTest.current = current
    try {
      const response = await request(url + '/captcha-test/challenge', 'POST', { ...current, mode, ...(testProvider ? { provider: testProvider } : {}) })
      if (activeTest.current !== current) { sendTestCancellation(current); return }
      if (!response.ok) { activeTest.current = null; return captchaTestFailure(response) }
      const challenge = await response.json()
      if (activeTest.current === current) {
        if (mode === 'native' && commercialTest) setNativeTestStarted(true)
        setCaptchaTest({ ...challenge, revision: data.revision, testMode: mode })
      } else sendTestCancellation(current)
    } catch {
      sendTestCancellation(current)
      if (activeTest.current === current) {
        activeTest.current = null
        setTestMessage({ type: 'error', text: t('Test request failed. Check the connection.', '测试请求失败，请检查网络连接。') })
      }
    }
  })
  const verifyCaptchaTest = () => run(async () => {
    const challenge = captchaTest
    const proof = captchaProof
    const current = activeTest.current
    if (!challenge || !current) return
    setCaptchaTest(null)
    setCaptchaProof({})
    setTestMessage(null)
    try {
      const response = await request(url + '/captcha-test/verify', 'POST', { revision: challenge.revision, requestId: current.requestId, captchaId: challenge.id, captchaAnswer: captchaPayload(challenge, proof) })
      if (activeTest.current !== current) return
      if (!response.ok) return captchaTestFailure(response, true)
      const result = await response.json()
      const refreshed = await request(url)
      if (activeTest.current !== current) return
      if (!refreshed.ok) throw new Error('Settings refresh failed')
      const latest = await refreshed.json()
      if (activeTest.current !== current) return
      setData(latest)
      if (result.verified !== true || result.revision !== challenge.revision || latest.revision !== challenge.revision) {
        setTestMessage({ type: 'error', text: t('Settings changed. Start a new test.', '配置版本已变化，请重新测试。') })
        return
      }
      setTestMessage({ type: 'success', text: t('Provider server verified configuration revision ', '提供商服务端验证通过，已验证配置版本 ') + result.revision })
    } catch {
      sendTestCancellation(current)
      if (activeTest.current === current) setTestMessage({ type: 'error', text: t('Test request failed. Check the connection.', '测试请求失败，请检查网络连接。') })
    } finally {
      if (activeTest.current === current) activeTest.current = null
    }
  })
  const captchaTestError = code => {
    clearCaptchaTest()
    const errors = {
      'recaptcha-widget-error': t('Google widget unavailable. Use the Checkbox key ID, not the Secret key; check key type, domain and network.', '谷歌组件加载失败。请确认网站密钥 ID（复选框）填写的是密钥详情中的 ID（不是 Secret key），类型为 Website · Checkbox，并检查域名及 Google 网络。'),
      'tencent-region-reload': t('Tencent SDK region changed. Reload this page before testing.', '腾讯 SDK 所属站点已切换，请刷新当前网页后重新测试。'),
      'tencent-provider-error': t('Tencent rejected or failed to initialize the challenge. Check the Web/App application ID, provider region, domain and AppId authentication settings.', '腾讯未能初始化挑战或拒绝请求。请核对 Web/App 应用 ID、国内/国际站、域名及 AppId 鉴权配置。'),
      'invalid-data': t('Provider rejected request data. Check the site key and permitted domain.', '平台拒绝请求数据，请核对站点密钥、域名白名单。'),
      'network-error': t('Provider network error.', '验证码平台网络连接失败。'),
      'rate-limited': t('Provider rate limited. Retry later.', '验证码平台限流，请稍后再试。'),
      'isolated-origin-unsupported': t('This provider cannot initialize inside the isolated test frame. No unsafe fallback was used.', '该厂商暂不兼容当前安全测试框架。Google 测试可配置独立 HTTPS 验证码服务，未回退到管理员页面加载方式。'),
      'geetest-widget-error': t('GeeTest challenge initialization failed. Check the key, permitted domain and network.', '极验挑战初始化失败，请检查密钥、域名白名单与网络。'),
      'sdk-timeout': t('Provider SDK initialization timed out. Retry the test.', '验证码 SDK 初始化超时，请重新测试。'),
      'sdk-unavailable': t('Provider SDK could not load. Check network connectivity.', '验证码 SDK 加载失败，请检查网络。'),
      'challenge-closed': t('The verification was closed. Start a new test.', '验证已关闭，请重新测试。'),
      'challenge-expired': t('Verification expired. Start a new test.', '验证已过期，请重新测试。'),
      'challenge-error': t('Provider challenge failed. Check the platform configuration.', '验证码挑战加载失败，请检查平台配置。')
    }
    const tencentCode = typeof code === 'string' && /^tencent-10[0-9]{2}$/.test(code) ? code.slice(8) : ''
    const diagnostic = turnstileErrorText(code, zh ? 'zh' : 'en') || (tencentCode === '1006'
      ? t('Tencent error 1006: configuration fetch failed. Check network, billing and AppId authentication.', '腾讯错误 1006：获取验证配置失败，请检查网络、套餐余额及 AppId 鉴权。')
      : tencentCode ? t('Tencent SDK error ' + tencentCode + '. Check the official error guide.', '腾讯 SDK 错误 ' + tencentCode + '，请查看官方错误说明。') : '')
    setTestMessage({ type: 'error', text: diagnostic || errors[code] || t('CAPTCHA SDK failed or challenge expired. Retry the test.', '验证码 SDK 加载失败或挑战过期，请重新测试。') })
  }
  const testMail = () => run(async () => {
    if (!await confirmAction(t('Send a test message to the saved recipient?', '向已保存的收件地址发送测试邮件？'))) return
    const response = await request(url + '/smtp-test', 'POST', { revision: data.revision })
    if (!response.ok) {
      setMessage({ type: 'error', text: t('SMTP test failed. Check settings, revision and send rate.', 'SMTP 测试失败，请检查配置、版本及发送频率。') })
      return
    }
    const result = await response.json()
    setMessage(result.auditRecorded === false
      ? { type: 'warning', text: t('SMTP accepted the message, but recording the audit outcome failed. Check server storage.', 'SMTP 已接受邮件，但审计结果保存失败，请检查服务端存储。') }
      : { type: 'success', text: t('SMTP accepted the message. Confirm delivery in your inbox.', 'SMTP 已接受邮件，请确认实际收到。') })
  })
  const generateRecovery = () => run(async () => {
    if (!await confirmAction(t('Replace all recovery codes? Existing codes stop working.', '生成新恢复码？现有恢复码将立即失效。'), true)) return
    setRecoveryCodes([])
    const response = await request(url + '/recovery-codes', 'POST', { revision: data.revision })
    if (!response.ok) {
      setMessage({ type: 'error', text: t('Requires active TOTP and a valid session.', '需要已生效的 TOTP 和有效登录会话。') })
      return
    }
    setRecoveryCodes((await response.json()).codes)
    await load()
  })
  return (
    <div className='setting-tabs-login-security plus-security-console'>
      {modalContext}
      <div className='setting-row plus-security-native-content'>
        <div className='plus-security-page'>
          <div className='plus-security-header'>
            <div>
              <h2>{t('Login security', '登录安全')}</h2>
              <div className='plus-security-muted'>{t('Manage login verification and account protection.', '管理登录验证方式与账户安全保护。')}</div>
            </div>
            <Space wrap>
              {data && <Tag color={data.restartRequired ? 'orange' : 'green'}>{data.restartRequired ? t('Restart required', '等待重启') : t('Settings active', '配置已生效')}</Tag>}
              <Button disabled={busy} onClick={async () => { if (dirty && !await confirmAction(t('Discard unsaved changes and reload?', '放弃未保存的修改并刷新？'), true)) return; clearDraft(); run(load) }}>{t('Reload', '刷新')}</Button>
            </Space>
          </div>
          <Alert type='warning' showIcon message={t('Changes apply to the next login immediately.', '保存后立即生效，下次登录采用新验证策略。')} description={t('A valid administrator session is sufficient for settings and tests. New email and authenticator bindings still require proof. Keep host recovery access.', '有效管理员会话内可直接保存及测试，无须重复登录验证。首次绑定或更换邮箱和身份验证器仍须验证。请保留主机恢复权限。')} />
          <nav className='plus-console-nav' aria-label={t('Security settings navigation', '安全设置导航')}>
            {sections.map(([id,en,cn]) => <button key={id} type='button' aria-current={activeSection === id ? 'page' : undefined} disabled={busy} className={activeSection === id ? 'active' : ''} onClick={() => navigate(id)}><Glyph name={id}/>{t(en,cn)}</button>)}
          </nav>
          {busy && !data && <div role='status'>{t('Loading security settings…', '正在加载安全设置…')}</div>}
          {data && (
            <>
              {activeSection === 'overview' && <Overview data={data} t={t} navigate={navigate}/>}
              <section className='plus-security-section' hidden={activeSection !== 'network'}>
                <div className='plus-security-heading'>
                  <h3>{t('Login IP whitelist', '登录 IP 白名单')}</h3>
                  <Switch aria-label={t('Enable IP whitelist', '启用 IP 白名单')} checked={whitelistEnabled} disabled={busy || (!ipSourceReady && !whitelistEnabled)} onChange={v => update('ENABLE_IP_WHITELIST', v ? '1' : '0')} />
                </div>
                <p className='plus-security-muted'>{t('Applies to administrators and members. Matching IP addresses skip CAPTCHA and two-factor verification; account credentials are still required.', '管理员与普通用户共用白名单。命中时免除人机验证及二次验证，但仍须输入各自的登录凭据；其他 IP 仍按原策略验证。')}</p>
                <Space wrap>
                  <Tag>{t('Current verified IP', '当前可信 IP')}: {data.ipWhitelist?.currentIp || t('Unavailable', '无法确认')}</Tag>
                  {data.ipWhitelist?.matched && <Tag color='green'>{t('Matched', '已命中白名单')}</Tag>}
                  <Button size='small' disabled={busy || !data.ipWhitelist?.currentIp || whitelistEntries.includes(data.ipWhitelist.currentIp)} onClick={() => update('IP_WHITELIST', [...whitelistEntries, data.ipWhitelist.currentIp].join(','))}>{t('Add current IP', '添加当前 IP')}</Button>
                </Space>
                {!ipSourceReady && <Alert type='warning' showIcon message={t('Trusted IP source is not configured', '服务器尚未配置可信 IP 来源')} description={t('The whitelist can be saved but cannot be enabled until direct access or a trusted reverse proxy is configured on the host.', '可以先保存名单，但启用前必须在主机配置直连或可信反向代理。不能直接信任端口穿透传入的 IP 请求头。')} />}
                <div className='plus-security-field'>
                  <label htmlFor='plus-ip-whitelist'>{t('Allowed IP addresses or networks', '白名单 IP 地址或网段')}</label>
                  <Input.TextArea id='plus-ip-whitelist' aria-label={t('Allowed IP addresses or networks', '白名单 IP 地址或网段')} autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4096} disabled={busy} value={policy.IP_WHITELIST || ''} onChange={e => update('IP_WHITELIST', e.target.value.replace(/[\r\n]+/g, ','))} placeholder={t('203.0.113.10, 2001:db8::10, 198.51.100.0/24', '例如：203.0.113.10, 2001:db8::10, 198.51.100.0/24')} />
                  <div className='plus-security-muted'>{t('Separate IPv4, IPv6 and CIDR entries with commas. Prefer individual addresses. Whole-internet ranges are not allowed.', '支持 IPv4、IPv6 和 CIDR；多个地址用逗号分隔。建议仅添加固定单个 IP，不支持全网范围。')}</div>
                </div>
              </section>
              <section className='plus-security-section' hidden={activeSection !== 'network'}>
                <div className='plus-security-heading'><h3>{t('Login failure protection', '登录失败防护')}</h3></div>
                <p className='plus-security-muted'>{t('Shared by administrators and members. Counts actual failed login submissions, including password or MFA errors. Existing sessions are unaffected. Unverified proxy addresses share a peer bucket.', '管理员与普通用户共用，统计实际失败的登录提交（密码、验证码或二次验证错误）；不影响现有会话。无法确认真实 IP 时按连接来源合并统计。')}</p>
                {[
                  ['ENABLE_LOGIN_IP_BAN', 'IP temporary ban', '单 IP 临时封禁', 'LOGIN_IP', 'BAN'],
                  ['ENABLE_LOGIN_GLOBAL_PAUSE', 'Global login pause', '全局暂停登录', 'LOGIN_GLOBAL', 'PAUSE']
                ].map(([flag, en, cn, prefix, action]) => (
                  <div className='plus-security-field' key={flag}>
                    <Space><Switch aria-label={t(en, cn)} checked={policy[flag] === '1'} disabled={busy} onChange={v => update(flag, v ? '1' : '0')} />{t(en, cn)}</Space>
                    {[[prefix + '_FAILURE_LIMIT', 'Failure limit', '错误次数'], [prefix + '_WINDOW_SECONDS', 'Window (seconds)', '统计周期（秒）'], [prefix + '_' + action + '_SECONDS', 'Cooldown (seconds)', '暂停时长（秒）']].map(([key, label, name]) => (
                      <label key={key}>{t(label, name)}<Input aria-label={t(en, cn) + ' · ' + t(label, name)} type='number' min={1} value={policy[key] || ''} disabled={busy} onChange={e => update(key, e.target.value)} /></label>
                    ))}
                  </div>
                ))}
                <Alert type='warning' showIcon message={t('Global pause can also block legitimate new logins. Keep host recovery access.', '全局暂停也会阻止正常用户的新登录，请保留主机恢复权限。')} />
              </section>
              <section className='plus-security-section' hidden={activeSection !== 'captcha'}>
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
                {selectedProviders.includes('tianai') && data.tianaiService?.available && <Alert type='info' showIcon message={data.tianaiService.mode === 'embedded' ? t('Built-in Tianai · starts automatically', '内置天爱 · 自动启动，无需额外部署') : t('External Tianai service', '外部天爱服务')} />}
                {selectedProviders.includes('tianai') && !data.tianaiService?.available && <Alert type='error' showIcon message={t('Tianai service not configured', '天爱 Java 服务未配置')} description={t('Use the integrated Docker image or prepare Java 21 and the Tianai JAR for source installations.', '请使用内置天爱的 Docker 镜像；源码安装需先准备 Java 21 并构建天爱组件。')} />}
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
                <Space wrap>
                  <Select aria-label={t('Provider to test', '测试验证码平台')} value={testProvider} disabled={busy || !!captchaTest} style={{ minWidth: 210 }} onChange={value => { setTestProvider(value); setTestMessage(null) }} options={[{ value: '', label: t('Current login combination', '当前登录组合') }, ...providers.map(([value, en, cn]) => ({ value, label: t(en, cn) }))]} />
                  <Button disabled={busy || dirty || !!captchaTest || isolationNeedsReload} onClick={beginCaptchaTest}>{t('Test saved CAPTCHA', '测试已保存验证码')}</Button>
                </Space>
                {commercialTest && (
                  <div className='plus-security-subsection'>
                    <h4>{t('Commercial CAPTCHA test mode', '商业验证码测试模式')}</h4>
                    <Radio.Group aria-label={t('Commercial CAPTCHA test mode', '商业验证码测试模式')} disabled={busy || !!captchaTest} value={testMode} onChange={e => { setTestMode(e.target.value); setTestMessage(null) }}>
                      <Radio value='native'>{t('Official native SDK (default)', '官方原生 SDK（默认）')}</Radio>
                      <Radio value='isolated'>{t('Isolated test (experimental)', '隔离测试（实验性）')}</Radio>
                    </Radio.Group>
                    {testMode === 'native'
                      ? <Alert type='warning' showIcon message={t('Third-party SDK trust', '第三方 SDK 信任风险')} description={t('This test loads the official provider script into the authenticated administrator page. It can access the page and act with the current session. Only test trusted providers. Reload the entire page after testing to remove loaded scripts.', '测试会在已登录的管理员网页中加载厂商官方脚本，脚本可访问页面并使用当前会话权限。仅测试可信厂商；测试结束后请刷新整个网页以清除已加载的脚本。')} />
                      : <Alert type='info' showIcon message={t('Isolated test only; login settings are unchanged.', '仅隔离后台测试，不改变正式登录设置。')} description={t('Experimental: rendering and verification may fail. Tencent, GeeTest and Google may require a dedicated HTTPS test origin authorized by the provider. No automatic fallback to native mode.', '实验性功能：部分厂商可能无法展示或完成核验。腾讯、极验和 Google 可使用独立 HTTPS 测试来源，需满足厂商域名授权要求；不会自动回退至原生模式。')} />}
                    {isolationNeedsReload && <Alert type='warning' showIcon message={t('Native scripts were already loaded. Reload the entire page before isolated testing.', '本页已加载过原生脚本，隔离测试前必须刷新整个网页。')} action={<Button size='small' onClick={() => window.location.reload()}>{t('Reload page', '刷新网页')}</Button>} />}
                  </div>
                )}
                {testMessage && <div className='plus-captcha-test-result' role='status'><Alert type={testMessage.type} message={testMessage.text} showIcon /></div>}
                {captchaTest && (
                  <div className='plus-security-subsection plus-security-captcha-test'>
                    <Alert type='info' message={t('Complete the challenge and test server verification.', '完成验证码后测试服务端验证，不改变当前登录策略。')} />
                    <CaptchaGroup test isolatedTest={captchaTest.testMode === 'isolated'} mode={window.store?.config?.theme === 'light' ? 'light' : 'dark'} key={captchaTest.id} challenge={captchaTest} answers={captchaProof} setAnswers={setCaptchaProof} lang={zh ? 'zh' : 'en'} onError={captchaTestError} onRefresh={beginCaptchaTest} disabled={busy} labels={{ refreshCaptcha: t('Retry', '重试') }} />
                    <Space wrap>
                      <Button type='primary' disabled={busy || !captchaComplete(captchaTest, captchaProof)} onClick={verifyCaptchaTest}>{t('Verify provider response', '测试服务端验证')}</Button>
                      <Button disabled={busy} onClick={clearCaptchaTest}>{t('Cancel test', '取消测试')}</Button>
                    </Space>
                  </div>
                )}
              </section>
              <section className='plus-security-section' hidden={activeSection !== 'mfa'}>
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
              <section className='plus-security-section' hidden={activeSection !== 'mfa'}>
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
              <section className='plus-security-section' hidden={activeSection !== 'mfa'}>
                <div className='plus-security-heading'><h3>{t('Authenticator enrollment', '身份验证器绑定')}</h3><Tag>{data.configuredSecrets.TOTP_SECRET || data.policy.ENABLE_TOTP === '1' ? t('Existing configuration', '已有配置') : t('Not enrolled', '未绑定')}</Tag></div>
                <p className='plus-security-muted'>{t('Generate a new secret, scan with an authenticator app, enter the current code, then confirm and save.', '生成密钥后使用身份验证器扫码，再输入当前六位动态验证码，确认并保存。')}</p>
                <Space wrap>
                  <Button
                    disabled={busy} onClick={async () => {
                      if (data.policy.ENABLE_TOTP === '1' && !await confirmAction(t('Replace the existing authenticator? Keep it until the new binding is verified.', '更换已有身份验证器？请在新绑定验证成功之前保留原绑定。'))) return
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
              <section className='plus-security-section' hidden={activeSection !== 'mfa'}>
                <div className='plus-security-heading'><h3>{t('Recovery codes', '一次性恢复码')}</h3><Tag>{data.recoveryCount} {t('unused', '个未使用')}</Tag></div>
                <p className='plus-security-muted'>{t('Available after TOTP is active. Replacing codes invalidates the old ones.', '身份验证器绑定生效后可生成，替换会使旧恢复码失效。')}</p>
                <Button disabled={busy || data.restartRequired || data.policy.ENABLE_TOTP !== '1' || dirty} onClick={generateRecovery}>{t('Generate / replace recovery codes', '生成 / 替换恢复码')}</Button>
                {recoveryCodes.length > 0 && <Alert type='warning' message={t('Copy these codes now; shown once and each works once.', '请立即保存恢复码，仅展示一次，每个仅可使用一次。')} description={<pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{recoveryCodes.join(String.fromCharCode(10))}</pre>} />}
              </section>
              <section className='plus-security-section' hidden={activeSection !== 'deployment'}>
                <div className='plus-security-heading'><h3>{t('Member connection limits', '成员连接容量')}</h3></div>
                <p className='plus-security-muted'>{t('Limits apply to new member connections. Saving security settings may revoke existing member sessions. Changes do not alter resource permissions.', '容量限制适用于新成员连接；保存安全设置可能撤销现有成员会话，不改变资源授权。')}</p>
                <div className='plus-security-grid'>
                  {connectionLimits.map(([key, min, max, fallback, en, cn]) => (
                    <div key={key} className='plus-security-field'>
                      <label htmlFor={'plus-' + key}>{t(en, cn)}</label>
                      <Input id={'plus-' + key} aria-label={t(en, cn)} type='number' min={min} max={max} step={1} disabled={busy} value={policy[key] ?? String(fallback)} onChange={e => update(key, e.target.value)} />
                      <div className='plus-security-muted'>{key} · {min}–{max}</div>
                    </div>
                  ))}
                </div>
                {!limitsValid && <Alert type='error' message={t('Enter valid connection limits.', '请输入有效的连接容量限制。')} />}
              </section>
              <section className='plus-security-section' hidden={activeSection !== 'deployment'}>
                <div className='plus-security-heading'><h3>{t('Deployment and environment', '部署与环境变量')}</h3><Tag>{t('Host only', '主机管理')}</Tag></div>
                <p className='plus-security-muted'>{t('Login policies, provider credentials, mail, TOTP and member limits are editable above. The settings below define startup, network trust or private storage; change them on the host and restart. Secrets and private paths are not displayed.', '登录策略、验证码密钥、邮箱、TOTP 和成员容量均可在上方修改。以下参数涉及启动、网络信任或私有存储，请在主机修改后重启。密钥和私有路径不显示。')}</p>
                <Collapse ghost items={[{ key: 'deployment', label: t('View startup parameters', '查看启动参数'), children: <div className='plus-security-grid'>{Object.entries(data.deployment || {}).map(([key, item]) => <div className='plus-security-field' key={key}><label>{key}</label><Input readOnly aria-label={key} value={Object.hasOwn(item, 'value') ? item.value || t('Unset', '未设置') : item.configured ? t('Configured (hidden)', '已配置（隐藏）') : t('Unset', '未设置')} /></div>)}</div> }]} />
              </section>
              <section className='plus-security-section' hidden={activeSection !== 'audit'}>
                <div className='plus-security-heading'><h3>{t('Security audit and recovery', '安全审计与配置恢复')}</h3></div>
                <p className='plus-security-muted'>{t('Saved revision', '已保存版本')}: {data.revision} · {t('Running revision', '运行版本')}: {data.runningRevision}</p>
                <Space wrap>
                  <Button disabled={busy} onClick={showAudit}>{t('Recent security audit', '近期安全审计')}</Button>
                  <Button danger disabled={busy || !data.hasPrevious} onClick={async () => { if (await confirmAction(t('Restore previous saved settings?', '恢复上一版已保存配置？'), true)) write(true) }}>{t('Restore previous', '恢复上一版')}</Button>
                </Space>
                {auditEntries && <div className='plus-security-audit'>{auditEntries.length ? auditEntries.map(entry => <div key={entry.seq}>{new Date(entry.at).toLocaleString()} · {entry.event} · #{entry.revision}</div>) : t('No audit entries', '暂无审计记录')}</div>}
              </section>
            </>
          )}
          <div className='plus-security-footer'>
            {message && <Alert type={message.type} showIcon message={message.text} />}
            <div className='plus-security-footer-row'>
              <span className='plus-security-muted'>{dirty ? t('Unsaved changes · ' + Object.keys(patch).length, '有未保存的修改 · ' + Object.keys(patch).length) : t('No unsaved changes', '暂无未保存修改')}</span>
              <Space wrap>
                <Button disabled={busy || !dirty} onClick={async () => { if (await confirmAction(t('Discard unsaved changes?', '放弃未保存的修改？'), true)) clearDraft() }}>{t('Discard changes', '放弃修改')}</Button>
                <Button type='primary' disabled={!canSave} onClick={() => write(false)}>{t('Save settings', '保存设置')}</Button>
              </Space>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
