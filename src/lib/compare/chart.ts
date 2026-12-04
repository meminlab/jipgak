/**
 * 비교 화면 겹친 가격 차트(BANB-112) — 순수 함수.
 *   열마다 선 1개. 기간 1·3·7년 = 월 평균(상세 월별 차트와 같은 monthlySeries 의 mean), 전체 = 반기 중앙값(상세 장기 흐름과 같은 DB 반기 요약).
 *   거래 없는 달·반기는 값 null 이지만 선은 끊지 않고 거래 있는 점끼리 잇는다(상세 linePlan 과 같은 규칙, BANB-120 결정 12-04).
 *   범위 띠·거래 건수 막대는 없다(명세).
 *   `전체` 가로축은 열 전체에서 가장 이른 첫 거래 반기부터(명세 보충 Q3, trimLeadingEmpty 를 열 전체에 적용).
 *   평당가 = 그 점의 값(평균·중앙값) ÷ 기준평. 담은 평형 중 하나라도 공급면적이 없으면 모두 전용평 기준(기준을 섞지 않음).
 *   평 = ㎡ ÷ 3.3058 정확한 값으로 나누고 만원 미만 내림(명세 보충 Q1: 102,000 ÷ 33.73 → 3,023).
 */
import { PYEONG_M2 } from '../map/summary'
import { halfTicks, linePlan, monthTicks, priceDomain, priceTicks, type LinePlan, type ValueKind } from '../detail/chart'
import { halfLabel, monthlySeries, rangeStartYm, type Trade } from '../detail/stats'
import type { Period } from '../detail/view'

export type PriceMode = 'price' | 'perPyeong'

/** 기간별 값 종류: 1·3·7년 = 월 평균, 전체 = 반기 중앙값(상세 차트와 같음) */
export const valueKindOf = (period: Period): ValueKind => (period === 'all' ? 'median' : 'mean')
/** 평당가 기준면적 */
export type Basis = 'supply' | 'exclusive'

export interface BasisArea {
  exclusiveArea: number
  supplyArea: number | null
}

/** 열 전체의 평당가 기준. 하나라도 공급면적이 없으면 전용. 열이 없으면 공급. */
export function priceBasis(areas: readonly BasisArea[]): Basis {
  return areas.every((a) => a.supplyArea !== null) ? 'supply' : 'exclusive'
}

/** 기준면적(㎡) */
export function basisM2(area: BasisArea, basis: Basis): number {
  return basis === 'supply' && area.supplyArea !== null ? area.supplyArea : area.exclusiveArea
}

/** 평당가(만원, 만원 미만 내림). 가격 ÷ (㎡ ÷ 3.3058) */
export function perPyeong(price: number, areaM2: number): number {
  // 가격 × 3.3058 ÷ ㎡ 와 같다. 부동소수 오차로 정수 경계에서 1 작아지지 않게 아주 작은 값을 더한다.
  return Math.floor((price * PYEONG_M2) / areaM2 + 1e-9)
}

/** 반기 요약 한 점(repo.HalfPoint 와 같은 모양에서 필요한 칸만) */
export interface HalfIn {
  half: number
  inProgress: boolean
  count: number
  medianPrice: number | null
}

export interface SeriesColumn {
  /** 7년 실거래(해제 포함 원본). 아직 못 읽었으면 null */
  trades: readonly Trade[] | null
  /** 반기 요약. 아직 못 읽었으면 null */
  halves: readonly HalfIn[] | null
  /** 평당가 기준면적(㎡) */
  areaM2: number
}

export interface CompareSeries {
  /** 가로축 점마다 읽기 표시(`2025년 8월` / `2013 상반기`) */
  labels: string[]
  /** 집계 중(월)·진행 중(반기) 점 */
  partial: boolean[]
  /** 열마다 점별 값(만원). 거래 없음 = null */
  values: (number | null)[][]
  ticks: { index: number; text: string }[]
}

const monthLabel = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월`

export function compareSeries(cols: readonly SeriesColumn[], period: Period, today: string, mode: PriceMode): CompareSeries {
  const conv = (v: number | null, col: SeriesColumn) => (v === null ? null : mode === 'price' ? v : perPyeong(v, col.areaM2))
  if (period !== 'all') {
    const fromYm = rangeStartYm(today, period)
    const toYm = today.slice(0, 7)
    const per = cols.map((c) => (c.trades ? monthlySeries(c.trades, fromYm, toYm, today) : null))
    // 축(월 목록·집계 중)은 열과 무관하게 같다 — 거래 없는 열로도 만든다
    const axis = monthlySeries([], fromYm, toYm, today)
    return {
      labels: axis.map((m) => monthLabel(m.ym)),
      partial: axis.map((m) => m.reporting),
      values: per.map((s, ci) => (s ? s.map((m) => conv(m.stats?.mean ?? null, cols[ci])) : axis.map(() => null))),
      ticks: monthTicks(
        axis.map((m) => m.ym),
        period,
      ),
    }
  }
  // 전체: 열마다 첫 거래 반기 중 가장 이른 것 ~ 가장 늦은 반기
  let start = Infinity
  let end = -Infinity
  for (const c of cols) {
    if (!c.halves) continue
    const first = c.halves.find((h) => h.count > 0)
    if (first) start = Math.min(start, first.half)
    for (const h of c.halves) end = Math.max(end, h.half)
  }
  if (!Number.isFinite(start) || end < start) return { labels: [], partial: [], values: cols.map(() => []), ticks: [] }
  const halves: number[] = []
  for (let h = start; h <= end; h++) halves.push(h)
  const byCol = cols.map((c) => new Map((c.halves ?? []).map((h) => [h.half, h])))
  return {
    labels: halves.map(halfLabel),
    partial: halves.map((h) => byCol.some((m) => m.get(h)?.inProgress === true)),
    values: byCol.map((m, ci) =>
      halves.map((h) => {
        const p = m.get(h)
        return p && p.count > 0 ? conv(p.medianPrice, cols[ci]) : null
      }),
    ),
    ticks: halfTicks(halves),
  }
}

/** 열 하나의 선 그리기 계획(상세 linePlan 그대로 — 빈 점을 건너 잇고, 집계·진행 중으로 가는 마지막 마디만 점선) */
export function valueLine(values: readonly (number | null)[], partial: readonly boolean[]): LinePlan {
  return linePlan(values.map((v, i) => ({ label: '', count: v === null ? 0 : 1, min: v, max: v, value: v, partial: partial[i] === true })))
}

/** 세로축 범위·눈금(상세 차트와 같은 함수) */
export function compareDomain(values: readonly (readonly (number | null)[])[]): { domain: [number, number]; ticks: number[] } | null {
  const pts = values.flat().filter((v): v is number => v !== null)
  if (pts.length === 0) return null
  const domain = priceDomain(pts.map((v) => ({ label: '', count: 1, min: v, max: v, value: v, partial: false })))
  if (!domain) return null
  return { domain, ticks: priceTicks(domain[0], domain[1]) }
}

/** 처음 고른 점: 어느 열이든 값이 있는 마지막 점. 값이 하나도 없으면 마지막 점(없으면 -1). */
export function defaultSelected(s: CompareSeries): number {
  for (let i = s.labels.length - 1; i >= 0; i--) if (s.values.some((v) => v[i] !== null)) return i
  return s.labels.length - 1
}
