/**
 * 로그인·가입(명세 1절 시나리오 1: Supabase Auth, 본인 1계정). 이메일·비밀번호.
 * 화면 기준: BANB-74 시안 B(브랜드형) 최종 기준 — 초록 지도 히어로 + 아래 폼 시트(데스크톱은 히어로에 겹친 카드).
 * 입력 오류는 필드 아래, 서버 응답 오류는 폼 위 배너. 가입 완료는 폼을 대체하는 완료 화면.
 */
import { Calculator, Check, CircleAlert, Eye, EyeOff, Info, LoaderCircle, MailCheck, MapIcon, Star } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Banner } from '../components/ui'
import {
  AUTH_ERROR_MESSAGES,
  FIELD_MESSAGES,
  PASSWORD_MIN_LENGTH,
  RESEND_COOLDOWN_SEC,
  cooldownLeft,
  hasFieldErrors,
  validateAuthForm,
  type AuthErrorKind,
  type AuthMode,
  type FieldErrors,
} from '../lib/authForm'
import { LOGOUT_TEXT } from '../lib/logoutFlow'
import { AuthFailure, RepoError, resendSignupEmail, signIn, signUp } from '../lib/repo'

/** 서버 오류 배너. 'repo' 는 설정 누락 등 저장소 모듈이 직접 만든 문구. */
type ServerError = { kind: AuthErrorKind } | { kind: 'repo'; message: string }

function toServerError(err: unknown): ServerError {
  if (err instanceof AuthFailure) return { kind: err.kind }
  if (err instanceof RepoError) return { kind: 'repo', message: err.message }
  return { kind: 'other' }
}

function serverMessage(e: ServerError): string {
  return e.kind === 'repo' ? e.message : AUTH_ERROR_MESSAGES[e.kind]
}

interface LoginScreenProps {
  /** 계정 카드의 [로그아웃]으로 막 나왔으면 true → 로그인 모드 위에 "로그아웃했어요"(BANB-101) */
  signedOut?: boolean
  /** 로그인을 시도하거나 모드를 바꾸면 안내를 지운다 */
  onDismissSignedOut?: () => void
}

export default function LoginScreen({ signedOut = false, onDismissSignedOut }: LoginScreenProps = {}) {
  const [mode, setMode] = useState<AuthMode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [serverError, setServerError] = useState<ServerError | null>(null)
  const [busy, setBusy] = useState(false)
  /** 가입 완료(확인 메일 보냄) — 보낸 이메일 */
  const [sentTo, setSentTo] = useState<string | null>(null)

  // 확인 메일 다시 보내기: 완료 화면 버튼과 배너 버튼이 같은 쿨다운을 쓴다.
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [resending, setResending] = useState(false)
  const secondsLeft = cooldownLeft(cooldownUntil, now)

  useEffect(() => {
    if (cooldownUntil === null) return
    const id = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= cooldownUntil) setCooldownUntil(null)
    }, 1000)
    return () => window.clearInterval(id)
  }, [cooldownUntil])

  const startCooldown = () => {
    const t = Date.now()
    setNow(t)
    setCooldownUntil(t + RESEND_COOLDOWN_SEC * 1000)
  }

  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const doneTitleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (sentTo) doneTitleRef.current?.focus()
  }, [sentTo])

  /** 탭 전환: 이메일은 유지, 비밀번호·오류는 비운다. */
  const switchMode = (next: AuthMode) => {
    onDismissSignedOut?.()
    setMode(next)
    setPassword('')
    setFieldErrors({})
    setServerError(null)
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    onDismissSignedOut?.()
    const errors = validateAuthForm(email, password)
    setFieldErrors(errors)
    if (hasFieldErrors(errors)) {
      setServerError(null)
      ;(errors.email ? emailRef : passwordRef).current?.focus()
      return
    }
    const address = email.trim()
    setServerError(null)
    setBusy(true)
    try {
      if (mode === 'signin') {
        await signIn(address, password)
        // 성공하면 App 의 세션 구독이 화면을 바꾼다
      } else {
        const outcome = await signUp(address, password)
        if (outcome === 'confirm_sent') {
          setSentTo(address)
          setPassword('')
          startCooldown() // 방금 메일을 보냈으니 바로 다시 보내기는 막는다
        } else if (outcome === 'already_registered') {
          setServerError({ kind: 'user_exists' })
        }
        // 'signed_in' 이면 세션 구독이 화면을 바꾼다
      }
    } catch (err) {
      setServerError(toServerError(err))
    } finally {
      setBusy(false)
    }
  }

  const resend = async (address: string) => {
    if (resending || secondsLeft > 0) return
    setResending(true)
    try {
      await resendSignupEmail(address)
      startCooldown()
    } catch (err) {
      setServerError(toServerError(err))
    } finally {
      setResending(false)
    }
  }

  const backToSignIn = () => {
    setSentTo(null)
    setServerError(null)
    setFieldErrors({})
    setPassword('')
    setMode('signin')
  }

  const resendLabel = secondsLeft > 0 ? `확인 메일 다시 보내기 · ${secondsLeft}초` : '확인 메일 다시 보내기'

  const banner = serverError && (
    <Banner kind="danger" title={serverMessage(serverError)}>
      {serverError.kind === 'email_not_confirmed' && (
        <button
          type="button"
          className="banner-act"
          disabled={resending || secondsLeft > 0}
          onClick={() => resend(email.trim())}
        >
          {resendLabel}
        </button>
      )}
      {serverError.kind === 'user_exists' && mode === 'signup' && (
        <button type="button" className="banner-act" onClick={() => switchMode('signin')}>
          로그인하기
        </button>
      )}
    </Banner>
  )

  const passwordOk = mode === 'signup' && password.length >= PASSWORD_MIN_LENGTH

  return (
    <main className={`login${sentTo ? ' is-done' : ''}`} aria-labelledby="login-title">
      <LoginHero done={sentTo !== null} />

      <div className="login-sheet">
        {sentTo ? (
          <section className="login-done" aria-labelledby="done-title">
            <span className="ic" aria-hidden>
              <MailCheck size={30} strokeWidth={1.75} />
            </span>
            <h3 id="done-title" ref={doneTitleRef} tabIndex={-1}>
              확인 메일을 보냈어요
            </h3>
            <p>
              <b>{sentTo}</b>로 보낸 메일의 링크를 누르면 가입이 끝나요. 메일이 안 보이면 스팸함도 확인해 주세요.
            </p>
            {serverError && <div className="login-done-banner">{banner}</div>}
            <div className="btns">
              <button type="button" className="btn primary" onClick={backToSignIn}>
                로그인으로 돌아가기
              </button>
              <button
                type="button"
                className="btn text"
                disabled={resending || secondsLeft > 0}
                onClick={() => resend(sentTo)}
              >
                {resendLabel}
              </button>
            </div>
          </section>
        ) : (
          <>
            <div className="login-tabs" role="tablist" aria-label="로그인 또는 가입">
              {(['signin', 'signup'] as const).map((m) => (
                <button
                  key={m}
                  id={`tab-${m}`}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  aria-controls="login-form"
                  className={mode === m ? 'on' : undefined}
                  disabled={busy}
                  onClick={() => mode !== m && switchMode(m)}
                >
                  {m === 'signin' ? '로그인' : '가입'}
                </button>
              ))}
            </div>

            <form
              id="login-form"
              className="login-form"
              role="tabpanel"
              aria-labelledby={`tab-${mode}`}
              onSubmit={onSubmit}
              noValidate
            >
              {signedOut && mode === 'signin' && !serverError && <Banner kind="ok" title={LOGOUT_TEXT.done} />}
              {banner}

              <div className="field">
                <label htmlFor="email">이메일</label>
                <div className={`input${fieldErrors.email ? ' invalid' : ''}`}>
                  <input
                    ref={emailRef}
                    id="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder="name@example.com"
                    value={email}
                    disabled={busy}
                    aria-invalid={fieldErrors.email ? true : undefined}
                    aria-describedby={fieldErrors.email ? 'email-help' : undefined}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: undefined }))
                    }}
                  />
                </div>
                {fieldErrors.email && (
                  <p id="email-help" className="auth-help error">
                    <CircleAlert aria-hidden size={16} strokeWidth={1.75} />
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor="password">비밀번호</label>
                <div className={`input has-act${fieldErrors.password ? ' invalid' : ''}`}>
                  <input
                    ref={passwordRef}
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    disabled={busy}
                    aria-invalid={fieldErrors.password ? true : undefined}
                    aria-describedby={fieldErrors.password || mode === 'signup' ? 'password-help' : undefined}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }))
                    }}
                  />
                  <button
                    type="button"
                    className="pw-toggle"
                    aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={20} strokeWidth={1.75} /> : <Eye size={20} strokeWidth={1.75} />}
                  </button>
                </div>
                {fieldErrors.password ? (
                  <p id="password-help" className="auth-help error">
                    <CircleAlert aria-hidden size={16} strokeWidth={1.75} />
                    {fieldErrors.password}
                  </p>
                ) : (
                  mode === 'signup' && (
                    <p id="password-help" className={`auth-help${passwordOk ? ' ok' : ''}`}>
                      {passwordOk && <Check aria-hidden size={16} strokeWidth={2} />}
                      {FIELD_MESSAGES.passwordHelp}
                    </p>
                  )
                )}
              </div>

              <button type="submit" className="btn primary login-submit" disabled={busy}>
                {busy ? (
                  <>
                    <LoaderCircle aria-hidden className="spin" size={20} strokeWidth={2} />
                    확인하는 중…
                  </>
                ) : mode === 'signin' ? (
                  '로그인'
                ) : (
                  '가입하기'
                )}
              </button>
            </form>

            <p className="login-fine">
              <Info aria-hidden size={16} strokeWidth={1.75} />
              <span>계산 결과는 참고용이에요. 실제 대출 한도는 금융기관 심사로 정해져요.</span>
            </p>
          </>
        )}
      </div>
    </main>
  )
}

// ---------------------------------------------------------------------------
// 히어로: 로고 + 헤드라인 + 칩, 뒤에 지도 모티프(장식)
// ---------------------------------------------------------------------------

/** 오리지널 로고 심볼(지도 핀 + 지붕 = "각"). 단색 도형. */
function BrandSymbol({ size }: { size: number }) {
  return (
    <svg className="brand-symbol" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M16 2C9.4 2 4.5 7 4.5 13.3c0 7.6 8.6 14.8 10.6 16.3.5.4 1.3.4 1.8 0 2-1.5 10.6-8.7 10.6-16.3C27.5 7 22.6 2 16 2z"
        fill="#fff"
      />
      <path d="M10 15.2 16 9.6l6 5.6" fill="none" stroke="var(--brand-600)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13 15.6v3.4h6v-3.4" fill="none" stroke="var(--brand-600)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** 길 5개(가로 2·세로 3) + 강 1개 + 원 1개. viewBox 는 레이아웃 기준 크기. */
function MapMotif({ w, h, className }: { w: number; h: number; className: string }) {
  return (
    <svg className={`hero-map ${className}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path
        d={`M-20 ${h * 0.72} C ${w * 0.25} ${h * 0.62}, ${w * 0.5} ${h * 0.9}, ${w + 20} ${h * 0.7}`}
        stroke="rgba(255,255,255,.10)"
        strokeWidth="26"
        fill="none"
      />
      <circle cx={w * 0.86} cy={h * 0.18} r={h * 0.22} fill="rgba(255,255,255,.06)" />
      <g stroke="rgba(255,255,255,.16)" strokeWidth="2" fill="none">
        <path d={`M0 ${h * 0.3} L ${w} ${h * 0.22}`} />
        <path d={`M${w * 0.18} 0 L ${w * 0.3} ${h}`} />
        <path d={`M${w * 0.62} 0 L ${w * 0.55} ${h}`} />
        <path d={`M0 ${h * 0.52} L ${w} ${h * 0.48}`} />
        <path d={`M${w * 0.82} 0 L ${w * 0.9} ${h}`} />
      </g>
    </svg>
  )
}

type Marker = { x: number; y: number; inBudget: boolean; price: string; area: string }

// 고정 장식 숫자(실데이터 아님). 모바일은 390 기준 좌표, 데스크톱은 1280 기준 좌표.
const MOBILE_MARKERS: Marker[] = [
  { x: 300, y: 64, inBudget: true, price: '6.4억', area: '34평' },
  { x: 316, y: 150, inBudget: false, price: '9.1억', area: '25평' },
  { x: 226, y: 22, inBudget: false, price: '7.2억', area: '32평' },
]
const DESKTOP_MARKERS: Marker[] = [
  { x: 170, y: 90, inBudget: false, price: '7.2억', area: '32평' },
  { x: 300, y: 250, inBudget: true, price: '5.8억', area: '24평' },
  { x: 930, y: 120, inBudget: true, price: '6.4억', area: '34평' },
  { x: 1060, y: 240, inBudget: false, price: '9.1억', area: '25평' },
  { x: 1150, y: 70, inBudget: false, price: '11.3억', area: '34평' },
]

function HeroMarker({ m, left }: { m: Marker; left: string }) {
  return (
    <span className={`hero-mk ${m.inBudget ? 'in' : 'out'}`} style={{ left, top: m.y }}>
      {m.price}
      <small>{m.area}</small>
    </span>
  )
}

function LoginHero({ done }: { done: boolean }) {
  const mobileMarkers = done ? MOBILE_MARKERS.slice(0, 1) : MOBILE_MARKERS
  return (
    <header className="login-hero">
      <MapMotif w={390} h={done ? 220 : 310} className="m-only" />
      <MapMotif w={1280} h={400} className="d-only" />
      <div className="hero-stage d-only" aria-hidden="true">
        {DESKTOP_MARKERS.map((m) => (
          <HeroMarker key={m.price} m={m} left={`${m.x}px`} />
        ))}
      </div>
      <div className="hero-in">
        <div className="m-only" aria-hidden="true">
          {mobileMarkers.map((m) => (
            <HeroMarker key={m.price} m={m} left={`${((m.x / 390) * 100).toFixed(2)}%`} />
          ))}
        </div>
        <h1 id="login-title" className="brand-mark">
          <BrandSymbol size={32} />
          집각
        </h1>
        <div className="hero-txt">
          <h2 className="hero-head">
            <span className="ln">실거래가 지도에서,</span>
            <span className="ln">내 종잣돈으로 살 각인</span> <span className="ln">단지만 골라 봐요</span>
          </h2>
          <ul className="hero-chips">
            <li>
              <MapIcon aria-hidden size={16} strokeWidth={1.75} />
              실거래가 지도
            </li>
            <li>
              <Calculator aria-hidden size={16} strokeWidth={1.75} />
              필요 자금 계산
            </li>
            <li>
              <Star aria-hidden size={16} strokeWidth={1.75} />살 각 단지 비교
            </li>
          </ul>
        </div>
      </div>
    </header>
  )
}
