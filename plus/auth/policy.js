import { newEnforcer, newModelFromString } from 'casbin'
import { actions, createAccessCheck } from './access.js'

const modelText = `
[request_definition]
r = sub, obj, act
[policy_definition]
p = sub, obj, act
[role_definition]
g = _, _
[policy_effect]
e = some(where (p.eft == allow))
[matchers]
m = (r.sub == p.sub || g(r.sub, p.sub)) && r.obj == p.obj && r.act == p.act
`

const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[^a-zA-Z0-9_-]/.test(id)

function subject (kind, id) {
  if (!['user', 'role'].includes(kind) || !validId(id)) throw new TypeError('Invalid policy subject')
  return kind + ':' + id
}

// Build a new policy snapshot before replacing the active one. Resource IDs
// are exact matches; no wildcard grants, client-supplied roles or role nesting.
export async function buildPolicy ({ memberships = [], grants = [] } = {}) {
  const engine = await newEnforcer(newModelFromString(modelText))
  for (const { userId, roleId } of memberships) {
    await engine.addGroupingPolicy(subject('user', userId), subject('role', roleId))
  }
  for (const { kind, id, resourceId, action } of grants) {
    if (!validId(resourceId) || !actions.includes(action)) throw new TypeError('Invalid policy grant')
    await engine.addPolicy(subject(kind, id), resourceId, action)
  }
  const check = createAccessCheck({
    enforce: (id, resource, action) => validId(id) && validId(resource)
      ? engine.enforce(subject('user', id), resource, action)
      : false
  })
  return Object.freeze({ canAccess: check })
}
