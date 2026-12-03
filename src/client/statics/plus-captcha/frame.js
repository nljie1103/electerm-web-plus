/* global TencentCaptcha, turnstile, hcaptcha, grecaptcha, initGeetest4 */
/* Hosted CAPTCHA widget. No server secrets or login state are passed here. */
window.addEventListener('message', function init (event) {
  const config = event.data
  if (window.parent === window || event.source !== window.parent || event.origin !== window.location.origin ||
      !config || config.kind !== 'plus-captcha-init' || !['tencent', 'geetest', 'turnstile', 'hcaptcha', 'recaptcha'].includes(config.provider) ||
      typeof config.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(config.id) ||
      typeof config.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(config.nonce)) return
  window.removeEventListener('message', init)
  config.targetOrigin = event.origin
  const start = document.getElementById('start')
  const status = document.getElementById('status')
  start.textContent = config.language === 'zh' ? '开始验证' : 'Start verification'
  let settled = false
  const send = (kind, proof) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    start.disabled = true
    window.parent.postMessage({ nonce: config.nonce, kind, proof }, config.targetOrigin)
  }
  const fail = (code) => { status.textContent = config.language === 'zh' ? '验证加载失败，请刷新' : 'Verification unavailable; refresh'; send('error', typeof code === 'string' && /^(?:rate-limited|network-error|invalid-data|challenge-error|challenge-closed|challenge-expired|internal-error|script-error)$/.test(code) ? code : 'provider-error') }
  const ready = () => { if (!settled) { clearTimeout(timer); start.disabled = false } }
  const launch = fn => () => {
    if (settled) return
    try { fn() } catch { fail() }
  }
  const script = document.createElement('script')
  script.src = config.provider === 'tencent' ? 'https://turing.captcha.qcloud.com/TJCaptcha.js' : config.provider === 'turnstile' ? 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit' : config.provider === 'hcaptcha' ? 'https://js.hcaptcha.com/1/api.js?render=explicit&onload=plusHCaptchaReady' : config.provider === 'recaptcha' ? 'https://www.google.com/recaptcha/enterprise.js?onload=plusRecaptchaReady&render=explicit&hl=' + (config.language === 'zh' ? 'zh-CN' : 'en') : 'https://static.geetest.com/v4/gt4.js'
  script.onerror = fail
  const timer = setTimeout(fail, 15000)
  script.onload = () => {
    if (settled) return
    try {
      if (config.provider === 'tencent') {
        const captcha = new TencentCaptcha(config.id, res => {
          if (res && res.ret === 0 && !res.errorCode && typeof res.ticket === 'string' && !res.ticket.startsWith('trerror') && typeof res.randstr === 'string') {
            start.disabled = true; send('proof', { ticket: res.ticket, randstr: res.randstr })
          } else if (res && res.ret === 2) { start.disabled = false } else fail()
        }, { userLanguage: config.language === 'zh' ? 'zh-cn' : 'en' })
        start.onclick = launch(() => captcha.show())
        ready()
      } else if (config.provider === 'turnstile') {
        const root = document.createElement('div')
        document.body.appendChild(root)
        start.onclick = launch(() => {
          start.disabled = true
          turnstile.render(root, {
            sitekey: config.id,
            action: config.action,
            cData: config.cdata,
            language: config.language === 'zh' ? 'zh-cn' : 'en',
            callback: token => {
              if (typeof token !== 'string' || !token) return fail()
              send('proof', { token })
            },
            'error-callback': fail,
            'expired-callback': fail,
            'timeout-callback': fail
          })
        })
        ready()
      } else if (config.provider === 'hcaptcha') {
        const root = document.createElement('div')
        document.body.appendChild(root)
        start.onclick = launch(() => {
          start.disabled = true
          hcaptcha.render(root, {
            sitekey: config.id,
            hl: config.language === 'zh' ? 'zh-CN' : 'en',
            size: 'normal',
            callback: token => {
              if (typeof token !== 'string' || !token) return fail()
              send('proof', { token })
            },
            'error-callback': fail,
            'expired-callback': fail,
            'chalexpired-callback': fail
          })
        })
        if (typeof window.hcaptcha?.render === 'function') ready()
      } else if (config.provider === 'recaptcha') {
        const root = document.createElement('div')
        document.body.appendChild(root)
        start.onclick = launch(() => {
          start.disabled = true
          grecaptcha.enterprise.render(root, {
            sitekey: config.id,
            callback: token => {
              if (typeof token !== 'string' || !token) return fail()
              send('proof', { token })
            },
            'error-callback': fail,
            'expired-callback': fail
          })
        })
        if (typeof window.grecaptcha?.enterprise?.render === 'function') ready()
      } else if (config.provider === 'geetest') {
        initGeetest4({ captchaId: config.id, product: 'bind', protocol: 'https://', language: config.language === 'zh' ? 'zho' : 'eng' }, captcha => {
          captcha.onReady(ready)
          captcha.onSuccess(() => {
            const v = captcha.getValidate()
            if (!v) return fail()
            const proof = {}
            for (const k of ['lot_number', 'captcha_output', 'pass_token', 'gen_time']) {
              if (typeof v[k] !== 'string' || !v[k]) return fail()
              proof[k] = v[k]
            }
            start.disabled = true; send('proof', proof)
          })
          captcha.onError(fail)
          start.onclick = launch(() => captcha.showCaptcha())
        })
      } else fail()
    } catch { fail() }
  }
  if (config.provider === 'hcaptcha') window.plusHCaptchaReady = () => { if (typeof start.onclick === 'function') ready() }
  if (config.provider === 'recaptcha') window.plusRecaptchaReady = () => { if (typeof start.onclick === 'function') ready() }
  document.head.appendChild(script)
})
