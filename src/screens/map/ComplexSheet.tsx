/** 마커를 누르면 나오는 요약 시트(docs/design.md "바텀시트"): 단지·연식·최근가·필요 자금·부족/여유 */
import { ChevronRight, X } from 'lucide-react'
import { useMemo, useState, type Ref } from 'react'
import { Disclaimer } from '../../components/ui'
import { displayBalance, displayNeed } from '../../lib/calc/engine'
import { disclaimerText, NOTICE_TEXT } from '../../lib/calc/notices'
import type { AreaUnit } from '../../lib/areaUnit'
import { allTypeIds } from '../../lib/areaGroup'
import { sheetAreaLabel } from '../../lib/detail/area'
import { parkingPerHouseholdLabel } from '../../lib/map/filter'
import { ageYears, formatTradeDate, type ComplexView } from '../../lib/map/summary'
import { formatManwon } from '../../lib/money'
import type { Regulation } from '../../lib/regulation'
import { CompareToggle } from '../compare/CompareParts'
import RegulationSheet, { RegulationBadges } from '../RegulationSheet'
import ScrapSheet, { StarButton, type ScrapArea } from '../ScrapSheet'
import useScrapState from '../useScrapState'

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
  /** 바뀌면 스크랩 상태(☆)를 다시 읽는다(BANB-76) */
  scrapReloadKey: number
  unit: AreaUnit
  /** 규제 판정 데이터(설정값을 못 읽었으면 null → 배지 없음) */
  regulation: Regulation | null
  /** 오늘(KST, YYYY-MM-DD) — 토허 판정 기준 */
  today: string
  /** 안내 시트 "이 단지 · 서울 마포구" */
  place: string | null
  /** 시트 높이를 재서 현재 위치 버튼을 시트 위로 올린다(BANB-105) */
  sheetRef?: Ref<HTMLElement>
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
  scrapReloadKey,
  unit,
  regulation,
  today,
  place,
  sheetRef,
}: Props) {
  const { complex, rep, need } = view
  const [scrapOpen, setScrapOpen] = useState(false)
  const [regOpen, setRegOpen] = useState(false)
  const scrapAreas = useMemo<ScrapArea[]>(
    () =>
      complex.areas.map((a) => ({
        id: a.id,
        typeIds: a.typeIds ?? [a.id],
        exclusiveArea: a.exclusiveArea,
        exclusiveMax: a.exclusiveMax,
        supplyArea: a.supplyArea,
        latestPrice: a.latestPrice,
      })),
    [complex.areas],
  )
  // 스크랩 상태는 그룹 구성 타입 전부로 읽는다(대표가 아닌 타입으로 저장된 스크랩도 ☆, BANB-143)
  const areaIds = useMemo(() => (scrapAreas.length > 0 ? allTypeIds(scrapAreas) : null), [scrapAreas])
  const [scrapped, setScrapped] = useScrapState(areaIds, scrapReloadKey)
  const age = ageYears(complex.approvedOn, complex.buildYear, todayYear)
  const parking = parkingPerHouseholdLabel(complex.parkingSpaces, complex.households)
  const meta = [
    age !== null ? `${age}년차` : null,
    complex.households !== null ? `${complex.households.toLocaleString('ko-KR')}세대` : null,
    complex.hallwayType,
    // 세대당 주차(BANB-84 S1): 주차 필터 판정을 확인할 수 있게 소수 둘째 자리로
    parking !== null ? `주차 ${parking}` : null,
  ].filter(Boolean)
  const balance = need?.balanceWon != null ? displayBalance(need.balanceWon) : null

  return (
    <section className="sheet" aria-label={`${complex.name} 요약`} ref={sheetRef}>
      <div className="grab" aria-hidden />
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">
            <button type="button" className="sheet-title-btn" onClick={onOpenDetail}>
              {complex.name}
            </button>
          </h2>
          <p className="caption">{meta.length > 0 ? meta.join(' · ') : '단지 정보 없음'}</p>
          <RegulationBadges regulation={regulation} code={complex.sigunguCode} today={today} onOpen={() => setRegOpen(true)} />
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

      {regOpen && regulation && (
        <RegulationSheet
          regulation={regulation}
          target={{ kind: 'complex', code: complex.sigunguCode, place }}
          today={today}
          regulationDate={regulationDate}
          onClose={() => setRegOpen(false)}
        />
      )}

      {rep ? (
        <>
          <div className="sheet-nums">
            <div>
              <p className="caption">
                {sheetAreaLabel(rep, unit)} 최근 거래 · {formatTradeDate(rep.latestDate, todayYear)}
              </p>
              <p className="money-m">{formatManwon(rep.latestPrice)}</p>
            </div>
            <div className="right">
              <p className="caption">필요 자금</p>
              {need ? (
                <p className="money-m">{formatManwon(displayNeed(need.needWon))}</p>
              ) : (
                <button type="button" className="linkbtn" onClick={onOpenConditions}>
                  내 자금 입력 ›
                </button>
              )}
            </div>
          </div>
          {need && balance && seedMoney !== null && (
            <span className={`badge ${balance.kind === 'short' ? 'b-short' : 'b-brand'}`}>
              가용 현금 {formatManwon(seedMoney)} · {balance.kind === 'short' ? '부족' : '여유'}{' '}
              {formatManwon(balance.manwon)}
            </span>
          )}
          {need?.notices.includes('multiHouseBanned') && (
            <p className="sheet-warn">{NOTICE_TEXT.multiHouseBanned}</p>
          )}
          {!profileReady && (
            <p className="caption sheet-hint">자산을 넣으면 이 단지를 살 수 있는지 바로 계산해요.</p>
          )}
          {need && <Disclaimer>{disclaimerText(regulationDate)}</Disclaimer>}
        </>
      ) : (
        <p className="caption sheet-hint">7년간 거래가 없어 필요 자금을 계산하지 않아요.</p>
      )}
      {/* 비교 담기(BANB-112): 시트에 보이는 평형(rep)을 담는다. 상세 보기 왼쪽, 너비는 글자에 맞춤 */}
      <div className="sheet-actions">
        {rep && <CompareToggle complexId={complex.id} areaTypeId={rep.id} typeIds={rep.typeIds} size="lg" label={`${complex.name} ${sheetAreaLabel(rep, unit)}`} />}
        <button type="button" className="btn secondary sheet-detail" onClick={onOpenDetail}>
          상세 보기 <ChevronRight aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
    </section>
  )
}
