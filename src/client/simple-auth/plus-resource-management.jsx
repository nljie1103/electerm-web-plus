import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd'
import { resourceActions, resourceRoles, validateResourceActions } from '../../../plus/auth/resource-roles.js'

const emptyConnection = () => ({ label: '', host: '', port: 22, username: '', hostKeySha256: '', password: '', privateKey: '', passphrase: '' })
const labels = {
  'resource:view': ['View server', '查看服务器'],
  'resource:connect': ['Connect SSH', '建立 SSH 连接'],
  'terminal:input': ['Terminal input', '终端输入'],
  'sftp:list': ['List files', 'SFTP 浏览'],
  'sftp:download': ['Download files', 'SFTP 下载'],
  'sftp:upload': ['Upload files', 'SFTP 上传'],
  'sftp:delete': ['Delete files', 'SFTP 删除']
}
const roleLabels = { none: ['No access', '无权限'], viewer: ['Viewer', '观察者'], connect: ['Connect only', '仅连接'], operator: ['Operator', '操作员'], custom: ['Custom', '自定义'] }

export default function ResourceManagement ({ zh, accounts = [], legacy = false }) {
  const t = (en, cn) => zh ? cn : en
  const label = values => values[zh ? 1 : 0]
  const [resources, setResources] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState(null)
  const [draft, setDraft] = useState(emptyConnection)
  const [authType, setAuthType] = useState('password')
  const [target, setTarget] = useState(null)
  const [access, setAccess] = useState(null)
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState('none')
  const [actions, setActions] = useState([])
  const pending = useRef(false)
  const url = window.et.url('/api/plus/resources')
  async function request (path = '', method = 'GET', body) {
    const response = await fetch(url + path, { method, credentials: 'same-origin', cache: 'no-store', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}))
      throw new Error(detail.error === 'revoke-grants-first'
        ? t('Revoke all assignments before editing or deleting this server.', '请先撤销此服务器的所有授权，再修改或删除。')
        : detail.error === 'inherited-grants'
          ? t('Host-managed inherited grants must be changed on the host.', '存在主机配置的继承权限，请在主机端处理。')
          : response.status === 409
            ? t('Revision conflict or disabled account. Reload and retry.', '配置冲突或账户已停用，请刷新后重试。')
            : response.status === 400
              ? t('Invalid resource or permission fields.', '资源信息或权限组合不合法。')
              : t('Request failed. Check the session and server.', '请求失败，请检查登录状态及服务。'))
    }
    return response.json()
  }
  const run = async fn => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { pending.current = false; setBusy(false) }
  }
  const load = async () => setResources((await request()).resources)
  useEffect(() => { run(load) }, [])
  const update = (key, value) => setDraft(previous => ({ ...previous, [key]: value }))
  const closeEdit = () => { setEdit(null); setDraft(emptyConnection()); setAuthType('password') }
  const closeAccess = () => { setTarget(null); setAccess(null); setUserId(''); setRole('none'); setActions([]) }
  const chooseUser = (id, snapshot = access) => {
    setUserId(id)
    const grant = snapshot?.assignments.find(row => row.userId === id)
    setRole(grant?.role || 'none')
    setActions(grant?.actions || [])
  }
  const startAccess = row => run(async () => {
    const snapshot = await request('/' + row.resourceId + '/access')
    setTarget(row)
    setAccess(snapshot)
    chooseUser('', snapshot)
  })
  const users = new Map(accounts.map(row => [row.id, { value: row.id, label: row.name + (row.active ? '' : t(' (disabled)', '（停用）')) }]))
  for (const row of access?.assignments || []) if (!users.has(row.userId)) users.set(row.userId, { value: row.userId, label: row.name })
  let validActions = true
  try { if (role === 'custom') validateResourceActions(actions) } catch { validActions = false }
  const columns = [
    { title: t('Server', '服务器'), key: 'server', render: (_, row) => <><strong>{row.label}</strong><div className='plus-security-muted'>{row.username}@{row.host}:{row.port}</div></> },
    {
      title: t('Actions', '操作'),
      key: 'actions',
      render: (_, row) => (
        <Space wrap>
          <Button size='small' disabled={busy} onClick={() => startAccess(row)}>{t('Permissions', '分配权限')}</Button>
          <Button size='small' disabled={busy} onClick={() => { setDraft({ ...emptyConnection(), label: row.label, host: row.host, port: row.port, username: row.username, hostKeySha256: row.hostKeySha256 || '' }); setEdit(row) }}>{t('Edit', '编辑')}</Button>
          <Button
            size='small' danger disabled={busy} onClick={() => run(async () => {
              if (!window.confirm(t('Delete this server?', '删除此服务器？'))) return
              await request('/' + row.resourceId, 'DELETE', { revision: row.revision })
              await load()
            })}
          >{t('Delete', '删除')}
          </Button>
        </Space>
      )
    }
  ]
  if (legacy && !resources.length && !error) return null
  return (
    <div className='plus-security-subsection'>
      <h4>{legacy ? t('Legacy shared servers', '历史共享服务器') : t('Shared SSH servers and permissions', '共享 SSH 服务器及权限')}</h4>
      <p className='plus-security-muted'>{t('Assignments apply to one server only. New accounts have no default access. The current administrator workspace is unchanged.', '权限按单台服务器分配，新账户默认无权访问。原有管理员工作台不受影响。')}</p>
      {legacy && <Alert type='info' message={t('These previously created resources are retained. Use original bookmark permissions for new assignments.', '保留旧版已建立的共享资源。新增服务器请在原版书签中管理。')} />}
      <Space wrap>{!legacy && <Button type='primary' disabled={busy} onClick={() => { setDraft(emptyConnection()); setEdit('create') }}>{t('Add server', '添加服务器')}</Button>}<Button disabled={busy} onClick={() => run(load)}>{t('Reload servers', '刷新服务器')}</Button></Space>
      {error && <Alert type='error' message={error} showIcon />}
      <Table rowKey='resourceId' size='small' columns={columns} dataSource={resources} loading={busy} pagination={{ pageSize: 10 }} scroll={{ x: 420 }} />
      <Modal
        open={edit !== null} title={edit === 'create' ? t('Add shared SSH server', '添加共享 SSH 服务器') : t('Edit shared SSH server', '编辑共享 SSH 服务器')} onCancel={closeEdit} confirmLoading={busy} destroyOnHidden okButtonProps={{ disabled: !draft.label.trim() || !draft.host || !draft.username || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(draft.hostKeySha256) || !Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535 || !draft[authType] }} onOk={() => run(async () => {
          const { label, host, port, username, hostKeySha256 } = draft
          const connection = { label, host, port, username, hostKeySha256, [authType]: draft[authType], ...(authType === 'privateKey' && draft.passphrase ? { passphrase: draft.passphrase } : {}) }
          setDraft(prev => ({ ...prev, password: '', privateKey: '', passphrase: '' }))
          if (edit === 'create') await request('', 'POST', connection)
          else await request('/' + edit.resourceId, 'PUT', { revision: edit.revision, connection })
          closeEdit()
          await load()
        })}
      >
        <Space orientation='vertical' style={{ width: '100%' }}>
          {error && <Alert type='error' message={error} />}
          {edit !== 'create' && <Alert type='info' message={t('Re-enter credentials; existing secrets cannot be retrieved.', '编辑时重新输入凭据，已保存的密钥不会返回。')} />}
          <Input aria-label={t('Server name', '服务器名称')} placeholder={t('Server name', '服务器名称')} maxLength={100} value={draft.label} onChange={e => update('label', e.target.value)} />
          <Input aria-label={t('Host', '主机地址')} placeholder={t('Hostname or IP', '域名或 IP')} value={draft.host} onChange={e => update('host', e.target.value)} />
          <InputNumber aria-label={t('SSH port', 'SSH 端口')} min={1} max={65535} value={draft.port} onChange={v => update('port', v)} style={{ width: '100%' }} />
          <Input aria-label={t('SSH username', 'SSH 用户名')} placeholder={t('SSH username', 'SSH 用户名')} value={draft.username} onChange={e => update('username', e.target.value)} />
          <Input aria-label={t('Trusted host fingerprint', '可信主机密钥指纹')} placeholder='SHA256:…' value={draft.hostKeySha256} onChange={e => update('hostKeySha256', e.target.value.trim())} />
          <div className='plus-security-muted'>{t('Obtain the SSH host key fingerprint from a trusted server administrator. Do not trust an unverified first connection.', '请从可信服务器管理员处获取 SSH 主机密钥 SHA256 指纹，不接受未经确认的首次连接。')}</div>
          <Select aria-label={t('Authentication method', '认证方式')} value={authType} onChange={v => { setAuthType(v); setDraft(prev => ({ ...prev, password: '', privateKey: '', passphrase: '' })) }} options={[{ value: 'password', label: t('Password', '密码') }, { value: 'privateKey', label: t('Private key', '私钥') }]} style={{ width: '100%' }} />
          {authType === 'password' ? <Input.Password aria-label={t('SSH password', 'SSH 密码')} autoComplete='new-password' value={draft.password} onChange={e => update('password', e.target.value)} /> : <><Input.TextArea aria-label={t('SSH private key', 'SSH 私钥')} autoSize={{ minRows: 3, maxRows: 6 }} value={draft.privateKey} onChange={e => update('privateKey', e.target.value)} /><Input.Password aria-label={t('Key passphrase', '私钥口令')} autoComplete='new-password' value={draft.passphrase} onChange={e => update('passphrase', e.target.value)} /></>}
        </Space>
      </Modal>
      <Modal
        open={!!target} title={t('Server permissions', '服务器权限') + (target ? ' · ' + target.label : '')} onCancel={closeAccess} destroyOnHidden confirmLoading={busy} okText={t('Save assignment', '保存授权')} okButtonProps={{ disabled: !access || access.inheritedGrants || !userId || !validActions }} onOk={() => run(async () => {
          await request('/' + target.resourceId + '/access', 'PUT', { revision: access.revision, resourceRevision: access.resourceRevision, userId, role, actions: role === 'custom' ? actions : [] })
          const next = await request('/' + target.resourceId + '/access')
          setAccess(next)
          chooseUser(userId, next)
        })}
      >
        <Space orientation='vertical' style={{ width: '100%' }}>
          {error && <Alert type='error' message={error} />}
          {access?.inheritedGrants && <Alert type='warning' message={t('Host-managed inherited permissions exist; editing is disabled.', '存在主机配置的继承权限，禁止在这里覆盖。')} />}
          <div>{t('Existing assignments', '当前授权')}</div>
          {access?.assignments.length ? access.assignments.map(row => <Button key={row.userId} size='small' type='text' onClick={() => chooseUser(row.userId)}>{row.name} <Tag>{label(roleLabels[row.role])}</Tag></Button>) : <div className='plus-security-muted'>{t('No assignments', '尚无授权')}</div>}
          <Select aria-label={t('Account', '授权账户')} value={userId || undefined} placeholder={t('Select an account', '选择账户（当前账户列表页）')} options={[...users.values()]} onChange={id => chooseUser(id)} style={{ width: '100%' }} />
          <Select aria-label={t('Role preset', '角色模板')} value={role} options={Object.entries(roleLabels).map(([value, names]) => ({ value, label: label(names) }))} onChange={v => { setRole(v); if (v !== 'custom') setActions(resourceRoles[v] || []) }} style={{ width: '100%' }} />
          <Checkbox.Group value={role === 'custom' ? actions : resourceRoles[role] || []} disabled={role !== 'custom'} onChange={setActions} options={resourceActions.map(value => ({ value, label: label(labels[value]) }))} />
          {!validActions && <Alert type='warning' message={t('View, connect and SFTP list are prerequisites for dependent permissions.', '相关操作需要先授权查看、连接及 SFTP 浏览。')} />}
          <Alert type='info' message={t('Terminal access is governed by the remote OS account. SFTP permissions do not restrict shell commands.', '终端权限仍受远端系统账户控制，SFTP 权限不能限制 SSH Shell 中的命令。')} />
        </Space>
      </Modal>
    </div>
  )
}
