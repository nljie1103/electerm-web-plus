// Administrator-only projection of the upstream bookmark database.
// No duplicate connection credentials, no generic database RPC for users.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { openPolicyStore } from './policy-store.js'
import { bookmarkRoles, validateBookmarkActions, roleForBookmarkActions, createBookmarkScope } from './bookmark-roles.js'

const path = '/api/plus/bookmarks'
const uuid = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256
const resourceId = id => typeof id === 'string' && /^bm_[a-f0-9]{64}_[a-f0-9]{48}$/.test(id)
const exact = (body, keys) => body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === keys.length && keys.every(k => Object.hasOwn(body, k))
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : ''
const ids = list => Array.isArray(list) ? [...new Set(list.filter(validId))] : []
const prefix = id => 'bm_' + createHash('sha256').update(id).digest('hex') + '_'
function canonical (value) {
  return JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]))
    : v)
}
export function loadBookmarkGrantKey (directory) {
  const file = resolve(directory, 'bookmark-grant.key')
  if (!existsSync(file)) {
    try { writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }) } catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  const stat = lstatSync(file)
  if (!stat.isFile() || (stat.mode & 0o077)) throw new Error('Private bookmark grant key required')
  const key = readFileSync(file)
  if (key.length !== 32) throw new Error('Invalid bookmark grant key')
  return key
}
export function bookmarkResourceId (doc, key) {
  if (!doc || !validId(doc._id) || !Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Invalid bookmark identity')
  return prefix(doc._id) + createHmac('sha256', key).update(canonical(doc)).digest('hex').slice(0, 48)
}
export function createBookmarkCatalog (dbAction, key) {
  if (typeof dbAction !== 'function' || !Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Bookmark database and key required')
  const identity = doc => bookmarkResourceId(doc, key)
  return async function catalog () {
    const rows = await dbAction('bookmarks', 'find', {})
    const groupRows = await dbAction('bookmarkGroups', 'find', {})
    if (!Array.isArray(rows) || !Array.isArray(groupRows) || rows.length > 10000 || groupRows.length > 2000) throw new Error('Bookmark inventory unavailable or too large')
    const seen = new Set()
    const bookmarks = []
    const byId = new Map()
    for (const row of rows) {
      if (!row || !validId(row._id) || seen.has(row._id)) throw new Error('Invalid or duplicate bookmark ID')
      seen.add(row._id)
      if ((row.type && row.type !== 'ssh') || typeof row.host !== 'string' || !row.host.trim()) continue
      const item = { id: row._id, resourceId: identity(row), title: text(row.title, 200) || text(row.host, 253), host: text(row.host, 253), port: Number(row.port) || 22, username: text(row.username, 256), supportsTerminal: row.enableSsh !== false, supportsSftp: row.enableSftp !== false, authType: row.authType === 'privateKey' || (!row.authType && row.privateKey && !row.password) ? 'privateKey' : 'password' }
      bookmarks.push(item)
      byId.set(row._id, item.resourceId)
    }
    const groupIds = new Set()
    const groups = groupRows.map(row => {
      if (!row || !validId(row._id) || groupIds.has(row._id)) throw new Error('Invalid or duplicate group ID')
      groupIds.add(row._id)
      return { id: row._id, title: text(row.title, 200) || row._id, childIds: ids(row.bookmarkGroupIds), resourceIds: ids(row.bookmarkIds).map(id => byId.get(id)).filter(Boolean) }
    })
    for (const group of groups) group.childIds = group.childIds.filter(id => groupIds.has(id) && id !== group.id)
    return { bookmarks, groups }
  }
}
export function mountBookmarkManagement (app, auth, directory, accountStore, dbAction) {
  if (!dbAction) return
  let opening
  const stores = () => {
    opening ??= (async () => {
      const accounts = await accountStore()
      const key = loadBookmarkGrantKey(directory)
      const policy = openPolicyStore(directory, { accounts })
      return { accounts, policy, catalog: createBookmarkCatalog(dbAction, key) }
    })().catch(err => { opening = undefined; throw err })
    return opening
  }
  let writing = false
  const route = (fn, write = false) => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (write && !req.is('application/json')) return res.sendStatus(415)
    if (write && writing) return res.set('Retry-After', '1').sendStatus(429)
    if (write) writing = true
    try { await fn(req, res, await stores()) } catch (err) {
      if (err instanceof TypeError) return res.sendStatus(400)
      if (/conflict/.test(err.message)) return res.sendStatus(409)
      return res.sendStatus(503)
    } finally { if (write) writing = false }
  }
  const protect = auth.requireManagementSession
  app.get(path, protect, route(async (req, res, { accounts, policy, catalog }) => {
    const userId = req.query.userId
    if (!uuid(userId)) return res.sendStatus(400)
    const account = accounts.get(userId)
    if (!account) return res.sendStatus(404)
    const inventory = await catalog()
    const snap = policy.read()
    const grants = snap.value.grants.filter(g => g.kind === 'user' && g.id === userId && resourceId(g.resourceId))
    const currentIds = new Set(inventory.bookmarks.map(row => row.resourceId))
    const inherited = new Set(snap.value.grants.filter(g => g.kind === 'role').map(g => g.resourceId))
    const byResource = new Map()
    for (const grant of grants) {
      if (!byResource.has(grant.resourceId)) byResource.set(grant.resourceId, [])
      byResource.get(grant.resourceId).push(grant.action)
    }
    res.json({
      revision: snap.revision,
      user: account,
      canCreate: snap.value.grants.some(g => g.kind === 'user' && g.id === account.id && g.resourceId === createBookmarkScope && g.action === 'resource:create'),
      groups: inventory.groups,
      staleGrantCount: new Set(grants.filter(g => !currentIds.has(g.resourceId)).map(g => g.resourceId)).size,
      bookmarks: inventory.bookmarks.map(row => {
        const actions = byResource.get(row.resourceId) || []
        return { ...row, actions, role: roleForBookmarkActions(actions), inherited: inherited.has(row.resourceId) }
      })
    })
  }))
  app.put(path + '/access', protect, route(async (req, res, { accounts, policy, catalog }) => {
    const body = req.body
    if (!exact(body, ['revision', 'userId', 'resources', 'role', 'actions']) || !Number.isSafeInteger(body.revision) || body.revision < 0 || !uuid(body.userId) || !Array.isArray(body.resources) || !body.resources.length || body.resources.length > 256 || body.resources.some(id => !resourceId(id)) || new Set(body.resources).size !== body.resources.length || !['none', 'custom', ...Object.keys(bookmarkRoles)].includes(body.role) || !Array.isArray(body.actions)) return res.sendStatus(400)
    const user = accounts.get(body.userId)
    if (!user) return res.sendStatus(404)
    const actions = body.role === 'custom' ? validateBookmarkActions(body.actions) : body.role === 'none' ? [] : bookmarkRoles[body.role]
    if (body.role !== 'custom' && body.actions.length) return res.sendStatus(400)
    if (!user.active && actions.length) return res.sendStatus(409)
    const inventory = await catalog()
    const current = new Set(inventory.bookmarks.map(row => row.resourceId))
    if (body.resources.some(id => !current.has(id))) return res.status(409).json({ error: 'bookmark-changed' })
    const snap = policy.read()
    if (snap.revision !== body.revision) return res.sendStatus(409)
    const selected = new Set(body.resources)
    const prefixes = new Set(body.resources.map(id => id.slice(0, 68)))
    if (snap.value.grants.some(g => g.kind === 'role' && selected.has(g.resourceId))) return res.status(409).json({ error: 'inherited-grants' })
    // Replace only this user's explicit grants on selected bookmark IDs.
    // Old revisions of these selected bookmarks are removed as well.
    const grants = snap.value.grants.filter(g => !(g.kind === 'user' && g.id === user.id && resourceId(g.resourceId) && prefixes.has(g.resourceId.slice(0, 68))))
    for (const id of selected) for (const action of actions) grants.push({ kind: 'user', id: user.id, resourceId: id, action })
    if (!accounts.isCurrent(user) && actions.length) return res.sendStatus(409)
    const revision = await policy.replace(snap.revision, { memberships: snap.value.memberships, grants })
    res.json({ revision })
  }, true))
  app.put(path + '/create-access', protect, route(async (req, res, { accounts, policy }) => {
    const body = req.body
    if (!exact(body, ['revision', 'userId', 'allowed']) || !Number.isSafeInteger(body.revision) || body.revision < 0 || !uuid(body.userId) || typeof body.allowed !== 'boolean') return res.sendStatus(400)
    const account = accounts.get(body.userId)
    if (!account) return res.sendStatus(404)
    if (!account.active && body.allowed) return res.sendStatus(409)
    const snap = policy.read()
    if (snap.revision !== body.revision) return res.sendStatus(409)
    const grants = snap.value.grants.filter(g => !(g.kind === 'user' && g.id === account.id && g.resourceId === createBookmarkScope && g.action === 'resource:create'))
    if (body.allowed) grants.push({ kind: 'user', id: account.id, resourceId: createBookmarkScope, action: 'resource:create' })
    res.json({ revision: await policy.replace(snap.revision, { memberships: snap.value.memberships, grants }) })
  }, true))
  app.put(path + '/stale-access', protect, route(async (req, res, { accounts, policy, catalog }) => {
    const body = req.body
    if (!exact(body, ['revision', 'userId']) || !Number.isSafeInteger(body.revision) || body.revision < 0 || !uuid(body.userId)) return res.sendStatus(400)
    if (!accounts.get(body.userId)) return res.sendStatus(404)
    const current = new Set((await catalog()).bookmarks.map(row => row.resourceId))
    const snap = policy.read()
    if (snap.revision !== body.revision) return res.sendStatus(409)
    const grants = snap.value.grants.filter(g => !(g.kind === 'user' && g.id === body.userId && resourceId(g.resourceId) && !current.has(g.resourceId)))
    res.json({ revision: await policy.replace(snap.revision, { memberships: snap.value.memberships, grants }) })
  }, true))
}
