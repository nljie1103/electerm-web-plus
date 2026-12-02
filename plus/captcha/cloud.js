import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'

const nonempty = (value, max = 4096) => typeof value === 'string' && value.length > 0 && value.length <= max
const geetestFields = ['lot_number', 'captcha_output', 'pass_token', 'gen_time']

// Server-side adapters only; login challenge binding and request limits are
// required at the caller. Do not activate a provider from frontend success alone.
export function createGeeTest (config, request = globalThis.fetch) {
  const { GEETEST_ID: id, GEETEST_KEY: key } = config
  if (!nonempty(id, 128) || !nonempty(key, 256)) throw new TypeError('Invalid GeeTest configuration')
  return Object.freeze({
    publicConfig: { provider: 'geetest', captchaId: id },
    async verify (proof) {
      if (!proof || !geetestFields.every(field => nonempty(proof[field])) ||
        !/^\d{1,16}$/.test(proof.gen_time)) return false
      const url = new URL('https://gcaptcha4.geetest.com/validate')
      url.searchParams.set('captcha_id', id)
      const body = new URLSearchParams(geetestFields.map(field => [field, proof[field]]))
      body.set('sign_token', createHmac('sha256', key).update(proof.lot_number).digest('hex'))
      try {
        const response = await request(url, {
          method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(8000)
        })
        if (!response.ok) return false
        const result = await response.json()
        return result?.status === 'success' && result.result === 'success'
      } catch { return false }
    }
  })
}

export async function createTencent (config, suppliedClient) {
  const { TENCENT_APP_ID: id, TENCENT_APP_SECRET: appSecret, TENCENT_SECRET_ID: secretId, TENCENT_SECRET_KEY: secretKey } = config
  if (!/^\d{1,15}$/.test(id || '') || !Number.isSafeInteger(Number(id)) || +id < 1 ||
      ![appSecret, secretId, secretKey].every(value => nonempty(value, 256))) {
    throw new TypeError('Invalid Tencent CAPTCHA configuration')
  }
  const client = suppliedClient || await (async () => {
    const { default: sdk } = await import('tencentcloud-sdk-nodejs-captcha')
    return new sdk.captcha.v20190722.Client({
      credential: { secretId, secretKey },
      region: '',
      profile: { httpProfile: { endpoint: 'captcha.tencentcloudapi.com', protocol: 'https:', reqTimeout: 8 } }
    })
  })()
  return Object.freeze({
    publicConfig: { provider: 'tencent', captchaAppId: id },
    async verify (proof, peerIp) {
      if (!proof || !nonempty(proof.ticket) || !nonempty(proof.randstr, 256) ||
          proof.ticket.startsWith('trerror') || !isIP(peerIp)) return false
      try {
        const result = await client.DescribeCaptchaResult({
          CaptchaType: 9,
          CaptchaAppId: Number(id),
          AppSecretKey: appSecret,
          Ticket: proof.ticket,
          Randstr: proof.randstr,
          UserIp: peerIp
        })
        return result?.CaptchaCode === 1 && (result.EvilLevel === undefined || result.EvilLevel === 0)
      } catch { return false }
    }
  })
}
