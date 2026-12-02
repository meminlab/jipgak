/**
 * 지도 필터(BANB-80 1절) — 순수 함수. 화면·카카오맵·저장소와 무관하게 테스트한다(QA F·M·S절).
 *
 * 판정 단위는 평형: 단지는 "금액·평형·예산 조건을 한 평형이 동시에 만족"하고 세대수 조건을 만족할 때 보인다.
 *   - 금액: 평형별 최근 1건 실거래가(area_types.latest_price, 해제 제외), 하한 ≤ 가격 ≤ 상한(포함 경계)
 *   - 상한 "내 예산까지": 그 평형 최근 1건 기준 필요 자금 ≤ 종잣돈(viewComplex 와 같은 판정)
 *   - 평형: 전용면적 구간, 이상~미만
 *   - 세대수: households ≥ 최소값. 미확인(null)은 숨기고 "미확인 단지도 보기"로 켤 수 있음
 * 금액·평형 조건이 하나라도 켜지면 거래 없는 평형은 탈락한다.
 * 마커 대표 평형·색은 조건을 통과한 평형만으로 viewComplex 규칙을 적용한다(결정 기록 Q1).
 */
import type { AreaUnit } from '../areaUnit'
import { viewComplexOf, type ComplexSummary, type ComplexView, type Judge, type TradedArea } from './summary'

// ---------------------------------------------------------------------------
// 선택지
// ---------------------------------------------------------------------------

/** 금액 선택지: 0.5억(5,000만) 간격, 0.5억 ~ 30억. 단위 만원 */
export const PRICE_STEP = 5000
export const PRICE_MIN = 5000
export const PRICE_MAX = 300000
export const PRICE_OPTIONS: readonly number[] = Array.from(
  { length: PRICE_MAX / PRICE_STEP },
  (_, i) => PRICE_MIN + i * PRICE_STEP,
)

/** 세대수 최소값 선택지(최대값은 두지 않음) */
export const HOUSEHOLD_OPTIONS: readonly number[] = [100, 300, 500, 1000, 2000]

export type BucketKey = 'u10' | 'p20' | 'p30' | 'p40' | 'o50'

export interface Bucket {
  key: BucketKey
  /** 평 표기 */
  pyeong: string
  /** 전용 범위 표기 */
  range: string
  /** 전용 ㎡ 이상 */
  min: number
  /** 전용 ㎡ 미만 */
  max: number
}

/** 평형 구간(전용 기준, 이상~미만). 순서 = 화면 순서 */
export const BUCKETS: readonly Bucket[] = [
  { key: 'u10', pyeong: '10평대 이하', range: '전용 50㎡ 미만', min: 0, max: 50 },
  { key: 'p20', pyeong: '20평대', range: '전용 50~75㎡', min: 50, max: 75 },
  { key: 'p30', pyeong: '30평대', range: '전용 75~100㎡', min: 75, max: 100 },
  { key: 'p40', pyeong: '40평대', range: '전용 100~125㎡', min: 100, max: 125 },
  { key: 'o50', pyeong: '50평대+', range: '전용 125㎡ 이상', min: 125, max: Infinity },
]
const BUCKET_KEYS = BUCKETS.map((b) => b.key)

export function bucketOf(exclusiveArea: number): BucketKey {
  for (const b of BUCKETS) if (exclusiveArea >= b.min && exclusiveArea < b.max) return b.key
  return 'u10' // 음수·NaN 같은 비정상값은 가장 작은 구간으로(DB 제약상 생기지 않음)
}

// ---------------------------------------------------------------------------
// 필터 값
// ---------------------------------------------------------------------------

/** 금액 상한: 제한 없음(null) / 내 예산까지('budget') / 금액(만원) */
export type PriceUpper = number | 'budget' | null

export interface MapFilter {
  /** 금액 하한(만원). null = 제한 없음 */
  priceMin: number | null
  priceMax: PriceUpper
  /** 평형 구간(여러 개). 빈 배열 = 조건 없음 */
  buckets: BucketKey[]
  /** 최소 세대수. null = 전체 */
  minHouseholds: number | null
  /** 세대수 조건이 켜졌을 때 세대수 미확인 단지도 보기(기본 꺼짐) */
  includeUnknownHouseholds: boolean
}

export const DEFAULT_FILTER: MapFilter = {
  priceMin: null,
  priceMax: null,
  buckets: [],
  minHouseholds: null,
  includeUnknownHouseholds: false,
}

export const MAP_FILTER_KEY = 'jipgak.mapFilter.v1'

export function isPriceOn(f: MapFilter): boolean {
  return f.priceMin !== null || f.priceMax !== null
}

export function isFilterOn(f: MapFilter): boolean {
  return isPriceOn(f) || f.buckets.length > 0 || f.minHouseholds !== null
}

/** 하한 > 상한이면 적용을 막는다(QA F-06). 문제 없으면 null */
export function priceRangeError(min: number | null, max: PriceUpper): string | null {
  if (min !== null && typeof max === 'number' && min > max) return '최소 금액이 최대 금액보다 커요. 다시 골라 주세요.'
  return null
}

/**
 * 내 조건이 없으면(판정 불가) "내 예산까지"는 적용하지 않는다(QA S-04). 하한은 그대로 둔다.
 * 저장값은 바꾸지 않고, 화면에서 쓸 "실제 적용 필터"만 만든다.
 */
export function effectiveFilter(f: MapFilter, canJudge: boolean): MapFilter {
  return f.priceMax === 'budget' && !canJudge ? { ...f, priceMax: null } : f
}

// ---------------------------------------------------------------------------
// 판정
// ---------------------------------------------------------------------------

export interface FilterResult {
  /** 지도에 그릴 단지(입력 순서 유지) */
  views: ComplexView[]
  /** 다른 조건은 모두 통과하고 세대수만 미확인이라 빠진 단지 수(결정 기록 Q2). 세대수 조건이 꺼져 있으면 0 */
  unknownExcluded: number
}

function isTraded(a: ComplexSummary['areas'][number]): a is TradedArea {
  return a.latestPrice !== null && a.latestDate !== null
}

/**
 * 단지 하나에 평형 조건(금액·평형·예산)을 적용해 화면용 판정을 만든다. 통과하는 평형이 없으면 null.
 * judge 는 마커 색·필요 자금 계산용(내 조건 없으면 null). "내 예산까지"는 judge 가 있을 때만 의미가 있다.
 */
export function viewFiltered(complex: ComplexSummary, f: MapFilter, judge: Judge | null): ComplexView | null {
  const areaCond = isPriceOn(f) || f.buckets.length > 0
  if (!areaCond) return viewComplexOf(complex, complex.areas, judge)
  const buckets = new Set(f.buckets)
  const passed = complex.areas.filter(
    (a): a is TradedArea =>
      isTraded(a) &&
      (f.priceMin === null || a.latestPrice >= f.priceMin) &&
      (typeof f.priceMax !== 'number' || a.latestPrice <= f.priceMax) &&
      (buckets.size === 0 || buckets.has(bucketOf(a.exclusiveArea))),
  )
  if (passed.length === 0) return null
  const view = viewComplexOf(complex, passed, judge)
  if (f.priceMax === 'budget') {
    if (judge === null) return view // effectiveFilter 로 걸러지지만 방어적으로: 판정 불가면 예산 조건 미적용
    // 통과 평형 중 예산 안 평형이 있어야 보인다. 있으면 viewComplexOf 가 이미 예산 안 평형을 대표로 골랐다.
    return view.inBudget === true ? view : null
  }
  return view
}

function householdsPass(households: number | null, f: MapFilter): boolean | 'unknown' {
  if (f.minHouseholds === null) return true
  if (households === null) return f.includeUnknownHouseholds ? true : 'unknown'
  return households >= f.minHouseholds
}

/** 화면 안 단지 전체에 필터를 적용한다. f 는 effectiveFilter 를 거친 값을 넘긴다. */
export function applyMapFilter(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null): FilterResult {
  const views: ComplexView[] = []
  let unknownExcluded = 0
  for (const c of complexes) {
    const hh = householdsPass(c.households, f)
    if (hh === false) continue
    const view = viewFiltered(c, f, judge)
    if (view === null) continue
    if (hh === 'unknown') {
      unknownExcluded++
      continue
    }
    views.push(view)
  }
  return { views, unknownExcluded }
}

/**
 * 세대수 시트의 "세대수 미확인 N곳"(결정 기록 Q2): 다른 조건은 모두 통과하고 세대수만 미확인인 단지 수.
 * 세대수 최소값과 무관하므로(미확인은 어떤 최소값에도 판정 불가) 시트에서 값을 고르기 전에도 같은 수를 보여준다.
 */
export function unknownHouseholdCount(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null): number {
  let n = 0
  for (const c of complexes) if (c.households === null && viewFiltered(c, f, judge) !== null) n++
  return n
}

/** 클러스터 숫자: 개수 + 예산 안 개수(필터를 통과한 단지만 들어온다 — QA M-03) */
export function clusterCounts(members: readonly Pick<ComplexView, 'inBudget'>[]): { count: number; inBudget: number } {
  return { count: members.length, inBudget: members.filter((m) => m.inBudget === true).length }
}

// ---------------------------------------------------------------------------
// 표기
// ---------------------------------------------------------------------------

/** 금액 선택지 표기: 5000 → "0.5억", 75000 → "7.5억", 300000 → "30억" */
export function eokLabel(manwon: number): string {
  return `${manwon / 10000}억`
}

/** 금액 칩 요약(QA F-09). 꺼져 있으면 null → 기본 칩 "금액" */
export function priceSummary(f: MapFilter): string | null {
  if (!isPriceOn(f)) return null
  const lo = f.priceMin === null ? '' : eokLabel(f.priceMin)
  const hi = f.priceMax === null ? '' : f.priceMax === 'budget' ? '예산 안' : eokLabel(f.priceMax)
  return `${lo}~${hi}`
}

/** 평형 칩 한 줄(QA F-16): 평 모드 "30평대 · 전용 75~100㎡", ㎡ 모드 "전용 75~100㎡" */
export function bucketLabel(b: Bucket, unit: AreaUnit): string {
  return unit === 'm2' ? b.range : `${b.pyeong} · ${b.range}`
}

function rangeText(min: number, max: number): string {
  if (min === 0) return `전용 ${max}㎡ 미만`
  if (max === Infinity) return `전용 ${min}㎡ 이상`
  return `전용 ${min}~${max}㎡`
}

/**
 * 평형 칩 요약. 꺼져 있으면 null.
 *   평 모드: 1개 = 그 이름("30평대"), 20·30·40평대끼리면 "20·30평대", 그 밖엔 "10평대 이하 외 1"
 *   ㎡ 모드: 이어진 구간이면 합쳐서 "전용 50~100㎡", 떨어져 있으면 "전용 50~75㎡ 외 1"
 */
export function bucketSummary(keys: readonly BucketKey[], unit: AreaUnit): string | null {
  const picked = BUCKETS.filter((b) => keys.includes(b.key))
  if (picked.length === 0) return null
  if (unit === 'm2') {
    const idx = picked.map((b) => BUCKETS.indexOf(b))
    const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1)
    if (contiguous) return rangeText(picked[0].min, picked[picked.length - 1].max)
    return `${picked[0].range} 외 ${picked.length - 1}`
  }
  if (picked.length === 1) return picked[0].pyeong
  if (picked.every((b) => b.key === 'p20' || b.key === 'p30' || b.key === 'p40')) {
    return `${picked.map((b) => b.pyeong.replace('평대', '')).join('·')}평대`
  }
  return `${picked[0].pyeong} 외 ${picked.length - 1}`
}

/** 세대수 칩 요약(QA F-22): "500세대+". 꺼져 있으면 null */
export function householdSummary(f: MapFilter): string | null {
  return f.minHouseholds === null ? null : `${f.minHouseholds.toLocaleString('ko-KR')}세대+`
}

// ---------------------------------------------------------------------------
// 저장값 해석(localStorage) — 깨진 값은 항목 단위로 기본값(QA S-03)
// ---------------------------------------------------------------------------

function validPrice(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= PRICE_MIN && v <= PRICE_MAX && v % PRICE_STEP === 0
}

export function parseMapFilter(raw: string | null): MapFilter {
  if (raw === null) return DEFAULT_FILTER
  let obj: unknown
  try {
    obj = JSON.parse(raw)
  } catch {
    return DEFAULT_FILTER
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return DEFAULT_FILTER
  const o = obj as Record<string, unknown>
  let priceMin = validPrice(o.priceMin) ? o.priceMin : null
  let priceMax: PriceUpper = o.priceMax === 'budget' ? 'budget' : validPrice(o.priceMax) ? o.priceMax : null
  if (priceRangeError(priceMin, priceMax) !== null) {
    priceMin = null
    priceMax = null
  }
  const buckets = Array.isArray(o.buckets)
    ? BUCKET_KEYS.filter((k) => (o.buckets as unknown[]).includes(k))
    : []
  const minHouseholds =
    typeof o.minHouseholds === 'number' && HOUSEHOLD_OPTIONS.includes(o.minHouseholds) ? o.minHouseholds : null
  return {
    priceMin,
    priceMax,
    buckets,
    minHouseholds,
    includeUnknownHouseholds: o.includeUnknownHouseholds === true,
  }
}

export function serializeMapFilter(f: MapFilter): string {
  return JSON.stringify(f)
}
