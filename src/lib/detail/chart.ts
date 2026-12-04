/**
 * 차트 계산(순수 함수). 월별 차트와 장기 흐름 차트가 같은 모양을 쓴다(BANB-69, BANB-117 명세 v1).
 *   값 선(월별 = 평균, 장기 = 반기 중앙값) + 거래량 막대 + 고점 고리 + 누르면 말풍선.
 *   거래 있는 점끼리 실선 하나로 잇고 빈 구간도 건넌다(D1). 집계·진행 중으로 가는 마지막 마디만 점선.
 */
import { formatManwon } from '../money'

export interface ChartPoint {
  label: string // 읽기 표시(예: "2024.03", "2013 상반기")
  count: number
  min: number | null
  max: number | null
  /** 선·말풍선에 쓰는 값(월별 평균 / 장기 중앙값). 거래 없으면 null */
  value: number | null
  /** 아직 다 안 모인 구간(월별: 집계 중 / 장기: 진행 중) */
  partial: boolean
}

/** 선 값 종류: 월별 평균 / 장기 중앙값 / 단지 전체 월 평당가 평균(BANB-124) */
export type ValueKind = 'mean' | 'median' | 'pyeongMean'
export const VALUE_WORD: Record<ValueKind, string> = { mean: '평균', median: '중앙값', pyeongMean: '평균 평당가' }

export interface LinePlan {
  /** 완료 구간 거래 점들(실선으로 이음, 빈 구간 건넘). 2개 이상일 때만 선이 된다 */
  solid: number[]
  /** 마지막 완료 점 → 집계·진행 중 점들(점선). 2개 이상일 때만 선이 된다 */
  dashed: number[]
  /** 거래 있는 점 전부(작은 점 마커) */
  dots: number[]
  /** 거래 있는 점이 하나뿐이면 그 index(점 + 값 라벨을 늘 보임, R1-3), 아니면 null */
  single: number | null
}

/** 선 그리기 계획(D1·R1-1~3). 빈 점에서 끊지 않는다. */
export function linePlan(points: readonly ChartPoint[]): LinePlan {
  const dots = points.flatMap((p, i) => (p.value !== null ? [i] : []))
  const solid = dots.filter((i) => !points[i].partial)
  const tail = dots.filter((i) => points[i].partial)
  const dashed = tail.length === 0 ? [] : solid.length > 0 ? [solid[solid.length - 1], ...tail] : tail
  return { solid, dashed, dots, single: dots.length === 1 ? dots[0] : null }
}

export interface Bubble {
  /** 1줄: `2026.05 평균 5억 2,300만 (4건)` / `2025.03 거래 없음` (끝의 집계 중 표시는 partial로 따로) */
  main: string
  /** 집계·진행 중이면 그 글(` · 집계 중`으로 붙임), 아니면 null */
  partial: string | null
  /** 2줄: 2건 이상이고 최저≠최고일 때 `4억 9,000만 ~ 5억 5,000만`, 아니면 null(D6 Q4) */
  range: string | null
}

/**
 * 말풍선 문구(R2-3~5, D4, D6 Q1·Q4). 단지 전체 평당가(BANB-124)는 명세 형식 `2025.03 평균 평당가 3,250만원 · 12건`
 * (둘째 줄 범위도 `만원`).
 */
export function bubbleText(p: ChartPoint, kind: ValueKind, partialText: string): Bubble {
  const partial = p.partial ? partialText : null
  if (p.value === null) return { main: `${p.label} 거래 없음`, partial, range: null }
  const pp = kind === 'pyeongMean'
  const fmt = (v: number) => (pp ? `${formatManwon(v)}원` : formatManwon(v))
  const range = p.count >= 2 && p.min !== null && p.max !== null && p.min !== p.max ? `${fmt(p.min)} ~ ${fmt(p.max)}` : null
  const main = pp ? `${p.label} ${VALUE_WORD[kind]} ${fmt(p.value)} · ${p.count}건` : `${p.label} ${VALUE_WORD[kind]} ${fmt(p.value)} (${p.count}건)`
  return { main, partial, range }
}

/** 말풍선 글을 한 문장으로(숨긴 aria-live 영역용, 화면 말풍선과 같은 글) */
export function bubbleSpeech(b: Bubble): string {
  return `${b.main}${b.partial ? ` · ${b.partial}` : ''}${b.range ? `, ${b.range}` : ''}`
}

/**
 * 키보드 이동(R2-8, D6 Q5): ←/→ 한 칸, Home/End 첫 칸·마지막 칸. 선택이 없을 때 첫 ←/→ 는 마지막 거래 칸.
 * 처리하지 않는 키면 undefined.
 */
export function keyMove(key: string, current: number | null, points: readonly ChartPoint[]): number | undefined {
  const n = points.length
  if (n === 0) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return undefined
  if (current === null) {
    let last = -1
    points.forEach((p, i) => p.value !== null && (last = i))
    return last >= 0 ? last : n - 1
  }
  return key === 'ArrowLeft' ? Math.max(current - 1, 0) : Math.min(current + 1, n - 1)
}

/**
 * 말풍선 가로 위치(R2-2): 가이드선 가운데, 양 끝에서는 [0, width] 안에 붙인다. 꼬리는 가이드선을 따라가되
 * 말풍선 모서리 inset 안쪽까지만. 반환 = { left: 말풍선 왼쪽, tail: 말풍선 왼쪽 기준 꼬리 x }.
 */
export function bubblePlace(guideX: number, bubbleW: number, width: number, inset = 10): { left: number; tail: number } {
  const left = Math.max(0, Math.min(width - bubbleW, guideX - bubbleW / 2))
  const tail = Math.max(inset, Math.min(bubbleW - inset, guideX - left))
  return { left, tail }
}

/** 손가락 판정(D6 Q2): 이만큼(px) 넘게 움직여야 끌기로 본다 */
export const DRAG_SLOP = 8

/** 끌기 방향: 아직 8px 안이면 null, 넘으면 가로/세로 중 큰 쪽 */
export function dragAxis(dx: number, dy: number, slop = DRAG_SLOP): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) <= slop) return null
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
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

/** 세로축 범위: 선 값(평균·중앙값)과 고점 점을 담고 위아래 여유 8%(R3 — 최저·최고는 범위에 넣지 않는다) */
export function priceDomain(points: readonly ChartPoint[], extra: readonly number[] = []): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (const p of points) {
    if (p.value === null) continue
    lo = Math.min(lo, p.value)
    hi = Math.max(hi, p.value)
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
 * 중간의 빈 반기는 남긴다(선은 건너 잇고, 그 칸은 거래 없음). 거래가 하나도 없으면 빈 배열.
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
