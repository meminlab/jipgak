/**
 * 실거래가 흐름 카드(BANB-82 4절): 기간 탭 `1년 | 3년 | 7년 | 전체`(기본 7년) + 보기 토글 `이 평형 | 단지 전체`(BANB-124).
 *   1·3·7년 = 월별 차트(월 평균 선, 최근 1개월 점선 + "집계 중", 전고점 고리) — BANB-117 D4
 *   전체 = 장기 흐름(2006~ 반기 중앙값 선, 진행 중, 전고점·전전고점 고리). 7년 지난 원본은 반기 요약만 남아 평균을 못 낸다(D4).
 *   단지 전체 = 그 달 단지 모든 평형 거래의 평당가 평균(1·3·7년만, 고점 고리 없음). 기준이 전용이면 `전용면적 기준` 알약.
 *   이 평형 보기에서 기간 거래가 1~2건이면 차트 위 한 줄 안내 + `단지 전체 보기`(BANB-124).
 *   기간·평형·보기를 바꾸면 차트를 새로 그려 말풍선을 닫는다(D3).
 * 기간·보기는 상위(DetailScreen)가 들고 있어 평형을 바꿔도 유지된다(Q2).
 */
import { useMemo } from 'react'
import { halfTicks, monthTicks, trimLeadingEmpty, type ChartPoint } from '../../lib/detail/chart'
import {
  COMPLEX_LONG_TEXT,
  complexMonthlySeries,
  FLOW_VIEWS,
  rareAreaHint,
  rareHintTarget,
  type ComplexArea,
  type ComplexTrade,
  type FlowView,
} from '../../lib/detail/complexFlow'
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
  view: FlowView
  onView: (v: FlowView) => void
  /** 단지 모든 평형 7년 유효 거래(단지 전체 보기) */
  complexTrades: Load<ComplexTrade[]>
  complexAreas: readonly ComplexArea[]
}) {
  const { trades, halves, today, area, period, onPeriod, view, onView, complexTrades, complexAreas } = props
  const fromYm = period === 'all' ? null : rangeStartYm(today, period)
  const toYm = today.slice(0, 7)
  const complex = useMemo(
    () => (complexTrades.state === 'ready' && fromYm ? complexMonthlySeries(complexTrades.data, complexAreas, fromYm, toYm, today) : null),
    [complexTrades, complexAreas, fromYm, toYm, today],
  )
  // `단지 전체 보기`: 보기를 바꾸고, 전체 탭이면 7년 탭으로
  const jump = () => {
    const t = rareHintTarget(period)
    onView(t.view)
    if (t.period !== period) onPeriod(t.period)
  }

  const body = () => {
    if (view === 'complex') {
      if (period === 'all') return <p className="caption chart-empty">{COMPLEX_LONG_TEXT}</p>
      if (complexTrades.state !== 'ready' || !complex) {
        return <p className="caption chart-empty">{complexTrades.state === 'error' ? '단지 거래를 불러오지 못했어요.' : '불러오는 중이에요…'}</p>
      }
      return <ComplexChart months={complex.months} period={period} />
    }
    if (period === 'all') return <LongChart halves={halves} area={area} onRare={jump} />
    if (trades.state === 'ready') return <MonthlyChart trades={trades.data} today={today} area={area} months={period} onRare={jump} />
    return <p className="caption chart-empty">{trades.state === 'loading' ? '불러오는 중이에요…' : '실거래를 불러오지 못했어요.'}</p>
  }

  return (
    <div className="card">
      <div className="seclabel">
        <h2>실거래가 흐름</h2>
        <TabList base={BASE} label="기간" items={PERIODS} value={period} onChange={onPeriod} className="seg mini period" sharedPanel />
      </div>
      <div className="flow-view">
        <div className="seg mini" role="group" aria-label="보기">
          {FLOW_VIEWS.map((v) => (
            <button key={v.value} type="button" className={view === v.value ? 'on' : undefined} aria-pressed={view === v.value} onClick={() => onView(v.value)}>
              {v.label}
            </button>
          ))}
        </div>
        {view === 'complex' && period !== 'all' && complex?.basis === 'exclusive' && <span className="basis-pill">전용면적 기준</span>}
      </div>
      <div role="tabpanel" id={panelId(BASE, 'chart')} aria-labelledby={tabId(BASE, period)}>
        {body()}
      </div>
    </div>
  )
}

/** 거래 드문 평형 안내 한 줄(1~2건일 때만) */
export function RareHint({ count, period, onJump }: { count: number; period: Period; onJump: () => void }) {
  const text = rareAreaHint(count, period)
  if (!text) return null
  return (
    <p className="caption flow-hint">
      {text} ·{' '}
      <button type="button" className="linkbtn" onClick={onJump}>
        단지 전체 보기
      </button>
    </p>
  )
}

function MonthlyChart(props: { trades: Trade[]; today: string; area: DetailArea; months: 12 | 36 | 84; onRare: () => void }) {
  const { trades, today, area, months, onRare } = props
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
  const ticks = monthTicks(series.map((m) => m.ym), months)
  const total = points.reduce((s, p) => s + p.count, 0)

  return (
    <>
      {total > 0 ? (
        <>
          <RareHint count={total} period={months} onJump={onRare} />
          <PriceChart
            key={`${area.id}-${months}`}
            points={points}
            marks={marks}
            ticks={ticks}
            partialText="집계 중"
            valueKind="mean"
            ariaLabel={`월별 실거래 ${months / 12}년 차트`}
          />
        </>
      ) : (
        <p className="caption chart-empty">이 기간에 거래가 없어요.</p>
      )}
      <p className="caption">월 단위 · 해제 거래 제외 · 최근 1개월은 신고 기한(30일) 때문에 집계 중이에요.</p>
    </>
  )
}

function ComplexChart({ months: series, period }: { months: ReturnType<typeof complexMonthlySeries>['months']; period: 12 | 36 | 84 }) {
  const points: ChartPoint[] = series.map((m) => ({
    label: dot(m.ym),
    count: m.count,
    min: m.min,
    max: m.max,
    value: m.mean,
    partial: m.reporting,
  }))
  const hasAny = points.some((p) => p.value !== null)
  return (
    <>
      {hasAny ? (
        <PriceChart
          key={`complex-${period}`}
          points={points}
          ticks={monthTicks(series.map((m) => m.ym), period)}
          partialText="집계 중"
          valueKind="pyeongMean"
          ariaLabel={`단지 전체 월별 평당가 ${period / 12}년 차트`}
        />
      ) : (
        <p className="caption chart-empty">이 기간에 거래가 없어요.</p>
      )}
      <p className="caption">월 단위 · 단지 모든 평형 평당가 평균 · 해제 거래 제외 · 최근 1개월은 집계 중이에요.</p>
    </>
  )
}

function LongChart({ halves, area, onRare }: { halves: Load<HalfPoint[]>; area: DetailArea; onRare: () => void }) {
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
      <>
        <RareHint count={points.reduce((s, p) => s + p.count, 0)} period="all" onJump={onRare} />
        <PriceChart
          key={area.id}
          points={points}
          marks={marks}
          ticks={halfTicks(data.map((h) => h.half))}
          partialText="진행 중"
          valueKind="median"
          ariaLabel="장기 흐름 반기 차트"
        />
      </>
    )
  }
  return (
    <>
      {body()}
      <p className="caption">{startYear}년~ · 반기 단위 · 해제 거래 제외 · 7년 안의 반기 값은 월별 6개월 값과 같아요.</p>
    </>
  )
}
