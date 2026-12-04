/**
 * 실거래가 흐름 카드 — 보기 토글·단지 전체·거래 드문 평형 안내(BANB-124) 정적 렌더.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ComplexArea, ComplexTrade, FlowView } from '../../lib/detail/complexFlow'
import type { Trade } from '../../lib/detail/stats'
import type { Period } from '../../lib/detail/view'
import type { DetailArea, HalfPoint } from '../../lib/repo'
import FlowCard from './FlowCard'

const area: DetailArea = {
  id: 1,
  exclusiveArea: 26.4464,
  supplyArea: 33.058,
  supplySource: 'ledger',
  latestPrice: 30000,
  latestDate: '2026-03-05',
  peakPrice: null,
  peakDate: null,
  earlyPeakPrice: null,
  earlyPeakDate: null,
  rent: { jeonsePrice: null, jeonseCount: null, jeonseRatio: null, jeonseGap: null, rentYieldTenths: null, rentCount: null },
}
const t = (date: string, price: number): Trade => ({ date, price, floor: 5, isDirect: false, isCancelled: false, dong: null })
const areas: ComplexArea[] = [
  { id: 1, exclusiveArea: 26.4464, supplyArea: 33.058 },
  { id: 2, exclusiveArea: 52.8928, supplyArea: 66.116 },
]
const complexTrades: ComplexTrade[] = [
  { areaTypeId: 1, date: '2026-03-05', price: 30000 },
  { areaTypeId: 2, date: '2026-03-20', price: 50000 },
  { areaTypeId: 2, date: '2025-07-20', price: 48000 },
]

function render(opts: { view: FlowView; period: Period; trades?: Trade[]; halves?: HalfPoint[]; areas?: ComplexArea[] }) {
  return renderToStaticMarkup(
    <FlowCard
      trades={{ state: 'ready', data: opts.trades ?? [t('2026-03-05', 30000)] }}
      halves={{ state: 'ready', data: opts.halves ?? [] }}
      today="2026-12-04"
      area={area}
      period={opts.period}
      onPeriod={() => {}}
      view={opts.view}
      onView={() => {}}
      complexTrades={{ state: 'ready', data: complexTrades }}
      complexAreas={opts.areas ?? areas}
    />,
  )
}

describe('FlowCard 보기 토글·드문 평형 안내 (BANB-124)', () => {
  it('토글 2칸(이 평형 | 단지 전체), 고른 칸만 aria-pressed=true', () => {
    const html = render({ view: 'area', period: 84 })
    expect(html).toContain('aria-label="보기"')
    expect(html).toMatch(/aria-pressed="true"[^>]*>이 평형</)
    expect(html).toMatch(/aria-pressed="false"[^>]*>단지 전체</)
  })

  it('이 평형 7년 거래 1건 → 차트 위 안내 한 줄 + 단지 전체 보기 버튼', () => {
    const html = render({ view: 'area', period: 84 })
    expect(html).toContain('이 평형은 최근 7년 거래 1건이에요')
    expect(html).toMatch(/<button type="button" class="linkbtn">단지 전체 보기<\/button>/)
    expect(html.indexOf('flow-hint')).toBeLessThan(html.indexOf('class="pchart"'))
  })

  it('3건이면 안내 없음, 0건이면 빈 차트 문구만', () => {
    expect(render({ view: 'area', period: 84, trades: [t('2026-03-05', 1), t('2026-04-05', 1), t('2026-05-05', 1)] })).not.toContain('flow-hint')
    const none = render({ view: 'area', period: 12, trades: [t('2024-03-05', 1)] })
    expect(none).toContain('이 기간에 거래가 없어요.')
    expect(none).not.toContain('flow-hint')
  })

  it('전체 탭: 반기 건수 합 2건이면 `2006년 이후` 안내', () => {
    const halves: HalfPoint[] = [
      { half: 30, inProgress: false, count: 1, maxPrice: 1, maxDate: null, minPrice: 1, medianPrice: 1 },
      { half: 40, inProgress: false, count: 1, maxPrice: 1, maxDate: null, minPrice: 1, medianPrice: 1 },
    ]
    expect(render({ view: 'area', period: 'all', halves })).toContain('이 평형은 2006년 이후 거래 2건이에요')
  })

  it('단지 전체: 평당가 평균 차트(범례 `평균 평당가`), 안내·전고점 없음, 공급 기준이면 알약 없음', () => {
    const html = render({ view: 'complex', period: 84 })
    expect(html).toContain('단지 전체 월별 평당가 7년 차트')
    expect(html).toContain('평균 평당가')
    expect(html).not.toContain('flow-hint')
    expect(html).not.toContain('전고점')
    expect(html).not.toContain('전용면적 기준')
  })

  it('단지 전체 + 공급 미확인 평형 거래 있음 → `전용면적 기준` 알약', () => {
    const html = render({ view: 'complex', period: 36, areas: [areas[0], { ...areas[1], supplyArea: null }] })
    expect(html).toContain('basis-pill')
    expect(html).toContain('전용면적 기준')
  })

  it('단지 전체 + 전체 탭 → 차트 대신 한 줄', () => {
    const html = render({ view: 'complex', period: 'all' })
    expect(html).toContain('단지 전체는 1·3·7년에서 볼 수 있어요.')
    expect(html).not.toContain('class="pchart"')
  })
})
