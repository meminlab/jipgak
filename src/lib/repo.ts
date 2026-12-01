/**
 * 저장소 접근 모음. 화면은 supabase-js 대신 이 모듈의 함수만 쓴다.
 * (클라이언트 생성은 supabase.ts, 데이터 보호는 DB RLS)
 */
import type { Session } from '@supabase/supabase-js'
import { AUTH_ERROR_MESSAGES, classifyAuthError, signUpOutcome, type AuthErrorKind, type SignUpOutcome } from './authForm'
import type { PolicyRuleRow } from './calc/policy'
import type { Bounds, SigunguRow } from './map/regions'
import type { ComplexSummary } from './map/summary'
import type { ProfileRow, ProfileValues } from './profileForm'
import { getSupabase } from './supabase'

export class RepoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RepoError'
  }
}

function db() {
  const client = getSupabase()
  if (!client) throw new RepoError('Supabase 설정이 없어요')
  return client
}

// ---------------------------------------------------------------------------
// 로그인 (Supabase Auth, 이메일·비밀번호)
// ---------------------------------------------------------------------------

export async function getSession(): Promise<Session | null> {
  const { data, error } = await db().auth.getSession()
  if (error) throw new RepoError(error.message)
  return data.session
}

export function onSessionChange(cb: (session: Session | null) => void): () => void {
  const { data } = db().auth.onAuthStateChange((_event, session) => cb(session))
  return () => data.subscription.unsubscribe()
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await db().auth.signInWithPassword({ email, password })
  if (error) throw new AuthFailure(classifyAuthError(error))
}

/**
 * 가입. 이메일 확인이 켜져 있으면 세션 없이 돌아온다('confirm_sent').
 * 이미 가입된 이메일은 서버 설정에 따라 422 오류 또는 identities 빈 배열로 온다 → 둘 다 'already_registered'.
 */
export async function signUp(email: string, password: string): Promise<SignUpOutcome> {
  const { data, error } = await db().auth.signUp({ email, password })
  if (error) {
    const kind = classifyAuthError(error)
    if (kind === 'user_exists') return 'already_registered'
    throw new AuthFailure(kind)
  }
  return signUpOutcome(data)
}

/** 가입 확인 메일 다시 보내기. */
export async function resendSignupEmail(email: string): Promise<void> {
  const { error } = await db().auth.resend({ type: 'signup', email })
  if (error) throw new AuthFailure(classifyAuthError(error))
}

export async function signOut(): Promise<void> {
  const { error } = await db().auth.signOut()
  if (error) throw new RepoError(error.message)
}

/** 로그인·가입 서버 오류. kind 로 배너 문구와 행동 버튼(다시 보내기·로그인하기)을 고른다. */
export class AuthFailure extends RepoError {
  readonly kind: AuthErrorKind
  constructor(kind: AuthErrorKind) {
    super(AUTH_ERROR_MESSAGES[kind])
    this.name = 'AuthFailure'
    this.kind = kind
  }
}

// ---------------------------------------------------------------------------
// 내 조건 (user_profile, RLS 본인만)
// ---------------------------------------------------------------------------

const PROFILE_COLUMNS =
  'seed_money, annual_income, existing_annual_debt, house_count, is_first_time_buyer, interest_rate, loan_term_years, repayment_type, include_moving_cost, moving_cost, lender_type, updated_at'

export async function fetchProfile(): Promise<ProfileRow | null> {
  const { data, error } = await db().from('user_profile').select(PROFILE_COLUMNS).maybeSingle()
  if (error) throw new RepoError(error.message)
  return data
}

export async function saveProfile(userId: string, values: ProfileValues): Promise<ProfileRow> {
  const { data, error } = await db()
    .from('user_profile')
    .upsert({ user_id: userId, ...values }, { onConflict: 'user_id' })
    .select(PROFILE_COLUMNS)
    .single()
  if (error) throw new RepoError(error.message)
  return data
}

// ---------------------------------------------------------------------------
// 규제·세율 설정값 (policy_rules, 공개 읽기)
// ---------------------------------------------------------------------------

export async function fetchPolicyRules(): Promise<PolicyRuleRow[]> {
  const { data, error } = await db()
    .from('policy_rules')
    .select('key, region_scope, value, effective_from, effective_to, checked_on, verified')
  if (error) throw new RepoError(error.message)
  return data
}

// ---------------------------------------------------------------------------
// DB 사용량 (ops_metrics 최신값, 로그인 사용자 읽기) — BANB-71
// ---------------------------------------------------------------------------

export async function fetchDbUsage(): Promise<{ bytes: number; recordedAt: string } | null> {
  const { data, error } = await db()
    .from('ops_metrics')
    .select('db_size_bytes, recorded_at')
    .not('db_size_bytes', 'is', null)
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new RepoError(error.message)
  if (!data || data.db_size_bytes === null) return null
  return { bytes: Number(data.db_size_bytes), recordedAt: data.recorded_at }
}

// ---------------------------------------------------------------------------
// 지도 (complexes · area_types · sigungu_codes, 공개 읽기). 마이그레이션 없이 PostgREST 로 읽는다.
// ---------------------------------------------------------------------------

/** PostgREST 응답 상한(Supabase 기본 1000행) 단위로 나눠 읽는다. */
const PAGE = 1000

export async function fetchSigunguCodes(): Promise<SigunguRow[]> {
  const { data, error } = await db()
    .from('sigungu_codes')
    .select('code, sido_name, sigungu_name, is_capital_area, is_active, is_collected')
    .order('code')
  if (error) throw new RepoError(error.message)
  return data
}

/** 한 시·군·구 단지의 법정동과 좌표(좌표 없는 단지 포함). 지역 이동·동 목록·좌표 없는 단지 수에 쓴다. */
export async function fetchRegionComplexes(
  sigunguCode: string,
): Promise<{ umd_code: string | null; umd_name: string | null; lat: number | null; lng: number | null }[]> {
  const rows: { umd_code: string | null; umd_name: string | null; lat: number | null; lng: number | null }[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db()
      .from('complexes')
      .select('umd_code, umd_name, lat, lng')
      .eq('sigungu_code', sigunguCode)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new RepoError(error.message)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

const MAP_COLUMNS =
  'id, name, lat, lng, sigungu_code, umd_name, approved_on, build_year, households, hallway_type, area_types(id, exclusive_area, supply_area, latest_price, latest_date)'

/**
 * 화면 경계 안의 좌표 있는 단지 + 평형 요약값(area_types 요약 컬럼만).
 * maxRows 를 넘으면 truncated=true 로 돌려준다(화면은 "확대하면 더 보여요"를 띄운다).
 */
export async function fetchComplexesInBounds(
  b: Bounds,
  opts: { maxRows: number; signal?: AbortSignal },
): Promise<{ complexes: ComplexSummary[]; truncated: boolean }> {
  const complexes: ComplexSummary[] = []
  for (let from = 0; from <= opts.maxRows; from += PAGE) {
    let q = db()
      .from('complexes')
      .select(MAP_COLUMNS)
      .gte('lat', b.sw.lat)
      .lte('lat', b.ne.lat)
      .gte('lng', b.sw.lng)
      .lte('lng', b.ne.lng)
      .order('id')
      .range(from, Math.min(from + PAGE, opts.maxRows + 1) - 1)
    if (opts.signal) q = q.abortSignal(opts.signal)
    const { data, error } = await q
    if (error) throw new RepoError(error.message)
    for (const r of data) {
      if (r.lat === null || r.lng === null) continue
      complexes.push({
        id: r.id,
        name: r.name,
        lat: r.lat,
        lng: r.lng,
        sigunguCode: r.sigungu_code,
        umdName: r.umd_name,
        approvedOn: r.approved_on,
        buildYear: r.build_year,
        households: r.households,
        hallwayType: r.hallway_type,
        areas: r.area_types.map((a) => ({
          id: a.id,
          exclusiveArea: Number(a.exclusive_area),
          supplyArea: a.supply_area === null ? null : Number(a.supply_area),
          latestPrice: a.latest_price,
          latestDate: a.latest_date,
        })),
      })
    }
    if (data.length < PAGE) break
  }
  const truncated = complexes.length > opts.maxRows
  return { complexes: truncated ? complexes.slice(0, opts.maxRows) : complexes, truncated }
}
