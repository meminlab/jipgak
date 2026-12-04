/**
 * 실거래가 흐름 카드(BANB-82 4절): 기간 탭 `1년 | 3년 | 7년 | 전체`(기본 7년).
 *   1·3·7년 = 월별 차트(월 평균 선, 최근 1개월 점선 + "집계 중", 전고점 고리) — BANB-117 D4
 *   전체 = 장기 흐름(2006~ 반기 중앙값 선, 진행 중, 전고점·전전고점 고리). 7년 지난 원본은 반기 요약만 남아 평균을 못 낸다(D4).
 *   기간·평형을 바꾸면 차트를 key 로 새로 그려 말풍선을 닫는다(D3).
 * 기간은 상위(DetailScreen)가 들고 있어 평형을 바꿔도 유지된다(Q2).
 */
import { useMemo } from 'react'
import { halfTicks, trimLeadingEmpty, type ChartPoint } from '../../lib/detail/chart'
import { halfLabel, halfOf, monthlySeries, rangeStartYm, type Trade } from '../../lib/detail/stats'
import { dot, PERIODS, type Period } from '../../lib/detail/view'
import type { DetailArea, HalfPoint } from '../../lib/repo'
import PriceChart, { type ChartMark } from './PriceChart'
import TabList from './Tabs'
import { panelId, tabId } from './tabIds'

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }

const BASE = 'flow'

export default function FlowCard(props: {
  trades: Load<Trade[]>
  halves: Load<HalfPoint[]>
  today: string
  area: DetailArea
  period: Period
  onPeriod: (p: Period) => void
}) {
  const { trades, halves, today, area, period, onPeriod } = props
  return (
    <div className="card">
      <div className="seclabel">
        <h2>실거래가 흐름</h2>
        <TabList base={BASE} label="기간" items={PERIODS} value={period} onChange={onPeriod} className="seg mini period" sharedPanel />
      </div>
      <div role="tabpanel" id={panelId(BASE, 'chart')} aria-labelledby={tabId(BASE, period)}>
        {period === 'all' ? (
          <LongChart halves={halves} area={area} />
        ) : trades.state === 'ready' ? (
          <MonthlyChart trades={trades.data} today={today} area={area} months={period} />
        ) : (
          <p className="caption chart-empty">{trades.state === 'loading' ? '불러오는 중이에요…' : '실거래를 불러오지 못했어요.'}</p>
        )}
      </div>
    </div>
  )
}

function MonthlyChart({ trades, today, area, months }: { trades: Trade[]; today: string; area: DetailArea; months: 12 | 36 | 84 }) {
  const fromYm = rangeStartYm(today, months)
  const toYm = today.slice(0, 7)
  const series = useMemo(() => monthlySeries(trades, fromYm, toYm, today), [trades, fromYm, toYm, today])
  const points: ChartPoint[] = series.map((m) => ({
    label: dot(m.ym),
    count: m.stats?.count ?? 0,
    min: m.stats?.min ?? null,
    max: m.stats?.max ?? null,
    value: m.stats?.mean ?? null,
    partial: m.reporting,
  }))
  const marks: ChartMark[] = []
  if (area.peakPrice !== null && area.peakDate !== null && area.peakDate.slice(0, 7) >= fromYm) {
    const idx = series.findIndex((m) => m.ym === area.peakDate!.slice(0, 7))
    if (idx >= 0) marks.push({ index: idx, price: area.peakPrice, label: '전고점', tone: 'up' })
  }
  const yearTick = months <= 12 ? 3 : months <= 36 ? 12 : 24
  const ticks = series
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => {
      const mo = Number(m.ym.slice(5))
      return months <= 12 ? (mo - 1) % yearTick === 0 : mo === 1 && Number(m.ym.slice(0, 4)) % (yearTick / 12) === 0
    })
    .map(({ m, i }) => ({ index: i, text: months <= 12 ? `${Number(m.ym.slice(5))}월` : `${m.ym.slice(2, 4)}년` }))
  const hasAny = points.some((p) => p.value !== null)

  return (
    <>
      {hasAny ? (
        <PriceChart
          key={`${area.id}-${months}`}
          points={points}
          marks={marks}
          ticks={ticks}
          partialText="집계 중"
          valueKind="mean"
          ariaLabel={`월별 실거래 ${months / 12}년 차트`} />
      ) : (
        <p className="caption chart-empty">이 기간에 거래가 없어요.</p>
      )}
      <p className="caption">월 단위 · 해제 거래 제외 · 최근 1개월은 신고 기한(30일) 때문에 집계 중이에요.</p>
    </>
  )
}

function LongChart({ halves, area }: { halves: Load<HalfPoint[]>; area: DetailArea }) {
  // 앞쪽 빈 반기는 빼고 첫 거래 반기부터 그린다(디자인 리뷰). 중간 빈 반기는 선이 건너간다(BANB-117 D1).
  const data = halves.state === 'ready' ? trimLeadingEmpty(halves.data) : []
  const startYear = data.length > 0 ? 2006 + (data[0].half >> 1) : 2006
  const body = () => {
    if (halves.state === 'loading') return <p className="caption chart-empty">불러오는 중이에요…</p>
    if (halves.state === 'error') return <p className="caption chart-empty">장기 흐름을 불러오지 못했어요.</p>
    if (data.length === 0) return <p className="caption chart-empty">아직 장기 요약이 없어요.</p>
    const points: ChartPoint[] = data.map((h) => ({
      label: halfLabel(h.half),
      count: h.count,
      min: h.minPrice,
      max: h.maxPrice,
      value: h.medianPrice,
      partial: h.inProgress,
    }))
    const at = (iso: string | null) => (iso ? data.findIndex((h) => h.half === halfOf(iso.slice(0, 7))) : -1)
    const marks: ChartMark[] = []
    const pi = at(area.peakDate)
    if (area.peakPrice !== null && pi >= 0) marks.push({ index: pi, price: area.peakPrice, label: '전고점', tone: 'up' })
    const ei = at(area.earlyPeakDate)
    if (area.earlyPeakPrice !== null && ei >= 0) marks.push({ index: ei, price: area.earlyPeakPrice, label: '전전고점', tone: 'ink' })
    return (
      <PriceChart
        key={area.id}
        points={points}
        marks={marks}
        ticks={halfTicks(data.map((h) => h.half))}
        partialText="진행 중"
        valueKind="median"
        ariaLabel="장기 흐름 반기 차트"
      />
    )
  }
  return (
    <>
      {body()}
      <p className="caption">{startYear}년~ · 반기 단위 · 해제 거래 제외 · 7년 안의 반기 값은 월별 6개월 값과 같아요.</p>
    </>
  )
}
