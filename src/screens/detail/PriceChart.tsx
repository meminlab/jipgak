/**
 * 월별 차트·장기 흐름 차트 공통 SVG(BANB-69 → BANB-117 명세 v1, 시안 BANB-118 `docs/design.md` "가격 그래프").
 *   값 선(월별 평균 / 장기 중앙값, 빈 구간도 실선으로 건넘) + 거래 점 + 거래량 막대 + 고점 고리.
 *   누르거나(탭·가로 끌기) ←/→/Home/End 로 구간을 고르면 위쪽 고정 영역에 말풍선, 세로 가이드선, 점·막대 강조.
 *   손을 떼도 유지하고, 차트 바깥을 누르거나 기간·평형을 바꾸면(상위가 key 로 새로 그림) 닫는다(D3).
 *   닿는 순간에는 띄우지 않는다: 손을 뗐을 때(탭) 또는 가로로 8px 넘게 끌었을 때만(D6 Q2).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  bubblePlace,
  bubbleSpeech,
  bubbleText,
  dragAxis,
  keyMove,
  linePlan,
  priceDomain,
  priceTicks,
  VALUE_WORD,
  type ChartPoint,
  type ValueKind,
} from '../../lib/detail/chart'
import { formatManwon, formatMarkerPrice } from '../../lib/money'

export interface ChartMark {
  index: number
  price: number
  label: string
  tone: 'up' | 'ink'
}

interface Props {
  points: ChartPoint[]
  marks?: ChartMark[]
  /** 가로축 라벨을 붙일 점 index → 글자 */
  ticks: { index: number; text: string }[]
  partialText: string // "집계 중" / "진행 중"
  /** 선 값 종류: 월별 = 평균, 장기 = 중앙값(D4). 말풍선·범례 문구에 쓴다 */
  valueKind: ValueKind
  ariaLabel: string
}

// 좌표(viewBox 340×172). 디자인의 340×212 에서 위쪽 말풍선 영역 40 은 SVG 밖 HTML 영역(.pc-tipzone)으로 뺐다
// — 말풍선 글자를 화면 크기와 관계없이 12/11px 로 두고, 가이드선이 SVG 맨 위(y=0)에서 말풍선 꼬리와 이어지게.
const W = 340
const H = 172
const PLOT_TOP = 10
const PLOT_BOTTOM = 110 // 가격 영역 아래
const BAR_TOP = 118
const BAR_BOTTOM = 144
const AXIS_W = 40 // 오른쪽 가격 라벨 폭

export default function PriceChart({ points, marks = [], ticks, partialText, valueKind, ariaLabel }: Props) {
  const [sel, setSel] = useState<number | null>(null)
  const liveId = useId()
  const plotRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const tailRef = useRef<HTMLElement>(null)
  const drag = useRef<{ id: number; x0: number; y0: number; axis: 'x' | 'y' | null } | null>(null)
  const [, setResize] = useState(0)

  const domain = priceDomain(points, marks.map((m) => m.price))
  const n = points.length
  const plotW = W - AXIS_W
  const step = plotW / Math.max(n, 1)
  const x = (i: number) => step * i + step / 2
  const y = (v: number) =>
    domain ? PLOT_TOP + ((domain[1] - v) / (domain[1] - domain[0])) * (PLOT_BOTTOM - PLOT_TOP) : PLOT_BOTTOM
  const maxCount = Math.max(1, ...points.map((p) => p.count))
  const barW = Math.max(Math.min(step * 0.6, 14), 1.5)
  const plan = linePlan(points)
  const selected = sel !== null && sel < n ? sel : null
  const bubble = selected !== null ? bubbleText(points[selected], valueKind, partialText) : null

  // 말풍선 가로 위치: 가이드선 가운데, 양 끝에서는 차트 폭 안에 붙이고 꼬리만 가이드선을 따라간다(R2-2).
  useLayoutEffect(() => {
    const plot = plotRef.current
    const tip = tipRef.current
    if (!plot || !tip || selected === null) return
    const width = plot.clientWidth
    const { left, tail } = bubblePlace((x(selected) / W) * width, tip.offsetWidth, width)
    tip.style.left = `${left}px`
    if (tailRef.current) tailRef.current.style.left = `${tail}px`
  })
  useEffect(() => {
    const onResize = () => setResize((v) => v + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  // 차트 바깥을 누르면 닫는다. pointerdown 이 아니라 click 으로 본다 — 바깥에서 시작한 페이지 스크롤로는 닫히지 않게(P-07).
  useEffect(() => {
    if (selected === null) return
    const onClick = (e: MouseEvent) => {
      if (plotRef.current && e.target instanceof Node && !plotRef.current.contains(e.target)) setSel(null)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [selected])

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0 || n === 0) return
    const vx = ((e.clientX - r.left) / r.width) * W
    setSel(Math.min(Math.max(Math.floor(vx / step), 0), n - 1))
  }
  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, axis: null }
  }
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (d.axis === null) {
      d.axis = dragAxis(e.clientX - d.x0, e.clientY - d.y0)
      // 가로로 정해지면 차트가 손가락을 따라간다(차트 밖으로 나가도). 세로면 스크롤에 맡기고 선택을 바꾸지 않는다.
      if (d.axis === 'x') e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    if (d.axis === 'x') pick(e)
  }
  const onUp = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current
    drag.current = null
    if (d && d.id === e.pointerId && d.axis === null) pick(e) // 탭
  }
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const next = keyMove(e.key, selected, points)
    if (next === undefined) return
    e.preventDefault()
    setSel(next)
  }

  const poly = (idx: number[]) => idx.map((i) => `${x(i)},${y(points[i].value!)}`).join(' ')
  const single = plan.single

  return (
    <div className="pchart">
      <div className="pc-plot" ref={plotRef}>
        <div className="pc-tipzone" aria-hidden="true">
          {bubble ? (
            <div ref={tipRef} className={bubble.range ? 'pc-tip two' : 'pc-tip'}>
              <span className="pc-tip-main">
                {bubble.main}
                {bubble.partial && <span className="pc-tip-partial"> · {bubble.partial}</span>}
              </span>
              {bubble.range && <span className="pc-tip-range">{bubble.range}</span>}
              <i ref={tailRef} className="pc-tip-tail" />
            </div>
          ) : (
            <span className="pc-hint">그래프를 누르면 값이 보여요</span>
          )}
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={ariaLabel}
          aria-describedby={liveId}
          tabIndex={0}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={onKey}
        >
          {/* 가격 눈금 */}
          {domain &&
            priceTicks(domain[0], domain[1]).map((v) => (
              <g key={v}>
                <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} className="pc-grid" />
                <text x={plotW + 4} y={y(v) + 3} className="pc-axis">
                  {formatMarkerPrice(v)}
                </text>
              </g>
            ))}
          {/* 선택 구간 가이드선(말풍선 꼬리에서 막대 아래까지) */}
          {selected !== null && <line x1={x(selected)} x2={x(selected)} y1={0} y2={BAR_BOTTOM} className="pc-guide" />}
          {/* 고점 고리 — 선·점보다 먼저 그린다. 거래 1건뿐인 구간은 그 거래가 곧 고점이라 같은 자리에 겹치는데,
              고리 안에 거래 점이 보이게 한다(BANB-78, 시안 BANB-118). */}
          {marks.map((m) => (
            <g key={m.label} className={`pc-mark ${m.tone}`}>
              <circle cx={x(m.index)} cy={y(m.price)} r={5} />
            </g>
          ))}
          {/* 값 선: 완성 구간 실선(빈 구간 건넘), 집계·진행 중으로 가는 마지막 마디만 점선 */}
          {plan.solid.length > 1 && <polyline className="pc-line" points={poly(plan.solid)} />}
          {plan.dashed.length > 1 && <polyline className="pc-line partial" points={poly(plan.dashed)} />}
          {plan.dots.map((i) => (
            <circle
              key={`d${i}`}
              cx={x(i)}
              cy={y(points[i].value!)}
              r={i === single ? 3.5 : 2}
              className={points[i].partial ? 'pc-dot partial' : 'pc-dot'}
            />
          ))}
          {/* 거래 달이 1개뿐: 값 라벨을 늘 보인다(R1-3). 점이 가운데보다 오른쪽이면 왼쪽에 끝 정렬 */}
          {single !== null && (
            <text
              x={x(single) > plotW / 2 ? x(single) - 8 : x(single) + 8}
              y={y(points[single].value!) + 4}
              textAnchor={x(single) > plotW / 2 ? 'end' : 'start'}
              className="pc-value"
            >
              {formatManwon(points[single].value!)}
            </text>
          )}
          {/* 거래량 막대 */}
          {points.map((pt, i) => {
            if (pt.count <= 0) return null
            // 집계·진행 중 막대는 연한 경고색 채움 + 실선 테두리, 최소 4px(건수가 적어도 깨져 보이지 않게)
            const h = (pt.count / maxCount) * (BAR_BOTTOM - BAR_TOP)
            const bh = pt.partial ? Math.max(h, 4) : h
            const bw = pt.partial ? Math.max(barW, 4) : barW
            return (
              <rect
                key={`c${i}`}
                x={x(i) - bw / 2}
                width={bw}
                y={BAR_BOTTOM - bh}
                height={bh}
                className={`pc-bar${pt.partial ? ' partial' : ''}${i === selected ? ' sel' : ''}`}
              />
            )
          })}
          {/* 선택 점 강조 */}
          {selected !== null && points[selected].value !== null && (
            <circle cx={x(selected)} cy={y(points[selected].value!)} r={4.5} className="pc-dot-sel" />
          )}
          {/* 가로축 */}
          {ticks.map((t) => {
            // 양 끝 라벨이 잘리지 않게 끝에서는 정렬을 바꾼다
            const tx = x(t.index)
            const anchor = tx < 14 ? 'start' : tx > plotW - 14 ? 'end' : 'middle'
            return (
              <text key={t.index} x={anchor === 'start' ? Math.max(tx - 4, 0) : tx} y={H - 6} className="pc-axis" textAnchor={anchor}>
                {t.text}
              </text>
            )
          })}
          {points.some((pt) => pt.partial) && (
            <text x={plotW} y={BAR_TOP - 2} className="pc-partial" textAnchor="end">
              {partialText}
            </text>
          )}
        </svg>
      </div>
      <div className="pc-legend">
        <span>
          <i className="lg-line" />
          {VALUE_WORD[valueKind]}
        </span>
        <span>
          <i className="lg-bar" />
          거래량
        </span>
        {marks.map((m) => (
          <span key={m.label}>
            <i className={`lg-ring ${m.tone}`} />
            {m.label}
          </span>
        ))}
      </div>
      <p id={liveId} className="sr-only" aria-live="polite">
        {bubble ? bubbleSpeech(bubble) : ''}
      </p>
    </div>
  )
}
