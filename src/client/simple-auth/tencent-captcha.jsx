import { useEffect, useRef, useState } from 'react'
import { Button } from 'antd'
import { SafetyOutlined } from '@ant-design/icons'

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
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  const widget = useRef(null)
  const running = useRef(false)
  const callbacks = useRef({ onProof, onError })
  callbacks.current = { onProof, onError }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      try { widget.current?.destroy?.() } catch { /* provider already disposed */ }
    }
  }, [])
  const launch = async () => {
    if (disabled || failed || running.current) return
    running.current = true
    setBusy(true)
    const fail = code => {
      if (!alive.current) return
      running.current = false
      setBusy(false)
      setFailed(true)
      callbacks.current.onError(code)
    }
    try {
      const SDK = await loadSdk()
      if (!alive.current) return
      widget.current = new SDK(challenge.captchaAppId, result => {
        if (!alive.current || !running.current) return
        if (result?.ret === 2) {
          running.current = false
          setBusy(false)
          return
        }
        if (result?.ret !== 0 || result.errorCode || typeof result.ticket !== 'string' || result.ticket.startsWith('trerror') || typeof result.randstr !== 'string') return fail('provider-error')
        running.current = false
        setBusy(false)
        callbacks.current.onProof({ ticket: result.ticket, randstr: result.randstr })
      }, { userLanguage: lang === 'zh' ? 'zh-cn' : 'en' })
      widget.current.show()
    } catch { fail('script-error') }
  }
  return <Button aria-label={lang === 'zh' ? '腾讯云验证' : 'Tencent verification'} icon={<SafetyOutlined />} loading={busy} disabled={disabled || failed || busy} onClick={launch}>{lang === 'zh' ? '腾讯云验证' : 'Tencent verification'}</Button>
}
