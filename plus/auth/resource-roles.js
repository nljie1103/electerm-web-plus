// Per-resource role presets, not global administrator roles. A custom grant
// may use only these actions until the corresponding runtime boundaries exist.
export const resourceActions = Object.freeze([
  'resource:view', 'resource:connect', 'terminal:input',
  'sftp:list', 'sftp:download', 'sftp:upload', 'sftp:delete'
])
export const resourceRoles = Object.freeze({
  viewer: Object.freeze(['resource:view']),
  connect: Object.freeze(['resource:view', 'resource:connect', 'terminal:input']),
  operator: Object.freeze([...resourceActions])
})
export function validateResourceActions (actions) {
  if (!Array.isArray(actions) || actions.length > resourceActions.length || new Set(actions).size !== actions.length || actions.some(action => !resourceActions.includes(action))) throw new TypeError('Invalid resource permissions')
  if (actions.some(action => action !== 'resource:view') && !actions.includes('resource:view')) throw new TypeError('View permission required')
  if (actions.some(action => action === 'terminal:input' || action.startsWith('sftp:')) && !actions.includes('resource:connect')) throw new TypeError('Connection permission required')
  if (actions.some(action => action.startsWith('sftp:') && action !== 'sftp:list') && !actions.includes('sftp:list')) throw new TypeError('SFTP list permission required')
  return resourceActions.filter(action => actions.includes(action))
}
export function roleForActions (actions) {
  if (!actions.length) return 'none'
  return Object.entries(resourceRoles).find(([, values]) => values.length === actions.length && values.every(action => actions.includes(action)))?.[0] || 'custom'
}
