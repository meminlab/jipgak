/** 마커를 누르면 나오는 요약 시트(docs/design.md "바텀시트"): 단지·연식·최근가·필요 자금·부족/여유 */
import { X } from 'lucide-react'
import { Disclaimer } from '../../components/ui'
import { displayBalance, displayNeed } from '../../lib/calc/engine'
import { disclaimerText, NOTICE_TEXT } from '../../lib/calc/notices'
import { ageYears, formatTradeDate, markerAreaLabel, type ComplexView } from '../../lib/map/summary'
import { formatManwon } from '../../lib/money'

interface Props {
  view: ComplexView
  /** 내 조건이 계산에 쓸 만큼 입력됐는지 */
  profileReady: boolean
  seedMoney: number | null
  regulationDate: string | null
  todayYear: number
  onClose: () => void
  onOpenConditions: () => void
}

export default function ComplexSheet({
  view,
  profileReady,
  seedMoney,
  regulationDate,
  todayYear,
  onClose,
  onOpenConditions,
}: Props) {
  const { complex, rep, need } = view
  const age = ageYears(complex.approvedOn, complex.buildYear, todayYear)
  const meta = [
    age !== null ? `${age}년차` : null,
    complex.households !== null ? `${complex.households.toLocaleString('ko-KR')}세대` : null,
    complex.hallwayType,
  ].filter(Boolean)
  const balance = need?.balanceWon != null ? displayBalance(need.balanceWon) : null

  return (
    <section className="sheet" aria-label={`${complex.name} 요약`}>
      <div className="grab" aria-hidden />
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">{complex.name}</h2>
          <p className="caption">{meta.length > 0 ? meta.join(' · ') : '단지 정보 없음'}</p>
        </div>
        <button type="button" className="iconbtn" onClick={onClose} aria-label="요약 닫기">
          <X aria-hidden size={20} strokeWidth={1.75} />
        </button>
      </div>

      {rep ? (
        <>
          <div className="sheet-nums">
            <div>
              <p className="caption">
                {markerAreaLabel(rep)} 최근 거래 · {formatTradeDate(rep.latestDate, todayYear)}
              </p>
              <p className="money-m">{formatManwon(rep.latestPrice)}</p>
            </div>
            <div className="right">
              <p className="caption">필요 자금</p>
              {need ? (
                <p className="money-m">{formatManwon(displayNeed(need.needWon))}</p>
              ) : (
                <button type="button" className="linkbtn" onClick={onOpenConditions}>
                  내 조건 입력 ›
                </button>
              )}
            </div>
          </div>
          {need && balance && seedMoney !== null && (
            <span className={`badge ${balance.kind === 'short' ? 'b-short' : 'b-brand'}`}>
              종잣돈 {formatManwon(seedMoney)} · {balance.kind === 'short' ? '부족' : '여유'}{' '}
              {formatManwon(balance.manwon)}
            </span>
          )}
          {need?.notices.includes('multiHouseBanned') && (
            <p className="sheet-warn">{NOTICE_TEXT.multiHouseBanned}</p>
          )}
          {!profileReady && (
            <p className="caption sheet-hint">종잣돈을 넣으면 이 단지를 살 수 있는지 바로 계산해요.</p>
          )}
          {need && <Disclaimer>{disclaimerText(regulationDate)}</Disclaimer>}
        </>
      ) : (
        <p className="caption sheet-hint">7년간 거래가 없어 필요 자금을 계산하지 않아요.</p>
      )}
    </section>
  )
}
