import { isIP } from 'node:net'

const action = 'login'
const validKey = key => typeof key === 'string' && key.length >= 10 && key.length <= 256 && !/[^A-Za-z0-9_-]/.test(key)
const validHostname = host => typeof host === 'string' && host.length <= 253 && !/[^a-z0-9.-]/.test(host) &&
  host.split('.').every(label => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))

export function createTurnstile (env, request = globalThis.fetch) {
  const sitekey = env.TURNSTILE_SITE_KEY
  const secret = env.TURNSTILE_SECRET_KEY
  const hostname = env.TURNSTILE_HOSTNAME
  // Official dummy keys deliberately do not enforce real hostname/action/cdata.
  // Never allow them to be configured as live login protection.
  if (!validKey(sitekey) || !validKey(secret) || !validHostname(hostname) ||
    /^[123]x0{10,}/.test(sitekey) || /^[123]x0{10,}/.test(secret)) throw new TypeError('Invalid Turnstile configuration')
  return Object.freeze({
    publicConfig: Object.freeze({ provider: 'turnstile', sitekey, action }),
    async verify (proof, peerIp, challengeId) {
      if (!proof || typeof proof !== 'object' || Array.isArray(proof) ||
        Object.keys(proof).length !== 1 || !Object.hasOwn(proof, 'token') ||
        typeof proof.token !== 'string' || !proof.token || proof.token.length > 2048 ||
        !/^[a-f0-9]{64}$/.test(challengeId || '')) return false
      try {
        const body = new URLSearchParams({ secret, response: proof.token })
        if (isIP(peerIp)) body.set('remoteip', peerIp)
        const response = await request('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(8000)
        })
        if (!response.ok) return false
        const result = await response.json()
        return result?.success === true && result.hostname === hostname &&
          result.action === action && result.cdata === challengeId
      } catch { return false }
    }
  })
}
