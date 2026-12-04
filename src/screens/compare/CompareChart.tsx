/**
 * 비교 화면 겹친 가격 차트(BANB-112, 시안 BANB-110 5·8번).
 *   열마다 선 2px(열 색) + 거래 점 + 선 끝 번호 점. 범위 띠·거래 건수 막대 없음.
 *   선은 상세 차트와 같은 규칙(linePlan): 거래 없는 달·반기를 건너 잇고, 집계·진행 중으로 가는 마지막 마디만 점선(값 계산은 lib/compare/chart).
 *   누르거나 ←/→ 로 구간을 고르면 아래 읽기 박스에 열별 값(거래 없는 열은 `거래 없음`).
 *   높이 모바일 168 / PC 220. 폭은 카드에 맞춰 재고 viewBox 를 그 폭으로 둔다(글자가 늘어나지 않게).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { compareDomain, defaultSelected, valueLine, type CompareSeries, type PriceMode } from '../../lib/compare/chart'
import { VALUE_WORD, type ValueKind } from '../../lib/detail/chart'
import { formatManwon, formatMarkerPrice } from '../../lib/money'
import { cmpColor } from '../../lib/compare/store'
import { CmpNo } from './CompareParts'

const AXIS_W = 40
const TOP = 10
const BOTTOM_PAD = 22

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(340)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(Math.round(el.clientWidth), 200)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export default function CompareChart({
  series,
  names,
  mode,
  kind,
  partialText,
  wide,
}: {
  series: CompareSeries
  /** 열마다 범례 이름(`한빛 2단지 34평`) */
  names: string[]
  mode: PriceMode
  /** 1·3·7년 = 평균, 전체 = 중앙값(상세 차트와 같음) */
  kind: ValueKind
  partialText: string
  wide: boolean
}) {
  const [boxRef, W] = useWidth<HTMLDivElement>()
  const H = wide ? 220 : 168
  const [sel, setSel] = useState<number | null>(null)
  const n = series.labels.length
  const selected = sel !== null && sel < n ? sel : defaultSelected(series)
  const descId = useId()
  const dom = compareDomain(series.values)
  const plotW = W - AXIS_W
  const plotBottom = H - BOTTOM_PAD
  const step = plotW / Math.max(n, 1)
  const x = (i: number) => step * i + step / 2
  const y = (v: number) => (dom ? TOP + ((dom.domain[1] - v) / (dom.domain[1] - dom.domain[0])) * (plotBottom - TOP) : plotBottom)
  const fmt = (v: number) => (mode === 'price' ? formatManwon(v) : `${formatManwon(v)}`)

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const vx = ((e.clientX - r.left) / r.width) * W
    setSel(Math.min(Math.max(Math.floor(vx / step), 0), n - 1))
  }
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowLeft') setSel(Math.max(selected - 1, 0))
    else if (e.key === 'ArrowRight') setSel(Math.min(selected + 1, n - 1))
    else return
    e.preventDefault()
  }

  if (n === 0 || !dom) {
    return (
      <div ref={boxRef}>
        <p className="caption chart-empty">이 기간에 거래가 없어요.</p>
      </div>
    )
  }

  return (
    <div className="cchart" ref={boxRef}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`비교 ${mode === 'price' ? '가격' : '평당가'} 흐름 차트`}
        aria-describedby={descId}
        tabIndex={0}
        onPointerDown={pick}
        onPointerMove={(e) => e.buttons === 1 && pick(e)}
        onKeyDown={onKey}
      >
        {dom.ticks.map((v) => (
          <g key={v}>
            <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} className="pc-grid" />
            <text x={plotW + 4} y={y(v) + 3} className="pc-axis">
              {formatMarkerPrice(v)}
            </text>
          </g>
        ))}
        <rect x={x(selected) - step / 2} y={TOP - 6} width={step} height={plotBottom - TOP + 10} className="pc-sel" />
        {series.values.map((vals, ci) => {
          const color = cmpColor(ci + 1)
          const plan = valueLine(vals, series.partial)
          const pts = (ids: number[]) => ids.map((i) => `${x(i)},${y(vals[i]!)}`).join(' ')
          return (
            <g key={ci} style={{ stroke: color, fill: color }}>
              {plan.solid.length > 1 && <polyline className="cc-line" points={pts(plan.solid)} />}
              {plan.dashed.length > 1 && <polyline className="cc-line partial" points={pts(plan.dashed)} />}
              {plan.dots.map((i) => (
                <circle
                  key={i}
                  cx={x(i)}
                  cy={y(vals[i]!)}
                  r={i === plan.single ? 3.5 : 2}
                  className={series.partial[i] ? 'cc-dot partial' : 'cc-dot'}
                />
              ))}
            </g>
          )
        })}
        {/* 선 끝 번호 점(색만으로 구분하지 않게) */}
        {series.values.map((vals, ci) => {
          let last = -1
          for (let i = vals.length - 1; i >= 0; i--) if (vals[i] !== null) { last = i; break }
          if (last < 0) return null
          return (
            <g key={`end${ci}`}>
              <circle cx={x(last)} cy={y(vals[last]!)} r={8} fill={cmpColor(ci + 1)} stroke="#fff" strokeWidth={1.5} />
              <text x={x(last)} y={y(vals[last]!) + 3.5} className="cc-no" textAnchor="middle">
                {ci + 1}
              </text>
            </g>
          )
        })}
        {series.ticks.map((t) => {
          const tx = x(t.index)
          const anchor = tx < 14 ? 'start' : tx > plotW - 14 ? 'end' : 'middle'
          return (
            <text key={t.index} x={anchor === 'start' ? Math.max(tx - 4, 0) : tx} y={H - 6} className="pc-axis" textAnchor={anchor}>
              {t.text}
            </text>
          )
        })}
        {series.partial.some(Boolean) && (
          <text x={plotW} y={plotBottom + 10} className="pc-partial" textAnchor="end">
            {partialText}
          </text>
        )}
      </svg>
      <div className="cc-legend">
        {names.map((nm, ci) => (
          <span key={ci}>
            <i style={{ background: cmpColor(ci + 1) }} />
            {nm}
          </span>
        ))}
      </div>
      <div id={descId} className="cc-read" aria-live="polite">
        <p className="rh">
          {series.labels[selected]} {mode === 'price' ? VALUE_WORD[kind] : `평당가(${VALUE_WORD[kind]} 기준)`}
          {series.partial[selected] && <span className="badge b-warn">{partialText}</span>}
        </p>
        <div className="rg">
          {series.values.map((vals, ci) => (
            <span key={ci}>
              <CmpNo n={ci + 1} />
              {vals[selected] === null ? <em>거래 없음</em> : <b className="num">{fmt(vals[selected]!)}</b>}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
