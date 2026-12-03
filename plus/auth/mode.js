// The upstream dispatchers still have process-global state. An explicit
// request to turn on multi-user must fail loudly, not silently run as admin.
export function assertSingleUserMode (env) {
  if (env.PLUS_MULTI_USER !== undefined && !['', '0', 'false'].includes(env.PLUS_MULTI_USER)) {
    throw new Error('PLUS_MULTI_USER is unavailable until all access boundaries are isolated')
  }
}
