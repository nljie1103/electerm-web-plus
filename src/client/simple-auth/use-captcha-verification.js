import { useEffect, useRef, useState } from 'react'
import { captchaParts, answerKey, partComplete } from './captcha-group.jsx'

export default function useCaptchaVerification (challenge, answers, onFailure, onWaitingExpired) {
  const [progress, setProgress] = useState({ id: null, verified: [], pending: null, failed: false, receipt: null, expires: 0 })
  const active = useRef(null)
  const callbacks = useRef(onFailure)
  callbacks.current = { onFailure, onWaitingExpired }
  const id = challenge?.id
  useEffect(() => {
    const verified = Array.isArray(challenge?.verifiedParts) ? challenge.verifiedParts : []
    const ttl = Math.min(120000, Math.max(0, challenge?.expiresInMs ?? 120000))
    const receipt = typeof challenge?.receipt === 'string' && /^[a-f0-9]{64}$/.test(challenge.receipt) && verified.length === captchaParts(challenge).length ? challenge.receipt : null
    const instance = { id, waiting: challenge?.waiting === true, verified, pending: null, failed: false, receipt, expires: id ? Date.now() + ttl : 0, disposed: false }
    if (id && !challenge?.waiting) {
      instance.timer = setTimeout(() => {
        if (instance.disposed) return
        instance.failed = true
        instance.receipt = null
        instance.verified = []
        instance.pending = null
        setProgress({ ...instance })
      }, ttl)
    }
    active.current = instance
    setProgress({ ...instance })
    return () => {
      instance.disposed = true
      clearTimeout(instance.timer)
    }
  }, [id])
  useEffect(() => {
    const instance = active.current
    if (!id || !instance || instance.id !== id || instance.disposed || instance.failed || instance.pending || instance.receipt) return
    const part = captchaParts(challenge).find(part => !instance.verified.includes(answerKey(part)) && (part.type === 'image' ? typeof answers.image === 'string' && answers.image.length > 0 : partComplete(part, answers)))
    if (!part) return
    const key = answerKey(part)
    const wasWaiting = instance.waiting
    instance.waiting = false
    instance.pending = key
    setProgress({ ...instance })
    const fail = () => {
      if (instance.disposed) return
      instance.pending = null
      instance.failed = true
      instance.verified = []
      clearTimeout(instance.timer)
      instance.receipt = null
      setProgress({ ...instance })
      callbacks.current.onFailure()
    }
    async function verify () {
      try {
        const response = await fetch(window.et.url('/api/login-captcha/verify'), {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ captchaId: id, part: key, proof: answers[key], ...(wasWaiting ? { waiting: true } : {}) })
        })
        if (response.status === 410 && wasWaiting && !instance.disposed) {
          fail()
          callbacks.current.onWaitingExpired?.()
          return
        }
        if (!response.ok) throw new Error('CAPTCHA rejected')
        const result = await response.json()
        if (instance.disposed || instance.failed) return
        if (result.verified !== key) throw new Error('Unexpected CAPTCHA result')
        instance.verified = [...instance.verified, key]
        instance.pending = null
        if (!(result.expiresInMs > 0 && result.expiresInMs <= 120000)) throw new Error('Expired CAPTCHA')
        instance.expires = Date.now() + result.expiresInMs
        clearTimeout(instance.timer)
        instance.timer = setTimeout(fail, result.expiresInMs)
        if (instance.verified.length === captchaParts(challenge).length) {
          if (typeof result.receipt !== 'string' || !/^[a-f0-9]{64}$/.test(result.receipt) || !(result.expiresInMs > 0)) throw new Error('Missing CAPTCHA receipt')
          instance.receipt = result.receipt
        }
        setProgress({ ...instance })
      } catch { fail() }
    }
    verify()
  }, [challenge, answers, progress])
  return progress.id === id ? progress : { verified: [], pending: null, failed: false, receipt: null, expires: 0 }
}
