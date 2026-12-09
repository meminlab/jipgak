/**
 * 단지 상세 — C안(탭형, BANB-82. 시안 BANB-81 C, 클라이언트 선택 2026-12-02)
 *   상단 바(뒤로 · 단지명 · ☆) / 머리(단지명 · `시군구 동 · N년차 · N세대` · 현재가 + 부족/여유 알약)
 *   고정 영역(스크롤하면 상단 바 아래에 붙음): 평형 탭 + 평/㎡ 토글 / 내용 탭 [시세 | 살 각 | 단지 정보]
 *   시세: 가격 요약 2칸 → 실거래가 흐름(1년|3년|7년|전체) → 실거래 표(최근 5건 + 더보기)
 *   살 각: 필요 자금 → LTV|DSR → 계산 내역 → 안내 문구 / 단지 정보: K-apt 항목 + 출처
 * 계산은 lib/detail·lib/calc 의 순수 함수, 데이터는 lib/repo 만 쓴다. 스크랩(☆)은 BANB-70(ScrapSheet).
 * 내용 탭은 저장하지 않는다(열 때마다 시세). 평형을 바꿔도 내용 탭·기간 탭·흐름 보기(이 평형|단지 전체)는 유지, 실거래 표는 5건으로 접힌다.
 * 기본 평형(BANB-124): 직접 고른 평형(내 단지·비교에서 들어옴)이 없으면 최근 7년 유효 거래가 가장 많은 평형.
 * 평형 = 평형 그룹(BANB-143): 같은 평형 타입(전용 59.99·60.00 등)을 탭 1개로 묶고 값·그래프·실거래 표는 합친 거래로.
 *   들어온 평형 id 가 대표가 아닌 타입이어도 그 그룹 탭을 연다. 스크랩은 그룹 안 어느 타입이든 저장돼 있으면 ☆.
 */
import { AlertCircle, ChevronLeft, FileX } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { EmptyState, UnitToggle } from '../components/ui'
import type { BuyerProfile } from '../lib/calc/engine'
import { buildPolicy, regionOf, type Policy, type Region } from '../lib/calc/policy'
import { allTypeIds, groupOfType, sumByGroup, tradeTypeLabels } from '../lib/areaGroup'
import { areaLabel } from '../lib/detail/area'
import { areaTradeCounts, DEFAULT_FLOW_VIEW, defaultAreaId, type ComplexArea, type ComplexTrade, type FlowView } from '../lib/detail/complexFlow'
import { rangeStartYm, recentRange, type Trade } from '../lib/detail/stats'
import {
  balanceText,
  CONTENT_TABS,
  DEFAULT_PERIOD,
  DEFAULT_TAB,
  headBalance,
  headCaption,
  priceSummary,
  type ContentTab,
  type Period,
} from '../lib/detail/view'
import { formatManwon } from '../lib/money'
import { shortSido } from '../lib/map/regions'
import { kstToday, landPermitOf, regulationOf, type LandPermitStatus } from '../lib/regulation'
import { buyerProfileOf, type FundsData } from '../lib/myFunds'
import {
  fetchComplexDetail,
  fetchComplexTrades,
  fetchGroupHalfSeries,
  fetchGroupTrades,
  fetchLastCollectedAt,
  fetchPolicyRules,
  fetchFunds,
  requestSupplyArea,
  type ComplexDetail,
  type DetailArea,
  type DetailGroup,
  type HalfPoint,
} from '../lib/repo'
import FlowCard from './detail/FlowCard'
import InfoCard from './detail/InfoCard'
import LocationCard from './detail/LocationCard'
import LoanCard from './detail/LoanCard'
import RentCard from './detail/RentCard'
import TabList from './detail/Tabs'
import { panelId, tabId } from './detail/tabIds'
import TradesCard from './detail/TradesCard'
import { CompareToggle } from './compare/CompareParts'
import RegulationSheet, { RegulationBadges } from './RegulationSheet'
import ScrapSheet, { StarButton, type ScrapArea } from './ScrapSheet'
import useAreaUnit from './useAreaUnit'
import useScrapState from './useScrapState'

interface Props {
  userId: string
  complexId: number
  /** 사용자가 직접 고른 평형(내 단지·비교). 없으면 최근 7년 거래가 가장 많은 평형(BANB-124) */
  initialAreaId?: number | null
  onBack: () => void
  onOpenConditions: () => void
  /** 스크랩이 바뀌면 알린다(내 단지 목록 다시 읽기) */
  onScrapChange: () => void
}

const CTAB = 'dtab'

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }

export default function DetailScreen({ userId, complexId, initialAreaId, onBack, onOpenConditions, onScrapChange }: Props) {
  const [today] = useState(() => kstToday())
  const [detail, setDetail] = useState<Load<ComplexDetail | null>>({ state: 'loading' })
  const [retry, setRetry] = useState(0)
  /** 사용자가 평형 탭에서 고른 평형(고르기 전에는 아래 autoArea) */
  const [pickedArea, setAreaId] = useState<number | null>(null)
  const [supplyChecking, setSupplyChecking] = useState(false)
  /** undefined = 불러오는 중, null = 설정값 없음·오류 */
  const [policy, setPolicy] = useState<Policy | null | undefined>(undefined)
  /** 소득·대출 조건 + 자산 + 대출(undefined = 불러오는 중, null = 오류) */
  const [funds, setFunds] = useState<FundsData | null | undefined>(undefined)
  const profile = useMemo(() => buyerProfileOf(funds, policy), [funds, policy])
  const [lastCollected, setLastCollected] = useState<string | null>(null)
  const [scrapOpen, setScrapOpen] = useState(false)
  const [regOpen, setRegOpen] = useState(false)
  const regulation = useMemo(() => regulationOf(policy), [policy])
  /** 내용 탭(저장하지 않음 — 열 때마다 시세) */
  const [tab, setTab] = useState<ContentTab>(DEFAULT_TAB)
  /** 차트 기간(평형을 바꿔도 유지, Q2) */
  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD)
  /** 흐름 카드 보기(이 평형 | 단지 전체). 기간처럼 평형을 바꿔도 유지(BANB-124) */
  const [flowView, setFlowView] = useState<FlowView>(DEFAULT_FLOW_VIEW)
  /** 단지 모든 평형 7년 유효 거래 — 기본 평형(거래 최다)·단지 전체 차트 */
  const [complexTrades, setComplexTrades] = useState<Load<ComplexTrade[]>>({ state: 'loading' })
  /** 내용 탭을 사용자가 바꾼 횟수 — 바뀐 뒤에만 스크롤을 내용 시작으로 맞춘다 */
  const [tabSwitch, setTabSwitch] = useState(0)
  const [scrolled, setScrolled] = useState(false)
  const scrollRef = useRef<HTMLElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLElement>(null)

  const loaded = detail.state === 'ready' ? detail.data : null
  const scrapAreas = useMemo<ScrapArea[] | null>(
    () =>
      loaded
        ? loaded.groups.map((g) => ({
            id: g.id,
            typeIds: g.typeIds,
            exclusiveArea: g.exclusiveArea,
            exclusiveMax: g.exclusiveMax,
            supplyArea: g.supplyArea,
            latestPrice: g.latestPrice,
          }))
        : null,
    [loaded],
  )
  // 스크랩 상태는 그룹 구성 타입 전부로 읽는다(대표가 아닌 타입으로 저장돼 있어도 ☆)
  const areaIds = useMemo(() => (scrapAreas && scrapAreas.length > 0 ? allTypeIds(scrapAreas) : null), [scrapAreas])
  const [scrapped, setScrapped] = useScrapState(areaIds)
  const [unit, setUnit] = useAreaUnit()

  // 1) 단지 + 평형 (App 이 단지마다 key 를 바꿔 새로 그리므로 complexId 는 바뀌지 않는다)
  useEffect(() => {
    let alive = true
    fetchComplexDetail(complexId)
      .then((d) => {
        if (!alive) return
        setDetail({ state: 'ready', data: d })
      })
      .catch(() => alive && setDetail({ state: 'error' }))
    return () => {
      alive = false
    }
  }, [complexId, initialAreaId, retry])

  // 1-1) 단지 모든 평형 7년 유효 거래(평형·날짜·가격). 평형 목록이 바뀔 때만 다시 읽는다(공급면적 재조회로는 안 바뀜).
  const areaKey = detail.state === 'ready' && detail.data ? detail.data.areas.map((a) => a.id).join(',') : null
  useEffect(() => {
    if (areaKey === null) return
    const ids = areaKey === '' ? [] : areaKey.split(',').map(Number)
    const ac = new AbortController()
    fetchComplexTrades(ids, ac.signal)
      .then((t) => setComplexTrades({ state: 'ready', data: t }))
      .catch(() => !ac.signal.aborted && setComplexTrades({ state: 'error' }))
    return () => ac.abort()
  }, [areaKey])

  // 1-2) 기본 평형: 직접 고른 평형(내 단지·비교)이면 그 타입이 든 그룹, 아니면 단지 거래를 읽은 뒤 그룹 거래 최다
  //      (조회 실패면 최근 거래 그룹). 그룹 거래 수 = 구성 타입 거래 수 합.
  const autoArea = useMemo(() => {
    if (!loaded) return null
    const initial = groupOfType(loaded.groups, initialAreaId)
    if (initial) return initial.id
    if (complexTrades.state === 'loading') return null
    const counts =
      complexTrades.state === 'ready' ? sumByGroup(loaded.groups, areaTradeCounts(complexTrades.data, rangeStartYm(today, 84))) : null
    return defaultAreaId(loaded.groups, counts)
  }, [loaded, initialAreaId, complexTrades, today])
  const areaId = pickedArea ?? autoArea

  const complexAreas = useMemo<ComplexArea[]>(
    () => (loaded ? loaded.areas.map((a) => ({ id: a.id, exclusiveArea: a.exclusiveArea, supplyArea: a.supplyArea })) : []),
    [loaded],
  )

  // 2) 공급면적 지연 수집: 아직 조회 안 한 평형이 있으면 서버에 맡기고, 끝나면 평형 값만 다시 읽는다
  // 같은 화면에서는 단지마다 한 번만 요청한다(실패해도 이번 화면에서는 다시 부르지 않음)
  const pendingSupply = detail.state === 'ready' && detail.data?.areas.some((a) => a.supplySource === null) === true
  const supplyRequested = useRef<number | null>(null)
  useEffect(() => {
    if (!pendingSupply || supplyRequested.current === complexId) return
    supplyRequested.current = complexId
    let alive = true
    setSupplyChecking(true)
    requestSupplyArea(complexId)
      .then(() => fetchComplexDetail(complexId))
      .then((d) => alive && d && setDetail({ state: 'ready', data: d }))
      .catch(() => undefined) // 실패하면 "공급 미확인"으로 둔다(다음 열기 때 다시 시도)
      .finally(() => alive && setSupplyChecking(false))
    return () => {
      alive = false
    }
  }, [complexId, pendingSupply])

  // 3) 설정값·내 조건·마지막 수집일
  useEffect(() => {
    let alive = true
    fetchPolicyRules()
      .then((rules) => {
        try {
          if (alive) setPolicy(buildPolicy(rules, today))
        } catch {
          if (alive) setPolicy(null)
        }
      })
      .catch(() => alive && setPolicy(null))
    fetchFunds()
      .then((d) => alive && setFunds(d))
      .catch(() => alive && setFunds(null))
    fetchLastCollectedAt()
      .then((t) => alive && setLastCollected(t))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [today])

  // 4) 내용 탭을 바꾸면 스크롤 = 고정 영역 바로 아래(내용 시작). 머리 아래 끝이 상단 바에 닿는 위치다.
  useLayoutEffect(() => {
    if (tabSwitch === 0) return
    const sc = scrollRef.current
    const head = headRef.current
    const bar = barRef.current
    if (!sc || !head || !bar) return
    sc.scrollTo({ top: Math.max(head.offsetTop + head.offsetHeight - bar.offsetHeight, 0) })
  }, [tabSwitch])

  const changeTab = (t: ContentTab) => {
    setTab(t)
    setTabSwitch((n) => n + 1)
  }

  const frame = (children: ReactNode, title?: string, action?: ReactNode) => (
    <DetailFrame
      scrollRef={scrollRef}
      barRef={barRef}
      title={title}
      showTitle={scrolled}
      onScroll={(top) => setScrolled(top > 48)}
      onBack={onBack}
      action={action}
    >
      {children}
    </DetailFrame>
  )

  if (detail.state === 'loading') {
    return frame(
      <p className="loading" role="status">
        단지 정보를 불러오는 중이에요…
      </p>,
    )
  }
  if (detail.state === 'error' || detail.data === null) {
    return frame(
      <>
        <EmptyState icon={<AlertCircle size={20} />} title={detail.state === 'error' ? '단지 정보를 불러오지 못했어요' : '단지를 찾을 수 없어요'}>
          {detail.state === 'error' ? '네트워크를 확인하고 다시 시도해 주세요.' : '지도로 돌아가 다른 단지를 골라 주세요.'}
        </EmptyState>
        {detail.state === 'error' && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              setDetail({ state: 'loading' })
              setRetry((n) => n + 1)
            }}
          >
            다시 시도
          </button>
        )}
      </>,
    )
  }

  const c = detail.data
  const area = c.groups.find((a) => a.id === areaId) ?? null
  const region = policy ? regionOf(policy, c.sigunguCode, c.isCapitalArea) : null
  const todayYear = Number(today.slice(0, 4))

  return frame(
    <>
      {scrapOpen && scrapAreas && scrapped && (
        <ScrapSheet
          userId={userId}
          complexId={c.id}
          complexName={c.name}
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
          target={{
            kind: 'complex',
            code: c.sigunguCode,
            place: [c.sidoName ? shortSido(c.sidoName) : null, c.sigunguName].filter(Boolean).join(' ') || null,
          }}
          today={today}
          regulationDate={policy?.regulationDate ?? null}
          onClose={() => setRegOpen(false)}
        />
      )}
      <header className="detail-head" ref={headRef}>
        <h1>{c.name}</h1>
        <p className="caption">{headCaption(c, todayYear)}</p>
        <RegulationBadges regulation={regulation} code={c.sigunguCode} today={today} onOpen={() => setRegOpen(true)} />
        {area && (
          <HeadPrice
            area={area}
            policy={policy}
            region={region}
            profile={profile}
            onOpenConditions={onOpenConditions}
            compare={<CompareToggle complexId={c.id} areaTypeId={area.id} typeIds={area.typeIds} label={`${c.name} ${areaLabel(area, supplyChecking, unit).title}`} />}
          />
        )}
      </header>
      {c.groups.length > 0 ? (
        <>
          <div className="detail-sticky">
            <div className="areabar">
              <div className="areatabs" role="tablist" aria-label="평형">
                {c.groups.map((a) => {
                  const l = areaLabel(a, supplyChecking, unit)
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="tab"
                      aria-selected={a.id === areaId}
                      className={a.id === areaId ? 'areatab on' : 'areatab'}
                      onClick={() => setAreaId(a.id)}
                    >
                      <b>{l.title}</b>
                      {a.typeCount > 1 ? (
                        // 타입 2개 이상 그룹(BANB-144 D1): 375px 에서 탭이 보이는 폭을 넘지 않게 전용 범위 / 공급·타입 수 두 줄로
                        <span className="num">
                          {l.sub.split(' · ')[0]}
                          <br />
                          {l.sub.split(' · ').slice(1).join(' · ')}
                        </span>
                      ) : (
                        <span className="num">{l.sub}</span>
                      )}
                    </button>
                  )
                })}
              </div>
              <UnitToggle value={unit} onChange={setUnit} />
            </div>
            <TabList base={CTAB} label="내용" items={CONTENT_TABS} value={tab} onChange={changeTab} className="ctabs" />
          </div>
          {!area && (
            <div className="detail-body">
              <p className="loading" role="status">
                거래를 불러오는 중이에요…
              </p>
            </div>
          )}
          {area && (
            <AreaBody
              key={area.id}
              complex={c}
              area={area}
              tab={tab}
              period={period}
              onPeriod={setPeriod}
              flowView={flowView}
              onFlowView={setFlowView}
              complexTrades={complexTrades}
              complexAreas={complexAreas}
              today={today}
              policy={policy}
              region={region}
              profile={profile}
              lastCollected={lastCollected}
              supplyChecking={supplyChecking}
              landPermit={landPermitOf(regulation, c.sigunguCode, today).status}
              onOpenConditions={onOpenConditions}
            />
          )}
        </>
      ) : (
        <div className="detail-body">
          <EmptyState icon={<FileX size={20} />} title="평형 정보가 없어요">
            이 단지는 실거래 평형이 아직 없어요.
          </EmptyState>
          <InfoCard complex={c} todayYear={todayYear} />
          <LocationCard location={c.location} hasCoords={c.hasCoords} />
        </div>
      )}
    </>,
    c.name,
    c.groups.length > 0 ? <StarButton scrapped={(scrapped?.length ?? 0) > 0} disabled={scrapped === null} onClick={() => setScrapOpen(true)} /> : null,
  )
}

function DetailFrame(props: {
  scrollRef: RefObject<HTMLElement | null>
  barRef: RefObject<HTMLDivElement | null>
  title?: string
  showTitle: boolean
  onScroll: (top: number) => void
  onBack: () => void
  action?: ReactNode
  children: ReactNode
}) {
  const { scrollRef, barRef, title, showTitle, onScroll, onBack, action, children } = props
  return (
    <section className="detail" aria-label="단지 상세" ref={scrollRef} onScroll={(e) => onScroll(e.currentTarget.scrollTop)}>
      <div className="detail-bar" ref={barRef}>
        <button type="button" className="iconbtn" onClick={onBack} aria-label="뒤로 가기">
          <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />
        </button>
        {/* 머리가 스크롤되어 올라가면 단지명을 상단 바에 보인다(시안 C) */}
        <span className={showTitle ? 'detail-title on' : 'detail-title'} aria-hidden={!showTitle}>
          {title}
        </span>
        <span className="detail-act">{action}</span>
      </div>
      {children}
    </section>
  )
}

/** 머리: 선택 평형 현재가(최근 1건, 해제 제외) + `최근 1건` + 부족/여유 알약 */
function HeadPrice(props: {
  area: DetailArea
  policy: Policy | null | undefined
  region: Region | null
  profile: BuyerProfile | null | undefined
  onOpenConditions: () => void
  /** 비교 담기 토글(가격 줄 오른쪽 끝, BANB-112) */
  compare: ReactNode
}) {
  const { area, policy, region, profile, onOpenConditions, compare } = props
  if (area.latestPrice === null) {
    return (
      <p className="head-price">
        <span className="money-m muted">거래 없음</span>
        <span className="head-cmp">{compare}</span>
      </p>
    )
  }
  const hb = headBalance({ latestPrice: area.latestPrice, exclusiveArea: area.exclusiveArea, policy, region, profile })
  return (
    <p className="head-price">
      <span className="money-m num">{formatManwon(area.latestPrice)}</span>
      <span className="caption">최근 1건</span>
      {hb.kind === 'balance' && <span className={`gap-pill num ${hb.balance.kind}`}>{balanceText(hb.balance)}</span>}
      {hb.kind === 'needProfile' && (
        <button type="button" className="linkbtn" onClick={onOpenConditions}>
          내 자금 입력 ›
        </button>
      )}
      <span className="head-cmp">{compare}</span>
    </p>
  )
}

interface BodyProps {
  complex: ComplexDetail
  area: DetailGroup
  tab: ContentTab
  period: Period
  onPeriod: (p: Period) => void
  flowView: FlowView
  onFlowView: (v: FlowView) => void
  complexTrades: Load<ComplexTrade[]>
  complexAreas: readonly ComplexArea[]
  today: string
  policy: Policy | null | undefined
  region: Region | null
  profile: BuyerProfile | null | undefined
  lastCollected: string | null
  supplyChecking: boolean
  /** 토지거래허가 상태 — 전월세 카드 갭 아래 안내(BANB-98) */
  landPermit: LandPermitStatus
  onOpenConditions: () => void
}

/** 평형 하나의 내용(세 탭 패널). 평형마다 key 로 새로 그려 실거래 표가 5건으로 접힌다. */
function AreaBody(props: BodyProps) {
  const { complex, area, tab, period, onPeriod, flowView, onFlowView, complexTrades, complexAreas, today, policy, region, profile, lastCollected, supplyChecking, landPermit, onOpenConditions } = props
  const [unit] = useAreaUnit()
  const [trades, setTrades] = useState<Load<Trade[]>>({ state: 'loading' })
  const [halves, setHalves] = useState<Load<HalfPoint[]>>({ state: 'loading' })
  const [retry, setRetry] = useState(0)

  // 그룹의 모든 타입 거래를 합쳐서(BANB-143). 반기 시계열은 DB 가 합친 그룹 요약
  const typeKey = area.typeIds.join(',')
  useEffect(() => {
    const ac = new AbortController()
    fetchGroupTrades(typeKey.split(',').map(Number), ac.signal)
      .then((t) => setTrades({ state: 'ready', data: t }))
      .catch(() => !ac.signal.aborted && setTrades({ state: 'error' }))
    fetchGroupHalfSeries(area.id, ac.signal)
      .then((h) => setHalves({ state: 'ready', data: h }))
      .catch(() => !ac.signal.aborted && setHalves({ state: 'error' }))
    return () => ac.abort()
  }, [area.id, typeKey, retry])

  const label = areaLabel(area, supplyChecking, unit)
  const typeLabels = useMemo(() => tradeTypeLabels(complex.areas, area.typeIds), [complex.areas, area.typeIds])
  const range = useMemo(() => (trades.state === 'ready' ? recentRange(trades.data, today) : null), [trades, today])
  const panel = (t: ContentTab, children: ReactNode) => (
    <div className="detail-body tabpanel" role="tabpanel" id={panelId(CTAB, t)} aria-labelledby={tabId(CTAB, t)} hidden={tab !== t}>
      {children}
    </div>
  )

  return (
    <>
      {panel(
        'price',
        <>
          {trades.state !== 'error' && <PriceSummary trades={trades} area={area} today={today} />}
          {trades.state === 'error' && (
            <div className="card">
              <EmptyState icon={<AlertCircle size={20} />} title="실거래를 불러오지 못했어요">
                네트워크를 확인하고 다시 시도해 주세요.
              </EmptyState>
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  setTrades({ state: 'loading' })
                  setHalves({ state: 'loading' })
                  setRetry((n) => n + 1)
                }}
              >
                다시 시도
              </button>
            </div>
          )}
          <RentCard stats={area.rent} saleCount6m={trades.state === 'ready' ? (range?.count ?? 0) : null} landPermit={landPermit} />
          <FlowCard
            trades={trades}
            halves={halves}
            today={today}
            area={area}
            period={period}
            onPeriod={onPeriod}
            view={flowView}
            onView={onFlowView}
            complexTrades={complexTrades}
            complexAreas={complexAreas}
          />
          {trades.state === 'ready' && (
            <TradesCard trades={trades.data} today={today} title={label.title} lastCollected={lastCollected} typeLabels={typeLabels} />
          )}
        </>,
      )}
      {panel(
        'buy',
        <LoanCard
          area={area}
          latestPrice={area.latestPrice}
          range={range}
          policy={policy}
          region={region}
          profile={profile}
          onOpenConditions={onOpenConditions}
        />,
      )}
      {panel(
        'info',
        <>
          <InfoCard complex={complex} todayYear={Number(today.slice(0, 4))} />
          <LocationCard location={complex.location} hasCoords={complex.hasCoords} />
        </>,
      )}
    </>
  )
}

/** 가격 요약 카드 2칸: `6개월 거래 N건` + 최저~최고 / `전고점 대비 %` + 전고점 금액·연월 */
function PriceSummary({ trades, area, today }: { trades: Load<Trade[]>; area: DetailArea; today: string }) {
  if (trades.state === 'loading') {
    return (
      <div className="card">
        <p className="caption">거래를 불러오는 중이에요…</p>
      </div>
    )
  }
  if (trades.state === 'error') return null // 오류 카드(다시 시도)가 대신 보인다
  const cells = priceSummary(trades.data, area, today)
  return (
    <div className="card sumgrid">
      {cells.map((cell) => (
        <div key={cell.label.startsWith('6개월') ? 'six' : 'peak'}>
          <p className="k">{cell.label}</p>
          {/* 최저~최고가 넘치면 "~" 뒤에서만 줄바꿈 */}
          <p className={`v num${cell.tone ? ` chg ${cell.tone}` : ''}`}>
            {cell.value.split(' ~ ').map((part, i) => (
              <span key={i}>
                {i > 0 && ' '}
                <span className="nowrap">{i > 0 ? `~ ${part}` : part}</span>
              </span>
            ))}
          </p>
          {cell.sub && <p className="d num">{cell.sub}</p>}
        </div>
      ))}
    </div>
  )
}
