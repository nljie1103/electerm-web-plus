import { resourceActions, resourceRoles, validateResourceActions } from './resource-roles.js'

export const createBookmarkScope = 'native-bookmark-create'
export const bookmarkActions = Object.freeze([...resourceActions, 'resource:update', 'resource:delete'])
export const bookmarkRoles = Object.freeze({
  ...resourceRoles,
  editor: Object.freeze([...resourceRoles.operator, 'resource:update', 'resource:delete'])
})
export function validateBookmarkActions (actions) {
  if (!Array.isArray(actions) || actions.length > bookmarkActions.length || new Set(actions).size !== actions.length || actions.some(action => !bookmarkActions.includes(action))) throw new TypeError('Invalid bookmark permissions')
  if (actions.length && !actions.includes('resource:view')) throw new TypeError('View permission required')
  validateResourceActions(actions.filter(action => resourceActions.includes(action)))
  return bookmarkActions.filter(action => actions.includes(action))
}
export function roleForBookmarkActions (actions) {
  if (!actions.length) return 'none'
  return Object.entries(bookmarkRoles).find(([, values]) => values.length === actions.length && values.every(action => actions.includes(action)))?.[0] || 'custom'
}
