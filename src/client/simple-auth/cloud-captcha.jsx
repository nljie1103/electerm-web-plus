import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from 'antd'

// Third-party JS runs only in an opaque-origin iframe, never in the
// authenticated terminal page. Providers must be tested with real app IDs
// before treating this preview as production-ready.
function frameDocument (challenge, nonce, language) {
  const config = JSON.stringify({
    provider: challenge.type,
    id: challenge.captchaAppId || challenge.captchaId,
    nonce,
    language
  }).replace(/</g, '\\u003c')
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:14px system-ui;margin:8px;text-align:center}button{padding:9px 16px;cursor:pointer}</style></head><body><button id="start" disabled></button><p id="status" role="status"></p><script>
const config = ${config};
const start = document.getElementById('start');
const status = document.getElementById('status');
start.textContent = config.language === 'zh' ? '开始验证' : 'Start verification';
const send = (kind, proof) => parent.postMessage({nonce: config.nonce, kind, proof}, '*');
const fail = () => { status.textContent = config.language === 'zh' ? '验证加载失败，请刷新' : 'Verification unavailable; refresh'; send('error'); };
const script = document.createElement('script');
script.src = config.provider === 'tencent' ? 'https://turing.captcha.qcloud.com/TJCaptcha.js' : 'https://static.geetest.com/v4/gt4.js';
script.onerror = fail;
const timer = setTimeout(fail, 15000);
script.onload = () => {
  try {
    if (config.provider === 'tencent') {
      const captcha = new TencentCaptcha(config.id, res => {
        if (res && res.ret === 0 && typeof res.ticket === 'string' && !res.ticket.startsWith('trerror') && typeof res.randstr === 'string') {
          start.disabled = true; send('proof', {ticket: res.ticket, randstr: res.randstr});
        } else if (res && res.ret === 0) fail();
      }, {});
      start.onclick = () => captcha.show();
      clearTimeout(timer);
      start.disabled = false;
    } else {
      initGeetest4({captchaId: config.id, product: 'bind', protocol: 'https://', language: config.language === 'zh' ? 'zho' : 'eng'}, captcha => {
        captcha.onReady(() => {clearTimeout(timer); start.disabled = false;});
        captcha.onSuccess(() => {
          const v = captcha.getValidate();
          if (!v) return fail();
          const proof = {};
          for (const k of ['lot_number','captcha_output','pass_token','gen_time']) proof[k] = v[k];
          start.disabled = true; send('proof', proof);
        });
        captcha.onError(fail);
        start.onclick = () => captcha.showCaptcha();
      });
    }
  } catch { fail(); }
};
document.head.appendChild(script);
</script></body></html>`
}

export default function CloudCaptcha ({ challenge, lang, onProof, onError, verified, refreshLabel, onRefresh }) {
  const frame = useRef(null)
  const nonce = useMemo(() => Array.from(window.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(''), [challenge.id])
  const [failed, setFailed] = useState(false)
  const handlers = useRef({ onProof, onError })
  handlers.current = { onProof, onError }
  useEffect(() => {
    setFailed(false)
    const receive = event => {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null' || event.data?.nonce !== nonce) return
      if (event.data.kind === 'error') {
        setFailed(true)
        handlers.current.onError()
      } else if (event.data.kind === 'proof' && event.data.proof && typeof event.data.proof === 'object') {
        handlers.current.onProof(event.data.proof)
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [nonce])
  const doc = useMemo(() => frameDocument(challenge, nonce, lang), [challenge, nonce, lang])
  return (
    <>
      {!verified && !failed && <iframe ref={frame} title='CAPTCHA' sandbox='allow-scripts allow-popups' srcDoc={doc} style={{ width: '100%', height: 360, border: 0, background: '#fff', borderRadius: 4 }} />}
      {verified && <span role='status'>{lang === 'zh' ? '验证已完成，请登录' : 'Verification ready; sign in'}</span>}
      {failed && <Button block onClick={onRefresh}>{refreshLabel}</Button>}
    </>
  )
}
