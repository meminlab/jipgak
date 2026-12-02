/**
 * 월별 차트·장기 흐름 차트 공통 SVG(BANB-69). 중앙값 선 + 최저~최고 띠 + 거래 건수 막대 + 고점 점.
 * 누르거나(포인터) 좌우 화살표 키로 구간을 고르면 아래에 그 구간 값(건수·최저~최고·중앙값)을 보여준다.
 */
import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { priceDomain, priceTicks, runs, type ChartPoint } from '../../lib/detail/chart'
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
  ariaLabel: string
}

const W = 340
const H = 176
const PLOT_TOP = 14
const PLOT_BOTTOM = 118 // 가격 영역 아래
const BAR_TOP = 126
const BAR_BOTTOM = 152
const AXIS_W = 40 // 오른쪽 가격 라벨 폭

export default function PriceChart({ points, marks = [], ticks, partialText, ariaLabel }: Props) {
  const lastWithData = [...points].reverse().findIndex((p) => p.median !== null)
  const defaultSel = lastWithData < 0 ? points.length - 1 : points.length - 1 - lastWithData
  const [sel, setSel] = useState<number | null>(null)
  const selected = sel ?? defaultSel
  const descId = useId()

  const domain = priceDomain(points, marks.map((m) => m.price))
  const n = points.length
  const plotW = W - AXIS_W
  const step = plotW / Math.max(n, 1)
  const x = (i: number) => step * i + step / 2
  const y = (v: number) =>
    domain ? PLOT_TOP + ((domain[1] - v) / (domain[1] - domain[0])) * (PLOT_BOTTOM - PLOT_TOP) : PLOT_BOTTOM
  const maxCount = Math.max(1, ...points.map((p) => p.count))
  const barW = Math.max(Math.min(step * 0.6, 14), 1.5)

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

  const segs = runs(points)
  const p = points[selected]

  return (
    <div className="pchart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={ariaLabel}
        aria-describedby={descId}
        tabIndex={0}
        onPointerDown={pick}
        onPointerMove={(e) => e.buttons === 1 && pick(e)}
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
        {/* 선택 구간 */}
        {n > 0 && <rect x={x(selected) - step / 2} y={PLOT_TOP - 8} width={step} height={BAR_BOTTOM - PLOT_TOP + 8} className="pc-sel" />}
        {/* 최저~최고 띠 */}
        {segs.map((run) =>
          run.length === 1 ? (
            <line
              key={`b${run[0]}`}
              x1={x(run[0])}
              x2={x(run[0])}
              y1={y(points[run[0]].max!)}
              y2={y(points[run[0]].min!)}
              className="pc-band-line"
              strokeWidth={Math.max(barW, 3)}
            />
          ) : (
            <polygon
              key={`b${run[0]}`}
              className="pc-band"
              points={[
                ...run.map((i) => `${x(i)},${y(points[i].max!)}`),
                ...[...run].reverse().map((i) => `${x(i)},${y(points[i].min!)}`),
              ].join(' ')}
            />
          ),
        )}
        {/* 고점 점 — 중앙값 선·점보다 먼저 그린다. 거래 1건뿐인 구간은 그 거래가 곧 고점이라 같은 자리에 겹치는데,
            고점 점을 위에 그리면 거래 점이 가려져 "전고점만 보이는" 차트가 됐다(BANB-78). 지금은 빨간 고리 안에 거래 점이 보인다. */}
        {marks.map((m) => (
          <g key={m.label} className={`pc-mark ${m.tone}`}>
            <circle cx={x(m.index)} cy={y(m.price)} r={4} />
          </g>
        ))}
        {/* 중앙값 선(완성 구간 실선, 집계·진행 중 구간으로 이어지는 마지막 마디는 점선) */}
        {segs.map((run) => {
          const done = run.filter((i) => !points[i].partial)
          const tail = run.filter((i) => points[i].partial)
          const head = done.length > 0 ? done[done.length - 1] : null
          return (
            <g key={`l${run[0]}`}>
              {done.length > 1 && (
                <polyline className="pc-line" points={done.map((i) => `${x(i)},${y(points[i].median!)}`).join(' ')} />
              )}
              {tail.length > 0 && (
                <polyline
                  className="pc-line partial"
                  points={(head !== null ? [head, ...tail] : tail).map((i) => `${x(i)},${y(points[i].median!)}`).join(' ')}
                />
              )}
              {run.length === 1 && <circle cx={x(run[0])} cy={y(points[run[0]].median!)} r={2.5} className="pc-dot" />}
            </g>
          )
        })}
        {/* 거래 건수 막대 */}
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
              className={pt.partial ? 'pc-bar partial' : 'pc-bar'}
            />
          )
        })}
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
      <div className="pc-legend">
        <span>
          <i className="lg-line" />
          중앙값
        </span>
        <span>
          <i className="lg-band" />
          최저~최고
        </span>
        <span>
          <i className="lg-bar" />
          거래 건수
        </span>
        {marks.map((m) => (
          <span key={m.label}>
            <i className={`lg-dot ${m.tone}`} />
            {m.label}
          </span>
        ))}
      </div>
      <p id={descId} className="pc-readout" aria-live="polite">
        {p ? (
          <>
            <b>{p.label}</b>
            {p.partial && <span className="badge b-warn">{partialText}</span>}
            {p.median === null ? (
              <span> 거래 없음</span>
            ) : (
              <span className="num">
                {' '}
                {p.count}건 · 중앙 {formatManwon(p.median)} · {formatManwon(p.min!)} ~ {formatManwon(p.max!)}
              </span>
            )}
          </>
        ) : (
          '표시할 구간이 없어요'
        )}
      </p>
    </div>
  )
}
