import { describe, expect, it } from 'vitest'
import {
  AUTH_ERROR_MESSAGES,
  FIELD_MESSAGES,
  classifyAuthError,
  cooldownLeft,
  hasFieldErrors,
  isEmailFormat,
  signUpOutcome,
  validateAuthForm,
} from './authForm'

describe('isEmailFormat', () => {
  it.each(['name@example.com', 'a.b+tag@sub.example.co.kr', '  name@example.com  '])('통과: %s', (v) => {
    expect(isEmailFormat(v)).toBe(true)
  })
  it.each(['', 'minji@exam', 'minji', '@example.com', 'name@', 'na me@example.com', 'name@@example.com', 'name@.com', 'name@example.'])(
    '실패: %s',
    (v) => {
      expect(isEmailFormat(v)).toBe(false)
    },
  )
})

describe('validateAuthForm', () => {
  it('정상이면 오류 없음', () => {
    const e = validateAuthForm('name@example.com', '123456')
    expect(e).toEqual({})
    expect(hasFieldErrors(e)).toBe(false)
  })
  it('이메일 비어 있음(공백만 포함)', () => {
    expect(validateAuthForm('   ', '123456').email).toBe(FIELD_MESSAGES.emailEmpty)
  })
  it('이메일 형식 틀림', () => {
    expect(validateAuthForm('minji@exam', '123456').email).toBe('이메일 형식을 확인해 주세요 (예: name@example.com)')
  })
  it('비밀번호 6자 미만(5자) / 6자는 통과', () => {
    expect(validateAuthForm('name@example.com', '12345').password).toBe('비밀번호는 6자 이상이에요')
    expect(validateAuthForm('name@example.com', '123456').password).toBeUndefined()
  })
  it('두 칸 모두 틀리면 둘 다 표시', () => {
    const e = validateAuthForm('', '')
    expect(e.email).toBeDefined()
    expect(e.password).toBeDefined()
    expect(hasFieldErrors(e)).toBe(true)
  })
})

describe('classifyAuthError', () => {
  it.each([
    [{ code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' }, 'invalid_credentials'],
    [{ code: 'email_not_confirmed', status: 400, message: 'Email not confirmed' }, 'email_not_confirmed'],
    [{ code: 'user_already_exists', status: 422, message: 'User already registered' }, 'user_exists'],
    [{ code: 'email_exists', status: 422, message: 'Email address already exists' }, 'user_exists'],
    [{ code: 'over_email_send_rate_limit', status: 429, message: 'email rate limit exceeded' }, 'email_rate_limit'],
    [{ code: 'weak_password', status: 422, message: 'Password should be at least 6 characters.' }, 'weak_password'],
    [{ code: 'email_address_invalid', status: 400, message: 'Email address "a@b.c" is invalid' }, 'email_invalid'],
  ] as const)('코드로 분류 %#', (err, kind) => {
    expect(classifyAuthError(err)).toBe(kind)
  })

  it.each([
    ['Invalid login credentials', 'invalid_credentials'],
    ['Email not confirmed', 'email_not_confirmed'],
    ['User already registered', 'user_exists'],
    ['Email rate limit exceeded', 'email_rate_limit'],
  ] as const)('코드가 없으면 메시지로 분류: %s', (message, kind) => {
    expect(classifyAuthError({ message })).toBe(kind)
  })

  it('네트워크 오류(fetch 실패)·알 수 없는 오류·요청 한도는 기타', () => {
    expect(classifyAuthError({ status: 0, message: 'Failed to fetch' })).toBe('other')
    expect(classifyAuthError({ code: 'unexpected_failure', status: 500, message: 'boom' })).toBe('other')
    expect(classifyAuthError({ code: 'over_request_rate_limit', status: 429, message: 'Request rate limit reached' })).toBe(
      'other',
    )
    expect(classifyAuthError({})).toBe('other')
  })

  it('문구는 확정안 그대로', () => {
    expect(AUTH_ERROR_MESSAGES.invalid_credentials).toBe('이메일 또는 비밀번호가 맞지 않아요')
    expect(AUTH_ERROR_MESSAGES.email_not_confirmed).toBe('메일함에서 가입 확인 링크를 먼저 눌러 주세요')
    expect(AUTH_ERROR_MESSAGES.user_exists).toBe('이미 가입된 이메일이에요. 로그인해 주세요')
    expect(AUTH_ERROR_MESSAGES.email_rate_limit).toBe('확인 메일을 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요')
    expect(AUTH_ERROR_MESSAGES.other).toBe('연결이 불안정해요. 잠시 후 다시 시도해 주세요')
  })
})

describe('signUpOutcome', () => {
  it('세션이 있으면(이메일 확인 꺼짐) 바로 로그인', () => {
    expect(signUpOutcome({ user: { identities: [{}] }, session: {} })).toBe('signed_in')
  })
  it('세션 없음 + identities 있음 → 확인 메일 보냄', () => {
    expect(signUpOutcome({ user: { identities: [{ provider: 'email' }] }, session: null })).toBe('confirm_sent')
  })
  it('세션 없음 + identities 빈 배열 → 이미 가입된 이메일', () => {
    expect(signUpOutcome({ user: { identities: [] }, session: null })).toBe('already_registered')
  })
  it('identities 정보가 없으면 확인 메일 보냄으로 본다', () => {
    expect(signUpOutcome({ user: {}, session: null })).toBe('confirm_sent')
    expect(signUpOutcome({ user: { identities: null }, session: null })).toBe('confirm_sent')
    expect(signUpOutcome({ user: null, session: null })).toBe('confirm_sent')
  })
})

describe('cooldownLeft', () => {
  it('남은 초를 올림, 지나면 0, 없으면 0', () => {
    expect(cooldownLeft(null, 1000)).toBe(0)
    expect(cooldownLeft(61_000, 1_000)).toBe(60)
    expect(cooldownLeft(61_000, 1_001)).toBe(60)
    expect(cooldownLeft(61_000, 60_500)).toBe(1)
    expect(cooldownLeft(61_000, 61_000)).toBe(0)
    expect(cooldownLeft(61_000, 99_000)).toBe(0)
  })
})
