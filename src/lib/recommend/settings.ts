/**
 * 추천 설정(명세 A2 v4 "저장", user_preferences) — 순수 함수. 화면·저장소와 무관하게 테스트한다.
 *
 * 저장 형태(DB 검사 제약과 같다)
 *   filters      {buckets: ['p20', …], price_min: null | 금액, price_max: null | 'budget' | 금액, min_households: 300}
 *                (min_households 0 = 제한 없음, 키 없는 옛 행 = 300. 금액 = 지도 눈금 0.5억~30억·5천만 단위, BANB-149.
 *                 옛 키 budget: true → 상한 'budget', false → 상한 없음. 금액 키도 budget 키도 없으면 상한 'budget')
 *   commuters    [{who: 'me'|'spouse', mode: 'transit'|'car', work: {station: 'KRIC 역번호'} | {sigungu: '11680', umd?: '10100'}}] 최대 2명
 *   preferences  {order: [켜진 선호, 중요한 순], off: [고른 뒤 끈 선호], regions: ['11680', …] 최대 MAX_REGIONS(10)}
 *   excluded_complex_ids  최대 100
 * 주소·회사 이름·좌표는 받지 않는다(근무지는 역 ID 또는 구·동 코드뿐).
 */
import { DEFAULT_FILTER, eokLabel, PRICE_MAX, PRICE_MIN, PRICE_STEP, priceRangeError, priceSummary, type BucketKey, type PriceUpper } from '../map/filter'

export const BUCKET_KEYS: readonly BucketKey[] = ['u10', 'p20', 'p30', 'p40', 'o50']
export const PREF_KEYS = ['commute', 'station', 'school', 'region'] as const
export type PrefKey = (typeof PREF_KEYS)[number]
export type Who = 'me' | 'spouse'
export type Mode = 'transit' | 'car'
export type Work = { station: string } | { sigungu: string; umd?: string }

export interface Commuter {
  who: Who
  mode: Mode
  /** 근무지를 아직 안 골랐으면 null(저장할 때 뺀다) */
  work: Work | null
}

export interface RecommendSettings {
  buckets: BucketKey[]
  /** 금액 하한(만원, 지도 눈금). null = 제한 없음(BANB-149) */
  priceMin: number | null
  /** 금액 상한: null = 제한 없음 / 'budget' = 내 예산까지(시군구별 최대 매수가) / 금액(만원) */
  priceMax: PriceUpper
  /** 최소 세대수(BANB-138). 0 = 제한 없음, 그 밖에는 HOUSEHOLD_MIN_OPTIONS 값 */
  minHouseholds: number
  commuters: Commuter[]
  /** 켜진 선호(중요한 순) */
  order: PrefKey[]
  /** 고른 뒤 끈 선호(칩에 취소선으로 남는다) */
  off: PrefKey[]
  regions: string[]
  excluded: number[]
}

/** 최소 세대수 선택지(지도 세대수 하한 눈금과 같은 값, 0 = 제한 없음). DB 검사 제약·RPC 허용 값과 같다 */
export const HOUSEHOLD_MIN_OPTIONS: readonly number[] = [0, 100, 300, 500, 1000, 2000]
/** 최소 세대수 기본값(BANB-137 클라이언트 요청). 키가 없는 옛 행·허용 밖 값도 이 값으로 읽는다. 기준은 이 상수 1곳 */
export const DEFAULT_MIN_HOUSEHOLDS = 300
/** 적은 결과 안내 줄을 띄우는 결과 수 상한(1~이 값) */
export const FEW_RESULTS_MAX = 9

export const MAX_COMMUTERS = 2
/** 선호 지역(구) 최대 개수(BANB-155: 5 → 10). 안내 문구·시트 max·읽기/저장 slice 가 이 값을 쓴다. DB 검사 제약·추천 RPC 상한과 같아야 함 */
export const MAX_REGIONS = 10
/** 결과 화면 선호 지역 카드 설명에 이름으로 보일 구 수. 넘으면 "외 N곳" */
export const REGION_LINE_NAMES = 3
export const MAX_EXCLUDED = 100

export const PREF_LABEL: Record<PrefKey, string> = {
  commute: '출퇴근',
  station: '역세권',
  school: '학군',
  region: '선호 지역',
}
export const WHO_LABEL: Record<Who, string> = { me: '나', spouse: '배우자' }

export function emptySettings(): RecommendSettings {
  return { buckets: [], priceMin: null, priceMax: 'budget', minHouseholds: DEFAULT_MIN_HOUSEHOLDS, commuters: [], order: [], off: [], regions: [], excluded: [] }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const STATION_ID = /^[A-Z0-9]{2,8}$/
const CODE5 = /^\d{5}$/

export function isWork(v: unknown): v is Work {
  if (!isObj(v)) return false
  const keys = Object.keys(v).sort().join(',')
  if (keys === 'station') return typeof v.station === 'string' && STATION_ID.test(v.station)
  if (keys === 'sigungu') return typeof v.sigungu === 'string' && CODE5.test(v.sigungu)
  if (keys === 'sigungu,umd') return typeof v.sigungu === 'string' && CODE5.test(v.sigungu) && typeof v.umd === 'string' && CODE5.test(v.umd)
  return false
}

const uniq = <T>(arr: readonly T[]) => [...new Set(arr)]

/** 지도 금액 눈금 값인가(5,000~300,000 만원, 5,000 단위 정수) */
export function isPriceStep(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= PRICE_MIN && v <= PRICE_MAX && v % PRICE_STEP === 0
}

/**
 * 저장된 filters → 금액 하한·상한(BANB-149, QA RR-11~18).
 *   새 키(price_min·price_max)가 있으면 새 키 우선, 잘못된 값은 그 값만 기본값(하한 없음 / 상한 'budget') — RQ-P4 A.
 *   상한 키가 없으면 옛 키 budget: true → 'budget', false → 없음, 그것도 없으면 'budget'(지금 기본과 같음).
 *   둘 다 금액인데 하한 > 상한이면(DB 제약이 막지만 오래된 행 대비) 하한만 버린다.
 */
export function parsePriceRange(filters: Record<string, unknown>): { min: number | null; max: PriceUpper } {
  const rawMin = filters.price_min
  const min = isPriceStep(rawMin) ? rawMin : null
  let max: PriceUpper = 'budget'
  if ('price_max' in filters) {
    const v = filters.price_max
    if (v === null || v === 'budget' || isPriceStep(v)) max = v
  } else if (typeof filters.budget === 'boolean') {
    max = filters.budget ? 'budget' : null
  }
  return { min: priceRangeError(min, max) ? null : min, max }
}

/**
 * DB 행 → 설정. 형식이 어긋난 값은 버리고 기본값으로(DB 제약이 막지만 오래된 행·수동 수정 대비).
 * 행이 없으면 null(= 아직 추천을 써 본 적 없음 → 시작 카드).
 */
export function parseSettings(
  row: { filters: unknown; commuters: unknown; preferences: unknown; excluded_complex_ids: unknown } | null,
): RecommendSettings | null {
  if (!row) return null
  const s = emptySettings()
  if (isObj(row.filters)) {
    const b = row.filters.buckets
    if (Array.isArray(b)) s.buckets = uniq(b.filter((k): k is BucketKey => BUCKET_KEYS.includes(k as BucketKey)))
    const price = parsePriceRange(row.filters)
    s.priceMin = price.min
    s.priceMax = price.max
    const mh = row.filters.min_households
    if (typeof mh === 'number' && HOUSEHOLD_MIN_OPTIONS.includes(mh)) s.minHouseholds = mh
  }
  if (Array.isArray(row.commuters)) {
    const seen = new Set<Who>()
    for (const c of row.commuters) {
      if (!isObj(c) || (c.who !== 'me' && c.who !== 'spouse') || (c.mode !== 'transit' && c.mode !== 'car') || !isWork(c.work)) continue
      if (seen.has(c.who) || seen.size >= MAX_COMMUTERS) continue
      seen.add(c.who)
      s.commuters.push({ who: c.who, mode: c.mode, work: c.work })
    }
  }
  if (isObj(row.preferences)) {
    const p = row.preferences
    const keys = (v: unknown) => (Array.isArray(v) ? uniq(v.filter((k): k is PrefKey => PREF_KEYS.includes(k as PrefKey))) : [])
    s.order = keys(p.order)
    s.off = keys(p.off).filter((k) => !s.order.includes(k))
    if (Array.isArray(p.regions)) s.regions = uniq(p.regions.filter((c): c is string => typeof c === 'string' && CODE5.test(c))).slice(0, MAX_REGIONS)
  }
  if (Array.isArray(row.excluded_complex_ids)) {
    s.excluded = uniq(row.excluded_complex_ids.filter((n): n is number => Number.isInteger(n) && n > 0)).slice(0, MAX_EXCLUDED)
  }
  return s
}

/** 설정 → DB 행(근무지 없는 출퇴근 카드는 뺀다) */
export function serializeSettings(s: RecommendSettings) {
  return {
    filters: { buckets: BUCKET_KEYS.filter((k) => s.buckets.includes(k)), price_min: s.priceMin, price_max: s.priceMax, min_households: s.minHouseholds },
    commuters: s.commuters.filter((c) => c.work !== null).map((c) => ({ who: c.who, mode: c.mode, work: c.work })),
    preferences: { order: s.order, off: s.off.filter((k) => !s.order.includes(k)), regions: s.regions.slice(0, MAX_REGIONS) },
    excluded_complex_ids: s.excluded.slice(0, MAX_EXCLUDED),
  }
}

/** 근무지를 고른 출퇴근 사람 */
export function activeCommuters(s: RecommendSettings): Commuter[] {
  return s.commuters.filter((c) => c.work !== null)
}

/**
 * 계산에 실제로 쓰는 선호(켜진 순서 그대로). 출퇴근은 근무지가 하나라도 있어야, 선호 지역은 구를 하나라도 골라야 들어간다.
 * 가중치는 이 목록의 순서(1순위 4, 2순위 3, …).
 */
export function effectivePrefs(s: RecommendSettings): PrefKey[] {
  return s.order.filter((k) => (k === 'commute' ? activeCommuters(s).length > 0 : k === 'region' ? s.regions.length > 0 : true))
}

/** 칩 줄: 켜진 선호(번호) 다음에 끈 선호(취소선). 시장 지표는 화면이 늘 마지막에 붙인다 */
export function prefChips(s: RecommendSettings): { key: PrefKey; on: boolean; rank: number }[] {
  return [...s.order.map((key, i) => ({ key, on: true, rank: i + 1 })), ...s.off.map((key, i) => ({ key, on: false, rank: s.order.length + i + 1 }))]
}

/** 칩 누르기: 켜져 있으면 끄고(끈 목록 맨 앞), 꺼져 있으면 켠다(켜진 목록 맨 뒤) */
export function togglePref(s: RecommendSettings, key: PrefKey): RecommendSettings {
  if (s.order.includes(key)) return { ...s, order: s.order.filter((k) => k !== key), off: [key, ...s.off.filter((k) => k !== key)] }
  return { ...s, order: [...s.order, key], off: s.off.filter((k) => k !== key) }
}

/** 고르지 않은 선호까지 포함해 끄기/켜기(순서 시트). 고른 적 없는 것을 켜면 맨 뒤에 붙는다 */
export function setPrefOn(s: RecommendSettings, key: PrefKey, on: boolean): RecommendSettings {
  if (on) return s.order.includes(key) ? s : { ...s, order: [...s.order, key], off: s.off.filter((k) => k !== key) }
  return s.order.includes(key) ? togglePref(s, key) : s
}

/** 켜진 선호 순서 바꾸기(from → to 자리) */
export function movePref(s: RecommendSettings, from: number, to: number): RecommendSettings {
  if (from === to || from < 0 || to < 0 || from >= s.order.length || to >= s.order.length) return s
  const order = [...s.order]
  const [k] = order.splice(from, 1)
  order.splice(to, 0, k)
  return { ...s, order }
}

/** 질문 3단계: 카드 누르기 = 고르기(맨 뒤에 번호) / 다시 누르면 빼기 */
export function pickPref(s: RecommendSettings, key: PrefKey): RecommendSettings {
  if (s.order.includes(key)) return { ...s, order: s.order.filter((k) => k !== key), off: s.off.filter((k) => k !== key) }
  return { ...s, order: [...s.order, key], off: s.off.filter((k) => k !== key) }
}

export function toggleRegion(s: RecommendSettings, code: string): { next: RecommendSettings; full: boolean } {
  if (s.regions.includes(code)) return { next: { ...s, regions: s.regions.filter((c) => c !== code) }, full: false }
  if (s.regions.length >= MAX_REGIONS) return { next: s, full: true }
  return { next: { ...s, regions: [...s.regions, code] }, full: false }
}

/** 결과 화면 선호 지역 카드 설명(BANB-155): 3개 이하는 모두 " · "로, 넘으면 앞 3개 + " 외 N곳". 구를 안 골랐으면 빈 문자열 */
export function regionsLine(names: readonly string[]): string {
  if (names.length <= REGION_LINE_NAMES) return names.join(' · ')
  return `${names.slice(0, REGION_LINE_NAMES).join(' · ')} 외 ${names.length - REGION_LINE_NAMES}곳`
}

/** 이 단지 빼기. 100곳이 차 있으면 full */
export function excludeComplex(s: RecommendSettings, complexId: number): { next: RecommendSettings; full: boolean } {
  if (s.excluded.includes(complexId)) return { next: s, full: false }
  if (s.excluded.length >= MAX_EXCLUDED) return { next: s, full: true }
  return { next: { ...s, excluded: [...s.excluded, complexId] }, full: false }
}

export function restoreComplex(s: RecommendSettings, complexId: number): RecommendSettings {
  return { ...s, excluded: s.excluded.filter((id) => id !== complexId) }
}

// ---------------------------------------------------------------------------
// RPC 인자
// ---------------------------------------------------------------------------

export interface StationOption {
  id: string
  name: string
  lines: string[]
  sigungu: string
}

/** 역 이름 비교용: 공백·끝 "역" 떼기 */
const stationKey = (s: string) => s.replace(/\s+/g, '').replace(/역$/, '')

/** 근무지 역 검색: 이름이 검색어로 시작하는 역 먼저, 그다음 포함하는 역(목록 순서 유지), 최대 limit 개 */
export function searchStations(list: readonly StationOption[], q: string, limit = 30): StationOption[] {
  const k = stationKey(q)
  if (!k) return []
  const starts: StationOption[] = []
  const contains: StationOption[] = []
  for (const s of list) {
    const n = stationKey(s.name)
    if (n.startsWith(k)) starts.push(s)
    else if (n.includes(k)) contains.push(s)
  }
  return [...starts, ...contains].slice(0, limit)
}

/** 근무지 → 시군구 코드(역은 역이 속한 구). 역 목록에 없는 역 ID 면 null */
export function workSigungu(work: Work, stations: ReadonlyMap<string, StationOption>): string | null {
  if ('station' in work) return stations.get(work.station)?.sigungu ?? null
  return work.sigungu
}

export interface BudgetParam {
  area_over: number
  limits: Record<string, [number, number]>
}

export interface RecommendParams {
  p_buckets: string[]
  p_budget: BudgetParam | null
  p_prefs: PrefKey[]
  p_regions: string[]
  p_commuters: { same: string; adjacent: string[] }[]
  p_excluded: number[]
  /** 0 = 거르기 없음 */
  p_min_households: number
  /** 금액 하한(만원). null = 없음 */
  p_price_min: number | null
  /** 금액 상한(만원). null = 없음 또는 "내 예산까지"(그때는 p_budget 으로) */
  p_price_max: number | null
}

/**
 * 설정 → recommend_complexes 인자. 서버는 인접 구 표를 들고 있지 않아 사람마다 "같은 구 / 옆 구"를 여기서 만든다.
 * 근무지 구를 못 찾은 사람(역 목록에서 사라진 역)은 빠지고, 그래서 아무도 안 남으면 출퇴근 선호도 빠진다.
 */
export function recommendParams(
  s: RecommendSettings,
  budget: BudgetParam | null,
  stations: ReadonlyMap<string, StationOption>,
  adjacency: Readonly<Record<string, readonly string[]>>,
): RecommendParams {
  const commuters: RecommendParams['p_commuters'] = []
  for (const c of activeCommuters(s)) {
    const same = workSigungu(c.work!, stations)
    if (same) commuters.push({ same, adjacent: [...(adjacency[same] ?? [])] })
  }
  const prefs = effectivePrefs(s).filter((k) => k !== 'commute' || commuters.length > 0)
  return {
    p_buckets: BUCKET_KEYS.filter((k) => s.buckets.includes(k)),
    // 상한 "내 예산까지"는 시군구별 한도로. 내 자금이 없어 한도가 없으면(budget null) 예산 상한만 빠지고 하한은 그대로(RQ-P2 A)
    p_budget: s.priceMax === 'budget' ? budget : null,
    p_prefs: prefs,
    p_regions: prefs.includes('region') ? s.regions : [],
    p_commuters: prefs.includes('commute') ? commuters : [],
    p_excluded: s.excluded,
    p_min_households: s.minHouseholds,
    p_price_min: s.priceMin,
    p_price_max: typeof s.priceMax === 'number' ? s.priceMax : null,
  }
}

/** 하한 > 상한(금액끼리)이면 지도와 같은 오류 문구, 아니면 null(상한 'budget' 이면 비교 안 함) */
export function settingsPriceError(s: Pick<RecommendSettings, 'priceMin' | 'priceMax'>): string | null {
  return priceRangeError(s.priceMin, s.priceMax)
}

/**
 * 실제로 적용되는 금액 거르기가 있나. budgetApplied = 내 자금이 있어 "내 예산까지" 한도를 넘길 수 있음.
 * 상한 'budget' 인데 내 자금이 없으면 상한은 빠진다(RQ-P2 A).
 */
export function isPriceApplied(s: Pick<RecommendSettings, 'priceMin' | 'priceMax'>, budgetApplied: boolean): boolean {
  return s.priceMin !== null || typeof s.priceMax === 'number' || (s.priceMax === 'budget' && budgetApplied)
}

/**
 * 금액 요약(결과 머리·빈 상태): 지도 금액 칩(priceSummary)과 같은 문자열 — "4억~예산 안", "4억~8억", "~예산 안", "3.5억~".
 * 적용되는 금액 거르기가 없으면 null(요약에서 생략). 내 자금이 없으면 "예산 안" 상한은 빼고 보인다(RR-46).
 */
export function priceShort(s: Pick<RecommendSettings, 'priceMin' | 'priceMax'>, budgetApplied: boolean): string | null {
  const max = s.priceMax === 'budget' && !budgetApplied ? null : s.priceMax
  return priceSummary({ ...DEFAULT_FILTER, priceMin: s.priceMin, priceMax: max })
}

/**
 * "내 예산의 70%부터" 칩 값(BANB-149): 수도권 규제 기준 살 수 있는 최대 금액(내 자금 카드 값, 만원) × 0.7 을 5천만 단위로 내림.
 * 부동소수 오차가 없게 정수로만 계산한다(350,000 × 0.7 = 244,999.99… 문제, QA RR-33).
 * 최대 금액이 없거나(자금 미입력·가용 현금 0) 결과가 0.5억 미만이면 null(칩 숨김), 30억을 넘으면 30억(RQ-P1 A).
 */
export function budgetFloor(maxPrice: number | null): number | null {
  if (maxPrice === null || !Number.isFinite(maxPrice) || maxPrice <= 0) return null
  const v = Math.floor((Math.round(maxPrice) * 7) / (10 * PRICE_STEP)) * PRICE_STEP
  if (v < PRICE_MIN) return null
  return Math.min(v, PRICE_MAX)
}

/** 칩 아래 "지금 기준 6.5억" */
export function budgetFloorLabel(v: number): string {
  return `지금 기준 ${eokLabel(v)}`
}

/** 최소 세대수 칩 짧은 형식(지도 세대수 칩과 같은 문자열): "300세대+", 제한 없음이면 null */
export function householdShort(min: number): string | null {
  return min > 0 ? `${min.toLocaleString('ko-KR')}세대+` : null
}

export interface FewResults {
  text: string
  /** "세대수 바꾸기" 버튼 */
  households: boolean
  /** "금액 범위 바꾸기" 버튼 */
  price: boolean
}

/**
 * 적은 결과 안내 줄(BANB-138 8절 + BANB-149 RR-50): 보이는 결과가 1~9개이고 세대수 또는 금액 거르기가 켜져 있을 때.
 *   세대수 켬(금액도 켰든 아니든): "300세대 이상 후보가 N곳이에요." + 켜진 것마다 버튼
 *   금액만 켬: "금액 범위 안 후보가 N곳이에요." + "금액 범위 바꾸기"
 * N = 화면에 실제로 보이는 결과 수(뺀 단지 반영, 결정 HQ1). 그 밖에는 null
 */
export function fewResultsLine(min: number, priceOn: boolean, shown: number): FewResults | null {
  if (shown < 1 || shown > FEW_RESULTS_MAX) return null
  const n = shown.toLocaleString('ko-KR')
  if (min > 0) return { text: `${min.toLocaleString('ko-KR')}세대 이상 후보가 ${n}곳이에요.`, households: true, price: priceOn }
  if (priceOn) return { text: `금액 범위 안 후보가 ${n}곳이에요.`, households: false, price: true }
  return null
}

/**
 * 결과 머리 요약: "20·30평대 · 4억~예산 안 · 300세대+" (평형을 안 고르면 "전체 평형", 금액 거르기가 없거나 세대수 제한 없음이면 생략).
 * 금액 부분은 지도 금액 칩과 같은 표기(priceShort, BANB-149)
 */
export function filterSummary(s: RecommendSettings, budgetApplied: boolean): string {
  const picked = BUCKET_KEYS.filter((k) => s.buckets.includes(k))
  let size = '전체 평형'
  if (picked.length > 0 && picked.length < BUCKET_KEYS.length) {
    const nums = picked.map((k) => (k === 'u10' ? '10평대 이하' : k === 'o50' ? '50평대+' : `${k.slice(1)}`))
    const plain = nums.filter((n) => /^\d+$/.test(n))
    const others = nums.filter((n) => !/^\d+$/.test(n))
    size = [...(others[0] === '10평대 이하' ? ['10평대 이하'] : []), ...(plain.length ? [`${plain.join('·')}평대`] : []), ...(others.includes('50평대+') ? ['50평대+'] : [])].join(' · ')
  }
  const price = priceShort(s, budgetApplied)
  return [size, ...(price ? [price] : []), ...(householdShort(s.minHouseholds) ? [householdShort(s.minHouseholds)!] : [])].join(' · ')
}
