import { inputChunk, inputBytes } from '../common/member-input.js'
// Native renderer compatibility transport, backed only by member endpoints.
// The administrator WebSocket and dispatcher are never used by this bridge.
const root = '/api/plus/member'
export async function memberRequest (path, body = {}) {
  const response = await fetch(window.et.url(root + path), { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) {
    if (response.status === 401 || response.status === 404 || response.status === 409) {
      if (path === '/native/config' || response.status === 401) window.location.replace(window.et.url('/member'))
    }
    throw new Error('Member operation denied or unavailable (' + response.status + ')')
  }
  return response.status === 204 ? null : response.json()
}
export function installMemberNativeBridge () {
  const handles = new Map()
  // Do not load an administrator's saved tab snapshots or other local
  // renderer state in a member page. Persistent settings use the server DB.
  const memory = new Map()
  const storage = {
    get length () { return memory.size },
    getItem: key => memory.get(String(key)) ?? null,
    setItem: (key, value) => { memory.set(String(key), String(value)) },
    removeItem: key => { memory.delete(String(key)) },
    clear: () => memory.clear(),
    key: index => [...memory.keys()][index] ?? null
  }
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  async function rpc (message) {
    switch (message.action) {
      case 'runSync': return (await memberRequest('/native/rpc', { func: message.func, args: message.args || [] })).data
      case 'create-terminal': {
        const body = message.body || {}
        // Resolve through the server-owned projection, never renderer host or credentials.
        const status = await memberRequest('/status')
        const row = status.bookmarks.find(item => item.id === body.srcId && item.terminal)
        if (!row || typeof body.tabId !== 'string') throw new Error('Select an authorized SSH bookmark')
        if (handles.has(body.tabId)) {
          await memberRequest('/terminal/close', { id: handles.get(body.tabId) }).catch(() => {})
          handles.delete(body.tabId)
        }
        const result = await memberRequest('/terminal/open', { bookmarkId: row.id, resourceId: row.resourceId, cols: body.cols, rows: body.rows })
        handles.set(body.tabId, result.id)
        return { pid: body.tabId, attachToken: result.id, supportsLocalCwd: false }
      }
      case 'resize-terminal': {
        const id = handles.get(message.pid)
        if (!id) throw new Error('Terminal unavailable')
        return memberRequest('/terminal/resize', { id, cols: message.cols, rows: message.rows })
      }
      case 'ssh-algorithms': return (await memberRequest('/native/rpc', { func: 'ssh-algorithms', args: [] })).data
      default: throw new Error('Operation not available in native preview')
    }
  }
  class CommonPeer extends EventTarget {
    callbacks = new Map()
    once (fn, id) {
      this.callbacks.set(id, fn)
      return () => this.callbacks.delete(id)
    }

    s (message) {
      if (!message?.id) return
      const reply = data => {
        const fn = this.callbacks.get(message.id)
        this.callbacks.delete(message.id)
        fn?.({ id: message.id, ...data })
      }
      rpc(message).then(data => reply({ data }), err => reply({ error: { message: err.message } }))
    }
  }
  window.et.saveMemberBookmark = async (item, values) => {
    if (!item?.plusCanEdit || !item.plusResourceId) throw new Error('Bookmark editing denied')
    const authType = values.authType || item.authType
    if (!['password', 'privateKey'].includes(authType)) throw new Error('Unsupported authentication type')
    return memberRequest('/bookmarks/update', {
      bookmarkId: item.id,
      resourceId: item.plusResourceId,
      connection: {
        title: values.title || '', host: (values.host || '').trim(), port: Number(values.port),
        username: values.username || '', authType,
        password: authType === 'password' ? (values.password || '') : '',
        privateKey: authType === 'privateKey' ? (values.privateKey || '') : '',
        passphrase: authType === 'privateKey' ? (values.passphrase || '') : ''
      }
    })
  }
  window.et.openCommonChannel = async () => new CommonPeer()
  window.et.releaseSession = async session => {
    if (handles.get(session.pid) !== session.attachToken) return
    handles.delete(session.pid)
    await memberRequest('/terminal/close', { id: session.attachToken })
  }
  window.et.openSessionSocket = (session, route) => {
    if (route.route !== 'terminals' || handles.get(session.pid) !== session.attachToken) throw new Error('Invalid terminal session')
    const socket = new EventTarget()
    const id = session.attachToken
    socket.readyState = WebSocket.CONNECTING
    socket.binaryType = 'arraybuffer'
    let timer
    let queue = ''
    let sending = false
    const emit = (type, event = new Event(type)) => {
      socket.dispatchEvent(event)
      socket['on' + type]?.(event)
    }
    socket.close = () => {
      if (socket.readyState === WebSocket.CLOSED) return
      socket.readyState = WebSocket.CLOSED
      clearTimeout(timer)
      window.et.releaseSession(session).catch(() => {})
      emit('close', new window.CloseEvent('close', { code: 1000 }))
    }
    async function poll () {
      if (socket.readyState !== WebSocket.OPEN) return
      try {
        const result = await memberRequest('/terminal/poll', { id })
        if (socket.readyState !== WebSocket.OPEN) return
        if (result.output) {
          const bytes = Uint8Array.from(atob(result.output), c => c.charCodeAt(0))
          emit('message', new MessageEvent('message', { data: bytes.buffer }))
        }
        if (result.closed) { socket.close(); return }
        timer = setTimeout(poll, 150)
      } catch { socket.close() }
    }
    async function flush () {
      if (sending) return
      sending = true
      try {
        while (queue && socket.readyState === WebSocket.OPEN) {
          const data = inputChunk(queue, 3000)
          queue = queue.slice(data.length)
          await memberRequest('/terminal/input', { id, data })
        }
      } catch { socket.close() } finally { sending = false }
    }
    socket.send = value => {
      if (socket.readyState !== WebSocket.OPEN || typeof value !== 'string') return false
      if (inputBytes(queue) + inputBytes(value) > 65536) { socket.close(); return false }
      queue += value
      flush()
      return true
    }
    setTimeout(() => {
      if (socket.readyState !== WebSocket.CONNECTING) return
      socket.readyState = WebSocket.OPEN
      emit('open')
      // Native xterm attach initialization is async.
      timer = setTimeout(poll, 600)
    }, 0)
    return socket
  }
}
