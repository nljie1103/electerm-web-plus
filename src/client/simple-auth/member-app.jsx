import { inputChunk, inputBytes } from '../common/member-input.js'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, ConfigProvider, Input, InputNumber, Modal, Select, Space, Spin, Table, Tag, theme } from 'antd'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { ArrowRightOutlined } from '@ant-design/icons'
import CaptchaGroup from './captcha-group.jsx'
import useCaptchaVerification from './use-captcha-verification.js'
import { canRefreshVerification, mfaExpiresAt } from './login-state.js'
import { loginLang, loginText } from './login-i18n.js'

const lang = loginLang()
const zh = lang === 'zh'
const t = (en, cn) => zh ? cn : en
const endpoint = '/api/plus/member'
async function request (path, body = {}) {
  const response = await fetch(window.et.url(endpoint + path), {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    const loginErrors = {
      'bookmark-storage-failure': t('Bookmark storage failed. No changes were committed.', '书签保存失败，未提交修改。'),
      'bookmark-changed': t('Bookmark or permissions changed. Refresh and try again.', '书签或权限已更新，请刷新后重试。'),
      'member-credentials-invalid': t('Incorrect username or password, or account disabled.', '用户名或密码错误，或账户已停用。'),
      'member-captcha-invalid': t('CAPTCHA receipt expired or invalid. Complete verification again.', '人机验证凭证已过期或无效，请重新完成验证。'),
      'member-totp-invalid': t('Incorrect or already used authenticator code. Try the next code.', '身份验证器验证码错误或已使用，请使用下一组验证码。'),
      'member-challenge-expired': t('Second-factor session expired. Return to password sign-in.', '二次验证会话已过期，请返回密码登录。')
    }
    const error = new Error(loginErrors[detail.error] || (detail.error === 'admin-session-active'
      ? t('Sign out of the administrator account or use a private browser window.', '请先退出管理员账户，或使用无痕窗口。')
      : detail.error === 'totp-enrollment-required'
        ? t('Ask your administrator to enroll your personal authenticator.', '请联系管理员为此账户绑定独立身份验证器。')
        : detail.error === 'ssh-denied-or-host-untrusted'
          ? t('SSH connection failed or denied. The administrator must first trust the host key and save supported credentials.', 'SSH 连接失败或未授权。请管理员先确认主机密钥，并保存受支持的连接凭据。')
          : detail.error === 'sftp-denied-or-failed'
            ? t('File operation failed or is not permitted.', '文件操作失败或没有权限。')
            : response.status === 429
              ? t('Too many requests. Try again later.', '请求过于频繁，请稍后重试。')
              : response.status === 401
                ? t('Invalid credentials, verification or expired session.', '账户、验证码错误或会话已过期。')
                : t('Request failed. Refresh or contact the administrator.', '请求失败，请刷新或联系管理员。')))
    error.retryAfter = response.status === 429 ? Math.max(1, Math.min(86400, Number(response.headers.get('Retry-After')) || 1)) : 0
    error.status = response.status
    error.code = detail.error
    error.captchaConsumed = detail.captchaConsumed === true
    throw error
  }
  return response.status === 204 ? null : response.json()
}
function fromBase64 (value) {
  const raw = atob(value)
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}
function toBase64 (bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

function MemberLogin () {
  const [captcha, setCaptcha] = useState(null)
  const [answers, setAnswers] = useState({})
  const [pending, setPending] = useState(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [captchaLoadFailed, setCaptchaLoadFailed] = useState(false)
  const mfaDeadline = useRef(0)
  const refreshAfterCooldown = useRef(false)
  const [busy, setBusy] = useState(false)
  const [retryAt, setRetryAt] = useState(0)
  const [retrySeconds, setRetrySeconds] = useState(0)
  useEffect(() => {
    const tick = () => setRetrySeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)))
    tick()
    if (!retryAt) return
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [retryAt])
  const refreshing = useRef(false)
  const submitting = useRef(false)
  const labels = loginText(lang)
  const refresh = async () => {
    if (refreshing.current || Date.now() < retryAt) return
    refreshing.current = true
    setLoading(true)
    setCaptchaLoadFailed(false)
    setCaptcha(null)
    setAnswers({})
    try { setCaptcha(await request('/captcha')) } catch (err) { setCaptchaLoadFailed(true); setError(err.message); if (err.retryAfter) setRetryAt(Date.now() + err.retryAfter * 1000) } finally { refreshing.current = false; setLoading(false) }
  }
  const progress = useCaptchaVerification(captcha, answers, setAnswers, () => {}, refresh, endpoint + '/captcha')
  useEffect(() => { refresh() }, [])
  const canRefresh = canRefreshVerification({ loading, busy, retryAt, retrySeconds, loadFailed: captchaLoadFailed, failed: progress.failed, challenge: captcha })
  const restart = expired => {
    mfaDeadline.current = 0
    setPending(null); setCode(''); setError(expired === true ? labels.mfaExpired : '')
    if (Date.now() < retryAt) refreshAfterCooldown.current = true
    else refresh()
  }
  useEffect(() => {
    if (!pending || busy) return
    const timer = setTimeout(() => restart(true), Math.max(0, mfaDeadline.current - Date.now()))
    return () => clearTimeout(timer)
  }, [pending, busy, retryAt])
  useEffect(() => {
    if (refreshAfterCooldown.current && !pending && !busy && !loading && retrySeconds === 0 && Date.now() >= retryAt) { refreshAfterCooldown.current = false; refresh() }
  }, [retrySeconds, retryAt, pending, busy, loading])
  const ready = captcha && (captcha.type === 'none' || (progress.receipt && progress.expires > Date.now()))
  const submit = async event => {
    event.preventDefault()
    if (submitting.current || Date.now() < retryAt || (pending ? !/^\d{6}$/.test(code) : !ready)) return
    // Read actual DOM values, including browser/password-manager autofill.
    const fields = new FormData(event.currentTarget)
    const username = String(fields.get('username') || '').trim()
    const password = String(fields.get('password') || '')
    if (!pending && (!username || !password)) {
      setError(t('Enter your username and password.', '请输入用户名和密码。'))
      return
    }
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const result = await request('/login', pending ? { challengeId: pending, code } : { username, password, captchaId: captcha?.id, captchaReceipt: progress.receipt })
      setCode('')
      if (result.totp) {
        mfaDeadline.current = mfaExpiresAt(result.expiresInMs)
        setPending(result.challengeId)
        setCaptcha(null)
        setAnswers({})
      } else if (result.ok) window.location.reload()
    } catch (err) {
      setError(err.message)
      setCode('')
      if (err.retryAfter) setRetryAt(Date.now() + err.retryAfter * 1000)
      if (pending && err.code === 'member-challenge-expired') restart(true)
      if (!pending && err.captchaConsumed) { setCaptcha(null); setAnswers({}); refreshAfterCooldown.current = true }
      else if (!pending && !err.retryAfter) await refresh()
    } finally { submitting.current = false; setBusy(false) }
  }
  return (
    <main className='member-login'>
      <form className='member-login-panel' onSubmit={submit}>
        <div className='member-brand'>electerm<span>web</span></div>
        <h2>{t('User sign-in', '普通用户登录')}</h2>
        <p className='member-muted'>{t('Use your account to access assigned SSH bookmarks.', '使用管理员创建的账户访问已授权 SSH 书签。')}</p>
        {pending
          ? <Input aria-label={t('Authenticator code', '身份验证器验证码')} placeholder={t('Six-digit authenticator code', '六位身份验证器验证码')} value={code} inputMode='numeric' autoComplete='one-time-code' maxLength={6} onChange={e => setCode(e.target.value)} />
          : (
            <>
              <Input aria-label={t('Username', '用户名')} placeholder={t('Username', '用户名')} name='username' autoComplete='username' maxLength={64} />
              <Space.Compact block><Input.Password aria-label={t('Password', '密码')} placeholder={t('Password', '密码')} name='password' autoComplete='current-password' maxLength={1024} /><Button type='primary' htmlType='submit' icon={<ArrowRightOutlined />} aria-label={labels.signIn} loading={busy} disabled={retrySeconds > 0 || !ready} /></Space.Compact>
              {loading && <Spin size='small' />}
              {captcha && captcha.type !== 'none' && <CaptchaGroup key={captcha.id} challenge={captcha} answers={answers} setAnswers={setAnswers} lang={lang} mode='dark' labels={labels} progress={progress} onError={() => { setCaptchaLoadFailed(true); setError(t('CAPTCHA failed. Retry.', '验证码加载失败，请重试。')) }} onRefresh={refresh} allowRefresh={canRefresh} disabled={loading || busy} />}
              {captcha?.ipWhitelisted === true && <p className='member-muted'>{t('Trusted IP matched. Only your username and password are required.', '当前 IP 已命中白名单，仅需用户名和密码。')}</p>}
              {!captcha && canRefresh && <Button onClick={refresh}>{t('Reload verification', '刷新验证')}</Button>}
            </>
            )}
        {retrySeconds > 0 && <p role='status'>{t('Retry in ', '请等待 ') + retrySeconds + t(' seconds', ' 秒再试')}</p>}
        {error && <Alert type='error' showIcon message={error} />}
        {pending && <Button type='primary' htmlType='submit' block loading={busy} disabled={retrySeconds > 0 || !/^\d{6}$/.test(code)}>{t('Sign in', '登录')}</Button>}
        {pending && <Button type='link' disabled={busy} onClick={restart}>{t('Back to password', '返回密码登录')}</Button>}
        <a className='member-muted' href={window.et.url('/')}>{t('Administrator sign-in', '管理员登录')}</a>
      </form>
    </main>
  )
}

function MemberFiles ({ id, permissions }) {
  const [path, setPath] = useState('.')
  const [current, setCurrent] = useState('.')
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const uploadInput = useRef(null)
  const has = action => permissions.includes('sftp:' + action)
  const join = name => (current === '/' ? '/' : current.replace(/\/$/, '') + '/') + name
  const run = async fn => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(err.message) } finally { setBusy(false); pending.current = false }
  }
  const list = async value => {
    const result = await request('/sftp/list', { id, path: value })
    setItems(result)
    setCurrent(value)
    setPath(value)
  }
  useEffect(() => { run(() => list('.')) }, [id])
  const cols = [
    { title: t('Name', '名称'), dataIndex: 'name', render: (value, row) => row.directory ? <Button type='link' size='small' disabled={busy} onClick={() => run(() => list(join(value)))}>📁 {value}</Button> : value },
    { title: t('Bytes', '字节数'), dataIndex: 'size' },
    {
      title: t('Actions', '操作'),
      render: (_, row) => !row.directory && (
        <Space wrap>
          {has('download') && (
            <Button
              size='small' disabled={busy} onClick={() => run(async () => {
                const result = await request('/sftp/download', { id, path: join(row.name) })
                const url = URL.createObjectURL(new Blob([fromBase64(result.data)]))
                const a = document.createElement('a')
                a.href = url
                a.download = row.name
                a.click()
                setTimeout(() => URL.revokeObjectURL(url), 1000)
              })}
            >{t('Download', '下载')}
            </Button>
          )}
          {has('delete') && (
            <Button
              size='small' danger disabled={busy} onClick={() => run(async () => {
                if (!window.confirm(t('Delete this remote file?', '确认删除此远程文件？'))) return
                await request('/sftp/delete', { id, path: join(row.name) })
                await list(current)
              })}
            >{t('Delete', '删除')}
            </Button>
          )}
        </Space>
      )
    }
  ]
  return (
    <section className='member-files'>
      <h3>SFTP</h3>
      <Space.Compact style={{ width: '100%' }}><Input value={path} onChange={e => setPath(e.target.value)} onPressEnter={() => run(() => list(path))} /><Button disabled={busy} onClick={() => run(() => list(path))}>{t('Open', '打开')}</Button></Space.Compact>
      <Space wrap>
        <Button size='small' disabled={busy} onClick={() => run(() => list(join('..')))}>{t('Parent', '上一级')}</Button>
        <Button size='small' disabled={busy} onClick={() => run(() => list(current))}>{t('Refresh', '刷新')}</Button>
        {has('upload') && <Button size='small' disabled={busy} onClick={() => uploadInput.current?.click()}>{t('Upload file', '上传文件')}</Button>}
      </Space>
      <input
        hidden ref={uploadInput} type='file' onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          run(async () => {
            if (file.size > 1024 * 1024) throw new Error(t('Files up to 1 MiB are supported.', '当前支持最大 1 MiB 的文件。'))
            await request('/sftp/upload', { id, path: join(file.name), data: toBase64(new Uint8Array(await file.arrayBuffer())) })
            await list(current)
          })
        }}
      />
      {error && <Alert type='error' message={error} />}
      <Table rowKey='name' size='small' columns={cols} dataSource={items.filter(row => !['.', '..'].includes(row.name))} pagination={{ pageSize: 10 }} loading={busy} />
      <p className='member-muted'>{t('Transfers up to 1 MiB. Upload never overwrites existing files.', '单文件传输上限 1 MiB，上传不会覆盖现有文件。')}</p>
    </section>
  )
}

function MemberTerminal ({ bookmark, onEnd, mode }) {
  const target = useRef(null)
  const [id, setId] = useState(null)
  const [error, setError] = useState('')
  const [files, setFiles] = useState(!bookmark.terminal)
  const [ended, setEnded] = useState(false)
  useEffect(() => {
    const term = bookmark.terminal ? new Terminal({ cursorBlink: true, fontSize: 14, scrollback: 3000, theme: { background: '#101218', foreground: '#e4e7ed' }, disableStdin: true }) : null
    const fit = new FitAddon()
    if (term) { term.loadAddon(fit); term.open(target.current); fit.fit() }
    let disposed = false
    let handle = null
    let polling
    let resizeTimer
    let sending = false
    let queue = ''
    const stop = err => {
      if (disposed) return
      clearTimeout(polling)
      clearTimeout(resizeTimer)
      if (term) term.options.disableStdin = true
      setEnded(true)
      setError(err?.message || t('Connection closed.', '连接已关闭。'))
      setId(null)
      if (handle) request('/terminal/close', { id: handle }).catch(() => {})
      handle = null
    }
    const poll = async () => {
      if (disposed || !handle) return
      try {
        const result = await request('/terminal/poll', { id: handle })
        if (disposed || !handle) return
        if (result.output) term?.write(fromBase64(result.output))
        if (result.closed) { stop(); return }
        polling = setTimeout(poll, 180)
      } catch (err) { stop(err) }
    }
    const send = async () => {
      if (sending || !handle || disposed) return
      sending = true
      try {
        while (queue) {
          if (!handle || disposed) break
          const data = inputChunk(queue, 4000)
          queue = queue.slice(data.length)
          await request('/terminal/input', { id: handle, data })
        }
      } catch (err) { stop(err) } finally { sending = false }
    }
    const input = term?.onData(data => {
      if (!handle || disposed) return
      if (inputBytes(queue) + inputBytes(data) > 65536) return stop(new Error(t('Input buffer limit exceeded.', '输入缓冲区超限。')))
      queue += data
      send()
    })
    const observer = new ResizeObserver(() => {
      if (disposed) return
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        if (disposed) return
        fit.fit()
        if (handle) request('/terminal/resize', { id: handle, cols: Math.min(500, Math.max(1, (term?.cols || 80))), rows: Math.min(300, Math.max(1, (term?.rows || 24))) }).catch(stop)
      }, 120)
    })
    if (target.current) observer.observe(target.current)
    request('/terminal/open', { bookmarkId: bookmark.id, resourceId: bookmark.resourceId, cols: Math.min(500, Math.max(1, (term?.cols || 80))), rows: Math.min(300, Math.max(1, (term?.rows || 24))), mode }).then(result => {
      if (disposed) { request('/terminal/close', { id: result.id }).catch(() => {}); return }
      handle = result.id
      setId(handle)
      if (term) { term.options.disableStdin = false; term.focus() }
      poll()
    }, stop)
    return () => {
      disposed = true
      clearTimeout(polling)
      clearTimeout(resizeTimer)
      observer.disconnect()
      input?.dispose()
      if (handle) request('/terminal/close', { id: handle }).catch(() => {})
      term?.dispose()
    }
  }, [bookmark.resourceId])
  return (
    <section className='member-terminal'>
      <div className='member-toolbar'>
        <strong>{bookmark.title}</strong>
        <Space wrap>
          {!id && !ended && <Spin size='small' />}
          {id && bookmark.terminal && bookmark.sftp?.includes('sftp:list') && <Button onClick={() => setFiles(value => !value)} size='small'>SFTP</Button>}
          <Button size='small' onClick={onEnd}>{bookmark.terminal ? t('Close terminal', '关闭终端') : t('Close SFTP', '关闭 SFTP')}</Button>
        </Space>
      </div>
      {error && <Alert type='error' showIcon message={error} />}
      {bookmark.terminal && <div className='member-terminal-pane' ref={target} />}
      {files && id && <MemberFiles id={id} permissions={bookmark.sftp} />}
    </section>
  )
}

const emptyBookmark = () => ({ title: '', host: '', port: 22, username: '', authType: 'password', password: '', privateKey: '', passphrase: '' })
function MemberBookmarkEditor ({ target, close, refresh }) {
  const [value, setValue] = useState(() => target === 'create' ? emptyBookmark() : { ...emptyBookmark(), title: target.title, host: target.host, port: target.port, username: target.username, authType: target.authType || 'password' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const update = (key, item) => setValue(old => ({ ...old, [key]: item }))
  const create = target === 'create'
  const save = async () => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const body = { connection: value, ...(create ? {} : { bookmarkId: target.id, resourceId: target.resourceId }) }
      const result = await request('/bookmarks/' + (create ? 'create' : 'update'), body)
      if (result.needsReauthorization) window.alert(t('Saved. Other affected users or your account may need administrator reauthorization.', '已保存。受影响的其他用户或当前账户需要管理员重新授权。') + ' (' + (result.otherGrantsRevoked || 0) + ')')
      close()
      await refresh()
    } catch (err) { setError(err.message) } finally { setBusy(false); submitting.current = false }
  }
  return (
    <Modal open title={create ? t('New SSH bookmark', '新增 SSH 书签') : t('Edit SSH bookmark', '编辑 SSH 书签')} onCancel={close} onOk={save} confirmLoading={busy} okButtonProps={{ disabled: !value.title.trim() || !value.host || !value.username || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535 || (create && !value[value.authType]) }}>
      <Space orientation='vertical' style={{ width: '100%' }}>
        {error && <Alert type='error' message={error} />}
        {!create && <Alert type='warning' message={t('Stored credentials are never shown. Keep the endpoint and authentication method unchanged to preserve them. Other users must be reauthorized after changes.', '不会显示已保存凭据。连接地址、端口、用户名及认证方式不变时可以保留原凭据；修改后其他用户需要重新授权。')} />}
        <Input aria-label={t('Title', '书签名称')} placeholder={t('Title', '书签名称')} value={value.title} maxLength={200} onChange={e => update('title', e.target.value)} />
        <Input aria-label={t('Host', '主机地址')} placeholder={t('Host', '主机地址')} value={value.host} maxLength={253} onChange={e => update('host', e.target.value)} />
        <InputNumber aria-label={t('Port', '端口')} min={1} max={65535} value={value.port} style={{ width: '100%' }} onChange={v => update('port', v)} />
        <Input aria-label={t('SSH username', 'SSH 用户名')} placeholder={t('SSH username', 'SSH 用户名')} value={value.username} onChange={e => update('username', e.target.value)} />
        <Select aria-label={t('Authentication', '认证方式')} value={value.authType} options={[{ value: 'password', label: t('Password', '密码') }, { value: 'privateKey', label: t('Private key', '私钥') }]} style={{ width: '100%' }} onChange={authType => setValue(old => ({ ...old, authType, password: '', privateKey: '', passphrase: '' }))} />
        {value.authType === 'password'
          ? <Input.Password aria-label={t('SSH password', 'SSH 密码')} placeholder={t('SSH password', 'SSH 密码')} autoComplete='new-password' value={value.password} onChange={e => update('password', e.target.value)} />
          : (
            <>
              <Input.TextArea aria-label={t('Private key', '私钥')} placeholder={t('Private key', '私钥')} rows={4} value={value.privateKey} onChange={e => update('privateKey', e.target.value)} />
              <Input.Password aria-label={t('Passphrase', '私钥口令')} placeholder={t('Passphrase', '私钥口令')} autoComplete='new-password' value={value.passphrase} onChange={e => update('passphrase', e.target.value)} />
            </>
            )}
      </Space>
    </Modal>
  )
}
function Workspace ({ data, refresh, logout }) {
  const [active, setActive] = useState(null)
  const [connectionMode, setConnectionMode] = useState('ssh')
  const [editor, setEditor] = useState(null)
  const [editError, setEditError] = useState('')
  const [group, setGroup] = useState(undefined)
  const [search, setSearch] = useState('')
  const selected = data.bookmarks.find(row => row.resourceId === active && row.connect)
  const seen = new Set()
  const visible = new Set()
  const map = new Map(data.groups.map(row => [row.id, row]))
  const queue = group ? [group] : []
  while (queue.length) {
    const id = queue.pop()
    if (seen.has(id)) continue
    seen.add(id)
    const row = map.get(id)
    if (!row) continue
    row.resourceIds.forEach(value => visible.add(value))
    queue.push(...row.childIds)
  }
  const rows = data.bookmarks.filter(row => (!group || visible.has(row.resourceId)) && (row.title + ' ' + row.host).toLowerCase().includes(search.toLowerCase()))
  return (
    <main className='member-workspace'>
      <header className='member-topbar'>
        <div className='member-brand'>electerm<span>web</span></div>
        <Space wrap><Tag>{data.username}</Tag><Button href={window.et.url('/member/native')}>{t('Native Electerm preview', '原版工作台预览')}</Button><Button onClick={async () => { if (!window.confirm(t('Reset your native preferences?', '重置你自己的原版界面设置？'))) return; try { await request('/native/rpc', { func: 'resetUserConfig', args: [] }); window.alert(t('Preferences reset.', '设置已重置。')) } catch (err) { window.alert(err.message) } }}>{t('Reset preferences', '重置原版设置')}</Button><Button onClick={refresh}>{t('Refresh', '刷新')}</Button><Button onClick={logout}>{t('Sign out', '退出登录')}</Button></Space>
      </header>
      <div className='member-main'>
        <aside className='member-sidebar'>
          <h3>{t('Authorized bookmarks', '已授权书签')}</h3>
          {data.canCreate && <Button type='primary' onClick={() => setEditor('create')}>{t('New SSH bookmark', '新增 SSH 书签')}</Button>}
          {editError && <Alert type='error' message={editError} />}
          <Select allowClear placeholder={t('All groups', '全部分组')} value={group} onChange={setGroup} options={data.groups.map(row => ({ value: row.id, label: row.title }))} style={{ width: '100%' }} />
          <Input.Search placeholder={t('Search bookmarks', '搜索书签')} value={search} onChange={e => setSearch(e.target.value)} />
          {rows.length
            ? rows.map(row => (
              <div key={row.resourceId} className='member-bookmark-wrap'>
                <button type='button' className={'member-bookmark' + (active === row.resourceId ? ' active' : '')} disabled={!row.connect} onClick={() => { setConnectionMode(row.terminal ? 'ssh' : 'sftp'); setActive(row.resourceId) }}>
                  <strong>{row.title}</strong>
                  <small>{row.username ? row.username + '@' : ''}{row.host}:{row.port}</small>
                  <Tag>{row.connect ? (row.terminal ? 'SSH' : 'SFTP') : t('View only', '仅查看')}</Tag>
                </button>
                {row.sftp.includes('sftp:list') && <Button size='small' onClick={() => { setConnectionMode('sftp'); setActive(row.resourceId) }}>SFTP</Button>}
                {(row.canEdit || row.canDelete) && (
                  <Space wrap>
                    {row.canEdit && <Button size='small' onClick={() => setEditor(row)}>{t('Edit', '编辑')}</Button>}
                    {row.canDelete && (
                      <Button
                        size='small' danger onClick={async () => {
                          if (!window.confirm(t('Delete this original shared bookmark for everyone?', '确认删除所有用户共享的原版书签？'))) return
                          setEditError('')
                          try { const result = await request('/bookmarks/delete', { bookmarkId: row.id, resourceId: row.resourceId }); if (result.otherGrantsRevoked) window.alert(t('Other affected accounts: ', '受影响的其他账户数：') + result.otherGrantsRevoked); await refresh() } catch (err) { setEditError(err.message) }
                        }}
                      >{t('Delete', '删除')}
                      </Button>
                    )}
                  </Space>
                )}
              </div>
            ))
            : <p className='member-muted'>{t('No assigned bookmarks.', '暂无授权书签。')}</p>}
        </aside>
        {selected ? <MemberTerminal key={selected.resourceId + ':' + connectionMode} mode={connectionMode === 'sftp' ? 'sftp' : 'auto'} bookmark={connectionMode === 'sftp' ? { ...selected, terminal: false } : selected} onEnd={() => setActive(null)} /> : <div className='member-empty'>{t('Select an authorized SSH bookmark to connect.', '选择已授权的 SSH 书签开始连接。')}</div>}
      </div>
      {editor && (editor === 'create' ? data.canCreate : data.bookmarks.some(row => row.resourceId === editor.resourceId && row.canEdit)) && <MemberBookmarkEditor key={editor === 'create' ? 'create' : editor.resourceId} target={editor} close={() => setEditor(null)} refresh={refresh} />}
    </main>
  )
}

export default function MemberApp () {
  const [data, setData] = useState(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState('')
  const refresh = async () => {
    try { setData(await request('/status')); setError('') } catch (err) {
      if ([401, 404].includes(err.status)) setData(null)
      else setError(err.message)
    } finally { setChecking(false) }
  }
  useEffect(() => { refresh() }, [])
  useEffect(() => {
    if (!data) return
    const timer = setInterval(refresh, 15000)
    return () => clearInterval(timer)
  }, [!!data])
  return (
    <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: { borderRadius: 4, colorPrimary: '#168cc4', colorBgBase: '#141519' } }}>
      {error && <Alert type='warning' message={error} />}
      {checking
        ? <main className='member-login'><Spin /></main>
        : data
          ? <Workspace
              data={data} refresh={refresh} logout={async () => {
                try { await request('/logout'); setData(null); setError('') } catch (err) { setError(err.message) }
              }}
            />
          : <MemberLogin />}
    </ConfigProvider>
  )
}
