import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from 'antd'

// Tianai/Tencent/GeeTest use opaque-origin frames. Official Turnstile, hCaptcha and reCAPTCHA
// requires access to the top-level URL, so its opt-in frame is same-origin.
// Its script must be trusted just like a standard Turnstile integration;
// this frame is not a security boundary. Do not grant other providers this permission.
function frameDocument (challenge, nonce, language) {
  const local = challenge.type === 'tianai'
  const assetBase = local ? new URL(window.et.basePath + '/plus-tianai/tac/', window.location.origin).href : null
  const wasm = local && challenge.challenge?.type === 'POW' ? " 'wasm-unsafe-eval'" : ''
  const localCsp = local ? '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'' + wasm + ' ' + window.location.origin + '; style-src \'unsafe-inline\' ' + window.location.origin + '; img-src data: ' + window.location.origin + '; worker-src blob:; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">' : ''
  const config = JSON.stringify({
    provider: challenge.type,
    id: challenge.captchaAppId || challenge.captchaId || challenge.sitekey,
    action: challenge.action,
    cdata: challenge.cdata,
    targetOrigin: ['turnstile', 'hcaptcha', 'recaptcha'].includes(challenge.type) ? window.location.origin : '*',
    nonce,
    language,
    tianai: challenge.type === 'tianai' ? challenge.challenge : null,
    assetBase
  }).replace(/</g, '\\u003c')
  return `<!doctype html><html><head><meta charset="utf-8">${localCsp}<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:14px system-ui;margin:8px;text-align:center}button{padding:9px 16px;cursor:pointer}</style></head><body><button id="start" disabled></button><p id="status" role="status"></p><script>
const config = ${config};
const start = document.getElementById('start');
const status = document.getElementById('status');
start.textContent = config.language === 'zh' ? '开始验证' : 'Start verification';
let settled = false;
let timer;
const send = (kind, proof) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  start.disabled = true;
  parent.postMessage({nonce: config.nonce, kind, proof}, config.targetOrigin);
};
const fail = () => { status.textContent = config.language === 'zh' ? '验证加载失败，请刷新' : 'Verification unavailable; refresh'; send('error'); };
const ready = () => { if (!settled) { clearTimeout(timer); start.disabled = false; } };
const launch = fn => () => {
  if (settled) return;
  try { fn(); } catch { fail(); }
};
const script = document.createElement('script');
if (config.provider === 'tianai') {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('css/tac.css', config.assetBase).href;
  document.head.appendChild(css);
}

script.src = new URL('js/tac.min.js', config.assetBase).href;
script.onerror = fail;
timer = setTimeout(fail, 15000);
script.onload = () => {
  if (settled) return;
  try {
    if (config.provider === 'tianai') {
      const root = document.createElement('div');
      root.id = 'tac-root';
      document.body.appendChild(root);
      const tacConfig = new CaptchaConfig({
        bindEl: '#tac-root',
        requestCaptchaDataUrl: 'unused',
        validCaptchaUrl: 'unused',
        btnRefreshFun: () => send('refresh'),
        btnCloseFun: () => send('refresh')
      });
      tacConfig.requestCaptchaData = () => Promise.resolve({code: 200, data: config.tianai});
      tacConfig.validCaptcha = (id, track) => {
        if (id !== config.tianai.id || !track || typeof track !== 'object') return fail();
        send('proof', track);
      };
      const tac = new TAC(tacConfig, {logoUrl: null});
      start.onclick = launch(() => { start.disabled = true; tac.init(); });
      ready();
    } else fail();
  } catch { fail(); }
};
document.head.appendChild(script);
</script></body></html>`
}

export default function CloudCaptcha ({ challenge, lang, onProof, onError, verified, refreshLabel, onRefresh }) {
  const frame = useRef(null)
  const nonce = useMemo(() => Array.from(window.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(''), [challenge.id])
  const [failed, setFailed] = useState(false)
  const handlers = useRef({ onProof, onError, onRefresh })
  handlers.current = { onProof, onError, onRefresh }
  useEffect(() => {
    setFailed(false)
    const receive = event => {
      const expectedOrigin = ['turnstile', 'hcaptcha', 'recaptcha'].includes(challenge.type) ? window.location.origin : 'null'
      if (event.source !== frame.current?.contentWindow || event.origin !== expectedOrigin || event.data?.nonce !== nonce) return
      if (event.data.kind === 'refresh' && challenge.type === 'tianai') {
        handlers.current.onRefresh()
      } else if (event.data.kind === 'error') {
        setFailed(true)
        handlers.current.onError(event.data.proof)
      } else if (event.data.kind === 'proof' && event.data.proof && typeof event.data.proof === 'object') {
        handlers.current.onProof(event.data.proof)
      }
    }
    window.addEventListener('message', receive)
    const expiry = window.setTimeout(() => {
      if (frame.current) {
        setFailed(true)
        handlers.current.onError()
      }
    }, 120000)
    return () => {
      window.clearTimeout(expiry)
      window.removeEventListener('message', receive)
    }
  }, [nonce, challenge.type])
  const local = challenge.type === 'tianai'
  const doc = useMemo(() => local ? frameDocument(challenge, nonce, lang) : undefined, [challenge, nonce, lang, local])
  const hosted = window.et.basePath + '/plus-captcha/frame.html'
  const initFrame = () => {
    if (local) return
    frame.current?.contentWindow?.postMessage({
      kind: 'plus-captcha-init',
      provider: challenge.type,
      id: challenge.captchaAppId || challenge.captchaId || challenge.sitekey,
      action: challenge.action,
      cdata: challenge.cdata,
      nonce,
      language: lang
    }, ['turnstile', 'hcaptcha', 'recaptcha'].includes(challenge.type) ? window.location.origin : '*')
  }
  return (
    <>
      {!verified && !failed && <iframe ref={frame} title='CAPTCHA' sandbox={['turnstile', 'hcaptcha', 'recaptcha'].includes(challenge.type) ? 'allow-scripts allow-same-origin' : challenge.type === 'tianai' ? 'allow-scripts' : 'allow-scripts allow-popups'} src={local ? undefined : hosted} srcDoc={doc} onLoad={initFrame} style={{ width: '100%', height: challenge.type === 'turnstile' ? 140 : 360, border: 0, background: '#fff', borderRadius: 4 }} />}
      {verified && <span role='status'>{lang === 'zh' ? '已取得验证数据，等待服务端核验' : 'Verification data ready; server verification pending'}</span>}
      {failed && <Button block onClick={onRefresh}>{refreshLabel}</Button>}
    </>
  )
}
