import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { openPolicyStore } from './policy-store.js'
import { openVault } from '../vault/store.js'
import { validateResourceActions, resourceRoles, roleForActions } from './resource-roles.js'

const path = '/api/plus/resources'
const owner = 'plus-admin'
const uuid = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
const revision = n => Number.isSafeInteger(n) && n >= 0
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
function connection (v) {
  const required = ['label', 'host', 'port', 'username', 'hostKeySha256']
  const fields = [...required, 'password', 'privateKey', 'passphrase']
  if (!v || typeof v !== 'object' || Array.isArray(v) || !required.every(k => Object.hasOwn(v, k)) || Object.keys(v).some(k => !fields.includes(k))) throw new TypeError('Invalid connection')
  if (typeof v.host !== 'string' || (!isIP(v.host) && (v.host.length > 253 || !v.host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))))) throw new TypeError('Invalid host')
  if (typeof v.username !== 'string' || !v.username.trim() || v.username.length > 256 || Array.from(v.username).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new TypeError('Invalid username')
  if (typeof v.label !== 'string' || !v.label.trim() || typeof v.hostKeySha256 !== 'string') throw new TypeError('Label and pinned SSH fingerprint required')
  const hasPassword = typeof v.password === 'string' && v.password.length > 0
  const hasKey = typeof v.privateKey === 'string' && v.privateKey.length > 0
  if (hasPassword === hasKey || (v.passphrase !== undefined && !hasKey) || (v.password !== undefined && !hasPassword) || (v.privateKey !== undefined && !hasKey)) throw new TypeError('Select exactly one SSH authentication method')
  return { ...v, label: v.label.trim() }
}
export function mountResourceManagement (app, auth, directory, accountStore) {
  let opening
  const stores = () => {
    opening ??= (async () => {
      const accounts = await accountStore()
      const policy = openPolicyStore(directory, { accounts })
      try { return { accounts, policy, vault: openVault(directory, { accounts, policy }) } } catch (err) { policy.close(); throw err }
    })().catch(err => { opening = undefined; throw err })
    return opening
  }
  let writing = false
  const protect = auth.requireManagementSession
  const route = (fn, write = false) => async (req, res) => {
    if (write && !req.is('application/json')) return res.sendStatus(415)
    if (write && writing) return res.set('Retry-After', '1').sendStatus(429)
    if (write) writing = true
    try { await fn(req, res, await stores()) } catch (err) {
      if (err instanceof TypeError) return res.sendStatus(400)
      if (/conflict|Retired|capacity reached/.test(err.message)) return res.status(409).json({ error: 'resource-conflict' })
      return res.sendStatus(503)
    } finally { if (write) writing = false }
  }
  function getResource (req, res, vault) {
    if (!uuid(req.params.id)) { res.sendStatus(400); return null }
    const item = vault.resource(req.params.id, owner)
    if (!item) res.sendStatus(404)
    return item
  }
  app.get(path, protect, route((req, res, { vault }) => res.json({ resources: vault.catalog(owner), loginEnabled: false })))
  app.post(path, protect, route((req, res, { vault }) => {
    const value = connection(req.body)
    const item = vault.save(randomUUID(), owner, 0, value)
    res.status(201).json(item)
  }, true))
  app.put(path + '/:id', protect, route((req, res, { vault, policy }) => {
    const item = getResource(req, res, vault)
    if (!item) return
    if (!exact(req.body, ['revision', 'connection']) || !revision(req.body.revision)) return res.sendStatus(400)
    if (policy.read().value.grants.some(g => g.resourceId === item.resourceId)) return res.status(409).json({ error: 'revoke-grants-first' })
    res.json(vault.save(item.resourceId, owner, req.body.revision, connection(req.body.connection)))
  }, true))
  app.delete(path + '/:id', protect, route((req, res, { vault, policy }) => {
    const item = getResource(req, res, vault)
    if (!item) return
    if (!exact(req.body, ['revision']) || !revision(req.body.revision)) return res.sendStatus(400)
    if (policy.read().value.grants.some(g => g.resourceId === item.resourceId)) return res.status(409).json({ error: 'revoke-grants-first' })
    vault.delete(item.resourceId, owner, req.body.revision)
    res.json({ deleted: true })
  }, true))
  app.get(path + '/:id/access', protect, route((req, res, { vault, policy, accounts }) => {
    const item = getResource(req, res, vault)
    if (!item) return
    const snap = policy.read()
    const grants = snap.value.grants.filter(g => g.resourceId === item.resourceId)
    const users = [...new Set(grants.filter(g => g.kind === 'user').map(g => g.id))]
    res.json({
      revision: snap.revision,
      resourceRevision: item.revision,
      inheritedGrants: grants.some(g => g.kind === 'role'),
      assignments: users.map(id => {
        const actions = grants.filter(g => g.kind === 'user' && g.id === id).map(g => g.action)
        return { userId: id, name: accounts.get(id)?.name || id, actions, role: roleForActions(actions) }
      })
    })
  }))
  app.put(path + '/:id/access', protect, route(async (req, res, { vault, policy, accounts }) => {
    const item = getResource(req, res, vault)
    if (!item) return
    const body = req.body
    if (!exact(body, ['revision', 'resourceRevision', 'userId', 'role', 'actions']) || !revision(body.revision) || !revision(body.resourceRevision) || !uuid(body.userId) || !['none', 'custom', ...Object.keys(resourceRoles)].includes(body.role) || !Array.isArray(body.actions)) return res.sendStatus(400)
    const account = accounts.get(body.userId)
    if (!account) return res.sendStatus(404)
    const actions = body.role === 'custom' ? validateResourceActions(body.actions) : body.role === 'none' ? [] : resourceRoles[body.role]
    if (body.role !== 'custom' && body.actions.length) return res.sendStatus(400)
    if (!account.active && actions.length) return res.sendStatus(409)
    const snap = policy.read()
    if (snap.revision !== body.revision || item.revision !== body.resourceRevision) return res.sendStatus(409)
    if (snap.value.grants.some(g => g.kind === 'role' && g.resourceId === item.resourceId)) return res.status(409).json({ error: 'inherited-grants' })
    const grants = snap.value.grants.filter(g => !(g.kind === 'user' && g.id === body.userId && g.resourceId === item.resourceId))
    grants.push(...actions.map(action => ({ kind: 'user', id: body.userId, resourceId: item.resourceId, action })))
    const next = await policy.replace(snap.revision, { memberships: snap.value.memberships, grants })
    res.json({ revision: next })
  }, true))
}
