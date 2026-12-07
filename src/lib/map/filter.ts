/**
 * 지도 필터(BANB-80 1절) — 순수 함수. 화면·카카오맵·저장소와 무관하게 테스트한다(QA F·M·S절).
 *
 * 판정 단위는 평형: 단지는 "금액·평형·예산 조건을 한 평형이 동시에 만족"하고 세대수 조건을 만족할 때 보인다.
 *   - 금액: 평형별 최근 1건 실거래가(area_types.latest_price, 해제 제외), 하한 ≤ 가격 ≤ 상한(포함 경계)
 *   - 상한 "내 예산까지": 그 평형 최근 1건 기준 필요 자금 ≤ 종잣돈(viewComplex 와 같은 판정)
 *   - 평형: 전용면적 구간, 이상~미만
 *   - 세대수: 최소값 ≤ households ≤ 최대값(BANB-93, 양 끝 포함). 미확인(null)은 숨기고 "미확인 단지도 보기"로 켤 수 있음
 *   - 입주년차(BANB-93): ageYears()(화면의 N년차와 같은 값) 최소 ≤ N ≤ 최대. 사용승인일·건축년도가 없거나 미래면 미확인
 *   - 세대당 주차(BANB-84 S1): parking_spaces ÷ households ≥ 최소값(반올림 전 값으로 비교). 주차·세대수가 비었거나 세대수 0이면 미확인
 *   - 복도유형(S1): 계단식·복도식·혼합식 중 고른 것. 그 밖의 값(빈 값·"기타"·변형)은 미확인
 *   - 난방(BANB-94): 지역난방·개별난방·중앙난방 중 고른 것. 앞뒤 공백 정리 후 정확히 같을 때만, 그 밖은 미확인
 *   - 전세(BANB-99, 평형 단위): 전세가율(area_types.jeonse_ratio, 정수 %)·갭(jeonse_gap, 만원) 범위, 또는 "마이너스 갭만"(갭 < 0)
 *   - 월세수익률(BANB-99, 평형 단위): rent_yield_tenths(0.1% 단위 정수) 범위. DB 계산값을 그대로 비교해 표시값 = 판정값(부동소수 없음)
 *   - 용적률·건폐율(BANB-108, 단지 단위): 원값을 정수 % 내림(ratioPercent, 상세 표시와 같은 함수)한 값으로 범위 판정.
 *     두 항목은 "용적률·건폐율" 한 묶음의 미확인: 켜진 항목 중 값이 있는 것이 하나라도 탈락이면 탈락, 아니면 켜진 항목 중 하나라도 값이 없으면 미확인
 * 금액·평형 조건이 하나라도 켜지면 거래 없는 평형은 탈락한다.
 * 금액·평형·예산·전세·월세 조건은 한 평형이 동시에 만족해야 한다(BANB-92 F6).
 * 미확인 처리는 여덟 조건(세대수·입주년차·용적률·건폐율 묶음·주차·복도·난방·전세·월세수익률)이 같다: 조건마다 "미확인 단지도 보기" 토글, "미확인 N곳" = 그 조건만 미확인이라 빠진 단지 수.
 *   전세·월세는 평형 단위 미확인(F6 보충 Q13): 모든 조건을 만족하는 평형이 없고, 알려진 조건은 모두 만족하면서 전세(또는 월세)만 미확인인 평형이 있으면
 *   그 단지는 미확인. 단지의 미확인 조건 = 그런 평형들의 미확인 조건 합집합 + 단지 단위 미확인 조건.
 * 마커 대표 평형·색은 조건을 통과한 평형만으로 viewComplex 규칙을 적용한다(결정 기록 Q1).
 */
import type { AreaUnit } from '../areaUnit'
import { ratioPercent } from '../ratio'
import { ageYears, viewComplexOf, type AreaSummary, type ComplexSummary, type ComplexView, type Judge, type TradedArea } from './summary'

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

/**
 * 세대수 선택지(BANB-93 슬라이더 눈금 0·100·300·500·1,000·2,000·제한 없음).
 * 왼쪽 끝 0 = 하한 없음(null로 저장), 오른쪽 끝 = 상한 없음(null). 하한·상한 모두 이 값만 저장한다.
 */
export const HOUSEHOLD_OPTIONS: readonly number[] = [100, 300, 500, 1000, 2000]

/**
 * 입주년차 선택지(년차, BANB-93 눈금 1(신축)·5·10·…·30·제한 없음).
 * 하한 1 = 하한 없음(null로 저장). 상한은 1(신축)도 고를 수 있다.
 */
export const AGE_OPTIONS: readonly number[] = [1, 5, 10, 15, 20, 25, 30]
/** 하한으로 저장할 수 있는 값(1은 하한 없음과 같아 null로 저장) */
export const AGE_MIN_OPTIONS: readonly number[] = AGE_OPTIONS.filter((v) => v > 1)

/** 세대당 주차 최소값 선택지(하나만 고름) */
export const PARKING_OPTIONS: readonly number[] = [0.8, 1.0, 1.2, 1.5]

/** 전세가율 눈금(%, BANB-99): 제한 없음 · 40 … 90 · 제한 없음. 하한·상한 모두 이 값만 저장한다 */
export const JEONSE_RATIO_OPTIONS: readonly number[] = [40, 50, 60, 70, 80, 90]
/** 갭가격 눈금(만원): 제한 없음(마이너스 포함) · 0 · 5천만 · 1억 · 2억 · 3억 · 5억 · 제한 없음 */
export const GAP_OPTIONS: readonly number[] = [0, 5000, 10000, 20000, 30000, 50000]
/** 월세수익률 눈금(%): 제한 없음 · 2 … 6 · 제한 없음 */
export const RENT_YIELD_OPTIONS: readonly number[] = [2, 3, 4, 5, 6]

/** 용적률 눈금(%, BANB-108): 제한 없음 · 100 … 300 · 제한 없음. 하한·상한 모두 이 값만 저장한다 */
export const FLOOR_AREA_RATIO_OPTIONS: readonly number[] = [100, 150, 200, 250, 300]
/** 건폐율 눈금(%): 제한 없음 · 10 … 30 · 제한 없음 */
export const BUILDING_COVERAGE_OPTIONS: readonly number[] = [10, 15, 20, 25, 30]

/** 복도유형 선택지. 순서 = 화면·칩 요약 순서(고정, QA Q6) */
export const HALLWAY_TYPES = ['계단식', '복도식', '혼합식'] as const
export type HallwayType = (typeof HALLWAY_TYPES)[number]

/** 난방 방식 선택지(BANB-94). 저장값은 K-apt 원문과 같은 이름, 순서 = 화면·칩 요약 순서(지역→개별→중앙 고정) */
export const HEATING_TYPES = ['지역난방', '개별난방', '중앙난방'] as const
export type HeatingType = (typeof HEATING_TYPES)[number]
/** 시트 칩 표기 `지역`·`개별`·`중앙` */
export function heatingChipLabel(h: HeatingType): string {
  return h.replace('난방', '')
}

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
  /** 최소 세대수. null = 하한 없음 */
  minHouseholds: number | null
  /** 최대 세대수(BANB-93). null = 제한 없음 */
  maxHouseholds: number | null
  /** 세대수 조건이 켜졌을 때 세대수 미확인 단지도 보기(기본 꺼짐) */
  includeUnknownHouseholds: boolean
  /** 입주년차 하한·상한(년차, BANB-93). null = 제한 없음 */
  minAge: number | null
  maxAge: number | null
  includeUnknownAge: boolean
  /** 용적률 하한·상한(정수 %, BANB-108). null = 제한 없음 */
  floorAreaRatioMin: number | null
  floorAreaRatioMax: number | null
  /** 건폐율 하한·상한(정수 %). null = 제한 없음 */
  buildingCoverageMin: number | null
  buildingCoverageMax: number | null
  /** 용적률·건폐율 한 묶음의 미확인 토글 */
  includeUnknownRatios: boolean
  /** 세대당 주차 최소값(PARKING_OPTIONS 중 하나). null = 전체 */
  minParking: number | null
  includeUnknownParking: boolean
  /** 복도유형(여러 개, HALLWAY_TYPES 순서). 빈 배열 = 조건 없음 */
  hallways: HallwayType[]
  includeUnknownHallway: boolean
  /** 난방(여러 개, HEATING_TYPES 순서, BANB-94). 빈 배열 = 조건 없음 */
  heatings: HeatingType[]
  includeUnknownHeating: boolean
  /** 전세가율 하한·상한(%, BANB-99). null = 제한 없음 */
  jeonseRatioMin: number | null
  jeonseRatioMax: number | null
  /** 갭가격 하한·상한(만원). 하한 null = 제한 없음(마이너스 포함) */
  gapMin: number | null
  gapMax: number | null
  /** 켜면 갭 < 0만(gapMin·gapMax 는 남겨 두고 판정에서 무시) */
  gapNegativeOnly: boolean
  /** 전세가율·갭 한 묶음의 미확인 토글 */
  includeUnknownJeonse: boolean
  /** 월세수익률 하한·상한(%). null = 제한 없음 */
  rentYieldMin: number | null
  rentYieldMax: number | null
  includeUnknownRentYield: boolean
}

export const DEFAULT_FILTER: MapFilter = {
  priceMin: null,
  priceMax: null,
  buckets: [],
  minHouseholds: null,
  maxHouseholds: null,
  includeUnknownHouseholds: false,
  minAge: null,
  maxAge: null,
  includeUnknownAge: false,
  floorAreaRatioMin: null,
  floorAreaRatioMax: null,
  buildingCoverageMin: null,
  buildingCoverageMax: null,
  includeUnknownRatios: false,
  minParking: null,
  includeUnknownParking: false,
  hallways: [],
  includeUnknownHallway: false,
  heatings: [],
  includeUnknownHeating: false,
  jeonseRatioMin: null,
  jeonseRatioMax: null,
  gapMin: null,
  gapMax: null,
  gapNegativeOnly: false,
  includeUnknownJeonse: false,
  rentYieldMin: null,
  rentYieldMax: null,
  includeUnknownRentYield: false,
}

/** 키는 v1 그대로 둔다. 새 항목은 추가만 하고, 없으면 기본값으로 읽는다(옛 값 호환, QA L-01). */
export const MAP_FILTER_KEY = 'jipgak.mapFilter.v1'

export function isPriceOn(f: MapFilter): boolean {
  return f.priceMin !== null || f.priceMax !== null
}

export function isHouseholdsOn(f: MapFilter): boolean {
  return f.minHouseholds !== null || f.maxHouseholds !== null
}

export function isAgeOn(f: MapFilter): boolean {
  return f.minAge !== null || f.maxAge !== null
}

export function isFloorAreaRatioOn(f: MapFilter): boolean {
  return f.floorAreaRatioMin !== null || f.floorAreaRatioMax !== null
}

export function isBuildingCoverageOn(f: MapFilter): boolean {
  return f.buildingCoverageMin !== null || f.buildingCoverageMax !== null
}

/** 용적률·건폐율 묶음 중 하나라도 켜짐 */
export function isRatiosOn(f: MapFilter): boolean {
  return isFloorAreaRatioOn(f) || isBuildingCoverageOn(f)
}

export function isJeonseRatioOn(f: MapFilter): boolean {
  return f.jeonseRatioMin !== null || f.jeonseRatioMax !== null
}

export function isGapOn(f: MapFilter): boolean {
  return f.gapNegativeOnly || f.gapMin !== null || f.gapMax !== null
}

/** 전세 묶음(전세가율·갭) 중 하나라도 켜짐 */
export function isJeonseOn(f: MapFilter): boolean {
  return isJeonseRatioOn(f) || isGapOn(f)
}

export function isRentYieldOn(f: MapFilter): boolean {
  return f.rentYieldMin !== null || f.rentYieldMax !== null
}

/** 켜진 항목 수(칩 줄 [필터 N]) = 요약 칩 수. 금액·평형·세대수·입주년차·용적률·건폐율·전세가율·갭·월세수익률·주차·복도·난방 각 1 */
export function activeCount(f: MapFilter): number {
  return [
    isPriceOn(f),
    f.buckets.length > 0,
    isHouseholdsOn(f),
    isAgeOn(f),
    isFloorAreaRatioOn(f),
    isBuildingCoverageOn(f),
    isJeonseRatioOn(f),
    isGapOn(f),
    isRentYieldOn(f),
    f.minParking !== null,
    f.hallways.length > 0,
    f.heatings.length > 0,
  ].filter(Boolean).length
}

export function isFilterOn(f: MapFilter): boolean {
  return activeCount(f) > 0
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

/** 단지 단위로 미확인이 정해지는 조건. ratios = 용적률·건폐율 한 묶음(BANB-108) */
export type ComplexUnknownKind = 'households' | 'age' | 'ratios' | 'parking' | 'hallway' | 'heating'
/** 평형 단위로 미확인이 정해지는 조건(BANB-99). jeonse = 전세가율·갭 한 묶음 */
export type AreaUnknownKind = 'jeonse' | 'rentYield'
/** 미확인이 생길 수 있는 조건 */
export type UnknownKind = ComplexUnknownKind | AreaUnknownKind
export const COMPLEX_UNKNOWN_KINDS: readonly ComplexUnknownKind[] = ['households', 'age', 'ratios', 'parking', 'hallway', 'heating']
export const AREA_UNKNOWN_KINDS: readonly AreaUnknownKind[] = ['jeonse', 'rentYield']
export const UNKNOWN_KINDS: readonly UnknownKind[] = [...COMPLEX_UNKNOWN_KINDS, ...AREA_UNKNOWN_KINDS]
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

/** 평형의 전세(전세가율·갭) 또는 월세수익률 값이 없는지(DB 요약 null = 창 안 거래 0건 또는 매매 0건) */
export function isAreaUnknown(a: AreaSummary, kind: AreaUnknownKind): boolean {
  if (kind === 'jeonse') return a.jeonseRatio == null || a.jeonseGap == null
  return a.rentYieldTenths == null
}

function areaCondOf(f: MapFilter, kind: AreaUnknownKind): { on: boolean; includeUnknown: boolean } {
  return kind === 'jeonse'
    ? { on: isJeonseOn(f), includeUnknown: f.includeUnknownJeonse }
    : { on: isRentYieldOn(f), includeUnknown: f.includeUnknownRentYield }
}

/** 값이 있는 평형의 전세·월세 조건 통과(양 끝 포함). 월세수익률은 0.1% 단위 정수끼리 비교 */
function areaKnownPass(a: AreaSummary, f: MapFilter, kind: AreaUnknownKind): boolean {
  if (kind === 'rentYield') {
    return inRange(a.rentYieldTenths!, f.rentYieldMin === null ? null : f.rentYieldMin * 10, f.rentYieldMax === null ? null : f.rentYieldMax * 10)
  }
  if (isJeonseRatioOn(f) && !inRange(a.jeonseRatio!, f.jeonseRatioMin, f.jeonseRatioMax)) return false
  if (f.gapNegativeOnly) return a.jeonseGap! < 0
  return inRange(a.jeonseGap!, f.gapMin, f.gapMax)
}

/** 평형 조건 결과: 모두 만족하는 평형이 있으면 view, 없고 미확인만 남은 평형이 있으면 그 미확인 조건, 그 밖은 null(탈락) */
type AreaOutcome = { view: ComplexView } | { unknown: AreaUnknownKind[] } | null

function areaOutcome(complex: ComplexSummary, f: MapFilter, judge: Judge | null): AreaOutcome {
  const priceCond = isPriceOn(f) || f.buckets.length > 0
  const kinds = AREA_UNKNOWN_KINDS.filter((k) => areaCondOf(f, k).on)
  if (!priceCond && kinds.length === 0) return { view: viewComplexOf(complex, complex.areas, judge) }
  const buckets = new Set(f.buckets)
  const passed: AreaSummary[] = []
  const unknownAreas: { area: AreaSummary; kinds: AreaUnknownKind[] }[] = []
  for (const a of complex.areas) {
    if (
      priceCond &&
      !(
        isTraded(a) &&
        (f.priceMin === null || a.latestPrice >= f.priceMin) &&
        (typeof f.priceMax !== 'number' || a.latestPrice <= f.priceMax) &&
        (buckets.size === 0 || buckets.has(bucketOf(a.exclusiveArea)))
      )
    )
      continue
    const missing: AreaUnknownKind[] = []
    let failed = false
    for (const k of kinds) {
      if (isAreaUnknown(a, k)) {
        if (!areaCondOf(f, k).includeUnknown) missing.push(k)
      } else if (!areaKnownPass(a, f, k)) {
        failed = true
        break
      }
    }
    if (failed) continue
    if (missing.length === 0) passed.push(a)
    else unknownAreas.push({ area: a, kinds: missing })
  }
  // "내 예산까지": judge 가 없으면 effectiveFilter 로 걸러지지만 방어적으로 예산 조건 미적용
  const budget = f.priceMax === 'budget' && judge !== null
  if (passed.length > 0) {
    const view = viewComplexOf(complex, passed, judge)
    // 통과 평형 중 예산 안 평형이 있어야 보인다. 있으면 viewComplexOf 가 이미 예산 안 평형을 대표로 골랐다.
    if (!budget || view.inBudget === true) return { view }
  }
  const inBudget = (a: AreaSummary) => {
    if (!isTraded(a)) return false
    const need = judge!(complex, a)
    return need.balanceWon !== null && need.balanceWon >= 0
  }
  const left = budget ? unknownAreas.filter((u) => inBudget(u.area)) : unknownAreas
  if (left.length === 0) return null
  return { unknown: AREA_UNKNOWN_KINDS.filter((k) => left.some((u) => u.kinds.includes(k))) }
}

/**
 * 단지 하나에 평형 조건(금액·평형·예산·전세·월세)을 적용해 화면용 판정을 만든다. 모든 조건을 만족하는 평형이 없으면 null
 * (전세·월세 미확인 토글이 꺼져 있어 미확인 평형만 남은 경우도 null).
 * judge 는 마커 색·필요 자금 계산용(내 조건 없으면 null). "내 예산까지"는 judge 가 있을 때만 의미가 있다.
 */
export function viewFiltered(complex: ComplexSummary, f: MapFilter, judge: Judge | null): ComplexView | null {
  const o = areaOutcome(complex, f, judge)
  return o !== null && 'view' in o ? o.view : null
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

/**
 * K-apt 난방 원문 → 세 값 중 하나(BANB-94). 앞뒤 공백만 정리하고 정확히 일치할 때만 인정한다(그 밖은 미확인 = null).
 * 표본 분포(2026-12-03, 40곳)는 개별난방·지역난방·중앙난방뿐이라 변형 정규화는 두지 않는다.
 */
export function normalizeHeating(raw: string | null): HeatingType | null {
  if (raw === null) return null
  const v = raw.trim()
  return (HEATING_TYPES as readonly string[]).includes(v) ? (v as HeatingType) : null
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

/**
 * 올해(한국 시간). 입주년차 판정·표시의 기준 연도(BANB-92 Q 답: KST).
 * 기기 시간대와 무관하게 UTC+9 로 계산한다(UTC 12-31 15:00 이후 = KST 1월 1일).
 */
export function kstYear(now: Date = new Date()): number {
  return new Date(now.getTime() + 9 * 3600_000).getUTCFullYear()
}

/** 단지의 용적률·건폐율 판정값(정수 % 내림, 단지 상세 표시와 같은 값). 없거나 조회 전이면 null */
export function floorAreaRatioOf(c: ComplexSummary): number | null {
  return ratioPercent(c.floorAreaRatio)
}
export function buildingCoverageOf(c: ComplexSummary): number | null {
  return ratioPercent(c.buildingCoverageRatio)
}

/**
 * 용적률·건폐율 묶음에서 켜진 항목들(f 가 없으면 두 항목 모두 = 데이터 기준).
 * 묶음의 미확인은 "켜진 항목 중 하나라도 값이 없음"이라 어느 항목이 켜졌는지에 따라 달라진다.
 */
function ratioParts(f: MapFilter | undefined): { value: (c: ComplexSummary) => number | null; min: number | null; max: number | null }[] {
  const parts = []
  if (f === undefined || isFloorAreaRatioOn(f))
    parts.push({ value: floorAreaRatioOf, min: f?.floorAreaRatioMin ?? null, max: f?.floorAreaRatioMax ?? null })
  if (f === undefined || isBuildingCoverageOn(f))
    parts.push({ value: buildingCoverageOf, min: f?.buildingCoverageMin ?? null, max: f?.buildingCoverageMax ?? null })
  return parts
}

/**
 * 이 단지의 그 항목 값이 미확인인지(조건 값과 무관). todayYear 는 입주년차 판정용.
 * ratios 는 f 의 켜진 항목(용적률·건폐율) 중 하나라도 값이 없으면 미확인. f 를 안 넘기면 둘 중 하나라도 없으면 미확인.
 */
export function isUnknown(c: ComplexSummary, kind: ComplexUnknownKind, todayYear: number = kstYear(), f?: MapFilter): boolean {
  switch (kind) {
    case 'ratios':
      return ratioParts(f).some((p) => p.value(c) === null)
    case 'households':
      return c.households === null
    case 'age':
      return ageYears(c.approvedOn, c.buildYear, todayYear) === null
    case 'parking':
      return !parkingKnown(c.parkingSpaces, c.households)
    case 'hallway':
      return normalizeHallway(c.hallwayType) === null
    case 'heating':
      return normalizeHeating(c.heatingType) === null
  }
}

/** 조건이 켜져 있는지, 토글 상태 */
function condOf(f: MapFilter, kind: ComplexUnknownKind): { on: boolean; includeUnknown: boolean } {
  switch (kind) {
    case 'households':
      return { on: isHouseholdsOn(f), includeUnknown: f.includeUnknownHouseholds }
    case 'age':
      return { on: isAgeOn(f), includeUnknown: f.includeUnknownAge }
    case 'ratios':
      return { on: isRatiosOn(f), includeUnknown: f.includeUnknownRatios }
    case 'parking':
      return { on: f.minParking !== null, includeUnknown: f.includeUnknownParking }
    case 'hallway':
      return { on: f.hallways.length > 0, includeUnknown: f.includeUnknownHallway }
    case 'heating':
      return { on: f.heatings.length > 0, includeUnknown: f.includeUnknownHeating }
  }
}

/** 하한 ≤ v ≤ 상한(양 끝 포함, null = 제한 없음) */
function inRange(v: number, min: number | null, max: number | null): boolean {
  return (min === null || v >= min) && (max === null || v <= max)
}

/**
 * 값이 확인된 단지의 조건 통과 여부. isUnknown 이 false 일 때만 부른다.
 * 단 ratios 는 값이 있는 켜진 항목만 보고(값 없는 항목은 건너뜀) condPass 가 미확인보다 먼저 부른다.
 */
function knownPass(c: ComplexSummary, f: MapFilter, kind: ComplexUnknownKind, todayYear: number): boolean {
  switch (kind) {
    case 'ratios':
      return ratioParts(f).every((p) => {
        const v = p.value(c)
        return v === null || inRange(v, p.min, p.max)
      })
    case 'households':
      return inRange(c.households!, f.minHouseholds, f.maxHouseholds)
    case 'age':
      return inRange(ageYears(c.approvedOn, c.buildYear, todayYear)!, f.minAge, f.maxAge)
    case 'parking':
      return parkingAtLeast(c.parkingSpaces!, c.households!, f.minParking!)
    case 'hallway':
      return f.hallways.includes(normalizeHallway(c.hallwayType)!)
    case 'heating':
      return f.heatings.includes(normalizeHeating(c.heatingType)!)
  }
}

/** 조건 하나의 판정: 통과 / 탈락 / 미확인(토글 꺼짐). 조건이 꺼졌거나 미확인+토글 켜짐이면 통과 */
function condPass(c: ComplexSummary, f: MapFilter, kind: ComplexUnknownKind, todayYear: number): boolean | 'unknown' {
  const { on, includeUnknown } = condOf(f, kind)
  if (!on) return true
  // 용적률·건폐율: 값이 있는 켜진 항목이 탈락이면 미확인보다 탈락이 먼저(QA F7-11)
  if (kind === 'ratios' && !knownPass(c, f, kind, todayYear)) return false
  if (isUnknown(c, kind, todayYear, f)) return includeUnknown ? true : 'unknown'
  return knownPass(c, f, kind, todayYear)
}

const zeroCounts = (): UnknownCounts => ({ households: 0, age: 0, ratios: 0, parking: 0, hallway: 0, heating: 0, jeonse: 0, rentYield: 0 })

/**
 * 화면 안 단지 전체에 필터를 적용한다. f 는 effectiveFilter 를 거친 값을 넘긴다.
 * todayYear = 입주년차 기준 연도(기본 KST 올해). 화면의 N년차와 같은 값을 넘긴다.
 */
export function applyMapFilter(
  complexes: readonly ComplexSummary[],
  f: MapFilter,
  judge: Judge | null,
  todayYear: number = kstYear(),
): FilterResult {
  const views: ComplexView[] = []
  const unknownExcluded = zeroCounts()
  for (const c of complexes) {
    const unknowns: UnknownKind[] = []
    let failed = false
    for (const kind of COMPLEX_UNKNOWN_KINDS) {
      const r = condPass(c, f, kind, todayYear)
      if (r === false) failed = true
      else if (r === 'unknown') unknowns.push(kind)
    }
    if (failed) continue
    const o = areaOutcome(c, f, judge)
    if (o === null) continue
    if ('unknown' in o) unknowns.push(...o.unknown)
    else if (unknowns.length === 0) views.push(o.view)
    if (unknowns.length === 1) unknownExcluded[unknowns[0]]++
  }
  return { views, unknownExcluded }
}

/**
 * 시트의 "○○ 미확인 N곳"(결정 기록 Q2, BANB-85 Q1): 다른 켜진 조건은 모두 통과하고(토글이 켜진 조건의 미확인은 통과로 봄)
 * 그 항목만 미확인인 단지 수. 그 조건의 최소값·토글과 무관하므로 시트에서 값을 고르기 전에도, 토글을 켠 뒤에도 같은 수를 보여준다.
 */
export function unknownCount(
  complexes: readonly ComplexSummary[],
  f: MapFilter,
  judge: Judge | null,
  kind: UnknownKind,
  todayYear: number = kstYear(),
): number {
  let n = 0
  if (kind === 'jeonse' || kind === 'rentYield') {
    // 평형 단위: 그 조건의 토글을 끈 채로 판정해 미확인 조건이 정확히 그것 하나인 단지(조건이 꺼져 있으면 0)
    if (!areaCondOf(f, kind).on) return 0
    const g: MapFilter = kind === 'jeonse' ? { ...f, includeUnknownJeonse: false } : { ...f, includeUnknownRentYield: false }
    for (const c of complexes) {
      if (COMPLEX_UNKNOWN_KINDS.some((k) => condPass(c, g, k, todayYear) !== true)) continue
      const o = areaOutcome(c, g, judge)
      if (o !== null && 'unknown' in o && o.unknown.length === 1 && o.unknown[0] === kind) n++
    }
    return n
  }
  if (kind === 'ratios') {
    // 켜진 항목에 따라 미확인이 달라지고, 값 있는 항목이 탈락이면 세지 않는다(QA F7-11). 조건이 꺼져 있으면 0
    if (!isRatiosOn(f)) return 0
    const g: MapFilter = { ...f, includeUnknownRatios: false }
    for (const c of complexes) {
      if (condPass(c, g, 'ratios', todayYear) !== 'unknown') continue
      if (COMPLEX_UNKNOWN_KINDS.some((k) => k !== kind && condPass(c, f, k, todayYear) !== true)) continue
      if (viewFiltered(c, f, judge) !== null) n++
    }
    return n
  }
  for (const c of complexes) {
    if (!isUnknown(c, kind, todayYear)) continue
    if (COMPLEX_UNKNOWN_KINDS.some((k) => k !== kind && condPass(c, f, k, todayYear) !== true)) continue
    if (viewFiltered(c, f, judge) !== null) n++
  }
  return n
}

export function unknownCounts(
  complexes: readonly ComplexSummary[],
  f: MapFilter,
  judge: Judge | null,
  todayYear: number = kstYear(),
): UnknownCounts {
  const out = zeroCounts()
  for (const k of UNKNOWN_KINDS) out[k] = unknownCount(complexes, f, judge, k, todayYear)
  return out
}

/** 세대수 시트용(BANB-80 호환) */
export function unknownHouseholdCount(complexes: readonly ComplexSummary[], f: MapFilter, judge: Judge | null): number {
  return unknownCount(complexes, f, judge, 'households')
}

/**
 * "단지 정보를 모으는 중이라 미확인이 많아요" 안내(BANB-85 Q2):
 * 분모 = 불러온 영역 단지 전체, 분자 = 켜진 세대수·입주년차·용적률·건폐율·주차·복도·난방·전세·월세수익률 조건 중 하나라도 미확인인 단지(토글 무관, 한 단지는 1번).
 * 용적률·건폐율은 켜진 항목의 값이 없는 단지를 센다(BANB-108).
 * 전세·월세는 평형 단위 값이라, 그 값이 있는 평형이 하나도 없는 단지를 미확인으로 센다(BANB-99 개발 결정).
 * 조건이 모두 꺼졌거나 단지가 없으면 띄우지 않는다. 절반 이상(≥ 50%)이면 띄운다.
 */
export function manyUnknown(complexes: readonly ComplexSummary[], f: MapFilter, todayYear: number = kstYear()): boolean {
  const kinds = COMPLEX_UNKNOWN_KINDS.filter((k) => condOf(f, k).on)
  const areaKinds = AREA_UNKNOWN_KINDS.filter((k) => areaCondOf(f, k).on)
  if ((kinds.length === 0 && areaKinds.length === 0) || complexes.length === 0) return false
  const n = complexes.filter(
    (c) =>
      kinds.some((k) => isUnknown(c, k, todayYear, f)) ||
      areaKinds.some((k) => c.areas.every((a) => isAreaUnknown(a, k))),
  ).length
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
  // 이어진 구간이 양 끝에 닿으면(BANB-93 범위 슬라이더): "30평대 이하" / "40평대 이상"
  const idx = picked.map((b) => BUCKETS.indexOf(b))
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1)
  if (contiguous && picked[0].key === 'u10') return `${picked[picked.length - 1].pyeong} 이하`
  if (contiguous && picked[picked.length - 1].key === 'o50') return `${picked[0].pyeong.replace('+', '')} 이상`
  return `${picked[0].pyeong} 외 ${picked.length - 1}`
}

const hh = (v: number) => v.toLocaleString('ko-KR')

/**
 * 세대수 요약(BANB-92 F2 보충 표). long = 시트 항목 요약, short = 칩.
 *   하한만 `500세대 이상` / `500세대+`, 상한만 `300세대 이하` / `~300세대`, 범위 `500~1,000세대`, 같은 값 `500세대`
 */
export function householdText(f: MapFilter, form: 'long' | 'short'): string | null {
  const { minHouseholds: lo, maxHouseholds: hi } = f
  if (lo === null && hi === null) return null
  if (lo !== null && hi === null) return form === 'long' ? `${hh(lo)}세대 이상` : `${hh(lo)}세대+`
  if (lo === null) return form === 'long' ? `${hh(hi!)}세대 이하` : `~${hh(hi!)}세대`
  if (lo === hi) return `${hh(lo)}세대`
  return `${hh(lo)}~${hh(hi!)}세대`
}

/** 세대수 칩 요약(QA F-22): "500세대+". 꺼져 있으면 null */
export function householdSummary(f: MapFilter): string | null {
  return householdText(f, 'short')
}

/**
 * 입주년차 요약(BANB-92 F2 보충 표). 칩과 항목 요약이 같고 상한 1(신축)만 다르다.
 *   하한만 `20년 이상`, 상한만 `10년 이내`, 범위 `10~20년`, 같은 값 `10년차`, 상한 1 `신축(1년차)` / 칩 `신축`
 */
export function ageText(f: MapFilter, form: 'long' | 'short'): string | null {
  const { minAge: lo, maxAge: hi } = f
  if (lo === null && hi === null) return null
  if (hi === 1) return form === 'long' ? '신축(1년차)' : '신축'
  if (lo !== null && hi === null) return `${lo}년 이상`
  if (lo === null) return `${hi}년 이내`
  if (lo === hi) return `${lo}년차`
  return `${lo}~${hi}년`
}

export function ageSummary(f: MapFilter): string | null {
  return ageText(f, 'short')
}

/** 범위 요약 공통(BANB-92 F6 보충 표). long = 시트 항목 요약, short = 칩(prefix 붙음) */
function rangeSummary(
  lo: number | null,
  hi: number | null,
  label: (v: number) => string,
  form: 'long' | 'short',
  prefix: string,
): string | null {
  if (lo === null && hi === null) return null
  const p = form === 'short' ? `${prefix} ` : ''
  if (lo !== null && hi === null) return form === 'long' ? `${label(lo)} 이상` : `${p}${label(lo)}+`
  if (lo === null) return form === 'long' ? `${label(hi!)} 이하` : `${p}~${label(hi!)}`
  if (lo === hi) return `${p}${label(lo)}`
  return `${p}${stripUnit(label(lo), label(hi!))}~${label(hi!)}`
}

/** "60%"~"80%" → "60~80%", "5천만"~"1억" → "5천만~1억"(단위가 같을 때만 앞쪽 단위를 뺀다) */
function stripUnit(a: string, b: string): string {
  const unit = (v: string) => (v.endsWith('천만') ? '천만' : v.endsWith('억') ? '억' : v.endsWith('%') ? '%' : '')
  const ua = unit(a)
  return ua !== '' && ua === unit(b) ? a.slice(0, a.length - ua.length) : a
}

const pct = (v: number) => `${v}%`

/** 용적률 요약: `200% 이하` / `용적률 ~200%`, `150~250%` / `용적률 150~250%`, 같은 값 `200%` / `용적률 200%` (BANB-108) */
export function floorAreaRatioText(f: MapFilter, form: 'long' | 'short'): string | null {
  return rangeSummary(f.floorAreaRatioMin, f.floorAreaRatioMax, pct, form, '용적률')
}

/** 건폐율 요약: `20% 이상` / `건폐율 20%+` 등 용적률과 같은 형식 */
export function buildingCoverageText(f: MapFilter, form: 'long' | 'short'): string | null {
  return rangeSummary(f.buildingCoverageMin, f.buildingCoverageMax, pct, form, '건폐율')
}

export function floorAreaRatioSummary(f: MapFilter): string | null {
  return floorAreaRatioText(f, 'short')
}
export function buildingCoverageSummary(f: MapFilter): string | null {
  return buildingCoverageText(f, 'short')
}

/** 시트 "용적률·건폐율" 항목 큰 요약: `용적률 200% 이하 · 건폐율 20% 이상`. 둘 다 꺼지면 null */
export function ratiosSheetSummary(f: MapFilter): string | null {
  const r = floorAreaRatioText(f, 'long')
  const b = buildingCoverageText(f, 'long')
  const parts = [r === null ? null : `용적률 ${r}`, b === null ? null : `건폐율 ${b}`].filter((v): v is string => v !== null)
  return parts.length === 0 ? null : parts.join(' · ')
}

/** 갭 금액 표기(눈금 값): 0 → "0", 5000 → "5천만", 10000 → "1억", 50000 → "5억" */
export function gapAmountLabel(v: number): string {
  if (v === 0) return '0'
  return v % 10000 === 0 ? `${v / 10000}억` : `${v / 1000}천만`
}

/** 전세가율 요약: `60% 이상` / `전세가율 60%+`, `70% 이하` / `전세가율 ~70%`, `60~80%` / `전세가율 60~80%`, 같은 값 `60%` */
export function jeonseRatioText(f: MapFilter, form: 'long' | 'short'): string | null {
  return rangeSummary(f.jeonseRatioMin, f.jeonseRatioMax, pct, form, '전세가율')
}

/** 갭 요약: `1억 이상` / `갭 1억+`, `1억 이하` / `갭 ~1억`, `0~1억` / `갭 0~1억`, 스위치 `마이너스 갭만` / `마이너스 갭` */
export function gapText(f: MapFilter, form: 'long' | 'short'): string | null {
  if (f.gapNegativeOnly) return form === 'long' ? '마이너스 갭만' : '마이너스 갭'
  return rangeSummary(f.gapMin, f.gapMax, gapAmountLabel, form, '갭')
}

/** 월세수익률 요약: `3% 이상` / `월세수익률 3%+`, `5% 이하` / `월세수익률 ~5%`, `3~5%` / `월세수익률 3~5%` */
export function rentYieldText(f: MapFilter, form: 'long' | 'short'): string | null {
  return rangeSummary(f.rentYieldMin, f.rentYieldMax, pct, form, '월세수익률')
}

export function jeonseRatioSummary(f: MapFilter): string | null {
  return jeonseRatioText(f, 'short')
}
export function gapSummary(f: MapFilter): string | null {
  return gapText(f, 'short')
}
export function rentYieldSummary(f: MapFilter): string | null {
  return rentYieldText(f, 'short')
}

/** 시트 "전세" 항목 큰 요약(시안 B안): `전세가율 60% 이상 · 갭 3억 이하` / `마이너스 갭만`. 둘 다 꺼지면 null */
export function jeonseSheetSummary(f: MapFilter): string | null {
  const r = jeonseRatioText(f, 'long')
  const g = gapText(f, 'long')
  const parts = [r === null ? null : `전세가율 ${r}`, g === null ? null : f.gapNegativeOnly ? g : `갭 ${g}`].filter(
    (v): v is string => v !== null,
  )
  return parts.length === 0 ? null : parts.join(' · ')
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
 * 난방 칩 요약(BANB-92 F2 보충). 1개 `지역난방`, 여러 개 `지역·개별난방`(지역→개별→중앙 고정 순서). 꺼져 있으면 null.
 * 시트 항목 요약도 같은 표기를 쓴다.
 */
export function heatingSummary(f: MapFilter): string | null {
  const picked = HEATING_TYPES.filter((h) => f.heatings.includes(h))
  if (picked.length === 0) return null
  return `${picked.map(heatingChipLabel).join('·')}난방`
}

/**
 * 필터 전체 요약 "7억~예산 안 · 30평대 · 500세대+ · 10년 이내 · 계단식 · 지역난방"(저장한 조건 목록, QA S-01·B-05). 칩 요약과 같은 표기.
 * 조건이 하나도 없으면 null.
 */
export function filterSummary(f: MapFilter, unit: AreaUnit): string | null {
  const parts = [
    priceSummary(f),
    bucketSummary(f.buckets, unit),
    householdSummary(f),
    ageSummary(f),
    floorAreaRatioSummary(f),
    buildingCoverageSummary(f),
    jeonseRatioSummary(f),
    gapSummary(f),
    rentYieldSummary(f),
    parkingSummary(f),
    hallwaySummary(f),
    heatingSummary(f),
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

/**
 * 저장 필터(jsonb)·기기 저장값을 항목 단위로 읽은 결과. broken = 값이 있었는데 못 쓴 항목이 있음.
 * widened = 떨어진 평형 구간(옛 값, 예: 20평대+40평대)을 가장 작은~가장 큰 구간으로 넓혀 읽음(BANB-92 F3)
 */
export interface ReadFilter {
  filter: MapFilter
  broken: boolean
  widened: boolean
}

/**
 * 평형 구간을 연속 범위로(BANB-93: 범위 슬라이더라 연속 구간만 저장). 떨어져 있으면 가장 작은~가장 큰 구간으로 넓힌다.
 * 다섯 구간 전체 = 조건 꺼짐([]). keys 는 BUCKETS 순서·중복 없는 값이어야 한다.
 */
export function contiguousBuckets(keys: readonly BucketKey[]): { buckets: BucketKey[]; widened: boolean } {
  if (keys.length === 0) return { buckets: [], widened: false }
  const idx = keys.map((k) => BUCKET_KEYS.indexOf(k))
  const lo = Math.min(...idx)
  const hi = Math.max(...idx)
  const widened = hi - lo + 1 !== keys.length
  const buckets = lo === 0 && hi === BUCKET_KEYS.length - 1 ? [] : BUCKET_KEYS.slice(lo, hi + 1)
  return { buckets, widened }
}

const FILTER_KEYS = Object.keys(DEFAULT_FILTER) as (keyof MapFilter)[]

/**
 * 객체 → MapFilter. 깨진 항목만 기본값으로 바꾸고 나머지는 살린다(BANB-84 S2, QA R-04~R-06).
 *   - 빠진 키(옛 형식) = 조용히 기본값(broken 아님, 기획 결정 12-03 / QA Q7)
 *   - 값이 있는데 선택지 밖·타입 다름·하한 > 상한·모르는 키 = 그 항목 기본값 + broken
 *   - 배열(평형·복도)에 모르는 값이 섞이면 아는 값만 남기고 broken
 *   - 객체가 아님(null·문자열·배열) = 전부 기본값 + broken
 *   - (BANB-93) 세대수 하한 0·입주년차 하한 1 = 하한 없음(null)으로 조용히 읽음. 세대수·입주년차 하한 > 상한 = 그 항목만 기본값 + broken
 *   - (BANB-93) 떨어진 평형 구간 = 넓혀 읽고 widened(broken 과 별개 안내)
 */
export function readMapFilter(obj: unknown): ReadFilter {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return { filter: DEFAULT_FILTER, broken: true, widened: false }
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
  const { buckets, widened } = contiguousBuckets(listOf<BucketKey>('buckets', BUCKET_KEYS))
  const hallways = listOf<HallwayType>('hallways', HALLWAY_TYPES)
  const heatings = listOf<HeatingType>('heatings', HEATING_TYPES)
  /** 하한: 왼쪽 끝 눈금 값(세대수 0·입주년차 1)은 null 로 조용히 읽는다(BANB-92 Q 답) */
  const lower = (key: keyof MapFilter, allowed: readonly number[], edge: number): number | null => {
    if (key in o && o[key] === edge) return null
    return pick<number | null>(key, (v): v is number | null => isNull(v) || (typeof v === 'number' && allowed.includes(v)), null)
  }
  const upper = (key: keyof MapFilter, allowed: readonly number[]): number | null =>
    pick<number | null>(key, (v): v is number | null => isNull(v) || (typeof v === 'number' && allowed.includes(v)), null)
  /** 하한 > 상한이면 그 항목 두 값만 기본값 + broken */
  const range = (lo: number | null, hi: number | null): [number | null, number | null] => {
    if (lo !== null && hi !== null && lo > hi) {
      broken = true
      return [null, null]
    }
    return [lo, hi]
  }
  const [minHouseholds, maxHouseholds] = range(
    lower('minHouseholds', HOUSEHOLD_OPTIONS, 0),
    upper('maxHouseholds', HOUSEHOLD_OPTIONS),
  )
  const [minAge, maxAge] = range(lower('minAge', AGE_MIN_OPTIONS, 1), upper('maxAge', AGE_OPTIONS))
  // 용적률·건폐율(BANB-108)·전세·월세(BANB-99): 눈금 값만, 하한 > 상한이면 그 항목만 기본값
  const [floorAreaRatioMin, floorAreaRatioMax] = range(
    upper('floorAreaRatioMin', FLOOR_AREA_RATIO_OPTIONS),
    upper('floorAreaRatioMax', FLOOR_AREA_RATIO_OPTIONS),
  )
  const [buildingCoverageMin, buildingCoverageMax] = range(
    upper('buildingCoverageMin', BUILDING_COVERAGE_OPTIONS),
    upper('buildingCoverageMax', BUILDING_COVERAGE_OPTIONS),
  )
  const [jeonseRatioMin, jeonseRatioMax] = range(upper('jeonseRatioMin', JEONSE_RATIO_OPTIONS), upper('jeonseRatioMax', JEONSE_RATIO_OPTIONS))
  const [gapMin, gapMax] = range(upper('gapMin', GAP_OPTIONS), upper('gapMax', GAP_OPTIONS))
  const [rentYieldMin, rentYieldMax] = range(upper('rentYieldMin', RENT_YIELD_OPTIONS), upper('rentYieldMax', RENT_YIELD_OPTIONS))
  return {
    filter: {
      priceMin,
      priceMax,
      buckets,
      minHouseholds,
      maxHouseholds,
      includeUnknownHouseholds: pick('includeUnknownHouseholds', isBool, false),
      minAge,
      maxAge,
      includeUnknownAge: pick('includeUnknownAge', isBool, false),
      floorAreaRatioMin,
      floorAreaRatioMax,
      buildingCoverageMin,
      buildingCoverageMax,
      includeUnknownRatios: pick('includeUnknownRatios', isBool, false),
      minParking: pick<number | null>(
        'minParking',
        (v): v is number | null => isNull(v) || (typeof v === 'number' && PARKING_OPTIONS.includes(v)),
        null,
      ),
      includeUnknownParking: pick('includeUnknownParking', isBool, false),
      hallways,
      includeUnknownHallway: pick('includeUnknownHallway', isBool, false),
      heatings,
      includeUnknownHeating: pick('includeUnknownHeating', isBool, false),
      jeonseRatioMin,
      jeonseRatioMax,
      gapMin,
      gapMax,
      gapNegativeOnly: pick('gapNegativeOnly', isBool, false),
      includeUnknownJeonse: pick('includeUnknownJeonse', isBool, false),
      rentYieldMin,
      rentYieldMax,
      includeUnknownRentYield: pick('includeUnknownRentYield', isBool, false),
    },
    broken,
    widened,
  }
}

export function serializeMapFilter(f: MapFilter): string {
  return JSON.stringify(f)
}
