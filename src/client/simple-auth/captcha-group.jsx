import { Button, Input } from 'antd'
import AltchaCaptcha from './altcha-captcha.jsx'
import CloudCaptcha from './cloud-captcha.jsx'

export function captchaParts (challenge) {
  if (!challenge || challenge.type === 'none') return []
  return challenge.type === 'multiple' ? challenge.challenges : [challenge]
}

const answerKey = part => part.answerKey || part.type

function partComplete (part, answers) {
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
const names = {
  image: ['Character CAPTCHA', '字符验证码'],
  altcha: ['ALTCHA', 'ALTCHA 工作量证明'],
  hcaptcha: ['hCaptcha', 'hCaptcha'],
  recaptcha: ['Google reCAPTCHA', 'Google reCAPTCHA'],
  tianai: ['Tianai', '天爱'],
  tencent: ['Tencent', '腾讯'],
  geetest: ['GeeTest', '极验'],
  turnstile: ['Cloudflare Turnstile', 'Cloudflare Turnstile']
}

export default function CaptchaGroup ({ challenge, answers, setAnswers, lang, onError, onRefresh, disabled, labels }) {
  const parts = captchaParts(challenge)
  const update = (type, value) => setAnswers(previous => ({ ...previous, [type]: value }))
  const error = type => {
    setAnswers(previous => {
      const next = { ...previous }
      delete next[type]
      return next
    })
    onError()
  }
  return (
    <div className='login-verification' style={{ width: '100%' }}>
      {parts.length > 1 && (
        <div role='status'>{lang === 'zh' ? '必须完成全部验证码' : 'Complete every CAPTCHA'} · {parts.filter(p => partComplete(p, answers)).length}/{parts.length}</div>
      )}
      {parts.map(part => (
        <div key={part.id} style={{ marginBottom: 10, width: '100%' }}>
          <div style={{ fontWeight: 500 }}>{names[part.type]?.[lang === 'zh' ? 1 : 0] || part.type}{part.type === 'tianai' && part.challenge?.type ? ' · ' + (tianaiNames[part.challenge.type]?.[lang === 'zh' ? 1 : 0] || part.challenge.type) : ''}</div>
          {part.type === 'image'
            ? (
              <>
                <img src={part.image} alt={lang === 'zh' ? '字符验证码图片' : 'Character CAPTCHA image'} style={{ display: 'block', width: 200, maxWidth: '100%', height: 'auto', margin: '8px auto', borderRadius: 4 }} />
                <Input aria-label={lang === 'zh' ? '请输入图片中的字符' : 'Enter the characters in the image'} placeholder={lang === 'zh' ? '请输入图片中的字符' : 'Enter the characters in the image'} value={answers.image || ''} maxLength={5} autoComplete='off' spellCheck={false} disabled={disabled} onChange={e => update('image', e.target.value)} />
              </>
              )
            : part.type === 'altcha'
              ? <AltchaCaptcha challenge={part} lang={lang} disabled={disabled} onProof={proof => update(answerKey(part), proof)} onError={() => error(answerKey(part))} />
              : <CloudCaptcha challenge={part} lang={lang} onProof={proof => update(answerKey(part), proof)} onError={() => error(answerKey(part))} verified={!!answers[answerKey(part)]} refreshLabel={labels.refreshCaptcha} onRefresh={onRefresh} />}
        </div>
      ))}
      <Button block disabled={disabled} onClick={onRefresh}>{labels.refreshCaptcha}</Button>
    </div>
  )
}
