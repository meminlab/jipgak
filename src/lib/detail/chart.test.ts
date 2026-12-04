import { describe, expect, it } from 'vitest'
import {
  bubblePlace,
  bubbleSpeech,
  bubbleText,
  dragAxis,
  halfTicks,
  keyMove,
  linePlan,
  priceDomain,
  priceTicks,
  trimLeadingEmpty,
  type ChartPoint,
} from './chart'

const p = (value: number | null, partial = false): ChartPoint => ({
  label: '',
  count: value === null ? 0 : 1,
  min: value,
  max: value,
  value,
  partial,
})
// 기호 배열로 점 만들기: ●=거래 / ·=없음 / ◐=거래 있는 집계 중 / ○=거래 없는 집계 중 (QA tc-price-chart-v1 L절)
const row = (s: string) =>
  [...s.replace(/ /g, '')].map((c, i) => (c === '●' ? p(50000 + i) : c === '◐' ? p(50000 + i, true) : c === '○' ? p(null, true) : p(null)))

describe('차트 좌표', () => {
  // BANB-117 D1: 예전 D-55(빈 구간에서 끊음)를 대체 — 거래 있는 점끼리 실선 하나로 잇는다
  it('L-01·L-02 빈 달을 건너 실선 하나로 잇는다, 점만 남는 곳 없음', () => {
    expect(linePlan(row('● · · ● ●'))).toEqual({ solid: [0, 3, 4], dashed: [], dots: [0, 3, 4], single: null })
    expect(linePlan(row('● · ● · ●'))).toEqual({ solid: [0, 2, 4], dashed: [], dots: [0, 2, 4], single: null })
  })
  it('L-03·L-06·L-08 거래 달이 1개뿐이면 single(점 + 값 라벨), 선 없음', () => {
    expect(linePlan(row('· · ● · ·'))).toMatchObject({ solid: [2], dashed: [], single: 2 })
    expect(linePlan(row('· · ◐'))).toMatchObject({ solid: [], dashed: [2], single: 2 })
    expect(linePlan(row('● · · · ·')).single).toBe(0)
    expect(linePlan(row('· · · · ●')).single).toBe(4)
  })
  it('L-04·L-05·L-07 집계 중으로 가는 마지막 마디만 점선', () => {
    expect(linePlan(row('● · · ◐ ○'))).toEqual({ solid: [0], dashed: [0, 3], dots: [0, 3], single: null })
    expect(linePlan(row('● ● · ◐ ◐'))).toEqual({ solid: [0, 1], dashed: [1, 3, 4], dots: [0, 1, 3, 4], single: null })
    expect(linePlan(row('· ◐ ◐'))).toEqual({ solid: [], dashed: [1, 2], dots: [1, 2], single: null })
  })
  it('L-09 거래 없음: 그릴 것 없음', () => {
    expect(linePlan(row('· · ○'))).toEqual({ solid: [], dashed: [], dots: [], single: null })
  })

  it('세로축 범위: 고점 점까지 담는다', () => {
    const d = priceDomain([p(90000), p(95000)], [120000])
    expect(d![0]).toBeLessThan(90000)
    expect(d![1]).toBeGreaterThan(120000)
    expect(priceDomain([p(null)])).toBeNull()
  })
  it('Y-01·Y-02 세로축은 선 값(평균) 기준 — 한 달 최고가 90000 은 담지 않고, 전고점은 담는다', () => {
    const pts: ChartPoint[] = [p(50000), { label: '', count: 3, min: 30000, max: 90000, value: 52000, partial: false }]
    expect(priceDomain(pts)![1]).toBeLessThan(60000)
    expect(priceDomain(pts)![0]).toBeGreaterThan(40000)
    expect(priceDomain(pts, [95000])![1]).toBeGreaterThan(95000)
  })

  it('눈금은 깔끔한 간격', () => {
    expect(priceTicks(80000, 102000)).toEqual([80000, 90000, 100000])
    expect(priceTicks(85000, 95000)).toEqual([85000, 87500, 90000, 92500, 95000])
    expect(priceTicks(90000, 90000).length).toBeGreaterThan(1)
  })

  it('장기 차트: 앞쪽 빈 반기는 빼고 중간 빈 반기는 남긴다', () => {
    const c = (count: number) => ({ count })
    expect(trimLeadingEmpty([c(0), c(0), c(3), c(0), c(2)])).toEqual([c(3), c(0), c(2)])
    expect(trimLeadingEmpty([c(0)])).toEqual([])
  })

  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const texts = (from: number, to: number) => halfTicks(range(from, to)).map((t) => t.text)
  it('반기 축 라벨 3~5개(1·2·4년 간격)', () => {
    expect(texts(0, 41)).toEqual(['08년', '12년', '16년', '20년', '24년']) // 2006~2026: 4년 간격
    expect(texts(28, 41)).toEqual(['20년', '22년', '24년', '26년']) // 2020~2026: 2년 간격
    expect(texts(32, 41)).toEqual(['22년', '23년', '24년', '25년', '26년']) // 2022~2026: 1년 간격
  })
  it('짧은 구간(2024 하반기~2026 하반기)은 반기 라벨', () => {
    expect(texts(37, 41)).toEqual(['24.7', '25.1', '25.7', '26.1', '26.7'])
    expect(halfTicks([41])).toEqual([{ index: 0, text: '26.7' }])
  })
})

const pt = (label: string, count: number, min: number | null, max: number | null, value: number | null, partial = false): ChartPoint => ({
  label,
  count,
  min,
  max,
  value,
  partial,
})

describe('말풍선 문구 (BANB-117 R2-3~5, D6)', () => {
  it('T-01 월별 2건 이상: 평균 + 2줄 최저~최고', () => {
    const b = bubbleText(pt('2026.05', 4, 51000, 53200, 52300), 'mean', '집계 중')
    expect(b).toEqual({ main: '2026.05 평균 5억 2,300만 (4건)', partial: null, range: '5억 1,000만 ~ 5억 3,200만' })
    expect(bubbleSpeech(b)).toBe('2026.05 평균 5억 2,300만 (4건), 5억 1,000만 ~ 5억 3,200만')
  })
  it('T-02 1건: 2줄 없음 / Q4 2건 이상이라도 최저=최고면 2줄 없음', () => {
    expect(bubbleText(pt('2026.05', 1, 49000, 49000, 49000), 'mean', '집계 중').range).toBeNull()
    expect(bubbleText(pt('2026.05', 2, 52000, 52000, 52000), 'mean', '집계 중')).toEqual({
      main: '2026.05 평균 5억 2,000만 (2건)',
      partial: null,
      range: null,
    })
  })
  it('T-03 거래 없는 달 / T-05(Q1) 거래 없는 집계 중 달', () => {
    expect(bubbleText(pt('2025.03', 0, null, null, null), 'mean', '집계 중')).toEqual({ main: '2025.03 거래 없음', partial: null, range: null })
    const b = bubbleText(pt('2026.12', 0, null, null, null, true), 'mean', '집계 중')
    expect(bubbleSpeech(b)).toBe('2026.12 거래 없음 · 집계 중')
  })
  it('T-04 집계 중 + 거래 있음', () => {
    const b = bubbleText(pt('2026.11', 2, 51000, 53000, 52000, true), 'mean', '집계 중')
    expect(b).toEqual({ main: '2026.11 평균 5억 2,000만 (2건)', partial: '집계 중', range: '5억 1,000만 ~ 5억 3,000만' })
  })
  it('T-06·T-07·T-08·T-09 장기: 중앙값, 진행 중, 빈 반기, 1건', () => {
    expect(bubbleText(pt('2013 상반기', 12, 36500, 45000, 41000), 'median', '진행 중')).toEqual({
      main: '2013 상반기 중앙값 4억 1,000만 (12건)',
      partial: null,
      range: '3억 6,500만 ~ 4억 5,000만',
    })
    expect(bubbleText(pt('2026 하반기', 3, 60000, 62000, 61000, true), 'median', '진행 중').partial).toBe('진행 중')
    expect(bubbleText(pt('2015 하반기', 0, null, null, null), 'median', '진행 중').main).toBe('2015 하반기 거래 없음')
    expect(bubbleText(pt('2010 상반기', 1, 30000, 30000, 30000), 'median', '진행 중').range).toBeNull()
  })
  it('T-10 단위 표기 / T-11 월별에 "중앙", 장기에 "평균"이 섞이지 않음', () => {
    expect(bubbleText(pt('2024.01', 1, 8500, 8500, 8500), 'mean', '집계 중').main).toBe('2024.01 평균 8,500만 (1건)')
    expect(bubbleText(pt('2024.01', 1, 10000, 10000, 10000), 'mean', '집계 중').main).toBe('2024.01 평균 1억 (1건)')
    expect(bubbleText(pt('2024.01', 1, 50000, 50000, 50000), 'mean', '집계 중').main).toBe('2024.01 평균 5억 (1건)')
    expect(bubbleText(pt('2024.01', 2, 1, 2, 2), 'mean', '집계 중').main).not.toContain('중앙')
    expect(bubbleText(pt('2013 상반기', 2, 1, 2, 2), 'median', '진행 중').main).not.toContain('평균')
  })
})

describe('키보드 (R2-8, D6 Q5)', () => {
  const pts = row('● ● · ● ·')
  it('K-02 선택이 없을 때 첫 ←/→ 는 마지막 거래 칸', () => {
    expect(keyMove('ArrowLeft', null, pts)).toBe(3)
    expect(keyMove('ArrowRight', null, pts)).toBe(3)
    expect(keyMove('ArrowRight', null, row('· ·'))).toBe(1)
  })
  it('K-03·K-04·K-05 한 칸 이동, Home/End 첫·마지막 칸, 끝에서 멈춤', () => {
    expect(keyMove('ArrowLeft', 3, pts)).toBe(2)
    expect(keyMove('ArrowRight', 3, pts)).toBe(4)
    expect(keyMove('Home', 3, pts)).toBe(0)
    expect(keyMove('End', null, pts)).toBe(4)
    expect(keyMove('ArrowLeft', 0, pts)).toBe(0)
    expect(keyMove('ArrowRight', 4, pts)).toBe(4)
    expect(keyMove('Enter', 2, pts)).toBeUndefined()
  })
})

describe('말풍선 위치·손가락 판정', () => {
  it('P-11 양 끝에서 차트 폭 안에 붙고 꼬리만 가이드선을 따라간다', () => {
    expect(bubblePlace(150, 100, 300)).toEqual({ left: 100, tail: 50 })
    expect(bubblePlace(3, 100, 300)).toEqual({ left: 0, tail: 10 }) // 모서리 10 안쪽까지만
    expect(bubblePlace(290, 100, 300)).toEqual({ left: 200, tail: 90 })
    expect(bubblePlace(10, 320, 300).left).toBe(0) // 차트보다 넓으면 왼쪽 끝에 붙임(CSS max-width 100% 로 넘치지 않음)
  })
  it('D6 Q2 8px 안은 탭, 넘으면 큰 쪽 방향', () => {
    expect(dragAxis(5, 5)).toBeNull()
    expect(dragAxis(9, 2)).toBe('x')
    expect(dragAxis(3, -12)).toBe('y')
  })
})

describe('단지 전체 평당가 말풍선 (BANB-124, QA W-14)', () => {
  it('`2025.03 평균 평당가 3,250만원 · 12건`, 범위도 만원', () => {
    const b = bubbleText({ label: '2025.03', count: 12, min: 3000, max: 3500, value: 3250, partial: false }, 'pyeongMean', '집계 중')
    expect(b).toEqual({ main: '2025.03 평균 평당가 3,250만원 · 12건', partial: null, range: '3,000만원 ~ 3,500만원' })
  })
  it('집계 중·거래 없음', () => {
    expect(bubbleSpeech(bubbleText({ label: '2026.11', count: 1, min: 4779, max: 4779, value: 4779, partial: true }, 'pyeongMean', '집계 중'))).toBe(
      '2026.11 평균 평당가 4,779만원 · 1건 · 집계 중',
    )
    expect(bubbleText({ label: '2026.10', count: 0, min: null, max: null, value: null, partial: false }, 'pyeongMean', '집계 중').main).toBe('2026.10 거래 없음')
  })
})
