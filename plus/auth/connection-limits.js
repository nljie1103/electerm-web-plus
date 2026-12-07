// Bounded, non-secret settings shared by startup, validation and runtime.
export const memberLimitFields = Object.freeze({
  PLUS_MAX_CONNECTIONS: [64, 1, 256],
  PLUS_MAX_CONNECTIONS_PER_ACCOUNT: [4, 1, 16]
})

export function memberConnectionLimits (env) {
  const values = {}
  for (const [key, [fallback, min, max]] of Object.entries(memberLimitFields)) {
    const value = env[key] || String(fallback)
    if (typeof value !== 'string' || !/^[0-9]{1,3}$/.test(value) || +value < min || +value > max) throw new TypeError('Invalid member connection limit: ' + key)
    values[key] = value
  }
  return { maxConnections: +values.PLUS_MAX_CONNECTIONS, maxPerAccount: +values.PLUS_MAX_CONNECTIONS_PER_ACCOUNT }
}
