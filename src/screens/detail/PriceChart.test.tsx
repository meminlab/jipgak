import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ChartPoint } from '../../lib/detail/chart'
import PriceChart from './PriceChart'

const empty = (label: string): ChartPoint => ({ label, count: 0, min: null, max: null, median: null, partial: false })

describe('PriceChart 겹침 (BANB-78)', () => {
  it('거래 1건이 곧 전고점이어도 거래 점이 고점 점 위에 그려진다', () => {
    // 종인아네스트 84.84㎡ 재현: 7년 동안 1건(6억 5,000만) = 전고점
    const points: ChartPoint[] = [
      empty('2026.06'),
      empty('2026.07'),
      { label: '2026.08', count: 1, min: 65000, max: 65000, median: 65000, partial: false },
      empty('2026.09'),
    ]
    const html = renderToStaticMarkup(
      <PriceChart
        points={points}
        marks={[{ index: 2, price: 65000, label: '전고점', tone: 'up' }]}
        ticks={[]}
        partialText="집계 중"
        ariaLabel="월별 실거래 차트"
      />,
    )
    const mark = html.indexOf('pc-mark up')
    const dot = html.indexOf('pc-dot')
    expect(mark).toBeGreaterThanOrEqual(0)
    expect(dot).toBeGreaterThanOrEqual(0)
    // SVG 는 나중에 그린 것이 위에 온다
    expect(dot).toBeGreaterThan(mark)
  })

  it('여러 달 거래면 중앙값 선도 고점 점 위에 그려진다', () => {
    const points: ChartPoint[] = [
      { label: '2026.07', count: 2, min: 60000, max: 64000, median: 62000, partial: false },
      { label: '2026.08', count: 1, min: 65000, max: 65000, median: 65000, partial: false },
      { label: '2026.09', count: 1, min: 63000, max: 63000, median: 63000, partial: false },
    ]
    const html = renderToStaticMarkup(
      <PriceChart points={points} marks={[{ index: 1, price: 65000, label: '전고점', tone: 'up' }]} ticks={[]} partialText="집계 중" ariaLabel="차트" />,
    )
    expect(html.indexOf('class="pc-line"')).toBeGreaterThan(html.indexOf('pc-mark up'))
  })
})
