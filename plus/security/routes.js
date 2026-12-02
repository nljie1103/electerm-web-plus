import { openSecurityStore } from './store.js'

// Read-only management surface. Writes require a separate step-up flow.
export function mountSecuritySettings (app, auth, env, runningRevision) {
  if (!env.PLUS_SECURITY_DIR || env.PLUS_SECURITY_RECOVERY === '1' || runningRevision === null) return
  const directory = env.PLUS_SECURITY_DIR
  app.get('/api/plus/security-settings', auth.requireManagementSession, (req, res) => {
    let store
    try {
      store = openSecurityStore(directory)
      const saved = store.publicSettings()
      res.json({ ...saved, runningRevision, restartRequired: saved.revision !== runningRevision })
    } catch {
      res.sendStatus(503)
    } finally {
      store?.close()
    }
  })
}
