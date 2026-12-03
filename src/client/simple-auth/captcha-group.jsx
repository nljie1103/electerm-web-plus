import { Button, Input } from 'antd'
import CloudCaptcha from './cloud-captcha.jsx'

export function captchaParts (challenge) {
  if (!challenge || challenge.type === 'none') return []
  return challenge.type === 'multiple' ? challenge.challenges : [challenge]
}

const answerKey = part => part.answerKey || part.type

function partComplete (part, answers) {
  return Object.hasOwn(answers, answerKey(part)) &&
    (part.type === 'image'
      ? typeof answers.image === 'string' && answers.image.trim().length === 5
      : part.type === 'slider'
        ? Number.isInteger(answers.slider)
        : !!answers[answerKey(part)] && typeof answers[answerKey(part)] === 'object')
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
  slider: ['Local slider', '本地滑块'],
  tianai: ['Tianai', '天爱'],
  tencent: ['Tencent', '腾讯'],
  geetest: ['GeeTest', '极验'],
  turnstile: ['Cloudflare Turnstile', 'Cloudflare Turnstile']
}

export default function CaptchaGroup ({ challenge, answers, setAnswers, lang, onError, onRefresh, onSubmit, disabled, labels }) {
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
                <img className='login-captcha-image' src={part.image} alt={labels.captchaLabel} />
                <Input aria-label={labels.captchaLabel} placeholder={labels.captchaLabel} value={answers.image || ''} autoComplete='off' maxLength={5} disabled={disabled} onChange={e => update('image', e.target.value)} onPressEnter={onSubmit} />
              </>
              )
            : part.type === 'slider'
              ? (
                <>
                  <div className='login-captcha-puzzle' style={{ aspectRatio: part.width / part.height }}>
                    <img src={part.image} alt={labels.sliderLabel} />
                    <img className='login-captcha-piece' src={part.piece} alt='' style={{ left: (100 * Number(answers.slider || 0) / part.width) + '%', top: (100 * part.top / part.height) + '%', width: (100 * part.pieceWidth / part.width) + '%' }} />
                  </div>
                  <input type='range' aria-label={labels.sliderLabel} min={0} max={part.width - part.pieceWidth} value={answers.slider || 0} disabled={disabled} onChange={e => update('slider', Number(e.target.value))} />
                </>
                )
              : <CloudCaptcha challenge={part} lang={lang} onProof={proof => update(answerKey(part), proof)} onError={() => error(answerKey(part))} verified={!!answers[answerKey(part)]} refreshLabel={labels.refreshCaptcha} onRefresh={onRefresh} />}
        </div>
      ))}
      <Button block disabled={disabled} onClick={onRefresh}>{labels.refreshCaptcha}</Button>
    </div>
  )
}
