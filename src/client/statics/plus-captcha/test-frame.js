/* Commercial SDKs run in a sandboxed or dedicated-origin document. No API bridge, secrets or session data. */
(() => {
  const specs = {
    tencent: c => c.tencentRegion === 'intl' ? 'https://ca.turing.captcha.qcloud.com/TJNCaptcha-global.js' : 'https://turing.captcha.qcloud.com/TJCaptcha.js',
    geetest: () => 'https://static.geetest.com/v4/gt4.js',
    turnstile: () => 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=plusTestReady',
    hcaptcha: () => 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off&onload=plusTestReady',
    recaptcha: c => 'https://www.google.com/recaptcha/enterprise.js?render=explicit&onload=plusTestReady&hl=' + (c.lang === 'zh' ? 'zh-CN' : 'en')
  }
  const dedicatedParent = document.querySelector?.('meta[name="plus-test-parent-origin"]')?.content
  const dedicatedProvider = document.querySelector?.('meta[name="plus-test-provider"]')?.content
  const expectedParent = dedicatedParent || location.origin
  window.addEventListener('message', function init (event) {
    const c = event.data
    if (window.parent === window || event.source !== window.parent || event.origin !== expectedParent ||
        c?.kind !== 'plus-isolated-test-init' || !Object.hasOwn(specs, c.provider) || (dedicatedParent && c.provider !== dedicatedProvider) ||
        !/^[a-f0-9]{32}$/.test(c.nonce) || typeof c.id !== 'string' || !c.id || c.id.length > 256) return
    window.removeEventListener('message', init)
    const parentOrigin = event.origin
    const root = document.getElementById('widget')
    const status = document.getElementById('status')
    const start = document.getElementById('start')
    status.textContent = c.lang === 'zh' ? '正在加载验证…' : 'Loading verification…'
    let settled = false
    let rendered = false
    const send = (kind, proof, code) => window.parent.postMessage({ kind, nonce: c.nonce, proof, code }, parentOrigin)
    const fail = (code = 'challenge-error') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      start.disabled = true
      send('error', undefined, typeof code === 'string' ? code : 'challenge-error')
    }
    const ready = () => { if (settled) return; clearTimeout(timer); status.textContent = ''; send('ready') }
    const openButton = launch => {
      start.textContent = c.lang === 'zh' ? '开始验证' : 'Start verification'
      start.hidden = false
      start.disabled = false
      start.onclick = () => {
        if (settled) return
        try { launch() } catch (error) { fail(error?.name === 'SecurityError' ? 'isolated-origin-unsupported' : 'challenge-error') }
      }
    }
    const sdkError = error => {
      if (error?.name === 'SecurityError') return 'isolated-origin-unsupported'
      return c.provider === 'recaptcha' ? 'recaptcha-widget-error' : 'challenge-error'
    }
    const proof = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      send('proof', value)
    }
    const token = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 ? proof({ token: value }) : fail()
    const render = () => {
      if (settled || rendered) return
      try {
        if (c.provider === 'tencent') {
          if (typeof window.TencentCaptcha !== 'function') return
          rendered = true
          const captcha = new window.TencentCaptcha(c.id, result => {
            if (result?.ret === 2) return fail('challenge-closed')
            if (result?.ret !== 0 || result.errorCode || typeof result.ticket !== 'string' || result.ticket.startsWith('trerror') || typeof result.randstr !== 'string') {
              const code = Number(result?.errorCode)
              return fail(Number.isInteger(code) && code >= 1001 && code <= 1099 ? 'tencent-' + code : 'tencent-provider-error')
            }
            proof({ ticket: result.ticket, randstr: result.randstr })
          }, { enableAutoCheck: false, userLanguage: c.lang === 'zh' ? 'zh-cn' : 'en' })
          openButton(() => captcha.show())
          ready()
        } else if (c.provider === 'geetest') {
          if (typeof window.initGeetest4 !== 'function') return
          rendered = true
          window.initGeetest4({ captchaId: c.id, product: dedicatedParent ? 'popup' : 'bind', protocol: 'https://', language: c.lang === 'zh' ? 'zho' : 'eng' }, captcha => {
            captcha.onError(() => fail('geetest-widget-error'))
            captcha.onClose(() => fail('challenge-closed'))
            captcha.onSuccess(() => {
              const v = captcha.getValidate()
              const p = {}
              for (const key of ['lot_number', 'captcha_output', 'pass_token', 'gen_time']) {
                if (typeof v?.[key] !== 'string' || !v[key]) return fail()
                p[key] = v[key]
              }
              proof(p)
            })
            captcha.onReady(() => {
              if (settled) return
              if (!dedicatedParent) openButton(() => captcha.showCaptcha())
              ready()
            })
            if (dedicatedParent) captcha.appendTo(root)
          })
        } else {
          const api = c.provider === 'turnstile' ? window.turnstile : c.provider === 'hcaptcha' ? window.hcaptcha : window.grecaptcha?.enterprise
          if (typeof api?.render !== 'function') return
          rendered = true
          const options = { sitekey: c.id, theme: c.mode === 'dark' ? 'dark' : 'light', callback: token, 'error-callback': () => fail('challenge-error'), 'expired-callback': () => fail('challenge-expired') }
          if (c.provider === 'turnstile') Object.assign(options, { action: c.action, cData: c.cdata, language: c.lang === 'zh' ? 'zh-cn' : 'en', size: 'flexible', retry: 'never', 'error-callback': code => { fail(/^\d{6}$/.test(String(code)) ? 'turnstile-sdk-' + code : 'turnstile-widget-error'); return true }, 'timeout-callback': () => fail('turnstile-timeout'), 'unsupported-callback': () => fail('turnstile-unsupported') })
          if (c.provider === 'hcaptcha') Object.assign(options, { hl: c.lang === 'zh' ? 'zh-CN' : 'en', size: innerWidth < 310 ? 'compact' : 'normal', 'chalexpired-callback': fail })
          if (c.provider === 'recaptcha') Object.assign(options, { size: innerWidth < 310 ? 'compact' : 'normal', action: 'LOGIN' })
          api.render(root, options)
          ready()
        }
      } catch (error) { fail(sdkError(error)) }
    }
    const timer = setTimeout(() => fail('sdk-timeout'), 20000)
    window.addEventListener('error', event => {
      if (event.error?.name === 'SecurityError') fail('isolated-origin-unsupported')
    })
    window.addEventListener('unhandledrejection', event => {
      if (event.reason?.name === 'SecurityError') fail('isolated-origin-unsupported')
    })
    window.plusTestReady = render
    const script = document.createElement('script')
    script.async = true
    script.src = specs[c.provider](c)
    script.onerror = () => fail('sdk-unavailable')
    // Google's enterprise callback signals full SDK readiness; script load
    // alone can precede initialization. The other explicit SDKs use the
    // same callback, while Tencent/GeeTest expose their constructors on load.
    script.onload = () => {
      if (c.provider !== 'recaptcha') render()
      else if (typeof window.grecaptcha?.enterprise?.ready === 'function') {
        try { window.grecaptcha.enterprise.ready(render) } catch (error) { fail(sdkError(error)) }
      }
    }
    document.head.appendChild(script)
  })
  document.documentElement.dataset.testFrameReady = 'true'
})()
