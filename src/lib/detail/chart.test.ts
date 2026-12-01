import { describe, expect, it } from 'vitest'
import { halfTicks, priceDomain, priceTicks, runs, trimLeadingEmpty, type ChartPoint } from './chart'

const p = (median: number | null): ChartPoint => ({
  label: '',
  count: median === null ? 0 : 1,
  min: median,
  max: median,
  median,
  partial: false,
})

describe('차트 좌표', () => {
  it('D-55 빈 구간에서 선을 끊는다', () => {
    expect(runs([p(1), p(2), p(null), p(3), p(null), p(null), p(4), p(5)])).toEqual([[0, 1], [3], [6, 7]])
    expect(runs([p(null)])).toEqual([])
  })

  it('세로축 범위: 고점 점까지 담는다', () => {
    const d = priceDomain([p(90000), p(95000)], [120000])
    expect(d![0]).toBeLessThan(90000)
    expect(d![1]).toBeGreaterThan(120000)
    expect(priceDomain([p(null)])).toBeNull()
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
