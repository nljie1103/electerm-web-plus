import { useLayoutEffect, useRef, useState } from 'react'
import CaptchaStatus from './captcha-status.jsx'

const frameErrors = new Set(['challenge-error', 'challenge-closed', 'challenge-expired', 'sdk-timeout', 'sdk-unavailable', 'isolated-origin-unsupported', 'geetest-widget-error', 'recaptcha-widget-error', 'tencent-provider-error', 'turnstile-widget-error', 'turnstile-timeout', 'turnstile-unsupported'])
const safeError = code => typeof code === 'string' && (frameErrors.has(code) || /^tencent-10[0-9]{2}$/.test(code) || /^turnstile-sdk-[0-9]{6}$/.test(code)) ? code : 'challenge-error'

const fields = {
  tencent: ['ticket', 'randstr'],
  geetest: ['lot_number', 'captcha_output', 'pass_token', 'gen_time'],
  turnstile: ['token'],
  hcaptcha: ['token'],
  recaptcha: ['token']
}

// A commercial test frame can report only its own public proof. It cannot
// request authenticated operations, arbitrary fetches or parent navigation.
export default function IsolatedTestCaptcha ({ challenge, lang, mode, disabled, onProof, onError, verified }) {
  const configured = ['tencent', 'geetest', 'recaptcha'].includes(challenge.type) ? window.et.captchaTestOrigin : ''
  const dedicated = configured && new URL(configured).hostname !== window.location.hostname ? configured : ''
  const expectedOrigin = dedicated || 'null'
  const framePath = dedicated && challenge.type !== 'recaptcha'
    ? '/plus-captcha/' + challenge.type + '.html'
    : '/plus-captcha/test-frame.html'
  const frame = useRef(null)
  const nonce = useRef(null)
  const callbacks = useRef({ onProof, onError })
  callbacks.current = { onProof, onError }
  const [loading, setLoading] = useState(true)
  useLayoutEffect(() => {
    let settled = false
    const fail = (code = 'challenge-error') => {
      if (settled) return
      settled = true
      callbacks.current.onError(safeError(code))
    }
    const timer = setTimeout(() => fail('sdk-timeout'), 25000)
    const receive = event => {
      const m = event.data
      if (settled || !nonce.current || event.source !== frame.current?.contentWindow || event.origin !== expectedOrigin || m?.nonce !== nonce.current) return
      if (m.kind === 'ready') { clearTimeout(timer); setLoading(false); return }
      if (m.kind === 'error') { clearTimeout(timer); fail(m.code); return }
      if (m.kind !== 'proof' || !m.proof || typeof m.proof !== 'object') return
      const keys = fields[challenge.type]
      if (Object.keys(m.proof).length !== keys.length || keys.some(k => typeof m.proof[k] !== 'string' || !m.proof[k] || m.proof[k].length > 4096)) return fail()
      settled = true
      clearTimeout(timer)
      callbacks.current.onProof(Object.fromEntries(keys.map(k => [k, m.proof[k]])))
    }
    window.addEventListener('message', receive)
    return () => { settled = true; clearTimeout(timer); window.removeEventListener('message', receive); nonce.current = null }
  }, [challenge, expectedOrigin])
  const initialize = () => {
    // Opaque frames require *, but the dedicated static host uses its exact
    // origin. Both require the frame source and this fresh nonce.
    nonce.current = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
    frame.current?.contentWindow?.postMessage({
      kind: 'plus-isolated-test-init', nonce: nonce.current, provider: challenge.type,
      id: challenge.captchaAppId || challenge.captchaId || challenge.sitekey,
      tencentRegion: challenge.tencentRegion, action: challenge.action, cdata: challenge.cdata,
      lang, mode
    }, dedicated || '*')
  }
  if (verified) return <CaptchaStatus type={challenge.type} lang={lang} state='verified' />
  return <div className='plus-isolated-test-widget'>
    {loading && <CaptchaStatus type={challenge.type} lang={lang} state='loading' />}
    <iframe ref={frame} title={lang === 'zh' ? '独立商业验证码测试' : 'Isolated commercial CAPTCHA test'} sandbox={dedicated ? 'allow-scripts allow-same-origin' : 'allow-scripts'} src={dedicated ? dedicated + framePath : window.et.url(framePath)} onLoad={initialize} inert={disabled ? true : undefined} />
  </div>
}
