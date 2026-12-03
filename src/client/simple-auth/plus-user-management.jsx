import { Alert, Switch, Tag } from 'antd'
import AccountManagement from './plus-account-management.jsx'
import './plus-security-settings.styl'

export default function UserManagement () {
  const zh = /^zh/i.test(String(window.store?.config?.language || navigator.language))
  const t = (en, cn) => zh ? cn : en
  return (
    <div className='setting-tabs-login-security setting-tabs-user-management'>
      <div className='setting-row plus-security-native-content plus-user-management-content'>
        <div className='plus-security-page'>
          <div className='plus-security-header'>
            <div>
              <h2>{t('User management', '用户管理')}</h2>
              <p className='plus-security-muted'>{t('Manage accounts, shared SSH servers and resource permissions.', '管理用户账户、共享 SSH 服务器及资源权限。')}</p>
            </div>
            <Tag>{t('Single-user mode', '单用户模式')}</Tag>
          </div>
          <section className='plus-security-section'>
            <div className='plus-security-heading'>
              <h3>{t('Multi-user mode', '多用户模式')}</h3>
              <Switch checked={false} disabled aria-label={t('Enable multi-user mode', '启用多用户模式')} />
            </div>
            <Alert type='info' showIcon message={t('Account preparation is available. Multi-user sign-in remains disabled until runtime isolation is complete.', '可提前创建用户和分配权限。独立连接隔离完成前，多用户登录暂不开放。')} />
          </section>
          <AccountManagement zh={zh} />
        </div>
      </div>
    </div>
  )
}
