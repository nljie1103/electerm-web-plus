import { Button, Input } from 'antd'
import AltchaCaptcha from './altcha-captcha.jsx'
import CloudCaptcha from './cloud-captcha.jsx'
import NativeCaptcha from './native-captcha.jsx'
import { CheckCircleOutlined, LoadingOutlined, ReloadOutlined, CloseCircleOutlined } from '@ant-design/icons'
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

export default function CaptchaGroup ({ challenge, answers, setAnswers, lang, onError, onRefresh, disabled, labels, mode, test = false, progress }) {
  const parts = captchaParts(challenge)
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
    onError(code)
  }
  return (
    <div className='plus-captcha-group'>
      {parts.length > 1 && (
        <div className='plus-captcha-progress' role='status'>{lang === 'zh' ? '必须完成全部验证码' : 'Complete every CAPTCHA'} · {(progress ? progress.verified.length : parts.filter(p => partComplete(p, answers)).length)}/{parts.length}</div>
      )}
      {progress?.failed
        ? <div className='plus-captcha-failed' role='alert'><CloseCircleOutlined /> {lang === 'zh' ? '验证码错误或已过期，请刷新重试' : 'Verification failed or expired. Refresh to retry.'}</div>
        : parts.map(part => (
          <div key={part.id} className='plus-captcha-part'>
            {(test || parts.length > 1) && <div className='plus-captcha-name'>{names[part.type]?.[lang === 'zh' ? 1 : 0] || part.type}{part.type === 'tianai' && part.challenge?.type ? ' · ' + (tianaiNames[part.challenge.type]?.[lang === 'zh' ? 1 : 0] || part.challenge.type) : ''}</div>}
            {progress?.verified.includes(answerKey(part))
              ? <span className='plus-captcha-complete' role='status'><CheckCircleOutlined /> {lang === 'zh' ? '验证成功' : 'Verification successful'}</span>
              : progress?.pending === answerKey(part)
                ? <span className='plus-captcha-progress' role='status'><LoadingOutlined spin /> {lang === 'zh' ? '正在验证…' : 'Verifying…'}</span>
                : part.type === 'image'
                  ? (
                    <div className='plus-character-row'>
                      <Input aria-label={lang === 'zh' ? '请输入图片中的字符' : 'Enter the characters in the image'} placeholder={lang === 'zh' ? '验证码' : 'Code'} value={answers.image || ''} maxLength={5} autoComplete='off' spellCheck={false} disabled={disabled} onChange={e => update('image', e.target.value)} />
                      <button type='button' title={labels.refreshCaptcha} aria-label={labels.refreshCaptcha} disabled={disabled} onClick={onRefresh}><img src={part.image} alt={lang === 'zh' ? '字符验证码图片' : 'Character CAPTCHA image'} /></button>
                    </div>
                    )
                  : part.type === 'altcha'
                    ? <AltchaCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={() => error(answerKey(part))} />
                    : ['turnstile', 'hcaptcha', 'recaptcha'].includes(part.type)
                        ? <NativeCaptcha onReset={() => reset(answerKey(part))} challenge={part} lang={lang} mode={mode} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={code => error(answerKey(part), code)} refreshLabel={labels.refreshCaptcha} onRefresh={onRefresh} />
                        : <CloudCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={code => error(answerKey(part), code)} verified={!!answers[answerKey(part)]} refreshLabel={labels.refreshCaptcha} onRefresh={onRefresh} />}
          </div>
        ))}
      {(progress?.failed || progress?.verified.length || progress?.pending || !(parts.length === 1 && parts[0].type === 'image')) && <Button type='link' size='small' className='plus-captcha-refresh' icon={<ReloadOutlined />} disabled={disabled} onClick={onRefresh}>{labels.refreshCaptcha}</Button>}
    </div>
  )
}
