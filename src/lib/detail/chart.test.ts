import { describe, expect, it } from 'vitest'
import { priceDomain, priceTicks, runs, type ChartPoint } from './chart'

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
})
