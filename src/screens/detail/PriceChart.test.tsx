import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ChartPoint } from '../../lib/detail/chart'
import PriceChart from './PriceChart'

const empty = (label: string): ChartPoint => ({ label, count: 0, min: null, max: null, value: null, partial: false })

describe('PriceChart 겹침 (BANB-78)', () => {
  it('거래 1건이 곧 전고점이어도 거래 점이 고점 점 위에 그려진다', () => {
    // 종인아네스트 84.84㎡ 재현: 7년 동안 1건(6억 5,000만) = 전고점
    const points: ChartPoint[] = [
      empty('2026.06'),
      empty('2026.07'),
      { label: '2026.08', count: 1, min: 65000, max: 65000, value: 65000, partial: false },
      empty('2026.09'),
    ]
    const html = renderToStaticMarkup(
      <PriceChart
        points={points}
        marks={[{ index: 2, price: 65000, label: '전고점', tone: 'up' }]}
        ticks={[]}
        partialText="집계 중"
        valueKind="mean"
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

  it('여러 달 거래면 값 선도 고점 점 위에 그려진다', () => {
    const points: ChartPoint[] = [
      { label: '2026.07', count: 2, min: 60000, max: 64000, value: 62000, partial: false },
      { label: '2026.08', count: 1, min: 65000, max: 65000, value: 65000, partial: false },
      { label: '2026.09', count: 1, min: 63000, max: 63000, value: 63000, partial: false },
    ]
    const html = renderToStaticMarkup(
      <PriceChart points={points} marks={[{ index: 1, price: 65000, label: '전고점', tone: 'up' }]} ticks={[]} partialText="집계 중" valueKind="mean" ariaLabel="차트" />,
    )
    expect(html.indexOf('class="pc-line"')).toBeGreaterThan(html.indexOf('pc-mark up'))
  })
})

describe('PriceChart 이어진 선·범례 (BANB-117)', () => {
  const pt = (label: string, value: number | null, partial = false): ChartPoint => ({
    label,
    count: value === null ? 0 : 2,
    min: value === null ? null : value - 1000,
    max: value === null ? null : value + 1000,
    value,
    partial,
  })
  const render = (points: ChartPoint[], valueKind: 'mean' | 'median' = 'mean', marks: { index: number; price: number; label: string; tone: 'up' | 'ink' }[] = []) =>
    renderToStaticMarkup(<PriceChart points={points} marks={marks} ticks={[]} partialText="집계 중" valueKind={valueKind} ariaLabel="차트" />)

  it('L-01·L-10·H-02 빈 달을 건너 실선 1개, 띠·선택값 글 없음, 처음엔 말풍선 없이 안내 글', () => {
    const html = render([pt('a', 50000), empty('b'), empty('c'), pt('d', 51000), pt('e', 52000)])
    expect(html.match(/class="pc-line"/g)).toHaveLength(1)
    expect(html.match(/class="pc-dot"/g)).toHaveLength(3)
    expect(html).not.toContain('pc-band')
    expect(html).not.toContain('pc-readout')
    expect(html).not.toContain('pc-tip ')
    expect(html).not.toContain('pc-guide')
    expect(html).toContain('그래프를 누르면 값이 보여요')
  })
  it('L-03 거래 달이 1개뿐이면 값 라벨을 늘 보인다', () => {
    const html = render([empty('a'), empty('b'), { ...pt('c', 52300), count: 1 }, empty('d')])
    expect(html).toContain('class="pc-value"')
    expect(html).toContain('5억 2,300만')
    expect(html).not.toContain('class="pc-line')
  })
  it('H-03·H-04 범례 1줄: 월별 평균 / 장기 중앙값, 고점이 있을 때만 고리', () => {
    const monthly = render([pt('a', 50000), pt('b', 51000)])
    expect(monthly).toContain('평균')
    expect(monthly).toContain('거래량')
    expect(monthly).not.toContain('중앙값')
    expect(monthly).not.toContain('최저~최고')
    expect(monthly).not.toContain('lg-ring')
    const long = render([pt('a', 50000), pt('b', 51000)], 'median', [
      { index: 0, price: 50000, label: '전고점', tone: 'up' },
      { index: 1, price: 51000, label: '전전고점', tone: 'ink' },
    ])
    expect(long).toContain('중앙값')
    expect(long).not.toContain('평균')
    expect(long).toContain('lg-ring up')
    expect(long).toContain('lg-ring ink')
  })
})
