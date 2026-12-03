import { useState, useRef, useEffect } from 'react'
import { Alert, Button, Checkbox, Input, QRCode, Radio, Select, Space } from 'antd'
import { Secret, TOTP } from 'otpauth'
import './plus-security-settings.styl'
import CaptchaGroup, { captchaComplete, captchaPayload } from './captcha-group.jsx'

const fields = [
  ['SMTP_HOST'], ['SMTP_PORT'], ['SMTP_USER'], ['SMTP_PASS', 'secret'],
  ['SMTP_FROM'], ['AUTH_EMAIL'],
  ['TOTP_SECRET', 'secret'],
  ['TENCENT_APP_ID'], ['TENCENT_SECRET_ID', 'secret'], ['TENCENT_SECRET_KEY', 'secret'],
  ['TENCENT_APP_SECRET', 'secret'], ['GEETEST_ID'], ['GEETEST_KEY', 'secret'],
  ['TURNSTILE_SITE_KEY'], ['TURNSTILE_SECRET_KEY', 'secret'], ['TURNSTILE_HOSTNAME'], ['HCAPTCHA_SITE_KEY'], ['HCAPTCHA_SECRET_KEY', 'secret'],
  ['RECAPTCHA_PROJECT_ID'], ['RECAPTCHA_SITE_KEY'], ['RECAPTCHA_API_KEY', 'secret'], ['RECAPTCHA_HOSTNAME'], ['RECAPTCHA_MIN_SCORE']
]

export default function SecuritySettings () {
  const [data, setData] = useState(null)
  const [patch, setPatch] = useState({})
  const [totpProof, setTotpProof] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState([])
  const [auditEntries, setAuditEntries] = useState(null)
  const [captchaTest, setCaptchaTest] = useState(null)
  const [captchaProof, setCaptchaProof] = useState({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const pending = useRef(false)
  const clearCaptchaTest = () => { setCaptchaTest(null); setCaptchaProof({}) }
  const clearDraft = () => { setPatch({}); setTotpProof(''); clearCaptchaTest() }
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
  const update = (key, value) => setPatch(previous => ({ ...previous, [key]: value }))
  const policy = { ...data?.policy, ...patch }
  const selectedProviders = (policy.CAPTCHA_TYPE || 'none').split(',').filter(p => p !== 'none')
  const selectedTianai = (policy.TIANAI_TYPE ?? 'SLIDER').split(',').filter(Boolean)
  const invalidTianai = !selectedTianai.length
  const bothFactors = policy.ENABLE_EMAIL_2FA === '1' && policy.ENABLE_TOTP === '1'

  const edit = (key, kind, enabled) => {
    if (enabled) update(key, kind === 'secret' ? '' : data.settings[key] ?? (Array.isArray(kind) ? kind[0] : ''))
    else {
      setPatch(previous => {
        const next = { ...previous }
        delete next[key]
        return next
      })
    }
  }
  const write = restore => run(async () => {
    setRecoveryCodes([])
    let response
    try {
      response = await request(restore ? url + '/restore' : url, restore ? 'POST' : 'PUT', restore ? { revision: data.revision } : { revision: data.revision, patch, ...(totpProof ? { totpProof } : {}) })
    } finally {
      // Sensitive drafts are never persisted, and are cleared after any attempt.
      clearDraft()
    }
    if (!response.ok) {
      const messages = {
        400: t('Invalid configuration. Check the fields and sign in again.', '配置不合法，请检查字段后重新登录。'),
        401: t('Sign in again.', '请重新登录。'),
        403: t('A fresh complete sign-in is required.', '需要重新完成登录及验证。'),
        409: t('Settings changed or no history is available. Reload and sign in again.', '配置版本冲突或没有历史记录，请刷新并重新登录。')
      }
      setMessage({ type: 'error', text: messages[response.status] || t('Save failed.', '保存失败。') })
      await load()
      return
    }
    await load()
    setMessage({ type: 'success', text: t('Saved. Restart the server to apply changes.', '已保存，重启服务后生效。') })
  })
  const showAudit = () => run(async () => {
    const response = await request(url + '/audit?limit=50')
    if (!response.ok) throw new Error('audit')
    setAuditEntries((await response.json()).entries)
  })
  const beginCaptchaTest = () => run(async () => {
    clearCaptchaTest()
    const response = await request(url + '/captcha-test/challenge', 'POST', { revision: data.revision })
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
      ? { type: 'success', text: t('Provider server verified the CAPTCHA. Saved configuration tested; restart is still required.', '提供商服务端验证通过，已测试保存的配置；仍需重启生效。') }
      : { type: 'error', text: t('Provider verification failed. Do not restart until a fresh test succeeds.', '提供商验证失败，请在重新测试成功前不要重启。') })
  })
  const captchaTestError = () => {
    clearCaptchaTest()
    setMessage({ type: 'error', text: t('CAPTCHA SDK failed or challenge expired. Sign in again to retry.', '验证码 SDK 加载失败或挑战过期，请重新登录后再试。') })
  }
  const testMail = () => run(async () => {
    if (!window.confirm(t('Send a test message to the saved recipient? This consumes fresh sign-in authorization.', '向已保存的收件地址发送测试邮件？此操作消耗一次重新登录授权。'))) return
    const response = await request(url + '/smtp-test', 'POST', { revision: data.revision })
    if (!response.ok) {
      setMessage({ type: 'error', text: t('SMTP test failed. Check settings, revision and fresh sign-in.', 'SMTP 测试失败，请检查配置、版本及重新登录状态。') })
      return
    }
    const result = await response.json()
    setMessage(result.auditRecorded === false
      ? { type: 'warning', text: t('SMTP accepted the message, but recording the audit outcome failed. Check server storage.', 'SMTP 已接受邮件，但审计结果保存失败，请检查服务端存储。') }
      : { type: 'success', text: t('SMTP accepted the message. Confirm it arrived before restarting.', 'SMTP 已接受邮件，请确认实际收到后再重启。') })
  })
  const generateRecovery = () => run(async () => {
    if (!window.confirm(t('Replace all recovery codes? Existing codes stop working.', '生成新恢复码？现有恢复码将立即失效。'))) return
    setRecoveryCodes([])
    const response = await request(url + '/recovery-codes', 'POST', { revision: data.revision })
    if (!response.ok) {
      setMessage({ type: 'error', text: t('Requires active TOTP, no pending restart, and fresh sign-in.', '需要已生效的 TOTP、无待重启配置及重新登录。') })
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
        <Space direction='vertical' size='middle' style={{ width: '100%' }}>
          <Alert type='warning' showIcon message={t('Sign in again before saving. Each full sign-in permits one change for two minutes. Changes require a server restart. Keep host recovery access; external provider delivery is not verified.', '保存前需重新登录，每次完整登录仅授权一次修改、两分钟内有效。配置重启后生效。请保留主机恢复权限；外部服务尚未验证。')} />
          {message && <Alert type={message.type} showIcon message={message.text} />}
          {busy && !data && <div role='status'>{t('Loading security settings…', '正在加载安全设置…')}</div>}
          {data && (
            <>
              <div>{t('Saved revision', '已保存版本')}: {data.revision} · {t('Running revision', '运行版本')}: {data.runningRevision}</div>
              {data.restartRequired && <Alert type='info' message={t('Restart required', '等待重启')} />}
              <h3 className='pd1b'>{t('Authenticator and recovery codes', '身份验证器与恢复码')}</h3>
              <Button
                disabled={busy} onClick={() => {
                  setTotpProof('')
                  setPatch(previous => ({ ...previous, ENABLE_TOTP: '1', TOTP_SECRET: new Secret({ size: 20 }).base32 }))
                }}
              >{t('Generate authenticator enrollment', '生成身份验证器绑定')}
              </Button>
              {enrollmentUri && <QRCode value={enrollmentUri} />}
              {(Object.hasOwn(patch, 'TOTP_SECRET') || patch.ENABLE_TOTP === '1') && (
                <Input aria-label='TOTP proof' autoComplete='one-time-code' inputMode='numeric' maxLength={6} value={totpProof} disabled={busy} onChange={e => setTotpProof(e.target.value)} placeholder={t('Current six-digit code from the new authenticator', '新身份验证器的当前六位验证码')} />
              )}
              <div>{t('Unused recovery codes', '未使用恢复码')}: {data.recoveryCount}</div>
              <Button disabled={busy || data.restartRequired} onClick={generateRecovery}>{t('Generate / replace recovery codes', '生成 / 替换恢复码')}</Button>
              {recoveryCodes.length > 0 && (
                <Alert type='warning' message={t('Copy these codes now; they are shown only once. Each works once.', '请立即保存恢复码，仅展示一次，每个仅可使用一次。')} description={<pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{recoveryCodes.join(String.fromCharCode(10))}</pre>} />
              )}
              <div className='pd2b' style={{ width: '100%' }}>
                <h3 className='pd1b'>{t('Verification policy', '验证策略')}</h3>
                <div>{t('CAPTCHA providers (all selected must pass)', '验证码提供商（所选全部通过）')}</div>
                <Select
                  mode='multiple' aria-label='CAPTCHA_TYPE' disabled={busy} style={{ width: '100%' }} value={selectedProviders} options={['image', 'altcha', 'tianai', 'tencent', 'geetest', 'turnstile', 'hcaptcha', 'recaptcha'].map(value => ({ value, label: value === 'image' ? t('Character CAPTCHA', '字符验证码') : value }))} onChange={values => {
                    setPatch(previous => {
                      const next = { ...previous, CAPTCHA_TYPE: values.join(',') || 'none' }
                      if (!values.includes('tianai') && next.TIANAI_TYPE === '') delete next.TIANAI_TYPE
                      return next
                    })
                  }}
                />
                {selectedProviders.includes('tianai') && (
                  <Space direction='vertical' style={{ width: '100%', padding: 12 }}>
                    <div>{t('Tianai challenge types', '天爱验证码类型')}</div>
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
                  </Space>
                )}
                <div>{t('Second-factor methods', '二次身份验证方式')}</div>
                <Checkbox checked={policy.ENABLE_EMAIL_2FA === '1'} disabled={busy} onChange={e => update('ENABLE_EMAIL_2FA', e.target.checked ? '1' : '0')}>{t('Email', '邮箱验证')}</Checkbox>
                <Checkbox checked={policy.ENABLE_TOTP === '1'} disabled={busy} onChange={e => update('ENABLE_TOTP', e.target.checked ? '1' : '0')}>{t('Authenticator', '身份验证器')}</Checkbox>
                {bothFactors && (
                  <Radio.Group disabled={busy} value={policy.MFA_MODE || 'all'} onChange={e => update('MFA_MODE', e.target.value)}>
                    <Radio value='all'>{t('Require both', '两种都要通过')}</Radio>
                    <Radio value='any'>{t('User chooses either', '任选一种通过')}</Radio>
                  </Radio.Group>
                )}
                {bothFactors && policy.MFA_MODE === 'any' && <Alert type='warning' message={t('Either factor can grant access after password and CAPTCHA. The weaker factor determines security.', '任选模式下，通过密码和验证码后，任一二次验证即可登录，安全性取决于较弱的方式。')} />}
              </div>
              <h3 className='pd1b'>{t('Provider and email configuration', '提供商与邮箱配置')}</h3>
              {fields.map(([key, kind]) => {
                const enabled = Object.hasOwn(patch, key)
                const secret = kind === 'secret'
                const stored = secret ? data.configuredSecrets[key] : Object.hasOwn(data.settings, key)
                return (
                  <div key={key} className='pd2b plus-security-field'>
                    <Checkbox checked={enabled} disabled={busy} onChange={e => edit(key, kind, e.target.checked)}>{key}</Checkbox>
                    {!enabled
                      ? <span>{stored ? (secret ? t('Configured (hidden)', '已配置（隐藏）') : String(data.settings[key])) : t('No saved override', '无持久化覆盖值')}</span>
                      : Array.isArray(kind)
                        ? <Select aria-label={key} disabled={busy} style={{ width: 180 }} value={patch[key]} options={kind.map(value => ({ value, label: value }))} onChange={value => update(key, value)} />
                        : secret
                          ? <Input.Password aria-label={key} autoComplete='new-password' disabled={busy} maxLength={4096} value={patch[key]} onChange={e => update(key, e.target.value)} placeholder={t('Empty clears this secret', '留空表示清除该密钥')} />
                          : <Input aria-label={key} disabled={busy} maxLength={4096} value={patch[key]} onChange={e => update(key, e.target.value)} />}
                  </div>
                )
              })}
            </>
          )}
          <Space wrap>
            <Button onClick={relogin} disabled={busy}>{t('Sign out / sign in again', '退出并重新登录')}</Button>
            <Button onClick={() => { clearDraft(); run(load) }} disabled={busy}>{t('Reload', '刷新')}</Button>
            <Button disabled={busy || !data} onClick={showAudit}>{t('Recent security audit', '近期安全审计')}</Button>
            <Button disabled={busy || !data || Object.keys(patch).length > 0 || !!captchaTest} onClick={beginCaptchaTest}>{t('Test saved CAPTCHA', '测试已保存验证码')}</Button>
            <Button disabled={busy || !data || Object.keys(patch).length > 0} onClick={testMail}>{t('Test saved SMTP', '测试已保存 SMTP')}</Button>
            <Button type='primary' disabled={busy || !data || invalidTianai || !Object.keys(patch).length} onClick={() => write(false)}>{t('Save', '保存')}</Button>
            <Button
              danger disabled={busy || !data?.hasPrevious} onClick={() => {
                if (window.confirm(t('Restore previous saved settings?', '恢复上一版已保存配置？'))) write(true)
              }}
            >{t('Restore previous', '恢复上一版')}
            </Button>
          </Space>
          {captchaTest && (
            <Space direction='vertical' style={{ width: '100%' }}>
              <Alert type='info' message={t('Complete the challenge, then test server verification. This does not change your login policy.', '完成挑战后测试服务端验证，不会改变当前登录策略。')} />
              <CaptchaGroup key={captchaTest.id} challenge={captchaTest} answers={captchaProof} setAnswers={setCaptchaProof} lang={zh ? 'zh' : 'en'} onError={captchaTestError} onRefresh={captchaTestError} disabled={busy} labels={{ refreshCaptcha: t('Retry', '重试') }} />
              <Button type='primary' disabled={busy || !captchaComplete(captchaTest, captchaProof)} onClick={verifyCaptchaTest}>{t('Verify provider response', '测试服务端验证')}</Button>
              <Button onClick={clearCaptchaTest} disabled={busy}>{t('Cancel test', '取消测试')}</Button>
            </Space>
          )}
          {auditEntries && (
            <div style={{ maxHeight: 240, overflow: 'auto', textAlign: 'left' }}>
              {auditEntries.length ? auditEntries.map(entry => <div key={entry.seq}>{new Date(entry.at).toLocaleString()} · {entry.event} · #{entry.revision}</div>) : t('No audit entries', '暂无审计记录')}
            </div>
          )}
        </Space>
      </div>
    </div>
  )
}
