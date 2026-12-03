import { isIP } from 'node:net'

const action = 'LOGIN'
const key = value => typeof value === 'string' && value.length >= 20 && value.length <= 128 && !/[^A-Za-z0-9_-]/.test(value)
const hostnameValid = host => typeof host === 'string' && host.length <= 253 &&
  host.split('.').every(label => label.length > 0 && label.length <= 63 && !/[^a-z0-9-]/.test(label) && !label.startsWith('-') && !label.endsWith('-'))
export function createRecaptcha (env, request = globalThis.fetch) {
  const project = env.RECAPTCHA_PROJECT_ID
  const sitekey = env.RECAPTCHA_SITE_KEY
  const apiKey = env.RECAPTCHA_API_KEY
  const hostname = env.RECAPTCHA_HOSTNAME
  const threshold = env.RECAPTCHA_MIN_SCORE || '0.5'
  if (typeof project !== 'string' || project.length < 6 || project.length > 30 ||
    !/^[a-z][a-z0-9-]*[a-z0-9]$/.test(project) || /[^a-z0-9-]/.test(project) ||
    !key(sitekey) || sitekey === '6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI' ||
    !key(apiKey) || !hostnameValid(hostname) ||
    typeof threshold !== 'string' || !/^(?:0\.[1-9]|1(?:\.0)?)$/.test(threshold) ||
    /[^0-9.]/.test(threshold)) throw new TypeError('Invalid reCAPTCHA configuration')
  return Object.freeze({
    publicConfig: Object.freeze({ provider: 'recaptcha', sitekey }),
    async verify (proof, ip) {
      if (!proof || typeof proof !== 'object' || Array.isArray(proof) ||
        Object.keys(proof).length !== 1 || !Object.hasOwn(proof, 'token') ||
        typeof proof.token !== 'string' || !proof.token || proof.token.length > 4096) return false
      const event = { token: proof.token, siteKey: sitekey }
      if (isIP(ip)) event.userIpAddress = ip
      try {
        const response = await request('https://recaptchaenterprise.googleapis.com/v1/projects/' + project + '/assessments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ event }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000)
        })
        if (!response.ok) return false
        const result = await response.json()
        const score = result?.riskAnalysis?.score
        return result?.tokenProperties?.valid === true &&
          result.tokenProperties.hostname === hostname &&
          (!result.tokenProperties.action || result.tokenProperties.action === action) &&
          typeof score === 'number' && Number.isFinite(score) && score >= Number(threshold) && score <= 1
      } catch { return false }
    }
  })
}
