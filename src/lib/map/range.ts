/**
 * 상세 필터 시트 범위 슬라이더(BANB-93, BANB-92 F2) — 눈금 위치 ↔ 필터 값 변환과 손잡이 이동 규칙. 순수 함수.
 *
 * 슬라이더는 눈금에만 멈춘다(자유 값 없음). 위치는 0부터의 눈금 번호다.
 *   - 하한 손잡이는 0..loMax, 상한 손잡이는 hiMin..size-1 안에서만 움직인다(QA Q 답: 하한은 "제한 없음"까지 못 감, 상한은 왼쪽 끝 0세대 불가).
 *   - 하한 = 상한 허용. 손잡이가 엇갈리면 움직인 쪽이 다른 쪽을 밀어낸다(K-03·K-04).
 *   - 양 끝은 "제한 없음"(null)으로 저장한다. 둘 다 끝이면 그 항목은 꺼짐.
 */
import { formatManwon } from '../money'
import {
  AGE_OPTIONS,
  BUCKETS,
  eokLabel,
  GAP_OPTIONS,
  gapAmountLabel,
  HOUSEHOLD_OPTIONS,
  JEONSE_RATIO_OPTIONS,
  FLOOR_AREA_RATIO_OPTIONS,
  BUILDING_COVERAGE_OPTIONS,
  RENT_YIELD_OPTIONS,
  PARKING_OPTIONS,
  PRICE_MAX,
  PRICE_STEP,
  type BucketKey,
} from './filter'

export interface SliderScale {
  /** 눈금 수 */
  size: number
  /** 하한 손잡이가 갈 수 있는 가장 오른쪽 위치 */
  loMax: number
  /** 상한 손잡이가 갈 수 있는 가장 왼쪽 위치 */
  hiMin: number
}

export interface RangePos {
  lo: number
  hi: number
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** 하한 손잡이를 i 로(범위 밖이면 끝에 멈춤). 상한보다 커지면 상한을 같이 민다 */
export function setLower(scale: SliderScale, pos: RangePos, i: number): RangePos {
  const lo = clamp(Math.round(i), 0, scale.loMax)
  return { lo, hi: Math.max(pos.hi, lo) }
}

/** 상한 손잡이를 j 로. 하한보다 작아지면 하한을 같이 민다 */
export function setUpper(scale: SliderScale, pos: RangePos, j: number): RangePos {
  const hi = clamp(Math.round(j), scale.hiMin, scale.size - 1)
  return { lo: Math.min(pos.lo, hi), hi }
}

/**
 * 키보드 이동량(K-08, 디자인 기준): ←↓ −1, →↑ +1, PageDown −3, PageUp +3, Home/End = 끝까지.
 * 처리하지 않는 키면 null. 반환값은 목표 위치(범위 정리는 setLower/setUpper 가 한다).
 */
export function keyTarget(key: string, cur: number, min: number, max: number): number | null {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return cur - 1
    case 'ArrowRight':
    case 'ArrowUp':
      return cur + 1
    case 'PageDown':
      return cur - 3
    case 'PageUp':
      return cur + 3
    case 'Home':
      return min
    case 'End':
      return max
    default:
      return null
  }
}

/** 트랙 위 비율(0~1) → 가장 가까운 눈금 */
export function nearestStep(ratio: number, size: number): number {
  return clamp(Math.round(ratio * (size - 1)), 0, size - 1)
}

export interface TickLabel {
  pos: number
  label: string
}

// ---------------------------------------------------------------------------
// 금액: 0(제한 없음) · 0.5억 … 30억 · 제한 없음 — 위치 i(1..60) = i × 5,000만원
// ---------------------------------------------------------------------------

const PRICE_STEPS = PRICE_MAX / PRICE_STEP // 60
export const PRICE_SCALE: SliderScale = { size: PRICE_STEPS + 2, loMax: PRICE_STEPS, hiMin: 1 }
const PRICE_NONE_HI = PRICE_STEPS + 1

export function priceToPos(min: number | null, max: number | null): RangePos {
  return { lo: min === null ? 0 : min / PRICE_STEP, hi: max === null ? PRICE_NONE_HI : max / PRICE_STEP }
}

export function posToPrice(pos: RangePos): { min: number | null; max: number | null } {
  return {
    min: pos.lo === 0 ? null : pos.lo * PRICE_STEP,
    max: pos.hi === PRICE_NONE_HI ? null : pos.hi * PRICE_STEP,
  }
}

export const PRICE_TICKS: readonly TickLabel[] = [
  { pos: 0, label: '0' },
  { pos: 10, label: '5억' },
  { pos: 20, label: '10억' },
  { pos: 40, label: '20억' },
  { pos: PRICE_NONE_HI, label: '30억+' },
]

export function priceLowerText(pos: number): string {
  return pos === 0 ? '제한 없음' : formatManwon(pos * PRICE_STEP)
}
export function priceUpperText(pos: number): string {
  return pos === PRICE_NONE_HI ? '제한 없음' : formatManwon(pos * PRICE_STEP)
}

/** 금액 항목 요약(슬라이더 위 큰 글씨). budget = 상한이 "내 예산까지" */
export function priceRangeText(min: number | null, max: number | null, budget: boolean): string {
  const lo = min === null ? null : eokText(min)
  if (budget) return lo === null ? '내 예산까지' : `${lo} ~ 내 예산까지`
  const hi = max === null ? null : eokText(max)
  if (lo === null && hi === null) return '전체'
  if (lo === null) return `${hi} 이하`
  if (hi === null) return `${lo} 이상`
  if (min === max) return lo
  return `${lo} ~ ${hi}`
}

/** 0.5억 단위 금액 표기(시트 요약): 50000 → "5억", 75000 → "7억 5,000만", 5000 → "5,000만" */
function eokText(manwon: number): string {
  return formatManwon(manwon)
}

/** 빠른 선택 칩(B안): 상한만 고정 금액, 하한 없음 */
export const PRICE_PRESETS: readonly number[] = [30000, 50000, 70000, 100000, 150000]
export function pricePresetLabel(max: number): string {
  return `${eokLabel(max)} 이하`
}

// ---------------------------------------------------------------------------
// 평형: 5구간(10평대 이하 … 50평대+), 다섯 구간 전체 = 꺼짐([])
// ---------------------------------------------------------------------------

export const AREA_SCALE: SliderScale = { size: BUCKETS.length, loMax: BUCKETS.length - 1, hiMin: 0 }
const BUCKET_KEYS = BUCKETS.map((b) => b.key)

/** 저장값(연속 구간) → 위치. 빈 배열 = 양 끝 */
export function bucketsToPos(keys: readonly BucketKey[]): RangePos {
  if (keys.length === 0) return { lo: 0, hi: BUCKETS.length - 1 }
  const idx = keys.map((k) => BUCKET_KEYS.indexOf(k)).filter((i) => i >= 0)
  return { lo: Math.min(...idx), hi: Math.max(...idx) }
}

export function posToBuckets(pos: RangePos): BucketKey[] {
  if (pos.lo === 0 && pos.hi === BUCKETS.length - 1) return []
  return BUCKET_KEYS.slice(pos.lo, pos.hi + 1)
}

/** 평형 눈금 라벨: 평 모드 `10평대↓ 20평대 30평대 40평대 50평대+`, ㎡ 모드 `~50㎡ 50~75 75~100 100~125 125㎡~` */
export function areaTicks(unit: 'pyeong' | 'm2'): TickLabel[] {
  const pyeong = ['10평대↓', '20평대', '30평대', '40평대', '50평대+']
  const m2 = ['~50㎡', '50~75', '75~100', '100~125', '125㎡~']
  return (unit === 'm2' ? m2 : pyeong).map((label, pos) => ({ pos, label }))
}

/** 손잡이 읽기 값(aria-valuetext) */
export function bucketText(pos: number, unit: 'pyeong' | 'm2'): string {
  const b = BUCKETS[pos]
  return unit === 'm2' ? b.range : b.pyeong
}

/** 빠른 선택 칩(B안): 20평대 / 30평대 / 20~30평대 / 40평대 이상 */
export const AREA_PRESETS: readonly { keys: BucketKey[]; pyeong: string }[] = [
  { keys: ['p20'], pyeong: '20평대' },
  { keys: ['p30'], pyeong: '30평대' },
  { keys: ['p20', 'p30'], pyeong: '20~30평대' },
  { keys: ['p40', 'o50'], pyeong: '40평대 이상' },
]

/** ㎡ 모드에서는 칩도 ㎡ 표기(BANB-93 본문): `전용 50~75㎡` `전용 50~100㎡` `전용 100㎡ 이상` */
export function areaPresetLabel(keys: readonly BucketKey[], unit: 'pyeong' | 'm2'): string {
  const preset = AREA_PRESETS.find((p) => p.keys.join() === keys.join())
  if (unit === 'pyeong' && preset) return preset.pyeong
  const picked = BUCKETS.filter((b) => keys.includes(b.key))
  const min = picked[0].min
  const max = picked[picked.length - 1].max
  if (min === 0) return `전용 ${max}㎡ 미만`
  if (max === Infinity) return `전용 ${min}㎡ 이상`
  return `전용 ${min}~${max}㎡`
}

// ---------------------------------------------------------------------------
// 세대수: 0 · 100 · 300 · 500 · 1,000 · 2,000 · 제한 없음
// ---------------------------------------------------------------------------

const HH_STEPS = [0, ...HOUSEHOLD_OPTIONS] // 위치 0..5, 6 = 제한 없음
export const HOUSEHOLD_SCALE: SliderScale = { size: HH_STEPS.length + 1, loMax: HH_STEPS.length - 1, hiMin: 1 }

export function householdsToPos(min: number | null, max: number | null): RangePos {
  return {
    lo: min === null ? 0 : Math.max(0, HH_STEPS.indexOf(min)),
    hi: max === null ? HH_STEPS.length : Math.max(1, HH_STEPS.indexOf(max)),
  }
}

export function posToHouseholds(pos: RangePos): { min: number | null; max: number | null } {
  return { min: pos.lo === 0 ? null : HH_STEPS[pos.lo], max: pos.hi === HH_STEPS.length ? null : HH_STEPS[pos.hi] }
}

export const HOUSEHOLD_TICKS: readonly TickLabel[] = HH_STEPS.map((v, pos) => ({ pos, label: v.toLocaleString('ko-KR') }))

export function householdPosText(pos: number): string {
  return pos === HH_STEPS.length ? '제한 없음' : `${HH_STEPS[pos].toLocaleString('ko-KR')}세대`
}

export const HOUSEHOLD_PRESETS: readonly number[] = [300, 500, 1000]

// ---------------------------------------------------------------------------
// 입주년차: 1(신축) · 5 · 10 · … · 30 · 제한 없음
// ---------------------------------------------------------------------------

export const AGE_SCALE: SliderScale = { size: AGE_OPTIONS.length + 1, loMax: AGE_OPTIONS.length - 1, hiMin: 0 }

export function ageToPos(min: number | null, max: number | null): RangePos {
  return {
    lo: min === null ? 0 : Math.max(0, AGE_OPTIONS.indexOf(min)),
    hi: max === null ? AGE_OPTIONS.length : Math.max(0, AGE_OPTIONS.indexOf(max)),
  }
}

/** 하한 1(왼쪽 끝) = 하한 없음(null). 상한 1 = 신축 */
export function posToAge(pos: RangePos): { min: number | null; max: number | null } {
  return { min: pos.lo === 0 ? null : AGE_OPTIONS[pos.lo], max: pos.hi === AGE_OPTIONS.length ? null : AGE_OPTIONS[pos.hi] }
}

export const AGE_TICKS: readonly TickLabel[] = AGE_OPTIONS.map((v, pos) => ({
  pos,
  label: v === 1 ? '신축' : v === 30 ? '30년' : String(v),
}))

export function agePosText(pos: number): string {
  if (pos === AGE_OPTIONS.length) return '제한 없음'
  return AGE_OPTIONS[pos] === 1 ? '신축(1년차)' : `${AGE_OPTIONS[pos]}년차`
}

/** 빠른 선택 칩(B안): 5년 이내 / 10년 이내 / 15년 이내 / 20년 이상 */
export const AGE_PRESETS: readonly { min: number | null; max: number | null; label: string }[] = [
  { min: null, max: 5, label: '5년 이내' },
  { min: null, max: 10, label: '10년 이내' },
  { min: null, max: 15, label: '15년 이내' },
  { min: 20, max: null, label: '20년 이상' },
]

// ---------------------------------------------------------------------------
// 세대당 주차(한쪽): 전체 · 0.8 · 1.0 · 1.2 · 1.5
// ---------------------------------------------------------------------------

export const PARKING_SIZE = PARKING_OPTIONS.length + 1

export function parkingToPos(min: number | null): number {
  return min === null ? 0 : PARKING_OPTIONS.indexOf(min) + 1
}

export function posToParking(pos: number): number | null {
  return pos === 0 ? null : PARKING_OPTIONS[pos - 1]
}

export const PARKING_TICKS: readonly TickLabel[] = [
  { pos: 0, label: '전체' },
  ...PARKING_OPTIONS.map((v, i) => ({ pos: i + 1, label: i === PARKING_OPTIONS.length - 1 ? `${v.toFixed(1)}대+` : v.toFixed(1) })),
]

export function parkingPosText(pos: number): string {
  return pos === 0 ? '전체' : `${PARKING_OPTIONS[pos - 1].toFixed(1)}대 이상`
}

// ---------------------------------------------------------------------------
// 전세가율·갭가격·월세수익률(BANB-99): 제한 없음 · 눈금 값들 · 제한 없음
//   위치 0 = 하한 없음(null), 1..n = 눈금 값, n+1 = 상한 없음(null).
//   하한은 오른쪽 끝(제한 없음)까지 못 가고, 상한은 왼쪽 끝까지 못 간다(세대수와 같은 손잡이 한계).
// ---------------------------------------------------------------------------

/** 양 끝이 "제한 없음"인 눈금 묶음 */
export interface EdgeAxis {
  options: readonly number[]
  scale: SliderScale
}

function edgeAxis(options: readonly number[]): EdgeAxis {
  return { options, scale: { size: options.length + 2, loMax: options.length, hiMin: 1 } }
}

export const JEONSE_RATIO_AXIS = edgeAxis(JEONSE_RATIO_OPTIONS)
export const GAP_AXIS = edgeAxis(GAP_OPTIONS)
export const RENT_YIELD_AXIS = edgeAxis(RENT_YIELD_OPTIONS)
/** 용적률·건폐율(BANB-108): 같은 손잡이 한계·null 저장(명세 F7 "세대수와 같음") */
export const FLOOR_AREA_RATIO_AXIS = edgeAxis(FLOOR_AREA_RATIO_OPTIONS)
export const BUILDING_COVERAGE_AXIS = edgeAxis(BUILDING_COVERAGE_OPTIONS)

/** 저장값 → 위치. 눈금 밖 값은 readMapFilter 가 걸러 오지만, 들어오면 끝(제한 없음)으로 */
export function edgeToPos(axis: EdgeAxis, min: number | null, max: number | null): RangePos {
  const n = axis.options.length
  const lo = min === null ? 0 : axis.options.indexOf(min) + 1
  const hi = max === null ? n + 1 : axis.options.indexOf(max) + 1
  return { lo, hi: hi === 0 ? n + 1 : hi }
}

export function posToEdge(axis: EdgeAxis, pos: RangePos): { min: number | null; max: number | null } {
  const n = axis.options.length
  return {
    min: pos.lo <= 0 || pos.lo > n ? null : axis.options[pos.lo - 1],
    max: pos.hi <= 0 || pos.hi > n ? null : axis.options[pos.hi - 1],
  }
}

/** 눈금 라벨: 값이 있는 칸만(양 끝 "제한 없음"은 라벨 없음). 갭은 왼쪽 끝에 "–"(마이너스 포함) */
export const JEONSE_RATIO_TICKS: readonly TickLabel[] = JEONSE_RATIO_OPTIONS.map((v, i) => ({
  pos: i + 1,
  label: i === JEONSE_RATIO_OPTIONS.length - 1 ? `${v}%` : String(v),
}))
export const GAP_TICKS: readonly TickLabel[] = [
  { pos: 0, label: '–' },
  ...GAP_OPTIONS.map((v, i) => ({ pos: i + 1, label: v === 5000 ? '5천' : gapAmountLabel(v) })),
]
export const RENT_YIELD_TICKS: readonly TickLabel[] = RENT_YIELD_OPTIONS.map((v, i) => ({
  pos: i + 1,
  label: i === RENT_YIELD_OPTIONS.length - 1 ? `${v}%` : String(v),
}))

/** 용적률·건폐율 눈금 라벨: 마지막 눈금에만 % (100 150 200 250 300%) */
const pctTicks = (options: readonly number[]): readonly TickLabel[] =>
  options.map((v, i) => ({ pos: i + 1, label: i === options.length - 1 ? `${v}%` : String(v) }))
export const FLOOR_AREA_RATIO_TICKS = pctTicks(FLOOR_AREA_RATIO_OPTIONS)
export const BUILDING_COVERAGE_TICKS = pctTicks(BUILDING_COVERAGE_OPTIONS)

/** 손잡이 읽기 값(aria-valuetext) */
export function floorAreaRatioPosText(pos: number): string {
  const v = FLOOR_AREA_RATIO_OPTIONS[pos - 1]
  return v === undefined ? '제한 없음' : `${v}%`
}
export function buildingCoveragePosText(pos: number): string {
  const v = BUILDING_COVERAGE_OPTIONS[pos - 1]
  return v === undefined ? '제한 없음' : `${v}%`
}
export function jeonseRatioPosText(pos: number): string {
  const v = JEONSE_RATIO_OPTIONS[pos - 1]
  return v === undefined ? '제한 없음' : `${v}%`
}
export function gapPosText(pos: number): string {
  if (pos === 0) return '제한 없음(마이너스 포함)'
  const v = GAP_OPTIONS[pos - 1]
  return v === undefined ? '제한 없음' : v === 0 ? '0원' : gapAmountLabel(v)
}
export function rentYieldPosText(pos: number): string {
  const v = RENT_YIELD_OPTIONS[pos - 1]
  return v === undefined ? '제한 없음' : `${v}%`
}

/** 빠른 선택 칩(B안 시안) */
export const JEONSE_RATIO_PRESETS: readonly { min: number | null; max: number | null; label: string }[] = [
  { min: null, max: 50, label: '50% 이하' },
  { min: 60, max: null, label: '60% 이상' },
  { min: 70, max: null, label: '70% 이상' },
  { min: 80, max: null, label: '80% 이상' },
]
export const GAP_PRESETS: readonly { min: number | null; max: number | null; label: string }[] = [
  { min: null, max: 10000, label: '1억 이하' },
  { min: null, max: 20000, label: '2억 이하' },
  { min: null, max: 30000, label: '3억 이하' },
]
export const RENT_YIELD_PRESETS: readonly { min: number | null; max: number | null; label: string }[] = [
  { min: 3, max: null, label: '3% 이상' },
  { min: 4, max: null, label: '4% 이상' },
  { min: 5, max: null, label: '5% 이상' },
]
