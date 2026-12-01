/**
 * 로그인·가입 화면의 순수 로직(BANB-75): 입력 검사, 서버 오류 분류·문구, 가입 응답 판정, 다시 보내기 쿨다운.
 * 문구는 BANB-74 최종 기준(jipgak-login-B-spec.md 4절)을 그대로 쓴다.
 */

export type AuthMode = 'signin' | 'signup'

export const PASSWORD_MIN_LENGTH = 6
/** 확인 메일 다시 보내기 쿨다운(초). 완료 화면 버튼과 배너 버튼이 같이 쓴다. */
export const RESEND_COOLDOWN_SEC = 60

export const FIELD_MESSAGES = {
  emailEmpty: '이메일을 입력해 주세요',
  emailFormat: '이메일 형식을 확인해 주세요 (예: name@example.com)',
  passwordShort: '비밀번호는 6자 이상이에요',
  passwordHelp: '6자 이상 입력해 주세요',
} as const

// ---------------------------------------------------------------------------
// 입력 검사 (제출할 때)
// ---------------------------------------------------------------------------

/** 공백 없는 local@domain.tld 형태인지만 본다(실제 존재 여부는 서버·확인 메일이 판단). */
export function isEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email.trim())
}

export interface FieldErrors {
  email?: string
  password?: string
}

export function validateAuthForm(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {}
  const e = email.trim()
  if (!e) errors.email = FIELD_MESSAGES.emailEmpty
  else if (!isEmailFormat(e)) errors.email = FIELD_MESSAGES.emailFormat
  if (password.length < PASSWORD_MIN_LENGTH) errors.password = FIELD_MESSAGES.passwordShort
  return errors
}

export function hasFieldErrors(errors: FieldErrors): boolean {
  return Boolean(errors.email || errors.password)
}

// ---------------------------------------------------------------------------
// 서버 오류 분류 → 배너 문구
// ---------------------------------------------------------------------------

export type AuthErrorKind =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'user_exists'
  | 'email_rate_limit'
  | 'weak_password'
  | 'email_invalid'
  | 'other'

export const AUTH_ERROR_MESSAGES: Record<AuthErrorKind, string> = {
  invalid_credentials: '이메일 또는 비밀번호가 맞지 않아요',
  email_not_confirmed: '메일함에서 가입 확인 링크를 먼저 눌러 주세요',
  user_exists: '이미 가입된 이메일이에요. 로그인해 주세요',
  email_rate_limit: '확인 메일을 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요',
  weak_password: FIELD_MESSAGES.passwordShort,
  email_invalid: FIELD_MESSAGES.emailFormat,
  // 네트워크 끊김·서버 오류·알 수 없는 응답
  other: '연결이 불안정해요. 잠시 후 다시 시도해 주세요',
}

/** supabase-js AuthError 와 같은 모양(code·status·message). 테스트에서 평범한 객체로 넣을 수 있게 구조만 본다. */
export interface AuthErrorLike {
  code?: string | null
  status?: number | null
  message?: string | null
}

/** error_code 를 먼저 보고, 없으면(옛 서버·네트워크 오류) 메시지로 판단한다. */
export function classifyAuthError(err: AuthErrorLike): AuthErrorKind {
  const code = err.code ?? ''
  const msg = err.message ?? ''
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'invalid_credentials'
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) return 'email_not_confirmed'
  if (code === 'user_already_exists' || code === 'email_exists' || /already (been )?registered/i.test(msg)) {
    return 'user_exists'
  }
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(msg)) return 'email_rate_limit'
  if (code === 'weak_password' || /password should be at least/i.test(msg)) return 'weak_password'
  if (code === 'email_address_invalid' || /email address .* is invalid/i.test(msg)) return 'email_invalid'
  return 'other'
}

// ---------------------------------------------------------------------------
// 가입 응답 판정
// ---------------------------------------------------------------------------

export type SignUpOutcome = 'confirm_sent' | 'signed_in' | 'already_registered'

export interface SignUpData {
  user: { identities?: readonly unknown[] | null } | null
  session: unknown | null
}

/**
 * 이메일·전화 확인이 켜진 Supabase 는 이미 가입·확인된 이메일로 다시 가입하면 오류 대신
 * 세션 없이 identities 가 빈 배열인 사용자를 돌려준다(이메일 존재 여부 노출 방지).
 * 이 경우 확인 메일도 보내지 않으므로 "확인 메일을 보냈어요"가 아니라 "이미 가입됨"으로 본다.
 * (BANB-75: 로컬 GoTrue v2.198 표본으로 HTTP 200 · identities: [] 확인)
 */
export function signUpOutcome(data: SignUpData): SignUpOutcome {
  if (data.session) return 'signed_in'
  const identities = data.user?.identities
  if (Array.isArray(identities) && identities.length === 0) return 'already_registered'
  return 'confirm_sent'
}

// ---------------------------------------------------------------------------
// 다시 보내기 쿨다운
// ---------------------------------------------------------------------------

/** 남은 초(올림). 끝났으면 0. */
export function cooldownLeft(until: number | null, now: number): number {
  if (until === null) return 0
  return Math.max(0, Math.ceil((until - now) / 1000))
}
