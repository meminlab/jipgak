/** 마커를 누르면 나오는 요약 시트(docs/design.md "바텀시트"): 단지·연식·최근가·필요 자금·부족/여유 */
import { ChevronRight, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Disclaimer } from '../../components/ui'
import { displayBalance, displayNeed } from '../../lib/calc/engine'
import { disclaimerText, NOTICE_TEXT } from '../../lib/calc/notices'
import { ageYears, formatTradeDate, pyeongOf, type AreaSummary, type ComplexView } from '../../lib/map/summary'
import { formatManwon } from '../../lib/money'
import ScrapSheet, { StarButton, type ScrapArea } from '../ScrapSheet'
import useScrapState from '../useScrapState'

/**
 * 시트의 평형 표기. 마커("전용 85㎡")와 달리 전용을 소수 둘째 자리까지 보여준다.
 * 같은 단지의 84.79㎡·84.98㎡ 평형이 둘 다 "전용 85㎡"로 보여 구분되지 않던 문제(BANB-68 → BANB-69).
 */
function sheetAreaLabel(a: AreaSummary): string {
  const ex = `전용 ${a.exclusiveArea.toFixed(2)}㎡`
  return a.supplyArea !== null ? `${pyeongOf(a.supplyArea)}평 · ${ex}` : ex
}

interface Props {
  userId: string
  view: ComplexView
  /** 내 조건이 계산에 쓸 만큼 입력됐는지 */
  profileReady: boolean
  seedMoney: number | null
  regulationDate: string | null
  todayYear: number
  onClose: () => void
  onOpenConditions: () => void
  /** 단지 상세 열기(시안: 시트를 누르면 상세) */
  onOpenDetail: () => void
  /** 스크랩이 바뀌면 알린다 */
  onScrapChange: () => void
}

export default function ComplexSheet({
  userId,
  view,
  profileReady,
  seedMoney,
  regulationDate,
  todayYear,
  onClose,
  onOpenConditions,
  onOpenDetail,
  onScrapChange,
}: Props) {
  const { complex, rep, need } = view
  const [scrapOpen, setScrapOpen] = useState(false)
  const scrapAreas = useMemo<ScrapArea[]>(
    () => complex.areas.map((a) => ({ id: a.id, exclusiveArea: a.exclusiveArea, supplyArea: a.supplyArea, latestPrice: a.latestPrice })),
    [complex.areas],
  )
  const areaIds = useMemo(() => (scrapAreas.length > 0 ? scrapAreas.map((a) => a.id) : null), [scrapAreas])
  const [scrapped, setScrapped] = useScrapState(areaIds)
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
          <h2 className="sheet-title">
            <button type="button" className="sheet-title-btn" onClick={onOpenDetail}>
              {complex.name}
            </button>
          </h2>
          <p className="caption">{meta.length > 0 ? meta.join(' · ') : '단지 정보 없음'}</p>
        </div>
        <div className="sheet-acts">
          {scrapAreas.length > 0 && (
            <StarButton scrapped={(scrapped?.length ?? 0) > 0} disabled={scrapped === null} onClick={() => setScrapOpen(true)} />
          )}
          <button type="button" className="iconbtn" onClick={onClose} aria-label="요약 닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {scrapOpen && scrapped && (
        <ScrapSheet
          userId={userId}
          complexId={complex.id}
          complexName={complex.name}
          areas={scrapAreas}
          scrapped={scrapped}
          onClose={() => setScrapOpen(false)}
          onSaved={(ids) => {
            setScrapped(ids)
            setScrapOpen(false)
            onScrapChange()
          }}
        />
      )}

      {rep ? (
        <>
          <div className="sheet-nums">
            <div>
              <p className="caption">
                {sheetAreaLabel(rep)} 최근 거래 · {formatTradeDate(rep.latestDate, todayYear)}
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
      <button type="button" className="btn secondary sheet-detail" onClick={onOpenDetail}>
        단지 상세 보기 <ChevronRight aria-hidden size={18} strokeWidth={1.75} />
      </button>
    </section>
  )
}
