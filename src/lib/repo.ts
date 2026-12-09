/**
 * 저장소 접근 모음. 화면은 supabase-js 대신 이 모듈의 함수만 쓴다.
 * (클라이언트 생성은 supabase.ts, 데이터 보호는 DB RLS)
 */
import type { Session } from '@supabase/supabase-js'
import { AUTH_ERROR_MESSAGES, classifyAuthError, signUpOutcome, type AuthErrorKind, type SignUpOutcome } from './authForm'
import type { PolicyRuleRow } from './calc/policy'
import type { ComplexTrade } from './detail/complexFlow'
import { mergeCounts, type CountOrigin } from './counts'
import type { RentStats } from './detail/rent'
import { groupSavedRows, pickGroupNote, type AreaNote, type ListItem, type NoteRow, type SavedRow } from './list/rows'
import { parseLocationRow, type LocationMetrics, type LocationRowDb } from './location/view'
import type { Bounds, SigunguRow } from './map/regions'
import type { MapFilter } from './map/filter'
import { BOUNDARY_URL, parseBoundaries, type Boundaries } from './map/regulationLayer'
import { classifySavedError, normalizeName, SAVED_ERROR_MESSAGES, type SavedErrorKind, type SavedFilter } from './map/savedFilters'
import type { ComplexSummary } from './map/summary'
import type { AssetRow, AssetValues, FundsData, LoanRow, LoanValues } from './myFunds'
import type { ProfileRow, ProfileValues } from './profileForm'
import type { Database, Json } from './database.types'
import type { RecommendResult } from './recommend/card'
import type { CommuteResponse, PairReq as CommutePairReq } from './recommend/commute'
import { parseSettings, serializeSettings, type RecommendParams, type RecommendSettings, type StationOption } from './recommend/settings'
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
  'seed_money, annual_income, spouse_income, include_spouse_income, existing_annual_debt, house_count, is_first_time_buyer, interest_rate, loan_term_years, repayment_type, include_moving_cost, moving_cost, lender_type, updated_at'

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
// 내 자금: 자산·대출 (user_assets·user_loans, RLS 본인만) — BANB-84 S3
// 오류 메시지에 금액이 섞이지 않게 원문 대신 고정 문구로 바꾼다(S5: 로그·에러에 금액 남기지 않음).
// ---------------------------------------------------------------------------

const ASSET_COLUMNS = 'id, kind, amount, use_for_purchase, home_plan, sell_extra_cost, sale_before_closing'
const LOAN_COLUMNS =
  'id, kind, balance, credit_limit, interest_rate, remaining_months, repayment, monthly_payment_won, repay_before_purchase, jeonse_regulated, asset_id'

/** 20건 상한(DB 트리거)인지 구분해 문구를 고른다 */
export class FundsError extends RepoError {
  readonly limit: boolean
  constructor(limit: boolean) {
    super(limit ? '최대 20건까지예요' : '저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.')
    this.name = 'FundsError'
    this.limit = limit
  }
}

/** 시트·행 저장 실패 문구(상한이면 "최대 20건까지예요", 그 밖은 연결 확인) */
export function fundsErrorText(e: unknown): string {
  return e instanceof FundsError && e.limit ? e.message : '연결을 확인하고 다시 시도해 주세요. 입력한 값은 그대로 있어요.'
}

function fundsFail(error: { message?: string }): never {
  throw new FundsError((error.message ?? '').includes('user_funds_limit'))
}

/** 소득·대출 조건 + 자산 + 대출을 한 번에 읽는다(지도·목록·상세·내 자금 공통) */
export async function fetchFunds(): Promise<FundsData> {
  const [profile, assets, loans] = await Promise.all([
    fetchProfile(),
    db().from('user_assets').select(ASSET_COLUMNS).order('id'),
    db().from('user_loans').select(LOAN_COLUMNS).order('id'),
  ])
  if (assets.error || loans.error) throw new RepoError('내 자금을 불러오지 못했어요')
  return { profile, assets: assets.data as AssetRow[], loans: loans.data as LoanRow[] }
}

export async function saveAsset(id: number | null, values: AssetValues): Promise<AssetRow> {
  const q = id === null ? db().from('user_assets').insert(values) : db().from('user_assets').update(values).eq('id', id)
  const { data, error } = await q.select(ASSET_COLUMNS).single()
  if (error) fundsFail(error)
  return data as AssetRow
}

export async function deleteAsset(id: number): Promise<void> {
  const { error } = await db().from('user_assets').delete().eq('id', id)
  if (error) fundsFail(error)
}

export async function saveLoan(id: number | null, values: LoanValues): Promise<LoanRow> {
  const q = id === null ? db().from('user_loans').insert(values) : db().from('user_loans').update(values).eq('id', id)
  const { data, error } = await q.select(LOAN_COLUMNS).single()
  if (error) fundsFail(error)
  return data as LoanRow
}

export async function deleteLoan(id: number): Promise<void> {
  const { error } = await db().from('user_loans').delete().eq('id', id)
  if (error) fundsFail(error)
}

/**
 * 보유 주택 시트의 "이 집 담보 대출 연결"(BANB-148): link 대출은 이 주택에 연결, unlink 대출은 연결을 끊는다.
 * 본인 home 자산만 연결되는지는 DB 트리거가 막는다. 바뀐 대출 행을 돌려준다.
 */
export async function linkLoansToHome(assetId: number, link: readonly number[], unlink: readonly number[]): Promise<LoanRow[]> {
  const out: LoanRow[] = []
  for (const [ids, value] of [
    [link, assetId],
    [unlink, null],
  ] as const) {
    if (ids.length === 0) continue
    const { data, error } = await db()
      .from('user_loans')
      .update({ asset_id: value })
      .in('id', [...ids])
      .select(LOAN_COLUMNS)
    if (error) fundsFail(error)
    out.push(...(data as LoanRow[]))
  }
  return out
}

// ---------------------------------------------------------------------------
// 저장한 조건 (user_saved_filters, RLS 본인만) — BANB-84 S2
// ---------------------------------------------------------------------------

/** 저장한 조건 실패. kind 로 문구와 재시도 여부를 고른다(상한·중복은 재시도 대신 안내) */
export class SavedFilterError extends RepoError {
  readonly kind: SavedErrorKind
  constructor(kind: SavedErrorKind) {
    super(SAVED_ERROR_MESSAGES[kind])
    this.name = 'SavedFilterError'
    this.kind = kind
  }
}

const SAVED_COLUMNS = 'id, name, filter, updated_at'

function toSaved(r: { id: number; name: string; filter: unknown; updated_at: string }): SavedFilter {
  return { id: r.id, name: r.name, filter: r.filter, updatedAt: r.updated_at }
}

function savedFail(error: { code?: string; message?: string }): never {
  throw new SavedFilterError(classifySavedError(error))
}

export async function fetchSavedFilters(): Promise<SavedFilter[]> {
  const { data, error } = await db().from('user_saved_filters').select(SAVED_COLUMNS).order('id', { ascending: false })
  if (error) savedFail(error)
  return data.map(toSaved)
}

/** 새로 저장. 이름은 앞뒤 공백을 잘라 넣는다. "내 예산까지"는 'budget' 그대로 저장된다(불러올 때 다시 판정) */
export async function insertSavedFilter(name: string, filter: MapFilter): Promise<SavedFilter> {
  const { data, error } = await db()
    .from('user_saved_filters')
    .insert({ name: normalizeName(name), filter: { ...filter } })
    .select(SAVED_COLUMNS)
    .single()
  if (error) savedFail(error)
  return toSaved(data)
}

/** 바뀐 행이 없으면(다른 기기에서 지움) not_found */
async function updateSaved(id: number, patch: { name: string } | { filter: MapFilter }): Promise<SavedFilter> {
  const { data, error } = await db()
    .from('user_saved_filters')
    .update('filter' in patch ? { filter: { ...patch.filter } } : patch)
    .eq('id', id)
    .select(SAVED_COLUMNS)
    .maybeSingle()
  if (error) savedFail(error)
  if (!data) throw new SavedFilterError('not_found')
  return toSaved(data)
}

/** 같은 이름 덮어쓰기: 그 행의 filter 만 바꾼다(개수 그대로) */
export function overwriteSavedFilter(id: number, filter: MapFilter): Promise<SavedFilter> {
  return updateSaved(id, { filter })
}

export function renameSavedFilter(id: number, name: string): Promise<SavedFilter> {
  return updateSaved(id, { name: normalizeName(name) })
}

export async function deleteSavedFilter(id: number): Promise<void> {
  const { error } = await db().from('user_saved_filters').delete().eq('id', id)
  if (error) savedFail(error)
}

// ---------------------------------------------------------------------------
// 규제·세율 설정값 (policy_rules, 공개 읽기)
// ---------------------------------------------------------------------------

export async function fetchPolicyRules(): Promise<PolicyRuleRow[]> {
  const { data, error } = await db()
    .from('policy_rules')
    .select('key, region_scope, value, effective_from, effective_to, checked_on, verified, source_url')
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

// ---------------------------------------------------------------------------
// 규제 레이어 경계(정적 파일, BANB-106). 처음 켤 때 한 번만 받고, 실패하면 다음 요청 때 다시 받는다.
// ---------------------------------------------------------------------------
let boundaryReq: Promise<Boundaries> | null = null

export function fetchRegulationBoundaries(): Promise<Boundaries> {
  if (!boundaryReq) {
    boundaryReq = fetch(BOUNDARY_URL)
      .then((res) => {
        if (!res.ok) throw new RepoError(`경계 파일을 받지 못했어요(${res.status})`)
        return res.json()
      })
      .then(parseBoundaries)
      .catch((e: unknown) => {
        boundaryReq = null
        throw e
      })
  }
  return boundaryReq
}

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
  'id, name, lat, lng, sigungu_code, umd_name, approved_on, build_year, households, hallway_type, heating_type, parking_spaces, ledger_households, ledger_parking_spaces, floor_area_ratio, building_coverage_ratio, area_groups(rep_area_type_id, area_type_ids, exclusive_min, exclusive_max, display_supply_area, latest_price, latest_date, jeonse_ratio, jeonse_gap, rent_yield_tenths)'

/**
 * 화면 경계 안의 좌표 있는 단지 + 평형 그룹 요약값(area_groups, BANB-143 — 같은 평형 타입을 합친 값).
 * 평형 1개 = 그룹 1개: id = 대표 타입 id, 전용 = 그룹 최소 전용, 공급 = 평 표시용 공급(대표, 없으면 다른 타입).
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
      // 세대수·주차는 K-apt 우선, 없으면 건축물대장(BANB-123) — 라벨·요약 시트·필터가 같은 값을 쓴다
      const counts = mergeCounts(r)
      complexes.push({
        id: r.id,
        name: r.name,
        lat: r.lat,
        lng: r.lng,
        sigunguCode: r.sigungu_code,
        umdName: r.umd_name,
        approvedOn: r.approved_on,
        buildYear: r.build_year,
        households: counts.households,
        hallwayType: r.hallway_type,
        heatingType: r.heating_type,
        parkingSpaces: counts.parkingSpaces,
        floorAreaRatio: r.floor_area_ratio,
        buildingCoverageRatio: r.building_coverage_ratio,
        areas: r.area_groups
          .map((g) => ({
            id: g.rep_area_type_id,
            typeIds: g.area_type_ids,
            exclusiveArea: Number(g.exclusive_min),
            exclusiveMax: Number(g.exclusive_max),
            supplyArea: g.display_supply_area === null ? null : Number(g.display_supply_area),
            latestPrice: g.latest_price,
            latestDate: g.latest_date,
            jeonseRatio: g.jeonse_ratio,
            jeonseGap: g.jeonse_gap,
            rentYieldTenths: g.rent_yield_tenths,
          }))
          .sort((a, b) => a.exclusiveArea - b.exclusiveArea || a.id - b.id),
      })
    }
    if (data.length < PAGE) break
  }
  const truncated = complexes.length > opts.maxRows
  return { complexes: truncated ? complexes.slice(0, opts.maxRows) : complexes, truncated }
}

// ---------------------------------------------------------------------------
// 단지 상세 (complexes · area_types · trades_7y · area_type_half_series, 공개 읽기) — BANB-69
// 공급면적 지연 수집은 Edge Function supply-area 가 맡는다(건축물대장 키는 서버에만).
// ---------------------------------------------------------------------------

export interface DetailArea {
  id: number
  exclusiveArea: number
  supplyArea: number | null
  supplySource: 'ledger' | 'not_found' | null
  latestPrice: number | null
  latestDate: string | null
  peakPrice: number | null // 전고점(2013~)
  peakDate: string | null
  earlyPeakPrice: number | null // 전전고점(2006~2012)
  earlyPeakDate: string | null
  /** 전월세 요약(BANB-98, DB 계산값 그대로). null = 미확인 */
  rent: RentStats
}

/**
 * 평형 그룹(BANB-143): 같은 단지에서 전용 차이 1㎡ 미만 타입을 한 평형으로 묶은 값(area_groups).
 * id = 대표 타입 id, exclusiveArea = 그룹 최소 전용, supplyArea = 평 표시용 공급(대표, 없으면 공급 있는 타입 중 거래 최다).
 * 최근가·고점·전월세는 모든 타입 거래를 합친 값. supplySource 는 표시용(공급 있음 = ledger, 조회 안 한 타입이 있으면 null).
 */
export interface DetailGroup extends DetailArea {
  typeIds: number[]
  typeCount: number
  exclusiveMax: number
  supplyMin: number | null
  supplyMax: number | null
  /** 최근 7년 유효 거래 수(타입 합, 그룹 계산 시점) */
  tradeCount7y: number
}

export interface ComplexDetail {
  id: number
  name: string
  sigunguCode: string
  sidoName: string | null
  sigunguName: string | null
  isCapitalArea: boolean
  umdName: string | null
  jibun: string | null
  approvedOn: string | null
  buildYear: number | null
  /** 세대수·총주차대수: K-apt 우선, 없으면 건축물대장(BANB-123, lib/counts). 가져온 곳은 *From */
  households: number | null
  hallwayType: string | null
  /** 난방 방식(K-apt codeHeatNm 원문, BANB-94) */
  heatingType: string | null
  parkingSpaces: number | null
  householdsFrom: CountOrigin
  parkingFrom: CountOrigin
  /** 동수(K-apt) */
  buildings: number | null
  /** 시공사(K-apt) */
  builder: string | null
  /** 용적률·건폐율 원값(건축물대장, BANB-107). 표시는 lib/ratio 의 내림 */
  floorAreaRatio: number | null
  buildingCoverageRatio: number | null
  /** 용적률·건폐율 확인 시각. null = 아직 조회 전(줄 숨김) */
  ratioCheckedAt: string | null
  matchStatus: string
  /** 단지 좌표가 있는지(없으면 입지 계산 안 됨 → `위치 정보가 없어…`) */
  hasCoords: boolean
  /** 입지 지표(BANB-113). null = 아직 계산 안 함 또는 좌표 없음 */
  location: LocationMetrics | null
  /** 평형 타입(원본 area_types, 전용 오름차순). 비교 화면·단지 전체 평당가·공급면적 지연 수집이 쓴다 */
  areas: DetailArea[]
  /** 평형 그룹(전용 오름차순). 단지 상세의 평형 탭은 이것을 쓴다(BANB-143) */
  groups: DetailGroup[]
}

/** 입지 지표 컬럼(BANB-113·114, complex_location_metrics 1:1) */
const LOCATION_COLUMNS =
  'station_name, station_lines, station_distance_m, stations_1km, elementary_name, elementary_distance_m, middle_name, middle_distance_m, ' +
  'park_name, park_distance_m, academies_1km, hospitals_1km, mart_name, mart_distance_m, source_dates'

/** 상세 조회 컬럼(동수·시공사는 BANB-82 단지 정보 탭) */
export const DETAIL_COLUMNS =
  'id, name, sigungu_code, umd_name, jibun, approved_on, build_year, households, hallway_type, heating_type, parking_spaces, buildings, builder, match_status, ' +
  'floor_area_ratio, building_coverage_ratio, ratio_checked_at, ledger_households, ledger_parking_spaces, lat, lng, ' +
  'sigungu_codes(sido_name, sigungu_name, is_capital_area), ' +
  `complex_location_metrics(${LOCATION_COLUMNS}), ` +
  'area_types(id, exclusive_area, supply_area, supply_area_source, latest_price, latest_date, peak_price, peak_date, early_peak_price, early_peak_date, ' +
  'jeonse_price, jeonse_count, jeonse_ratio, jeonse_gap, rent_yield_tenths, rent_count), ' +
  'area_groups(rep_area_type_id, area_type_ids, type_count, exclusive_min, exclusive_max, supply_min, supply_max, display_supply_area, ' +
  'trade_count_7y, latest_price, latest_date, peak_price, peak_date, early_peak_price, early_peak_date, ' +
  'jeonse_price, jeonse_count, jeonse_ratio, jeonse_gap, rent_yield_tenths, rent_count)'

interface GroupRowDb {
  rep_area_type_id: number
  area_type_ids: number[]
  type_count: number
  exclusive_min: number
  exclusive_max: number
  supply_min: number | null
  supply_max: number | null
  display_supply_area: number | null
  trade_count_7y: number
  latest_price: number | null
  latest_date: string | null
  peak_price: number | null
  peak_date: string | null
  early_peak_price: number | null
  early_peak_date: string | null
  jeonse_price: number | null
  jeonse_count: number | null
  jeonse_ratio: number | null
  jeonse_gap: number | null
  rent_yield_tenths: number | null
  rent_count: number | null
}

const numOrNull = (v: number | string | null) => (v === null ? null : Number(v))

/** 그룹 행 → 화면 값. 공급 출처는 구성 타입의 출처로 정한다(조회 안 한 타입이 있으면 null = "확인 중" 가능) */
export function parseGroupRow(g: GroupRowDb, types: readonly DetailArea[]): DetailGroup {
  const members = types.filter((t) => g.area_type_ids.includes(t.id))
  const supplyArea = numOrNull(g.display_supply_area)
  return {
    id: g.rep_area_type_id,
    typeIds: [...g.area_type_ids],
    typeCount: g.type_count,
    exclusiveArea: Number(g.exclusive_min),
    exclusiveMax: Number(g.exclusive_max),
    supplyArea,
    supplyMin: numOrNull(g.supply_min),
    supplyMax: numOrNull(g.supply_max),
    supplySource: supplyArea !== null ? 'ledger' : members.some((t) => t.supplySource === null) ? null : 'not_found',
    tradeCount7y: g.trade_count_7y,
    latestPrice: g.latest_price,
    latestDate: g.latest_date,
    peakPrice: g.peak_price,
    peakDate: g.peak_date,
    earlyPeakPrice: g.early_peak_price,
    earlyPeakDate: g.early_peak_date,
    rent: {
      jeonsePrice: g.jeonse_price,
      jeonseCount: g.jeonse_count,
      jeonseRatio: g.jeonse_ratio,
      jeonseGap: g.jeonse_gap,
      rentYieldTenths: g.rent_yield_tenths,
      rentCount: g.rent_count,
    },
  }
}

interface DetailRow {
  id: number
  name: string
  sigungu_code: string
  umd_name: string | null
  jibun: string | null
  approved_on: string | null
  build_year: number | null
  households: number | null
  hallway_type: string | null
  heating_type: string | null
  parking_spaces: number | null
  buildings: number | null
  builder: string | null
  match_status: string
  floor_area_ratio: number | string | null
  building_coverage_ratio: number | string | null
  ratio_checked_at: string | null
  ledger_households: number | null
  ledger_parking_spaces: number | null
  lat: number | null
  lng: number | null
  sigungu_codes: { sido_name: string; sigungu_name: string; is_capital_area: boolean } | null
  /** 1:1 이라 객체로 오지만, 배열로 와도 첫 행을 쓴다 */
  complex_location_metrics: LocationRowDb | LocationRowDb[] | null
  area_types: {
    id: number
    exclusive_area: number
    supply_area: number | null
    supply_area_source: string | null
    latest_price: number | null
    latest_date: string | null
    peak_price: number | null
    peak_date: string | null
    early_peak_price: number | null
    early_peak_date: string | null
    jeonse_price: number | null
    jeonse_count: number | null
    jeonse_ratio: number | null
    jeonse_gap: number | null
    rent_yield_tenths: number | null
    rent_count: number | null
  }[]
  area_groups: GroupRowDb[]
}

export async function fetchComplexDetail(complexId: number): Promise<ComplexDetail | null> {
  const { data, error } = await db().from('complexes').select(DETAIL_COLUMNS).eq('id', complexId).maybeSingle()
  if (error) throw new RepoError(error.message)
  if (!data) return null
  const r = data as unknown as DetailRow
  const counts = mergeCounts(r)
  const areas = r.area_types
    .map((a): DetailArea => ({
      id: a.id,
      exclusiveArea: Number(a.exclusive_area),
      supplyArea: a.supply_area === null ? null : Number(a.supply_area),
      supplySource: a.supply_area_source === 'ledger' || a.supply_area_source === 'not_found' ? a.supply_area_source : null,
      latestPrice: a.latest_price,
      latestDate: a.latest_date,
      peakPrice: a.peak_price,
      peakDate: a.peak_date,
      earlyPeakPrice: a.early_peak_price,
      earlyPeakDate: a.early_peak_date,
      rent: {
        jeonsePrice: a.jeonse_price,
        jeonseCount: a.jeonse_count,
        jeonseRatio: a.jeonse_ratio,
        jeonseGap: a.jeonse_gap,
        rentYieldTenths: a.rent_yield_tenths,
        rentCount: a.rent_count,
      },
    }))
    .sort((a, b) => a.exclusiveArea - b.exclusiveArea || a.id - b.id)
  return {
    id: r.id,
    name: r.name,
    sigunguCode: r.sigungu_code,
    sidoName: r.sigungu_codes?.sido_name ?? null,
    sigunguName: r.sigungu_codes?.sigungu_name ?? null,
    isCapitalArea: r.sigungu_codes?.is_capital_area ?? true,
    umdName: r.umd_name,
    jibun: r.jibun,
    approvedOn: r.approved_on,
    buildYear: r.build_year,
    households: counts.households,
    hallwayType: r.hallway_type,
    heatingType: r.heating_type,
    parkingSpaces: counts.parkingSpaces,
    householdsFrom: counts.householdsFrom,
    parkingFrom: counts.parkingFrom,
    buildings: r.buildings,
    builder: r.builder,
    floorAreaRatio: r.floor_area_ratio === null ? null : Number(r.floor_area_ratio),
    buildingCoverageRatio: r.building_coverage_ratio === null ? null : Number(r.building_coverage_ratio),
    ratioCheckedAt: r.ratio_checked_at,
    matchStatus: r.match_status,
    hasCoords: r.lat !== null && r.lng !== null,
    location: parseLocationRow(Array.isArray(r.complex_location_metrics) ? (r.complex_location_metrics[0] ?? null) : r.complex_location_metrics),
    areas,
    groups: (r.area_groups ?? [])
      .map((g) => parseGroupRow(g, areas))
      .sort((a, b) => a.exclusiveArea - b.exclusiveArea || a.id - b.id),
  }
}

export interface TradeRow {
  /** 거래의 평형 타입(그룹 조회에서 행마다 전용 표기용, BANB-143) */
  areaTypeId?: number
  date: string
  price: number
  floor: number | null
  isDirect: boolean
  isCancelled: boolean
  dong: string | null
}

/** 평형의 7년 실거래(trades_recent + trades_archive). 최근 계약일 순. */
export async function fetchAreaTrades(areaTypeId: number, signal?: AbortSignal): Promise<TradeRow[]> {
  const rows: TradeRow[] = []
  for (let from = 0; ; from += PAGE) {
    let q = db()
      .from('trades_7y')
      .select('contract_date, price, floor, is_direct, is_cancelled, dong')
      .eq('area_type_id', areaTypeId)
      .order('contract_date', { ascending: false })
      .order('price', { ascending: false })
      .order('floor', { ascending: false, nullsFirst: false })
      .range(from, from + PAGE - 1)
    if (signal) q = q.abortSignal(signal)
    const { data, error } = await q
    if (error) throw new RepoError(error.message)
    for (const t of data) {
      if (t.contract_date === null || t.price === null) continue
      rows.push({
        date: t.contract_date,
        price: t.price,
        floor: t.floor,
        isDirect: t.is_direct ?? false,
        isCancelled: t.is_cancelled ?? false,
        dong: t.dong,
      })
    }
    if (data.length < PAGE) return rows
  }
}

/** 평형 그룹(여러 타입)의 7년 실거래를 합쳐서. 최근 계약일 순(같은 날이면 높은 가격). 행마다 타입 id 를 담는다(BANB-143). */
export async function fetchGroupTrades(areaTypeIds: readonly number[], signal?: AbortSignal): Promise<TradeRow[]> {
  const rows: TradeRow[] = []
  if (areaTypeIds.length === 0) return rows
  for (let from = 0; ; from += PAGE) {
    let q = db()
      .from('trades_7y')
      .select('area_type_id, contract_date, price, floor, is_direct, is_cancelled, dong')
      .in('area_type_id', [...areaTypeIds])
      .order('contract_date', { ascending: false })
      .order('price', { ascending: false })
      .order('floor', { ascending: false, nullsFirst: false })
      .order('area_type_id')
      .range(from, from + PAGE - 1)
    if (signal) q = q.abortSignal(signal)
    const { data, error } = await q
    if (error) throw new RepoError(error.message)
    for (const t of data) {
      if (t.contract_date === null || t.price === null) continue
      rows.push({
        areaTypeId: t.area_type_id ?? undefined,
        date: t.contract_date,
        price: t.price,
        floor: t.floor,
        isDirect: t.is_direct ?? false,
        isCancelled: t.is_cancelled ?? false,
        dong: t.dong,
      })
    }
    if (data.length < PAGE) return rows
  }
}

/**
 * 단지 모든 평형의 7년 유효 거래(해제 제외) — 평형·계약일·가격만(BANB-124).
 * 기본 평형(거래 최다)과 `단지 전체` 평당가 차트에 쓴다. 공공 API 호출 없음(DB 읽기만).
 */
export async function fetchComplexTrades(areaTypeIds: readonly number[], signal?: AbortSignal): Promise<ComplexTrade[]> {
  const rows: ComplexTrade[] = []
  if (areaTypeIds.length === 0) return rows
  for (let from = 0; ; from += PAGE) {
    // 정렬 키가 같은 행은 고른 칸(평형·날짜·가격)이 같아 페이지 경계에서 순서가 바뀌어도 결과가 같다
    let q = db()
      .from('trades_7y')
      .select('area_type_id, contract_date, price')
      .in('area_type_id', [...areaTypeIds])
      .eq('is_cancelled', false)
      .order('area_type_id')
      .order('contract_date')
      .order('price')
      .range(from, from + PAGE - 1)
    if (signal) q = q.abortSignal(signal)
    const { data, error } = await q
    if (error) throw new RepoError(error.message)
    for (const t of data) {
      if (t.area_type_id === null || t.contract_date === null || t.price === null) continue
      rows.push({ areaTypeId: t.area_type_id, date: t.contract_date, price: t.price })
    }
    if (data.length < PAGE) return rows
  }
}

export interface HalfPoint {
  half: number // 2006 상반기 = 0
  inProgress: boolean
  count: number
  maxPrice: number | null
  maxDate: string | null
  minPrice: number | null
  medianPrice: number | null
}

/** 장기 흐름 차트: 2006 상반기~현재 반기 요약(BANB-71 조회 함수). 요약 없는 평형은 빈 배열. */
export async function fetchHalfSeries(areaTypeId: number, signal?: AbortSignal): Promise<HalfPoint[]> {
  let q = db().rpc('area_type_half_series', { p_area_type_id: areaTypeId })
  if (signal) q = q.abortSignal(signal)
  const { data, error } = await q
  if (error) throw new RepoError(error.message)
  return (data ?? []).map((h) => ({
    half: (h.year - 2006) * 2 + (h.half - 1),
    inProgress: h.in_progress,
    count: h.trade_count,
    maxPrice: h.max_price,
    maxDate: h.max_date,
    minPrice: h.min_price,
    medianPrice: h.median_price,
  }))
}

/** 장기 흐름 차트(그룹): 이 타입 id 가 든 평형 그룹의 합친 반기 요약(BANB-143). 그룹·거래가 없으면 빈 배열. */
export async function fetchGroupHalfSeries(areaTypeId: number, signal?: AbortSignal): Promise<HalfPoint[]> {
  let q = db().rpc('area_group_half_series', { p_area_type_id: areaTypeId })
  if (signal) q = q.abortSignal(signal)
  const { data, error } = await q
  if (error) throw new RepoError(error.message)
  return (data ?? []).map((h) => ({
    half: (h.year - 2006) * 2 + (h.half - 1),
    inProgress: h.in_progress,
    count: h.trade_count,
    maxPrice: h.max_price,
    maxDate: h.max_date,
    minPrice: h.min_price,
    medianPrice: h.median_price,
  }))
}

/**
 * 비교함의 평형이 아직 있는지(BANB-112). 있는 평형 id → 그 평형의 단지 id. 없어진 평형은 Map 에 없다.
 * 조회 실패는 예외로 던진다(호출하는 쪽이 "없어짐"으로 보지 않게, QA CR-04).
 */
export async function fetchAreaComplexIds(areaTypeIds: readonly number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  if (areaTypeIds.length === 0) return out
  const { data, error } = await db().from('area_types').select('id, complex_id').in('id', [...areaTypeIds])
  if (error) throw new RepoError(error.message)
  for (const r of data) out.set(r.id, r.complex_id)
  return out
}

/**
 * 타입 id → 그 타입이 든 평형 그룹 id(area_groups.id, BANB-144). 비교함의 같은 그룹 열 합치기에 쓴다.
 * 그룹을 못 찾은 타입은 Map 에 없다(합치지 않음). 조회 실패는 예외.
 */
export async function fetchAreaGroupIds(areaTypeIds: readonly number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  if (areaTypeIds.length === 0) return out
  const { data, error } = await db().from('area_groups').select('id, area_type_ids').overlaps('area_type_ids', [...areaTypeIds])
  if (error) throw new RepoError(error.message)
  for (const g of data) for (const id of g.area_type_ids) if (areaTypeIds.includes(id)) out.set(id, g.id)
  return out
}

/** 마지막 일일 수집 시각(명세 6절 "마지막 수집일"). 로그인 사용자만 읽을 수 있다. */
export async function fetchLastCollectedAt(): Promise<string | null> {
  const { data, error } = await db()
    .from('ops_metrics')
    .select('recorded_at')
    .eq('job', 'trades_daily')
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new RepoError(error.message)
  return data?.recorded_at ?? null
}

export interface SupplyAreaResult {
  status: string
  filled?: number
  calls?: number
}

/** 공급면적 지연 수집 요청(미조회 평형이 있을 때만 화면이 부른다). 실패해도 화면은 "공급 미확인"으로 둔다. */
export async function requestSupplyArea(complexId: number): Promise<SupplyAreaResult> {
  const { data, error } = await db().functions.invoke<SupplyAreaResult>('supply-area', { body: { complexId } })
  if (error) throw new RepoError(error.message)
  return data ?? { status: 'unknown' }
}

/**
 * 추천 카드 출퇴근 시간(BANB-134). Edge Function commute-time 이 카카오맵 대중교통 길찾기를 서버에서 부른다(키는 서버에만).
 * 좌표는 보내지 않는다(단지 ID·근무지 ID 만). 결과는 저장하지 않고 화면 메모리에만 둔다(lib/recommend/commute.ts).
 */
export async function fetchCommuteTimes(pairs: readonly CommutePairReq[]): Promise<CommuteResponse> {
  const { data, error } = await db().functions.invoke<CommuteResponse>('commute-time', { body: { pairs } })
  if (error) throw new RepoError(error.message)
  if (!data || !Array.isArray(data.results)) throw new RepoError('출퇴근 시간 응답 형식이 달라요')
  return data
}

// ---------------------------------------------------------------------------
// 스크랩·내 단지 목록 (user_complexes · user_area_notes, RLS 본인만) — BANB-70
// ---------------------------------------------------------------------------

/** 평형별 7년 유효 거래 수(해제 제외). 스크랩 기본 평형(거래가 가장 많은 평형)에 쓴다. 행은 읽지 않고 개수만 센다. */
export async function fetchAreaTradeCounts(areaTypeIds: readonly number[]): Promise<Map<number, number>> {
  const entries = await Promise.all(
    areaTypeIds.map(async (id) => {
      const { count, error } = await db()
        .from('trades_7y')
        .select('area_type_id', { count: 'exact', head: true })
        .eq('area_type_id', id)
        .eq('is_cancelled', false)
      if (error) throw new RepoError(error.message)
      return [id, count ?? 0] as const
    }),
  )
  return new Map(entries)
}

/** 이 평형들 중 내가 스크랩한 평형 id */
export async function fetchScrappedAreaIds(areaTypeIds: readonly number[]): Promise<number[]> {
  if (areaTypeIds.length === 0) return []
  const { data, error } = await db().from('user_complexes').select('area_type_id').in('area_type_id', [...areaTypeIds])
  if (error) throw new RepoError(error.message)
  return data.map((r) => r.area_type_id)
}

/**
 * 한 단지의 스크랩 평형을 고른 대로 맞춘다: add 는 넣고(이미 있으면 그대로, 중복 없음), remove 는 뺀다.
 * 직접 입력값(user_area_notes)은 건드리지 않는다(Q14: ☆ 해제해도 보존, 다시 스크랩하면 복원).
 */
export async function saveScraps(userId: string, add: readonly number[], remove: readonly number[]): Promise<void> {
  if (add.length > 0) {
    const { error } = await db()
      .from('user_complexes')
      .upsert(
        add.map((id) => ({ user_id: userId, area_type_id: id })),
        { onConflict: 'user_id,area_type_id', ignoreDuplicates: true },
      )
    if (error) throw new RepoError(error.message)
  }
  if (remove.length > 0) {
    const { error } = await db().from('user_complexes').delete().in('area_type_id', [...remove])
    if (error) throw new RepoError(error.message)
  }
}

/** 내 단지 목록 그룹 칸(area_groups, BANB-144) + 단지 정보 */
const LIST_GROUP_COLUMNS =
  'complex_id, rep_area_type_id, area_type_ids, exclusive_min, exclusive_max, display_supply_area, latest_price, latest_date, min_price_6m, max_price_6m, ' +
  'peak_price, early_peak_price, complexes(id, name, sigungu_code, approved_on, build_year, households, ledger_households, sigungu_codes(is_capital_area))'

interface ListGroupDb {
  complex_id: number
  rep_area_type_id: number
  area_type_ids: number[]
  exclusive_min: number
  exclusive_max: number
  display_supply_area: number | null
  latest_price: number | null
  latest_date: string | null
  min_price_6m: number | null
  max_price_6m: number | null
  peak_price: number | null
  early_peak_price: number | null
  complexes: {
    id: number
    name: string
    sigungu_code: string
    approved_on: string | null
    build_year: number | null
    households: number | null
    ledger_households: number | null
    sigungu_codes: { is_capital_area: boolean } | null
  } | null
}

/** in() 한 번에 넣는 id 수(URL 길이) */
const IN_CHUNK = 200

function chunks<T>(xs: readonly T[], n = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

/** 내 단지 목록 데이터. notes·noteIds 의 키 = 그룹 대표 id(ListItem.areaTypeId) */
export interface MyListData {
  items: ListItem[]
  /** 그룹 메모(그룹 안 가장 최근에 고친 1개) */
  notes: Map<number, AreaNote>
  /** 그 메모가 저장된 행의 타입 id(고치면 이 행에 저장). 없으면 대표 id 로 새로 */
  noteIds: Map<number, number>
}

/**
 * 내 단지 목록(BANB-144): 저장 행(user_complexes)을 평형 그룹(area_groups)으로 묶어 그룹 1줄.
 * 같은 그룹 타입을 여러 개 저장했어도 1줄(저장일 = 가장 이른 것). 저장 행은 옮기거나 지우지 않는다.
 */
export async function fetchMyList(): Promise<MyListData> {
  const saved: SavedRow[] = []
  const complexIds = new Set<number>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db()
      .from('user_complexes')
      .select('area_type_id, created_at, area_types(complex_id)')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1)
    if (error) throw new RepoError(error.message)
    for (const r of data as unknown as { area_type_id: number; created_at: string; area_types: { complex_id: number } | null }[]) {
      if (!r.area_types) continue
      saved.push({ areaTypeId: r.area_type_id, createdAt: r.created_at })
      complexIds.add(r.area_types.complex_id)
    }
    if (data.length < PAGE) break
  }
  const groups: { item: Omit<ListItem, 'savedAt'> }[] = []
  for (const ids of chunks([...complexIds])) {
    const { data, error } = await db().from('area_groups').select(LIST_GROUP_COLUMNS).in('complex_id', ids)
    if (error) throw new RepoError(error.message)
    for (const g of data as unknown as ListGroupDb[]) {
      const c = g.complexes
      if (!c) continue
      groups.push({
        item: {
          areaTypeId: g.rep_area_type_id,
          typeIds: [...g.area_type_ids],
          complexId: c.id,
          complexName: c.name,
          sigunguCode: c.sigungu_code,
          isCapitalArea: c.sigungu_codes?.is_capital_area ?? true,
          approvedOn: c.approved_on,
          buildYear: c.build_year,
          // K-apt 우선, 없으면 건축물대장(BANB-123)
          households: mergeCounts({ households: c.households, parking_spaces: null, ledger_households: c.ledger_households, ledger_parking_spaces: null })
            .households,
          exclusiveArea: Number(g.exclusive_min),
          exclusiveMax: Number(g.exclusive_max),
          supplyArea: g.display_supply_area === null ? null : Number(g.display_supply_area),
          latestPrice: g.latest_price,
          latestDate: g.latest_date,
          minPrice6m: g.min_price_6m,
          maxPrice6m: g.max_price_6m,
          peakPrice: g.peak_price,
          earlyPeakPrice: g.early_peak_price,
        },
      })
    }
  }
  const items = groupSavedRows(saved, groups)
  const notes = new Map<number, AreaNote>()
  const noteIds = new Map<number, number>()
  const typeIds = items.flatMap((i) => i.typeIds)
  const rows: NoteRow[] = []
  for (const ids of chunks(typeIds)) {
    const { data, error } = await db()
      .from('user_area_notes')
      .select('area_type_id, rooms, bathrooms, supply_area, memo, updated_at')
      .in('area_type_id', ids)
    if (error) throw new RepoError(error.message)
    for (const n of data) rows.push({ areaTypeId: n.area_type_id, updatedAt: n.updated_at, ...noteFromDb(n) })
  }
  for (const it of items) {
    const n = pickGroupNote(it.typeIds, rows)
    if (!n) continue
    notes.set(it.areaTypeId, { rooms: n.rooms, bathrooms: n.bathrooms, supplyArea: n.supplyArea, memo: n.memo })
    noteIds.set(it.areaTypeId, n.areaTypeId)
  }
  return { items, notes, noteIds }
}

function noteFromDb(n: { rooms: number | null; bathrooms: number | null; supply_area: number | null; memo: string | null }): AreaNote {
  return {
    rooms: n.rooms,
    bathrooms: n.bathrooms,
    supplyArea: n.supply_area === null ? null : Number(n.supply_area),
    memo: n.memo,
  }
}

/** 평형별 직접 입력 저장(방·화장실·공급면적·메모). 빈 값은 null. */
export async function saveAreaNote(userId: string, areaTypeId: number, note: AreaNote): Promise<AreaNote> {
  const { data, error } = await db()
    .from('user_area_notes')
    .upsert(
      {
        user_id: userId,
        area_type_id: areaTypeId,
        rooms: note.rooms,
        bathrooms: note.bathrooms,
        supply_area: note.supplyArea,
        memo: note.memo,
      },
      { onConflict: 'user_id,area_type_id' },
    )
    .select('rooms, bathrooms, supply_area, memo')
    .single()
  if (error) throw new RepoError(error.message)
  return noteFromDb(data)
}

// ---------------------------------------------------------------------------
// 추천 (BANB-128): 설정(user_preferences, 본인만) · 계산(recommend_complexes RPC) · 정적 파일(역 목록 · 인접 구)
// ---------------------------------------------------------------------------

/** 저장된 추천 설정. 행이 없으면 null(= 시작 카드) */
export async function fetchRecommendSettings(): Promise<RecommendSettings | null> {
  const { data, error } = await db().from('user_preferences').select('filters, commuters, preferences, excluded_complex_ids').maybeSingle()
  if (error) throw new RepoError(error.message)
  return parseSettings(data)
}

/** 설정 저장(사용자당 1행 upsert, user_id 는 RLS·기본값 auth.uid()) */
export async function saveRecommendSettings(userId: string, s: RecommendSettings): Promise<void> {
  const { error } = await db()
    .from('user_preferences')
    .upsert({ user_id: userId, ...(serializeSettings(s) as unknown as { filters: NonNullable<Json>; commuters: NonNullable<Json>; preferences: NonNullable<Json>; excluded_complex_ids: number[] }) }, { onConflict: 'user_id' })
  if (error) throw new RepoError(error.message)
}

/** 내 추천 설정 지우기(근무지·선호·뺀 단지 모두) */
export async function deleteRecommendSettings(userId: string): Promise<void> {
  const { error } = await db().from('user_preferences').delete().eq('user_id', userId)
  if (error) throw new RepoError(error.message)
}

export async function fetchRecommend(params: RecommendParams): Promise<RecommendResult> {
  const { data, error } = await db().rpc('recommend_complexes', params as unknown as Database['public']['Functions']['recommend_complexes']['Args'])
  if (error) throw new RepoError(error.message)
  return data as unknown as RecommendResult
}

/** 뺀 단지 목록 표시용 이름·위치 */
export async function fetchComplexNames(ids: readonly number[]): Promise<{ id: number; name: string; sigungu_code: string; umd_name: string | null }[]> {
  if (ids.length === 0) return []
  const { data, error } = await db().from('complexes').select('id, name, sigungu_code, umd_name').in('id', [...ids])
  if (error) throw new RepoError(error.message)
  return data
}

export const STATIONS_URL = '/geo/stations-20260625.json'
export const ADJACENCY_URL = '/geo/sigungu-adjacency-20261001.json'
let stationsReq: Promise<StationOption[]> | null = null
let adjacencyReq: Promise<Record<string, string[]>> | null = null

function staticJson<T>(url: string, pick: (j: unknown) => T, reset: () => void): Promise<T> {
  return fetch(url)
    .then((res) => {
      if (!res.ok) throw new RepoError(`파일을 받지 못했어요(${res.status})`)
      return res.json()
    })
    .then(pick)
    .catch((e: unknown) => {
      reset()
      throw e
    })
}

/** 근무지 고르기 역 목록(정적 파일, 한 번만 받는다) */
export function fetchStations(): Promise<StationOption[]> {
  stationsReq ??= staticJson(STATIONS_URL, (j) => (j as { stations: StationOption[] }).stations, () => (stationsReq = null))
  return stationsReq
}

/** 시군구 인접 표(정적 파일) */
export function fetchAdjacency(): Promise<Record<string, string[]>> {
  adjacencyReq ??= staticJson(ADJACENCY_URL, (j) => (j as { adjacency: Record<string, string[]> }).adjacency, () => (adjacencyReq = null))
  return adjacencyReq
}
