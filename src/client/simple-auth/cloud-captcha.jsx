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

script.src = config.provider === 'tianai' ? new URL('js/tac.min.js', config.assetBase).href : config.provider === 'tencent' ? 'https://turing.captcha.qcloud.com/TJCaptcha.js' : config.provider === 'turnstile' ? 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit' : config.provider === 'hcaptcha' ? 'https://js.hcaptcha.com/1/api.js?render=explicit&onload=plusHCaptchaReady' : config.provider === 'recaptcha' ? 'https://www.google.com/recaptcha/enterprise.js?onload=plusRecaptchaReady&render=explicit&hl=' + (config.language === 'zh' ? 'zh-CN' : 'en') : 'https://static.geetest.com/v4/gt4.js';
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
    } else if (config.provider === 'tencent') {
      const captcha = new TencentCaptcha(config.id, res => {
        if (res && res.ret === 0 && typeof res.ticket === 'string' && !res.ticket.startsWith('trerror') && typeof res.randstr === 'string') {
          start.disabled = true; send('proof', {ticket: res.ticket, randstr: res.randstr});
        } else if (res && res.ret === 0) fail();
      }, {});
      start.onclick = launch(() => captcha.show());
      ready();
    } else if (config.provider === 'turnstile') {
      const root = document.createElement('div');
      document.body.appendChild(root);
      start.onclick = launch(() => {
        start.disabled = true;
        turnstile.render(root, {
          sitekey: config.id, action: config.action, cData: config.cdata,
          language: config.language === 'zh' ? 'zh-cn' : 'en',
          callback: token => {
            if (typeof token !== 'string' || !token) return fail();
            send('proof', {token});
          },
          'error-callback': fail,
          'expired-callback': fail,
          'timeout-callback': fail
        });
      });
      ready();
    } else if (config.provider === 'hcaptcha') {
      const root = document.createElement('div');
      document.body.appendChild(root);
      start.onclick = launch(() => {
        start.disabled = true;
        hcaptcha.render(root, {
          sitekey: config.id,
          hl: config.language === 'zh' ? 'zh-CN' : 'en',
          callback: token => {
            if (typeof token !== 'string' || !token) return fail();
            send('proof', {token});
          },
          'error-callback': fail,
          'expired-callback': fail,
          'chalexpired-callback': fail
        });
      });
      if (typeof window.hcaptcha?.render === 'function') ready();
    } else if (config.provider === 'recaptcha') {
      const root = document.createElement('div');
      document.body.appendChild(root);
      start.onclick = launch(() => {
        start.disabled = true;
        grecaptcha.enterprise.render(root, {
          sitekey: config.id, action: config.action,
          callback: token => {
            if (typeof token !== 'string' || !token) return fail();
            send('proof', {token});
          },
          'error-callback': fail,
          'expired-callback': fail
        });
      });
      if (typeof window.grecaptcha?.enterprise?.render === 'function') ready();
    } else if (config.provider === 'geetest') {
      initGeetest4({captchaId: config.id, product: 'bind', protocol: 'https://', language: config.language === 'zh' ? 'zho' : 'eng'}, captcha => {
        captcha.onReady(ready);
        captcha.onSuccess(() => {
          const v = captcha.getValidate();
          if (!v) return fail();
          const proof = {};
          for (const k of ['lot_number','captcha_output','pass_token','gen_time']) {
            if (typeof v[k] !== 'string' || !v[k]) return fail();
            proof[k] = v[k];
          }
          start.disabled = true; send('proof', proof);
        });
        captcha.onError(fail);
        start.onclick = launch(() => captcha.showCaptcha());
      });
    } else fail();
  } catch { fail(); }
};
if (config.provider === 'hcaptcha') window.plusHCaptchaReady = () => { if (typeof start.onclick === 'function') ready(); };
if (config.provider === 'recaptcha') window.plusRecaptchaReady = () => { if (typeof start.onclick === 'function') ready(); };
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
        handlers.current.onError()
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
  const doc = useMemo(() => frameDocument(challenge, nonce, lang), [challenge, nonce, lang])
  return (
    <>
      {!verified && !failed && <iframe ref={frame} title='CAPTCHA' sandbox={['turnstile', 'hcaptcha', 'recaptcha'].includes(challenge.type) ? 'allow-scripts allow-same-origin' : challenge.type === 'tianai' ? 'allow-scripts' : 'allow-scripts allow-popups'} srcDoc={doc} style={{ width: '100%', height: challenge.type === 'turnstile' ? 140 : 360, border: 0, background: '#fff', borderRadius: 4 }} />}
      {verified && <span role='status'>{lang === 'zh' ? '已提交验证数据，请登录' : 'Verification data ready; sign in'}</span>}
      {failed && <Button block onClick={onRefresh}>{refreshLabel}</Button>}
    </>
  )
}
