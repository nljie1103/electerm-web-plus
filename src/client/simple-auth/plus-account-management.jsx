import ResourceManagement from './plus-resource-management.jsx'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Space, Table, Tag } from 'antd'

export default function AccountManagement ({ zh }) {
  const t = (en, cn) => zh ? cn : en
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editor, setEditor] = useState(null)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const pending = useRef(false)
  const url = window.et.url('/api/plus/accounts')
  const request = async (path = '', method = 'GET', body) => {
    const response = await window.fetch(url + path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    })
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}))
      throw new Error(failure.error === 'account-capacity'
        ? t('Account limit reached.', '账户数量已达上限。')
        : response.status === 409
          ? t('Name or revision conflict. Reload and retry.', '用户名已存在或版本冲突，请刷新后重试。')
          : response.status === 429
            ? t('Too many requests. Retry shortly.', '操作过于频繁，请稍后重试。')
            : t('Request failed. Check the session and server.', '请求失败，请检查登录状态及服务。'))
    }
    return response.json()
  }
  const load = async (after = '') => setData(await request(after ? '?after=' + encodeURIComponent(after) : ''))
  const run = async fn => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(err.message) } finally { pending.current = false; setBusy(false) }
  }
  const close = () => { setEditor(null); setPassword(''); setName('') }
  useEffect(() => { run(load) }, [])
  const valid = new TextEncoder().encode(password).length >= 12 && new TextEncoder().encode(password).length <= 1024
  const columns = [
    { title: t('Username', '用户名'), dataIndex: 'name', key: 'name' },
    { title: t('Status', '状态'), key: 'status', render: (_, row) => <Tag color={row.active ? 'green' : 'default'}>{row.active ? t('Prepared', '已预建') : t('Disabled', '已停用')}</Tag> },
    {
      title: t('Actions', '操作'),
      key: 'actions',
      render: (_, row) => (
        <Space wrap>
          <Button size='small' disabled={busy} onClick={() => { setPassword(''); setEditor(row) }}>{t('Reset password', '重置密码')}</Button>
          <Button
            size='small' danger={row.active} disabled={busy} onClick={() => run(async () => {
              if (row.active && !window.confirm(t('Disable this account?', '停用此账户？'))) return
              await request('/' + row.id, 'PUT', { version: row.version, active: !row.active })
              await load()
            })}
          >{row.active ? t('Disable', '停用') : t('Enable', '启用')}
          </Button>
        </Space>
      )
    }
  ]
  return (
    <section className='plus-security-section'>
      <div className='plus-security-heading'>
        <h3>{t('Multi-user preparation', '多用户账户管理')}</h3>
        <Tag>{t('Login disabled', '多用户登录未开放')}</Tag>
      </div>
      <Alert type='info' showIcon message={t('Prepare accounts in advance. These accounts cannot sign in yet.', '可提前创建账户。当前仍为单用户模式，新增账户暂不可登录。')} />
      <Space wrap>
        <Button type='primary' disabled={busy || !data} onClick={() => { setName(''); setPassword(''); setEditor('create') }}>{t('Create account', '创建账户')}</Button>
        <Button disabled={busy} onClick={() => run(load)}>{t('Reload', '刷新')}</Button>
        {data?.next && <Button disabled={busy} onClick={() => run(() => load(data.next))}>{t('Next page', '下一页')}</Button>}
      </Space>
      {error && <Alert type='error' showIcon message={error} />}
      <Table rowKey='id' size='small' columns={columns} dataSource={data?.accounts || []} loading={busy} pagination={false} scroll={{ x: 420 }} />
      <ResourceManagement zh={zh} accounts={data?.accounts || []} />
      <Modal
        open={editor !== null} title={editor === 'create' ? t('Create account', '创建账户') : t('Reset password', '重置密码')} onCancel={close} destroyOnHidden confirmLoading={busy} okButtonProps={{ disabled: !valid || (editor === 'create' && !/^[a-z0-9_-]{3,64}$/.test(name)) }} onOk={() => run(async () => {
          const value = password
          setPassword('')
          if (editor === 'create') await request('', 'POST', { name, password: value })
          else await request('/' + editor.id, 'PUT', { version: editor.version, password: value })
          close()
          await load()
        })}
      >
        <Space orientation='vertical' style={{ width: '100%' }}>
          {editor === 'create' ? <Input aria-label={t('Username', '用户名')} value={name} maxLength={64} autoComplete='off' onChange={e => setName(e.target.value)} placeholder={t('3–64 lowercase letters, digits, _ or -', '3–64位小写字母、数字、下划线或短横线')} /> : <div>{editor?.name}</div>}
          <Input.Password aria-label={t('New password', '新密码')} autoComplete='new-password' value={password} maxLength={1024} onChange={e => setPassword(e.target.value)} placeholder={t('At least 12 UTF-8 bytes', '至少12字节的密码')} />
        </Space>
      </Modal>
    </section>
  )
}
