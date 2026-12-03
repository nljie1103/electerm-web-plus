// Only the existing authenticated single-user administrator may provision
// future accounts. These accounts cannot sign in to the upstream workspace.
import { resolve } from 'node:path'
import { mountBookmarkManagement } from './bookmark-management.js'
import { mountResourceManagement } from './resource-management.js'
import { openAccountStore, validAccountName, validAccountPassword } from './accounts.js'

const path = '/api/plus/accounts'
const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
const version = value => Number.isSafeInteger(value) && value >= 1
const exact = (body, keys) => body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === keys.length && keys.every(key => Object.hasOwn(body, key))

export function mountAccountManagement (app, auth, directory, dbAction, memberEnabled = () => false) {
  if (!directory) return
  // Lazily open once, so the existing per-store hashing concurrency limit is
  // shared by every management request. A failed open is retryable.
  let opening
  const store = () => {
    opening ??= openAccountStore(resolve(directory, 'multi-user')).catch(error => {
      opening = undefined
      throw error
    })
    return opening
  }
  let pending = 0
  const protect = auth.requireManagementSession
  function route (handler, mutation = false) {
    return async (req, res) => {
      if (mutation && !req.is('application/json')) return res.sendStatus(415)
      if (mutation && pending >= 2) return res.set('Retry-After', '1').sendStatus(429)
      if (mutation) pending++
      try {
        await handler(req, res, await store())
      } catch (error) {
        if (/conflict/.test(error.message)) return res.status(409).json({ error: 'account-conflict' })
        if (error.message === 'Account capacity reached') return res.status(409).json({ error: 'account-capacity' })
        if (error instanceof TypeError) return res.sendStatus(400)
        res.sendStatus(503)
      } finally { if (mutation) pending-- }
    }
  }
  mountResourceManagement(app, auth, resolve(directory, 'multi-user'), store)
  mountBookmarkManagement(app, auth, resolve(directory, 'multi-user'), store, dbAction)
  app.get(path, protect, route((req, res, accounts) => {
    const after = req.query.after ?? ''
    res.json({ mode: memberEnabled() ? 'restricted' : 'preparation', loginEnabled: memberEnabled(), ...accounts.list(after, 100) })
  }))
  app.post(path, protect, route(async (req, res, accounts) => {
    const body = req.body
    if (!exact(body, ['name', 'password']) || !validAccountName(body.name) || !validAccountPassword(body.password)) return res.sendStatus(400)
    res.status(201).json(await accounts.create(body.name, body.password))
  }, true))
  app.put(path + '/:id', protect, route(async (req, res, accounts) => {
    const body = req.body
    if (!validId(req.params.id) || !version(body?.version)) return res.sendStatus(400)
    if (exact(body, ['version', 'active']) && typeof body.active === 'boolean') return res.json(accounts.setActive(req.params.id, body.version, body.active))
    if (exact(body, ['version', 'password']) && validAccountPassword(body.password)) return res.json(await accounts.resetPassword(req.params.id, body.version, body.password))
    res.sendStatus(400)
  }, true))
  return store
}
