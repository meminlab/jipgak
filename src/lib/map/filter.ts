/**
 * 지도 필터(BANB-80 1절) — 순수 함수. 화면·카카오맵·저장소와 무관하게 테스트한다(QA F·M·S절).
 *
 * 판정 단위는 평형: 단지는 "금액·평형·예산 조건을 한 평형이 동시에 만족"하고 세대수 조건을 만족할 때 보인다.
 *   - 금액: 평형별 최근 1건 실거래가(area_types.latest_price, 해제 제외), 하한 ≤ 가격 ≤ 상한(포함 경계)
 *   - 상한 "내 예산까지": 그 평형 최근 1건 기준 필요 자금 ≤ 종잣돈(viewComplex 와 같은 판정)
 *   - 평형: 전용면적 구간, 이상~미만
 *   - 세대수: households ≥ 최소값. 미확인(null)은 숨기고 "미확인 단지도 보기"로 켤 수 있음
 *   - 세대당 주차(BANB-84 S1): parking_spaces ÷ households ≥ 최소값(반올림 전 값으로 비교). 주차·세대수가 비었거나 세대수 0이면 미확인
 *   - 복도유형(S1): 계단식·복도식·혼합식 중 고른 것. 그 밖의 값(빈 값·"기타"·변형)은 미확인
 * 금액·평형 조건이 하나라도 켜지면 거래 없는 평형은 탈락한다.
 * 미확인 처리는 세 조건(세대수·주차·복도)이 같다: 조건마다 "미확인 단지도 보기" 토글, "미확인 N곳" = 그 조건만 미확인이라 빠진 단지 수.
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

/** 세대당 주차 최소값 선택지(하나만 고름) */
export const PARKING_OPTIONS: readonly number[] = [0.8, 1.0, 1.2, 1.5]

/** 복도유형 선택지. 순서 = 화면·칩 요약 순서(고정, QA Q6) */
export const HALLWAY_TYPES = ['계단식', '복도식', '혼합식'] as const
export type HallwayType = (typeof HALLWAY_TYPES)[number]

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
  /** 세대당 주차 최소값(PARKING_OPTIONS 중 하나). null = 전체 */
  minParking: number | null
  includeUnknownParking: boolean
  /** 복도유형(여러 개, HALLWAY_TYPES 순서). 빈 배열 = 조건 없음 */
  hallways: HallwayType[]
  includeUnknownHallway: boolean
}

export const DEFAULT_FILTER: MapFilter = {
  priceMin: null,
  priceMax: null,
  buckets: [],
  minHouseholds: null,
  includeUnknownHouseholds: false,
  minParking: null,
  includeUnknownParking: false,
  hallways: [],
  includeUnknownHallway: false,
}

/** 키는 v1 그대로 둔다. 새 항목은 추가만 하고, 없으면 기본값으로 읽는다(옛 값 호환, QA L-01). */
export const MAP_FILTER_KEY = 'jipgak.mapFilter.v1'

export function isPriceOn(f: MapFilter): boolean {
  return f.priceMin !== null || f.priceMax !== null
}

export function isFilterOn(f: MapFilter): boolean {
  return isPriceOn(f) || f.buckets.length > 0 || f.minHouseholds !== null || f.minParking !== null || f.hallways.length > 0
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

/** 미확인이 생길 수 있는 조건 */
export type UnknownKind = 'households' | 'parking' | 'hallway'
export const UNKNOWN_KINDS: readonly UnknownKind[] = ['households', 'parking', 'hallway']
export type UnknownCounts = Record<UnknownKind, number>

export interface FilterResult {
  /** 지도에 그릴 단지(입력 순서 유지) */
  views: ComplexView[]
  /**
   * 조건별로, 다른 켜진 조건은 모두 통과하고 그 조건만 미확인이라 빠진 단지 수(결정 기록 Q2, BANB-85 Q1).
   * 그 조건이 꺼져 있거나 토글이 켜져 있으면 0. 둘 이상 미확인인 단지는 어디에도 세지 않는다.
   */
  unknownExcluded: UnknownCounts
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

/**
 * K-apt 복도유형 원문 → 세 값 중 하나. 앞뒤 공백만 정리하고 정확히 일치할 때만 인정한다(그 밖은 미확인 = null).
 * 운영 DB 분포(2026-12-03)는 계단식·복도식·혼합식·기타·null뿐이라 변형 정규화는 두지 않는다.
 */
export function normalizeHallway(raw: string | null): HallwayType | null {
  if (raw === null) return null
  const v = raw.trim()
  return (HALLWAY_TYPES as readonly string[]).includes(v) ? (v as HallwayType) : null
}

function parkingKnown(parkingSpaces: number | null, households: number | null): boolean {
  return parkingSpaces !== null && households !== null && households > 0
}

/** 세대당 주차 ≥ 최소값. 반올림 전 값으로, 부동소수 오차 없이 정수로 비교한다(1199/1000 < 1.2 ≤ 1200/1000). */
export function parkingAtLeast(parkingSpaces: number, households: number, min: number): boolean {
  return parkingSpaces * 100 >= Math.round(min * 100) * households
}

/**
 * 세대당 주차 표시 "1.23대"(소수 둘째 자리 **내림**, BANB-89). 미확인이면 null. 지도 요약 시트·단지 상세가 같이 쓴다.
 * 내림이라 표시값과 필터 판정(0.8/1.0/1.2/1.5)이 항상 일치한다(1199/1000 → 1.19대, "1.2대+" 탈락).
 * 정수 연산 floor(주차 × 100 ÷ 세대수) — 부동소수 오차 없음(1005/1000 → 1.00대).
 */
export function parkingPerHouseholdLabel(parkingSpaces: number | null, households: number | null): string | null {
  if (!parkingKnown(parkingSpaces, households)) return null
  const scaled = parkingSpaces! * 100
  const hundredths = (scaled - (scaled % households!)) / households!
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}대`
}

/** 이 단지의 그 항목 값이 미확인인지(조건 값과 무관) */
export function isUnknown(c: ComplexSummary, kind: UnknownKind): boolean {
  switch (kind) {
    case 'households':
      return c.households === null
    case 'parking':
      return !parkingKnown(c.parkingSpaces, c.households)
    case 'hallway':
      return normalizeHallway(c.hallwayType) === null
  }
}

/** 조건이 켜져 있는지, 토글 상태 */
function condOf(f: MapFilter, kind: UnknownKind): { on: boolean; includeUnknown: boolean } {
  switch (kind) {
    case 'households':
      return { on: f.minHouseholds !== null, includeUnknown: f.includeUnknownHouseholds }
    case 'parking':
      return { on: f.minParking !== null, includeUnknown: f.includeUnknownParking }
    case 'hallway':
      return { on: f.hallways.length > 0, includeUnknown: f.includeUnknownHallway }
  }
}

/** 값이 확인된 단지의 조건 통과 여부(isUnknown 이 false 일 때만 부른다) */
function knownPass(c: ComplexSummary, f: MapFilter, kind: UnknownKind): boolean {
  switch (kind) {
    case 'households':
      return c.households! >= f.minHouseholds!
    case 'parking':
      return parkingAtLeast(c.parkingSpaces!, c.households!, f.minParking!)
    case 'hallway':
      return f.hallways.includes(normalizeHallway(c.hallwayType)!)
  }
}

/** 조건 하나의 판정: 통과 / 탈락 / 미확인(토글 꺼짐). 조건이 꺼졌거나 미확인+토글 켜짐이면 통과 */
function condPass(c: ComplexSummary, f: MapFilter, kind: UnknownKind): boolean | 'unknown' {
  const { on, includeUnknown } = condOf(f, kind)
  if (!on) return true
  if (isUnknown(c, kind)) return includeUnknown ? true : 'unknown'
  return knownPass(c, f, kind)
}

/** 화면 안 단지 전체에 필터를 적용한다. f 는 effectiveFilter 를 거친 값을 넘긴다. */
export function applyMapFilter(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null): FilterResult {
  const views: ComplexView[] = []
  const unknownExcluded: UnknownCounts = { households: 0, parking: 0, hallway: 0 }
  for (const c of complexes) {
    const unknowns: UnknownKind[] = []
    let failed = false
    for (const kind of UNKNOWN_KINDS) {
      const r = condPass(c, f, kind)
      if (r === false) failed = true
      else if (r === 'unknown') unknowns.push(kind)
    }
    if (failed) continue
    const view = viewFiltered(c, f, judge)
    if (view === null) continue
    if (unknowns.length === 0) views.push(view)
    else if (unknowns.length === 1) unknownExcluded[unknowns[0]]++
  }
  return { views, unknownExcluded }
}

/**
 * 시트의 "○○ 미확인 N곳"(결정 기록 Q2, BANB-85 Q1): 다른 켜진 조건은 모두 통과하고(토글이 켜진 조건의 미확인은 통과로 봄)
 * 그 항목만 미확인인 단지 수. 그 조건의 최소값·토글과 무관하므로 시트에서 값을 고르기 전에도, 토글을 켠 뒤에도 같은 수를 보여준다.
 */
export function unknownCount(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null, kind: UnknownKind): number {
  let n = 0
  for (const c of complexes) {
    if (!isUnknown(c, kind)) continue
    if (UNKNOWN_KINDS.some((k) => k !== kind && condPass(c, f, k) !== true)) continue
    if (viewFiltered(c, f, judge) !== null) n++
  }
  return n
}

export function unknownCounts(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null): UnknownCounts {
  return {
    households: unknownCount(complexes, f, judge, 'households'),
    parking: unknownCount(complexes, f, judge, 'parking'),
    hallway: unknownCount(complexes, f, judge, 'hallway'),
  }
}

/** 세대수 시트용(BANB-80 호환) */
export function unknownHouseholdCount(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null): number {
  return unknownCount(complexes, f, judge, 'households')
}

/**
 * "단지 정보를 모으는 중이라 미확인이 많아요" 안내(BANB-85 Q2):
 * 분모 = 불러온 영역 단지 전체, 분자 = 켜진 세대수·주차·복도 조건 중 하나라도 미확인인 단지(토글 무관, 한 단지는 1번).
 * 세 조건이 모두 꺼졌거나 단지가 없으면 띄우지 않는다. 절반 이상(≥ 50%)이면 띄운다.
 */
export function manyUnknown(complexes: readonly ComplexSummary[], f: MapFilter): boolean {
  const kinds = UNKNOWN_KINDS.filter((k) => condOf(f, k).on)
  if (kinds.length === 0 || complexes.length === 0) return false
  const n = complexes.filter((c) => kinds.some((k) => isUnknown(c, k))).length
  return n * 2 >= complexes.length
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

/** 주차 선택지 표기 "1.0대": 선택지와 칩이 같은 표기(QA Q5) */
export function parkingOptionLabel(v: number): string {
  return `${v.toFixed(1)}대`
}

/** 주차 칩 요약 "주차 1.2대+". 꺼져 있으면 null */
export function parkingSummary(f: MapFilter): string | null {
  return f.minParking === null ? null : `주차 ${parkingOptionLabel(f.minParking)}+`
}

/** 복도 칩 요약 "계단식·혼합식"(계단식→복도식→혼합식 고정 순서). 꺼져 있으면 null */
export function hallwaySummary(f: MapFilter): string | null {
  const picked = HALLWAY_TYPES.filter((h) => f.hallways.includes(h))
  return picked.length === 0 ? null : picked.join('·')
}

/**
 * 필터 전체 요약 "7억~예산 안 · 30평대 · 500세대+ · 계단식"(저장한 조건 목록, QA S-01·B-05). 칩 요약과 같은 표기.
 * 조건이 하나도 없으면 null.
 */
export function filterSummary(f: MapFilter, unit: AreaUnit): string | null {
  const parts = [
    priceSummary(f),
    bucketSummary(f.buckets, unit),
    householdSummary(f),
    parkingSummary(f),
    hallwaySummary(f),
  ].filter((v): v is string => v !== null)
  return parts.length === 0 ? null : parts.join(' · ')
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
  return readMapFilter(obj).filter
}

/** 저장 필터(jsonb)·기기 저장값을 항목 단위로 읽은 결과. broken = 값이 있었는데 못 쓴 항목이 있음 */
export interface ReadFilter {
  filter: MapFilter
  broken: boolean
}

const FILTER_KEYS = Object.keys(DEFAULT_FILTER) as (keyof MapFilter)[]

/**
 * 객체 → MapFilter. 깨진 항목만 기본값으로 바꾸고 나머지는 살린다(BANB-84 S2, QA R-04~R-06).
 *   - 빠진 키(옛 형식) = 조용히 기본값(broken 아님, 기획 결정 12-03 / QA Q7)
 *   - 값이 있는데 선택지 밖·타입 다름·하한 > 상한·모르는 키 = 그 항목 기본값 + broken
 *   - 배열(평형·복도)에 모르는 값이 섞이면 아는 값만 남기고 broken
 *   - 객체가 아님(null·문자열·배열) = 전부 기본값 + broken
 */
export function readMapFilter(obj: unknown): ReadFilter {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return { filter: DEFAULT_FILTER, broken: true }
  const o = obj as Record<string, unknown>
  let broken = Object.keys(o).some((k) => !(FILTER_KEYS as string[]).includes(k))
  /** 키가 없으면 기본값(문구 없음), 있는데 못 쓰면 기본값 + broken */
  const pick = <T,>(key: keyof MapFilter, ok: (v: unknown) => v is T, fallback: T): T => {
    if (!(key in o)) return fallback
    if (ok(o[key])) return o[key]
    broken = true
    return fallback
  }
  const isNull = (v: unknown): v is null => v === null
  const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
  /** 배열은 아는 값만 남긴다(고정 순서·중복 제거). 모르는 값이 섞였거나 배열이 아니면 broken */
  const listOf = <T extends string>(key: keyof MapFilter, allowed: readonly T[]): T[] => {
    if (!(key in o)) return []
    const v = o[key]
    if (!Array.isArray(v)) {
      broken = true
      return []
    }
    if (!v.every((x) => (allowed as readonly unknown[]).includes(x))) broken = true
    return allowed.filter((a) => v.includes(a))
  }

  let priceMin = pick<number | null>('priceMin', (v): v is number | null => isNull(v) || validPrice(v), null)
  let priceMax = pick<PriceUpper>('priceMax', (v): v is PriceUpper => isNull(v) || v === 'budget' || validPrice(v), null)
  if (priceRangeError(priceMin, priceMax) !== null) {
    priceMin = null
    priceMax = null
    broken = true
  }
  const buckets = listOf<BucketKey>('buckets', BUCKET_KEYS)
  const hallways = listOf<HallwayType>('hallways', HALLWAY_TYPES)
  return {
    filter: {
      priceMin,
      priceMax,
      buckets,
      minHouseholds: pick<number | null>(
        'minHouseholds',
        (v): v is number | null => isNull(v) || (typeof v === 'number' && HOUSEHOLD_OPTIONS.includes(v)),
        null,
      ),
      includeUnknownHouseholds: pick('includeUnknownHouseholds', isBool, false),
      minParking: pick<number | null>(
        'minParking',
        (v): v is number | null => isNull(v) || (typeof v === 'number' && PARKING_OPTIONS.includes(v)),
        null,
      ),
      includeUnknownParking: pick('includeUnknownParking', isBool, false),
      hallways,
      includeUnknownHallway: pick('includeUnknownHallway', isBool, false),
    },
    broken,
  }
}

export function serializeMapFilter(f: MapFilter): string {
  return JSON.stringify(f)
}
