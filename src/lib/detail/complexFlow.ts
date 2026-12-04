/**
 * 단지 상세 실거래가 흐름 보완(BANB-124, 상위 BANB-121) — 순수 함수.
 *   1) 기본 평형 = 최근 7년 유효 거래(해제 제외)가 가장 많은 평형. 같으면 최근 거래일이 늦은 쪽, 모두 0 이면 최근 거래 평형.
 *      사용자가 직접 고른 평형(내 단지·비교에서 들어옴)은 그대로 둔다.
 *   2) `단지 전체` 보기 = 그 달 단지 모든 평형 유효 거래의 평당가 평균(만원 반올림). 평당가 = 가격 ÷ (면적 ÷ 3.3058).
 *      기준면적: 단지 모든 평형에 공급면적이 있으면 공급, 하나라도 없으면 전부 전용(비교 화면 평당가와 같은 규칙, QA W-07).
 *   3) 거래 드문 평형 안내: `이 평형` 보기에서 선택 기간 거래가 1~2건이면 한 줄.
 */
import { priceBasis, type Basis, type BasisArea } from '../compare/chart'
import { PYEONG_M2 } from '../map/summary'
import { monthlySeries } from './stats'
import type { Period } from './view'

/** 단지 7년 유효 거래 1건(해제 제외로 읽음) */
export interface ComplexTrade {
  areaTypeId: number
  date: string // 계약일 YYYY-MM-DD
  price: number // 만원
  /** 해제 거래(조회에서 이미 빼지만 함수도 한 번 더 뺀다) */
  isCancelled?: boolean
}

const validOnly = (trades: readonly ComplexTrade[]) => trades.filter((t) => !t.isCancelled)

/** 흐름 카드 보기: 선택 평형 / 단지 전체(평당가) */
export type FlowView = 'area' | 'complex'

export const FLOW_VIEWS: readonly { value: FlowView; label: string }[] = [
  { value: 'area', label: '이 평형' },
  { value: 'complex', label: '단지 전체' },
]

export const DEFAULT_FLOW_VIEW: FlowView = 'area'

// ---------------------------------------------------------------------------
// 1) 기본 평형
// ---------------------------------------------------------------------------

/**
 * 평형별 유효 거래 수. fromYm 을 주면 그 달(포함) 이후만 센다 — 기본 평형은 7년 탭과 같은 범위(QA Q10, D-06).
 * (`trades_7y` 아카이브는 연 단위로 남아 7년 탭 시작 달보다 이른 거래가 섞일 수 있다)
 */
export function areaTradeCounts(trades: readonly ComplexTrade[], fromYm?: string): Map<number, number> {
  const out = new Map<number, number>()
  for (const t of validOnly(trades)) {
    if (fromYm && t.date.slice(0, 7) < fromYm) continue
    out.set(t.areaTypeId, (out.get(t.areaTypeId) ?? 0) + 1)
  }
  return out
}

export interface DefaultAreaInput {
  id: number
  latestDate: string | null
}

/** 최근 거래 평형(이전 규칙). 거래가 하나도 없으면 첫 평형. */
function mostRecentArea(areas: readonly DefaultAreaInput[]): number | null {
  let best: DefaultAreaInput | null = null
  for (const a of areas) {
    if (a.latestDate && (!best || !best.latestDate || a.latestDate > best.latestDate)) best = a
  }
  return (best ?? areas[0])?.id ?? null
}

/**
 * 상세 진입 시 평형.
 *   - initial(직접 고른 평형)이 이 단지 평형이면 그대로.
 *   - counts 가 있으면 건수 최다 → 같으면 최근 거래일이 늦은 쪽 → 그래도 같으면 목록 앞(면적 작은) 평형.
 *   - counts 가 없거나(조회 실패) 모두 0 이면 최근 거래 평형.
 */
export function defaultAreaId(
  areas: readonly DefaultAreaInput[],
  counts: ReadonlyMap<number, number> | null,
  initial?: number | null,
): number | null {
  if (initial && areas.some((a) => a.id === initial)) return initial
  if (counts) {
    let best: DefaultAreaInput | null = null
    let bestN = 0
    for (const a of areas) {
      const n = counts.get(a.id) ?? 0
      if (n <= 0) continue
      if (!best || n > bestN || (n === bestN && (a.latestDate ?? '') > (best.latestDate ?? ''))) {
        best = a
        bestN = n
      }
    }
    if (best) return best.id
  }
  return mostRecentArea(areas)
}

// ---------------------------------------------------------------------------
// 2) 단지 전체 평당가
// ---------------------------------------------------------------------------

export interface ComplexArea extends BasisArea {
  id: number
}

/** 단지 전체 평당가 기준면적: 단지 모든 평형(거래 유무와 무관)에 공급면적이 있으면 공급, 아니면 전용 */
export function complexBasis(areas: readonly ComplexArea[]): Basis {
  return priceBasis(areas)
}

/** 반올림(.5 올림). 부동소수 오차로 .5 경계가 아래로 내려가지 않게 아주 작은 값을 더한다. */
const roundHalfUp = (v: number) => Math.floor(v + 0.5 + 1e-9)

export interface PyeongMonth {
  ym: string
  count: number
  /** 그 달 평당가 평균·최저·최고(만원 반올림). 거래 없으면 null */
  mean: number | null
  min: number | null
  max: number | null
  reporting: boolean
}

/**
 * 단지 전체 월별 평당가(fromYm ~ toYm 포함). 평형 목록에 없는 거래는 뺀다(면적을 모름).
 * 평균은 거래마다 정확한 평당가(반올림 전)를 더해 나눈 뒤 만원 반올림한다.
 */
export function complexMonthlySeries(
  trades: readonly ComplexTrade[],
  areas: readonly ComplexArea[],
  fromYm: string,
  toYm: string,
  today: string,
): { basis: Basis; months: PyeongMonth[] } {
  const basis = complexBasis(areas)
  const m2Of = new Map(areas.map((a) => [a.id, basis === 'supply' && a.supplyArea !== null ? a.supplyArea : a.exclusiveArea]))
  const byMonth = new Map<string, number[]>()
  for (const t of validOnly(trades)) {
    const m2 = m2Of.get(t.areaTypeId)
    if (!m2) continue
    const ym = t.date.slice(0, 7)
    if (ym < fromYm || ym > toYm) continue
    const v = (t.price * PYEONG_M2) / m2
    const list = byMonth.get(ym)
    if (list) list.push(v)
    else byMonth.set(ym, [v])
  }
  // 월 축·집계 중 표시는 상세 월별 차트(monthlySeries)와 같게
  const months = monthlySeries([], fromYm, toYm, today).map((m): PyeongMonth => {
    const vs = byMonth.get(m.ym)
    if (!vs) return { ym: m.ym, count: 0, mean: null, min: null, max: null, reporting: m.reporting }
    let sum = 0
    for (const v of vs) sum += v
    return {
      ym: m.ym,
      count: vs.length,
      mean: roundHalfUp(sum / vs.length),
      min: roundHalfUp(Math.min(...vs)),
      max: roundHalfUp(Math.max(...vs)),
      reporting: m.reporting,
    }
  })
  return { basis, months }
}

/** 전체(2006~ 반기) 탭에서 단지 전체를 고르면 차트 대신 보이는 한 줄 */
export const COMPLEX_LONG_TEXT = '단지 전체는 1·3·7년에서 볼 수 있어요.'

// ---------------------------------------------------------------------------
// 3) 거래 드문 평형 안내
// ---------------------------------------------------------------------------

const SPAN: Record<string, string> = { '12': '최근 1년', '36': '최근 3년', '84': '최근 7년', all: '2006년 이후' }

/** 1~2건이면 `이 평형은 최근 7년 거래 2건이에요`, 0건·3건 이상이면 null(0건은 빈 차트 문구가 대신). */
export function rareAreaHint(count: number, period: Period): string | null {
  if (count < 1 || count > 2) return null
  return `이 평형은 ${SPAN[String(period)]} 거래 ${count}건이에요`
}

/** 안내의 `단지 전체 보기`를 누르면: 보기 = 단지 전체, 전체 탭이면 7년 탭으로 */
export function rareHintTarget(period: Period): { view: FlowView; period: Period } {
  return { view: 'complex', period: period === 'all' ? 84 : period }
}
