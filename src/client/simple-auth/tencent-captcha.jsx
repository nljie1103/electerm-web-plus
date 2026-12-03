import { useEffect, useRef, useState } from 'react'
import { Spin } from 'antd'

let loadingSdk
let loadedRegion
function loadSdk (region) {
  window.__plusNativeCaptchaLoaded = true
  if (!['cn', 'intl'].includes(region)) return Promise.reject(new Error('Invalid Tencent region'))
  if (loadedRegion && loadedRegion !== region) return Promise.reject(new Error('tencent-region-reload'))
  if (loadedRegion === region && typeof window.TencentCaptcha === 'function') return Promise.resolve(window.TencentCaptcha)
  if (loadingSdk) return loadingSdk
  loadedRegion = region
  loadingSdk = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      clearTimeout(timer)
      script.remove()
      reject(new Error('Tencent SDK unavailable'))
    }
    const timer = setTimeout(fail, 15000)
    script.async = true
    script.src = region === 'intl' ? 'https://ca.turing.captcha.qcloud.com/TJNCaptcha-global.js' : 'https://turing.captcha.qcloud.com/TJCaptcha.js'
    script.onerror = fail
    script.onload = () => {
      if (typeof window.TencentCaptcha !== 'function') return fail()
      clearTimeout(timer)
      resolve(window.TencentCaptcha)
    }
    document.head.appendChild(script)
  }).catch(err => { loadingSdk = null; loadedRegion = null; throw err })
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
    let watcher
    let shown = false
    const ready = () => {
      if (disposed || settled) return
      shown = true
      clearTimeout(timer)
      clearInterval(watcher)
      setBusy(false)
    }
    const checkVisible = () => {
      const host = root.current
      if (!host) return false
      // An embedded waiting control can be visible before the SDK fires ready.
      // This only ends the loading indicator; never establishes proof.
      const visible = [...host.querySelectorAll('iframe, button, [role="button"]')].some(el => {
        const rect = el.getBoundingClientRect()
        const style = window.getComputedStyle(el)
        return rect.width >= 40 && rect.height >= 20 && style.display !== 'none' && style.visibility !== 'hidden'
      })
      if (visible) ready()
      return visible
    }
    const fail = code => {
      if (disposed || settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(watcher)
      setBusy(false)
      callbacks.current.onError(code)
    }
    loadSdk(challenge.tencentRegion ?? 'cn').then(SDK => {
      if (disposed || !root.current) return
      timer = setTimeout(() => { if (!shown && !checkVisible()) fail('tencent-load-timeout') }, 20000)
      watcher = setInterval(checkVisible, 200)
      widget = new SDK(root.current, challenge.captchaAppId, result => {
        if (disposed || settled) return
        const errorCode = Number(result?.errorCode)
        if (result?.ret !== 0 || result.errorCode || typeof result.ticket !== 'string' || result.ticket.startsWith('trerror') || typeof result.randstr !== 'string') {
          return fail(errorCode >= 1001 && errorCode <= 1099 && Number.isInteger(errorCode) ? 'tencent-' + errorCode : 'tencent-provider-error')
        }
        settled = true
        clearTimeout(timer)
        clearInterval(watcher)
        setBusy(false)
        callbacks.current.onProof({ ticket: result.ticket, randstr: result.randstr })
      }, {
        type: 'embed',
        enableAutoCheck: false,
        userLanguage: lang === 'zh' ? 'zh-cn' : 'en',
        ready
      })
      widget.show()
    }).catch(err => fail(err.message === 'tencent-region-reload' ? err.message : 'tencent-1001'))
    return () => {
      disposed = true
      clearTimeout(timer)
      clearInterval(watcher)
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
