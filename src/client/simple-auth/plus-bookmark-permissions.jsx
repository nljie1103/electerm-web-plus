import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input, Select, Space, Table, Tag } from 'antd'
import { bookmarkActions as resourceActions, bookmarkRoles as resourceRoles, validateBookmarkActions as validateResourceActions } from '../../../plus/auth/bookmark-roles.js'

const roleLabels = {
  none: ['No access', '无权限'],
  viewer: ['Viewer', '仅查看'],
  connect: ['Connect only', '仅连接'],
  operator: ['Operator', '终端及 SFTP 操作'],
  editor: ['Bookmark editor', '书签管理者'],
  custom: ['Custom', '自定义']
}
const actionLabels = {
  'resource:view': ['View', '查看书签'],
  'resource:connect': ['Connect', '建立连接'],
  'terminal:input': ['Terminal input', '终端输入'],
  'sftp:list': ['Browse SFTP', 'SFTP 浏览'],
  'sftp:download': ['Download', 'SFTP 下载'],
  'sftp:upload': ['Upload', 'SFTP 上传'],
  'sftp:delete': ['Delete files', 'SFTP 删除'],
  'resource:update': ['Edit bookmark', '修改书签'],
  'resource:delete': ['Delete bookmark', '删除书签']
}

function groupResources (groups, id) {
  const map = new Map(groups.map(group => [group.id, group]))
  const visited = new Set()
  const found = new Set()
  const queue = [id]
  while (queue.length) {
    const next = queue.pop()
    if (visited.has(next)) continue
    visited.add(next)
    const group = map.get(next)
    if (!group) continue
    for (const resource of group.resourceIds) found.add(resource)
    for (const child of group.childIds) queue.push(child)
  }
  return found
}
function groupOptions (groups) {
  const map = new Map(groups.map(group => [group.id, group]))
  const children = new Set(groups.flatMap(group => group.childIds))
  const visited = new Set()
  const result = []
  function walk (root) {
    const queue = [{ id: root, label: '' }]
    while (queue.length) {
      const { id, label } = queue.pop()
      if (visited.has(id) || !map.has(id)) continue
      visited.add(id)
      const group = map.get(id)
      const name = label ? label + ' / ' + group.title : group.title
      result.push({ value: id, label: name })
      for (const child of [...group.childIds].reverse()) queue.push({ id: child, label: name.slice(0, 300) })
    }
  }
  for (const group of groups) if (!children.has(group.id)) walk(group.id)
  for (const group of groups) walk(group.id)
  return result
}

export default function BookmarkPermissions ({ zh, accounts, loginEnabled = false }) {
  const t = (en, cn) => zh ? cn : en
  const tr = values => values[zh ? 1 : 0]
  const [userId, setUserId] = useState('')
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [group, setGroup] = useState(undefined)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState([])
  const [role, setRole] = useState('connect')
  const [actions, setActions] = useState([...resourceRoles.connect])
  const pending = useRef(false)
  const url = window.et.url('/api/plus/bookmarks')
  async function request (suffix, method = 'GET', body) {
    const response = await fetch(url + suffix, { method, credentials: 'same-origin', cache: 'no-store', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}))
      throw new Error(detail.error === 'bookmark-changed'
        ? t('The bookmark changed. Reload before assigning access.', '书签已修改，请刷新后重新授权。')
        : detail.error === 'inherited-grants'
          ? t('Host-managed inherited grants cannot be overwritten.', '存在主机配置的继承权限，不可覆盖。')
          : response.status === 409
            ? t('Revision conflict or inactive user. Reload and retry.', '版本冲突或账户已停用，请刷新后重试。')
            : t('Request failed. Check the session and server.', '请求失败，请检查登录状态及服务。'))
    }
    return response.json()
  }
  const run = async fn => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(err.message) } finally { pending.current = false; setBusy(false) }
  }
  const load = async (id = userId) => {
    const next = await request('?userId=' + encodeURIComponent(id))
    setData(next)
    setSelected([])
    setGroup(previous => next.groups.some(item => item.id === previous) ? previous : undefined)
  }
  const choose = id => run(async () => {
    setData(null)
    setSelected([])
    setUserId(id)
    setGroup(undefined)
    await load(id)
  })
  useEffect(() => {
    if (!userId && accounts.length && !pending.current) choose(accounts[0].id)
  }, [accounts, userId])
  const clearObsolete = () => run(async () => {
    await request('/stale-access', 'PUT', { revision: data.revision, userId })
    await load()
  })
  const groupSet = group ? groupResources(data?.groups || [], group) : null
  const term = search.trim().toLowerCase()
  const rows = (data?.bookmarks || []).filter(row => (!groupSet || groupSet.has(row.resourceId)) && (!term || [row.title, row.host, row.username].some(value => value.toLowerCase().includes(term))))
  const groups = groupOptions(data?.groups || [])
  const accountOptions = new Map(accounts.map(row => [row.id, { value: row.id, label: row.name + (row.active ? '' : t(' (disabled)', '（停用）')) }]))
  if (data?.user && !accountOptions.has(data.user.id)) accountOptions.set(data.user.id, { value: data.user.id, label: data.user.name })
  let valid = true
  try { if (role === 'custom') validateResourceActions(actions) } catch { valid = false }
  const columns = [
    { title: t('Bookmark', 'SSH 书签'), key: 'bookmark', render: (_, row) => <><strong>{row.title}</strong><div className='plus-security-muted'>{row.username ? row.username + '@' : ''}{row.host}:{row.port}</div></> },
    { title: t('Current permission', '当前权限'), key: 'permission', render: (_, row) => <Tag color={row.role === 'none' ? 'default' : 'blue'}>{row.inherited ? t('Inherited', '继承权限') : tr(roleLabels[row.role])}</Tag> }
  ]
  return (
    <section className='plus-security-subsection'>
      <h4>{t('Existing bookmark permissions', '原有书签权限分配')}</h4>
      <p className='plus-security-muted'>{t('Select existing SSH bookmarks or groups. No need to re-enter connection credentials. Groups select current bookmarks, not future additions.', '直接选取原版 SSH 书签或分组，无需重新输入连接凭据。按分组授权仅包含当前书签，不自动授权以后新增的书签。')}</p>
      <Space wrap>
        <Select aria-label={t('Account', '授权账户')} placeholder={t('Select account', '选择授权账户')} options={[...accountOptions.values()]} value={userId || undefined} disabled={busy} onChange={choose} style={{ minWidth: 180 }} />
        <Button disabled={busy || !userId} onClick={() => run(() => load())}>{t('Refresh bookmarks', '刷新书签')}</Button>
      </Space>
      {error && <Alert type='error' showIcon message={error} />}
      {!accounts.length && !userId && <Alert type='info' message={t('Create an account first.', '请先创建一个用户。')} />}
      {data && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {data.staleGrantCount > 0 && <Alert type='warning' showIcon message={t('Some previous grants refer to changed or deleted bookmarks.', '部分旧授权对应的书签已修改或删除，请重新授权或清理。')} action={<Button size='small' disabled={busy} onClick={clearObsolete}>{t('Clear obsolete grants', '清理旧授权')}</Button>} />}
          <Checkbox
            checked={data.canCreate === true} disabled={busy || !data.user.active} onChange={event => run(async () => {
              await request('/create-access', 'PUT', { revision: data.revision, userId, allowed: event.target.checked })
              await load()
            })}
          >{t('Allow this account to create its own original SSH bookmarks', '允许此用户新增原版 SSH 书签')}
          </Checkbox>
          <Space wrap>
            <Select aria-label={t('Bookmark group', '书签分组')} allowClear value={group} placeholder={t('All groups', '全部分组')} options={groups} disabled={busy} onChange={value => { setGroup(value); setSelected([]) }} showSearch optionFilterProp='label' style={{ minWidth: 180 }} />
            <Input.Search aria-label={t('Search bookmarks', '搜索书签')} placeholder={t('Search bookmarks', '搜索书签')} value={search} disabled={busy} onChange={e => { setSearch(e.target.value); setSelected([]) }} />
            <Button disabled={busy || !rows.length || rows.filter(row => !row.inherited).length > 256} onClick={() => setSelected(rows.filter(row => !row.inherited).map(row => row.resourceId))}>{t('Select filtered bookmarks', '全选当前书签')}</Button>
          </Space>
          <Table rowKey='resourceId' size='small' columns={columns} dataSource={rows} loading={busy} pagination={{ pageSize: 10 }} locale={{ emptyText: t('No SSH bookmarks in this selection. Add them from the original Bookmarks page.', '当前没有 SSH 书签，请在原版书签页面添加。') }} rowSelection={{ selectedRowKeys: selected, preserveSelectedRowKeys: true, onChange: keys => setSelected(keys.slice(0, 256)), getCheckboxProps: row => ({ disabled: busy || row.inherited }) }} scroll={{ x: 380 }} />
          <Space wrap>
            <span>{t('Selected', '已选择')} {selected.length} / 256</span>
            <Select aria-label={t('Role preset', '角色模板')} value={role} disabled={busy} options={Object.entries(roleLabels).map(([value, names]) => ({ value, label: tr(names) }))} onChange={value => { setRole(value); if (value !== 'custom') setActions(resourceRoles[value] || []) }} style={{ minWidth: 160 }} />
            <Button
              type='primary' disabled={busy || !selected.length || !valid || (!data.user.active && role !== 'none' && (role !== 'custom' || actions.length > 0))} onClick={() => run(async () => {
                await request('/access', 'PUT', { revision: data.revision, userId, resources: selected, role, actions: role === 'custom' ? actions : [] })
                await load()
              })}
            >{t('Apply permissions', '保存所选授权')}
            </Button>
          </Space>
          <Checkbox.Group value={role === 'custom' ? actions : resourceRoles[role] || []} disabled={busy || role !== 'custom'} onChange={setActions} options={resourceActions.map(value => ({ value, label: tr(actionLabels[value]) }))} />
          {!valid && <Alert type='warning' message={t('View, connect and SFTP list are prerequisites for dependent permissions.', '相关操作需要先授权查看、连接及 SFTP 浏览。')} />}
          <p className='plus-security-muted'>{!loginEnabled && <Tag>{t('Member login disabled', '多用户登录未开启')}</Tag>}{t('SSH shell commands are governed by the remote OS. Bookmark changes may require new authorization.', 'SSH 终端仍受远端系统账户权限控制。新增书签归该用户管理；编辑现有书签会撤销其他账户的旧版本授权。')}</p>
        </div>
      )}
    </section>
  )
}
