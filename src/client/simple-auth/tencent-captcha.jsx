import { useEffect, useRef, useState } from 'react'
import { Spin } from 'antd'

let loadingSdk
function loadSdk () {
  window.__plusNativeCaptchaLoaded = true
  if (typeof window.TencentCaptcha === 'function') return Promise.resolve(window.TencentCaptcha)
  if (loadingSdk) return loadingSdk
  loadingSdk = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      clearTimeout(timer)
      script.remove()
      reject(new Error('Tencent SDK unavailable'))
    }
    const timer = setTimeout(fail, 15000)
    script.async = true
    script.src = 'https://turing.captcha.qcloud.com/TJCaptcha.js'
    script.onerror = fail
    script.onload = () => {
      if (typeof window.TencentCaptcha !== 'function') return fail()
      clearTimeout(timer)
      resolve(window.TencentCaptcha)
    }
    document.head.appendChild(script)
  }).catch(err => { loadingSdk = null; throw err })
  return loadingSdk
}
export default function TencentCaptcha ({ challenge, lang, disabled, onProof, onError }) {
  const [busy, setBusy] = useState(true)
  const root = useRef(null)
  const callbacks = useRef({ onProof, onError })
  callbacks.current = { onProof, onError }
  useEffect(() => {
    let disposed = false
    let settled = false
    let widget
    let timer
    const fail = code => {
      if (disposed || settled) return
      settled = true
      clearTimeout(timer)
      setBusy(false)
      callbacks.current.onError(code)
    }
    loadSdk().then(SDK => {
      if (disposed || !root.current) return
      widget = new SDK(root.current, challenge.captchaAppId, result => {
        if (disposed || settled) return
        const errorCode = Number(result?.errorCode)
        if (result?.ret !== 0 || result.errorCode || typeof result.ticket !== 'string' || result.ticket.startsWith('trerror') || typeof result.randstr !== 'string') {
          return fail(errorCode >= 1001 && errorCode <= 1099 && Number.isInteger(errorCode) ? 'tencent-' + errorCode : 'tencent-provider-error')
        }
        settled = true
        clearTimeout(timer)
        setBusy(false)
        callbacks.current.onProof({ ticket: result.ticket, randstr: result.randstr })
      }, {
        type: 'embed',
        logo: true,
        userLanguage: lang === 'zh' ? 'zh-cn' : 'en',
        ready: () => {
          clearTimeout(timer)
          if (!disposed && !settled) setBusy(false)
        }
      })
      timer = setTimeout(() => fail('tencent-1002'), 20000)
      widget.show()
    }).catch(() => fail('tencent-1001'))
    return () => {
      disposed = true
      clearTimeout(timer)
      try { widget?.destroy?.() } catch { /* provider already disposed */ }
    }
  }, [challenge, lang])
  return (
    <div className='plus-tencent-native' inert={disabled ? true : undefined}>
      {busy && <Spin size='small' />}
      <div className='plus-tencent-embed' ref={root} />
    </div>
  )
}
