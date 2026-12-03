import { turnstileErrorText } from './turnstile-errors.js'
import { useState } from 'react'
import { Button, Input } from 'antd'
import AltchaCaptcha from './altcha-captcha.jsx'
import CloudCaptcha from './cloud-captcha.jsx'
import NativeCaptcha from './native-captcha.jsx'
import TencentCaptcha from './tencent-captcha.jsx'
import GeeTestCaptcha from './geetest-captcha.jsx'
import { CheckCircleOutlined, LoadingOutlined, ReloadOutlined, CloseCircleOutlined, SafetyOutlined } from '@ant-design/icons'
import './captcha-group.styl'
import { providers } from './security-form-fields.js'

export function captchaParts (challenge) {
  if (!challenge || challenge.type === 'none') return []
  return challenge.type === 'multiple' ? challenge.challenges : [challenge]
}

export const answerKey = part => part.answerKey || part.type

export function partComplete (part, answers) {
  if (part.type === 'image') return typeof answers.image === 'string' && /^[A-HJ-NP-Z2-9]{5}$/i.test(answers.image)
  return Object.hasOwn(answers, answerKey(part)) && !!answers[answerKey(part)] && typeof answers[answerKey(part)] === 'object'
}

export function captchaComplete (challenge, answers) {
  const parts = captchaParts(challenge)
  return parts.length > 0 && parts.every(part => partComplete(part, answers))
}

export function captchaPayload (challenge, answers) {
  return challenge?.type === 'multiple' ? answers : answers[challenge?.answerKey || challenge?.type]
}

const tianaiNames = {
  SLIDER: ['Slider puzzle', '滑块拼图'],
  ROTATE: ['Rotation', '旋转验证'],
  CONCAT: ['Image reconstruction', '滑动还原'],
  WORD_IMAGE_CLICK: ['Word click', '文字点选'],
  POW: ['Proof of work', '工作量证明']
}
const names = Object.fromEntries(providers.map(([id, en, cn]) => [id, [en, cn]]))

export default function CaptchaGroup ({ challenge, answers, setAnswers, lang, onError, onRefresh, disabled, labels, mode, test = false, progress, allowRefresh = test }) {
  const parts = captchaParts(challenge).map(p => progress?.replacements?.[answerKey(p)] || p)
  const independent = !!progress && challenge?.type === 'multiple'
  const [imageDraft, setImageDraft] = useState('')
  const update = (type, value) => setAnswers(previous => ({ ...previous, [type]: value }))
  const reset = type => {
    setAnswers(previous => {
      const next = { ...previous }
      delete next[type]
      return next
    })
  }
  const error = (type, code) => {
    reset(type)
    if (independent) progress.markPartFailed?.(type, code)
    else onError(code)
  }
  return (
    <div className='plus-captcha-group'>
      {parts.length > 1 && (
        <div className='plus-captcha-progress' role='status'>{lang === 'zh' ? '必须完成全部验证码' : 'Complete every CAPTCHA'} · {(progress ? progress.verified.length : parts.filter(p => partComplete(p, answers)).length)}/{parts.length}</div>
      )}
      {progress?.failed
        ? <div className='plus-captcha-failed' role='alert'><CloseCircleOutlined /> {turnstileErrorText(progress.error, lang) || (lang === 'zh' ? '验证码错误或已过期，请刷新重试' : 'Verification failed or expired. Refresh to retry.')}</div>
        : parts.map(part => (
          <div key={part.id} className='plus-captcha-part'>
            {(test || parts.length > 1) && <div className='plus-captcha-name'>{names[part.type]?.[lang === 'zh' ? 1 : 0] || part.type}{part.type === 'tianai' && (part.challenge?.type || part.subtype) ? ' · ' + (tianaiNames[part.challenge?.type || part.subtype]?.[lang === 'zh' ? 1 : 0] || part.challenge?.type || part.subtype) : ''}</div>}
            {progress?.verified.includes(answerKey(part))
              ? <span className='plus-captcha-status plus-captcha-complete' role='status'><CheckCircleOutlined /> <span>{lang === 'zh' ? '验证成功' : 'Verification successful'}</span><small>{names[part.type]?.[lang === 'zh' ? 1 : 0]}</small></span>
              : progress?.pending === answerKey(part)
                ? <span className='plus-captcha-status plus-captcha-progress' role='status'><LoadingOutlined spin /> <span>{lang === 'zh' ? '正在验证…' : 'Verifying…'}</span><small>{names[part.type]?.[lang === 'zh' ? 1 : 0]}</small></span>
                : independent && progress.failedParts?.includes(answerKey(part))
                  ? (
                    <div className='plus-captcha-part-error' role='alert'>
                      <CloseCircleOutlined /> {turnstileErrorText(progress.partErrors?.[answerKey(part)], lang) || (progress.partErrors?.[answerKey(part)] && /^tencent-10[0-9]{2}$/.test(progress.partErrors[answerKey(part)]) ? (lang === 'zh' ? '腾讯 SDK 返回错误（' : 'Tencent SDK error (') + progress.partErrors[answerKey(part)].slice(8) + ')' : lang === 'zh' ? '此项验证失败或过期' : 'This verification failed or expired')}
                      <Button size='small' loading={progress.retrying === answerKey(part)} disabled={disabled || !!progress.pending || !!progress.retrying || progress.retryAt > Date.now()} onClick={() => { if (part.type === 'image') setImageDraft(''); progress.retryPart(answerKey(part)) }}>{lang === 'zh' ? '重试此项' : 'Retry this CAPTCHA'}</Button>
                      {progress.retryAt > Date.now() && <span>{lang === 'zh' ? '请求过于频繁，请稍后重试' : 'Rate limited; retry shortly'}</span>}
                    </div>
                    )
                  : part.deferred && part.type === 'tianai'
                    ? (
                      <button type='button' className='plus-tianai-waiting' disabled={disabled || !progress?.retryPart || !!progress?.pending || !!progress?.retrying || progress?.retryAt > Date.now()} onClick={() => progress.retryPart(answerKey(part))}>
                        <span className='plus-tianai-waiting-icon'>{progress?.retrying === answerKey(part) ? <LoadingOutlined spin /> : <SafetyOutlined />}</span>
                        <span className='plus-tianai-waiting-text'>{progress?.retrying === answerKey(part) ? (lang === 'zh' ? '正在加载验证…' : 'Loading verification…') : (lang === 'zh' ? '点击进行验证' : 'Click to verify')}</span>
                        <span className='plus-tianai-brand'><img alt='' src={window.et.basePath + '/plus-tianai/tac/images/logo.png'} /><small>TIANAI</small></span>
                      </button>
                      )
                    : part.type === 'image'
                      ? (
                        <div className='plus-character-row'>
                          <Input aria-label={lang === 'zh' ? '请输入图片中的字符' : 'Enter the characters in the image'} placeholder={lang === 'zh' ? '验证码' : 'Code'} value={progress ? imageDraft : answers.image || ''} maxLength={progress ? 32 : 5} autoComplete='off' spellCheck={false} disabled={disabled} onChange={e => progress ? setImageDraft(e.target.value) : update('image', e.target.value)} />
                          <button type='button' title={allowRefresh ? labels.refreshCaptcha : undefined} aria-label={allowRefresh ? labels.refreshCaptcha : (lang === 'zh' ? '字符验证码图片' : 'Character CAPTCHA image')} disabled={disabled || !allowRefresh} onClick={onRefresh}><img src={part.image} alt={lang === 'zh' ? '字符验证码图片' : 'Character CAPTCHA image'} /></button>
                          {progress && <Button size='small' aria-label={lang === 'zh' ? '核验字符验证码' : 'Verify characters'} disabled={disabled || !imageDraft.trim()} onClick={() => update('image', imageDraft)}>{lang === 'zh' ? '验证' : 'Verify'}</Button>}
                        </div>
                        )
                      : part.type === 'altcha'
                        ? <AltchaCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={() => error(answerKey(part))} />
                        : part.type === 'tencent'
                          ? <TencentCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={code => error(answerKey(part), code)} />
                          : part.type === 'geetest'
                            ? <GeeTestCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={code => error(answerKey(part), code)} />
                            : ['turnstile', 'hcaptcha', 'recaptcha'].includes(part.type)
                                ? <NativeCaptcha onReset={() => reset(answerKey(part))} challenge={part} lang={lang} mode={mode} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={code => error(answerKey(part), code)} refreshLabel={labels.refreshCaptcha} onRefresh={allowRefresh ? onRefresh : () => {}} />
                                : <CloudCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={code => error(answerKey(part), code)} verified={!!answers[answerKey(part)]} refreshLabel={labels.refreshCaptcha} onRefresh={allowRefresh ? onRefresh : () => {}} />}
          </div>
        ))}
      {allowRefresh && (progress || !(parts.length === 1 && parts[0].type === 'image')) && <Button type='link' size='small' className='plus-captcha-refresh' icon={<ReloadOutlined />} disabled={disabled} onClick={onRefresh}>{labels.refreshCaptcha}</Button>}
    </div>
  )
}
