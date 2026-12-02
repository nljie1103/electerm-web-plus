// This is an adapter contract, not yet wired into the upstream dispatchers.
// Never enable multi-user before all entry points are protected.
export const actions = Object.freeze([
  'resource:view', 'resource:connect', 'resource:create', 'resource:update',
  'resource:delete', 'resource:export', 'credential:read',
  'sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete',
  'terminal:input', 'local:shell', 'local:filesystem', 'network:fetch',
  'plugin:execute', 'user:manage', 'security:manage', 'audit:read'
])
const known = new Set(actions)

export function createAccessCheck (enforcer) {
  if (!enforcer || typeof enforcer.enforce !== 'function') {
    throw new TypeError('A server-side policy engine is required')
  }
  return async function canAccess (principal, action, resourceId) {
    // Principal and resource ID must be derived/validated server-side.
    if (!principal || principal.active !== true || typeof principal.id !== 'string' ||
      !principal.id || !known.has(action) || typeof resourceId !== 'string' || !resourceId) {
      return false
    }
    try {
      return (await enforcer.enforce(principal.id, resourceId, action)) === true
    } catch {
      return false
    }
  }
}
