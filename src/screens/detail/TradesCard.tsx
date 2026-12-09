/**
 * 실거래 표(7년, BANB-69 → BANB-82): 최근 5건 + [더보기 (7년 N건)] → 7년 전체.
 * 해제 = 취소선 + "해제" 배지, 직거래·집계 중(최근 30일) 배지. 5건 이하면 더보기 없음(Q3).
 * 평형을 바꾸면 상위가 key 로 새로 그려 5건으로 다시 접힌다(Q2).
 * 평형 그룹에 타입이 2개 이상이면 행마다 작은 글씨로 그 거래의 전용면적(`전용 60.00`)을 붙인다(BANB-143, 타입별 탭·펼치기 없음).
 */
import { useState } from 'react'
import { isReporting, type Trade } from '../../lib/detail/stats'
import { dot, tradeRows } from '../../lib/detail/view'
import { formatManwon } from '../../lib/money'

function dongFloor(t: Trade): string {
  const dong = t.dong?.trim() ? (/\d$/.test(t.dong.trim()) ? `${t.dong.trim()}동` : t.dong.trim()) : null
  const floor = t.floor !== null ? `${t.floor}층` : null
  return [dong, floor].filter(Boolean).join(' ') || '–'
}

export default function TradesCard(props: {
  trades: Trade[]
  today: string
  title: string
  lastCollected: string | null
  /** 타입 id → `전용 60.00`(타입 2개 이상 그룹만). null 이면 표기 없음 */
  typeLabels?: ReadonlyMap<number, string> | null
}) {
  const { trades, today, title, lastCollected, typeLabels } = props
  const [expanded, setExpanded] = useState(false)
  const { rows, more } = tradeRows(trades, expanded)
  const collected = lastCollected ? dot(new Date(Date.parse(lastCollected) + 9 * 3600_000).toISOString().slice(5, 10)) : null

  return (
    <div className="card">
      <div className="seclabel">
        <h2>
          실거래{' '}
          <span className="caption">
            {title} · 7년 {trades.length.toLocaleString('ko-KR')}건
          </span>
        </h2>
        {collected && <span className="caption">마지막 수집 {collected}</span>}
      </div>
      {trades.length === 0 ? (
        <p className="caption chart-empty">7년간 거래가 없어요.</p>
      ) : (
        <>
          <table className="tr num">
            <thead>
              <tr>
                <th scope="col">계약일</th>
                <th scope="col">동·층</th>
                <th scope="col" className="r">
                  가격
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t, i) => (
                <tr key={`${t.date}-${t.price}-${t.floor}-${t.dong}-${i}`} className={t.isCancelled ? 'cancel' : undefined}>
                  <td>
                    {dot(t.date)}
                    {t.isCancelled ? (
                      <span className="badge b-gray">해제</span>
                    ) : isReporting(t.date, today) ? (
                      <span className="badge b-warn">집계 중</span>
                    ) : null}
                    {t.isDirect && !t.isCancelled && <span className="badge b-gray">직거래</span>}
                  </td>
                  <td>
                    {dongFloor(t)}
                    {typeLabels && t.areaTypeId !== undefined && typeLabels.has(t.areaTypeId) && (
                      <span className="tr-type">{typeLabels.get(t.areaTypeId)}</span>
                    )}
                  </td>
                  <td className="r price">
                    {t.isCancelled ? (
                      <>
                        <span className="sr-only">해제된 거래 </span>
                        <s>{formatManwon(t.price)}</s>
                      </>
                    ) : (
                      <b>{formatManwon(t.price)}</b>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {more && (
            <button type="button" className="btn secondary more" onClick={() => setExpanded(true)}>
              {more}
            </button>
          )}
        </>
      )}
    </div>
  )
}
