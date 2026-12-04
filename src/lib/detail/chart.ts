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

/**
 * 장기 차트 시작점: 앞쪽 빈 반기(거래 0)는 빼고 첫 거래 반기부터 그린다(디자인 리뷰 2026-12-01).
 * 중간의 빈 반기는 남긴다(선을 끊어 비움). 거래가 하나도 없으면 빈 배열.
 */
export function trimLeadingEmpty<T extends { count: number }>(items: readonly T[]): T[] {
  const first = items.findIndex((h) => h.count > 0)
  return first < 0 ? [] : items.slice(first)
}

/**
 * 반기 축 라벨: 상반기 점에 "YY년"을 1·2·4년 간격 중 라벨이 3~5개 나오는 가장 촘촘한 간격으로 단다.
 * 구간이 짧아 1년 간격으로도 3개가 안 되면 반기마다 "YY.1" / "YY.7"(최대 5개)로 단다.
 */
export function halfTicks(halves: readonly number[]): { index: number; text: string }[] {
  const yy = (h: number) => String(2006 + (h >> 1)).slice(2)
  const firstHalves = halves.map((h, index) => ({ h, index })).filter(({ h }) => h % 2 === 0)
  for (const step of [1, 2, 4]) {
    const picked = firstHalves.filter(({ h }) => (2006 + (h >> 1)) % step === 0)
    if (picked.length >= 3 && picked.length <= 5) return picked.map(({ h, index }) => ({ index, text: `${yy(h)}년` }))
  }
  if (firstHalves.length < 3) {
    const every = Math.ceil(halves.length / 5)
    return halves
      .map((h, index) => ({ h, index }))
      .filter(({ index }) => index % every === 0)
      .map(({ h, index }) => ({ index, text: `${yy(h)}.${h % 2 === 0 ? 1 : 7}` }))
  }
  // 4년 간격으로도 5개를 넘는 긴 구간(현재 범위 2006~에서는 생기지 않음): 4년 간격 그대로
  return firstHalves.filter(({ h }) => (2006 + (h >> 1)) % 4 === 0).map(({ h, index }) => ({ index, text: `${yy(h)}년` }))
}

/**
 * 월별 차트 가로축 라벨(상세 실거래가 흐름·비교 차트 공통). 1년 = 3개월 간격 "N월", 3년 = 매년 1월 "YY년", 7년 = 짝수 해 1월.
 */
export function monthTicks(yms: readonly string[], months: 12 | 36 | 84): { index: number; text: string }[] {
  const yearTick = months <= 12 ? 3 : months <= 36 ? 12 : 24
  return yms
    .map((ym, i) => ({ ym, i }))
    .filter(({ ym }) => {
      const mo = Number(ym.slice(5))
      return months <= 12 ? (mo - 1) % yearTick === 0 : mo === 1 && Number(ym.slice(0, 4)) % (yearTick / 12) === 0
    })
    .map(({ ym, i }) => ({ index: i, text: months <= 12 ? `${Number(ym.slice(5))}월` : `${ym.slice(2, 4)}년` }))
}
