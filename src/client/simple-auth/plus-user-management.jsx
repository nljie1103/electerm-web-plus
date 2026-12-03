import { Alert, Button, Switch, Tag } from 'antd'
import { useEffect, useRef, useState } from 'react'
import AccountManagement from './plus-account-management.jsx'
import './plus-security-settings.styl'

export default function UserManagement () {
  const zh = /^zh/i.test(String(window.store?.config?.language || navigator.language))
  const t = (en, cn) => zh ? cn : en
  const [mode, setMode] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const request = async (enabled) => {
    const response = await fetch(window.et.url('/api/plus/member-mode'), {
      method: enabled === undefined ? 'GET' : 'PUT',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(enabled === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) })
    })
    if (!response.ok) throw new Error(t('Failed to load or change user mode.', '读取或切换多用户模式失败。'))
    setMode(await response.json())
  }
  const run = async enabled => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await request(enabled) } catch (err) { setError(err.message) } finally { setBusy(false); pending.current = false }
  }
  useEffect(() => { run() }, [])
  return (
    <div className='setting-tabs-login-security setting-tabs-user-management'>
      <div className='setting-row plus-security-native-content plus-user-management-content'>
        <div className='plus-security-page'>
          <div className='plus-security-header'>
            <div>
              <h2>{t('User management', '用户管理')}</h2>
              <p className='plus-security-muted'>{t('Manage accounts and permissions on existing SSH bookmarks.', '管理用户账户及原有 SSH 书签权限。')}</p>
            </div>
            <Tag color={mode?.enabled ? 'green' : 'default'}>{mode?.enabled ? t('Member access enabled', '多用户已启用') : t('Single-user mode', '单用户模式')}</Tag>
          </div>
          <section className='plus-security-section'>
            <div className='plus-security-heading'>
              <h3>{t('Multi-user mode', '多用户模式')}</h3>
              <Switch checked={mode?.enabled === true} disabled={!mode || busy} loading={busy} aria-label={t('Enable multi-user mode', '启用多用户模式')} onChange={run} />
            </div>
            <Alert type='info' showIcon message={t('Members sign in to a restricted SSH workspace. The original administrator workspace remains unchanged.', '普通用户登录独立的授权 SSH 工作区，原版管理员工作区保持不变。')} />
            {error && <Alert type='error' message={error} />}
            {mode?.requiresTotp && <Alert type='warning' message={t('The active security policy requires individual member authenticators. Enroll each account before sign-in.', '当前安全策略要求普通用户绑定独立身份验证器，请先为各账户绑定。')} />}
            {mode?.enabled && <Button href={window.et.url('/member')} target='_blank' rel='noopener noreferrer'>{t('Open member sign-in', '打开普通用户登录')}</Button>}
          </section>
          {mode?.enabled && <p className='plus-security-muted'>{t('For testing a member, copy the member sign-in link into a private browser window or sign out of the administrator first.', '测试普通用户请复制登录链接到无痕窗口，或先退出管理员账户。')}</p>}
          <AccountManagement zh={zh} loginEnabled={mode?.enabled === true} />
        </div>
      </div>
    </div>
  )
}
