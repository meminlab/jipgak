/**
 * 차트 좌표 계산(순수 함수). 월별 차트와 장기 흐름 차트가 같은 모양을 쓴다(BANB-69, 명세 v0.4 5절).
 *   중앙값 선 + 최저~최고 띠 + 거래 건수 막대 + 고점 점. 거래 없는 구간은 비운다(선을 0으로 떨어뜨리지 않음, QA D-55).
 */

export interface ChartPoint {
  label: string // 읽기 표시(예: "2024.03", "2013 상반기")
  count: number
  min: number | null
  max: number | null
  median: number | null
  /** 아직 다 안 모인 구간(월별: 집계 중 / 장기: 진행 중) */
  partial: boolean
}

/** 값이 있는 점끼리 이어진 구간들(빈 점에서 끊는다) */
export function runs(points: readonly ChartPoint[]): number[][] {
  const out: number[][] = []
  let cur: number[] = []
  points.forEach((p, i) => {
    if (p.median !== null && p.min !== null && p.max !== null) cur.push(i)
    else if (cur.length > 0) {
      out.push(cur)
      cur = []
    }
  })
  if (cur.length > 0) out.push(cur)
  return out
}

/** 세로축 눈금(만원): 1·2·2.5·5 × 10^n 간격으로 3~5개 */
export function priceTicks(min: number, max: number): number[] {
  if (!(max >= min)) return []
  if (max === min) {
    const pad = Math.max(Math.round(max * 0.05), 1000)
    min -= pad
    max += pad
  }
  const span = max - min
  const raw = span / 3
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 4) ?? 10 * mag
  const ticks: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(Math.round(v))
  return ticks
}

/** 세로축 범위: 데이터(+고점 점)를 담고 위아래 여유 8% */
export function priceDomain(points: readonly ChartPoint[], extra: readonly number[] = []): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (const p of points) {
    if (p.min !== null) lo = Math.min(lo, p.min)
    if (p.max !== null) hi = Math.max(hi, p.max)
  }
  for (const v of extra) {
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  const pad = Math.max((hi - lo) * 0.08, hi * 0.02, 500)
  return [Math.max(lo - pad, 0), hi + pad]
}
