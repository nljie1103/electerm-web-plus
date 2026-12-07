import { createIpWhitelist } from './ip-whitelist.js'
import { openSecurityStore } from './store.js'
import { memberConnectionLimits } from '../auth/connection-limits.js'
import { createLoginMfa } from '../../src/app/lib/login-mfa.js'

// Explicit opt-in preserves existing installations. Recovery is host-only.
// Never silently ignore a corrupt store or fall back to weaker authentication.
export function loadSecuritySettings (env) {
  if (!env.PLUS_SECURITY_DIR || env.PLUS_SECURITY_RECOVERY === '1') return null
  if (!env.ENABLE_AUTH || !env.SERVER_PASS?.trim()) throw new Error('Security settings require authentication')
  const store = openSecurityStore(env.PLUS_SECURITY_DIR)
  try {
    const { revision, value } = store.read()
    const effective = { ...env, ...value }
    memberConnectionLimits(effective)
    createIpWhitelist(effective)
    createLoginMfa(effective)
    Object.assign(env, value)
    return revision
  } finally {
    store.close()
  }
}
