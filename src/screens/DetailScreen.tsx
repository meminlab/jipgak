/**
 * 단지 상세(명세 2절 "단지 상세", 시나리오 4, QA tc-screens-v1.1 D절) — BANB-69
 *   헤더 / 평형 탭 / 기준가 구간·최근 1건·전고점·전전고점 / 이 평형 살 각?(LTV·DSR·필요 자금) /
 *   월별 실거래 차트(7년) / 장기 흐름 차트(2006~, 반기) / 실거래 표(7년, 해제 취소선)
 * 계산은 lib/detail·lib/calc 의 순수 함수, 데이터는 lib/repo 만 쓴다.
 * 스크랩(☆)은 BANB-70: 오른쪽 위 ☆ → 평형 선택 시트(ScrapSheet).
 */
import { AlertCircle, Ban, ChevronDown, ChevronLeft, FileX, Info, Wallet } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Disclaimer, EmptyState, UnitToggle } from '../components/ui'
import { computeNeed, displayBalance, displayNeed, isProfileReady, type BuyerProfile, type NeedResult } from '../lib/calc/engine'
import { disclaimerText, NOTICE_TEXT } from '../lib/calc/notices'
import { buildPolicy, num, regionOf, requireRule, type Policy, type Region } from '../lib/calc/policy'
import { areaLabel } from '../lib/detail/area'
import { halfTicks, trimLeadingEmpty, type ChartPoint } from '../lib/detail/chart'
import {
  changeTenths,
  formatChange,
  halfLabel,
  halfOf,
  isReporting,
  monthlySeries,
  rangeStartYm,
  recentRange,
  type Trade,
} from '../lib/detail/stats'
import { ageYears } from '../lib/map/summary'
import { formatManwon } from '../lib/money'
import { profileFromRow } from '../lib/profileForm'
import {
  fetchAreaTrades,
  fetchComplexDetail,
  fetchHalfSeries,
  fetchLastCollectedAt,
  fetchPolicyRules,
  fetchProfile,
  requestSupplyArea,
  type ComplexDetail,
  type DetailArea,
  type HalfPoint,
} from '../lib/repo'
import PriceChart, { type ChartMark } from './detail/PriceChart'
import ScrapSheet, { StarButton, type ScrapArea } from './ScrapSheet'
import useAreaUnit from './useAreaUnit'
import useScrapState from './useScrapState'

interface Props {
  userId: string
  complexId: number
  /** 지도 요약 시트에서 보던 평형(없으면 가장 최근에 거래된 평형) */
  initialAreaId?: number | null
  onBack: () => void
  onOpenConditions: () => void
  /** 스크랩이 바뀌면 알린다(내 단지 목록 다시 읽기) */
  onScrapChange: () => void
}

function seoulToday(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
}

const dot = (iso: string) => iso.replaceAll('-', '.')

function shortSido(name: string | null): string {
  if (!name) return ''
  return name.replace(/특별자치시$|특별자치도$|특별시$|광역시$|도$/, '')
}

function defaultArea(areas: DetailArea[], initial: number | null | undefined): number | null {
  if (initial && areas.some((a) => a.id === initial)) return initial
  let best: DetailArea | null = null
  for (const a of areas) {
    if (a.latestDate && (!best || !best.latestDate || a.latestDate > best.latestDate)) best = a
  }
  return (best ?? areas[0])?.id ?? null
}

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }

export default function DetailScreen({ userId, complexId, initialAreaId, onBack, onOpenConditions, onScrapChange }: Props) {
  const [today] = useState(seoulToday)
  const [detail, setDetail] = useState<Load<ComplexDetail | null>>({ state: 'loading' })
  const [retry, setRetry] = useState(0)
  const [areaId, setAreaId] = useState<number | null>(null)
  const [supplyChecking, setSupplyChecking] = useState(false)
  /** undefined = 불러오는 중, null = 설정값 없음·오류 */
  const [policy, setPolicy] = useState<Policy | null | undefined>(undefined)
  const [profile, setProfile] = useState<BuyerProfile | null | undefined>(undefined)
  const [lastCollected, setLastCollected] = useState<string | null>(null)
  const [scrapOpen, setScrapOpen] = useState(false)
  const loaded = detail.state === 'ready' ? detail.data : null
  const scrapAreas = useMemo<ScrapArea[] | null>(
    () =>
      loaded
        ? loaded.areas.map((a) => ({ id: a.id, exclusiveArea: a.exclusiveArea, supplyArea: a.supplyArea, latestPrice: a.latestPrice }))
        : null,
    [loaded],
  )
  const areaIds = useMemo(() => (scrapAreas && scrapAreas.length > 0 ? scrapAreas.map((a) => a.id) : null), [scrapAreas])
  const [scrapped, setScrapped] = useScrapState(areaIds)
  const [unit, setUnit] = useAreaUnit()

  // 1) 단지 + 평형 (App 이 단지마다 key 를 바꿔 새로 그리므로 complexId 는 바뀌지 않는다)
  useEffect(() => {
    let alive = true
    fetchComplexDetail(complexId)
      .then((d) => {
        if (!alive) return
        setDetail({ state: 'ready', data: d })
        if (d) setAreaId((cur) => cur ?? defaultArea(d.areas, initialAreaId))
      })
      .catch(() => alive && setDetail({ state: 'error' }))
    return () => {
      alive = false
    }
  }, [complexId, initialAreaId, retry])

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
    fetchProfile()
      .then((row) => alive && setProfile(row ? profileFromRow(row) : null))
      .catch(() => alive && setProfile(null))
    fetchLastCollectedAt()
      .then((t) => alive && setLastCollected(t))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [today])

  if (detail.state === 'loading') {
    return (
      <DetailFrame onBack={onBack}>
        <p className="loading" role="status">
          단지 정보를 불러오는 중이에요…
        </p>
      </DetailFrame>
    )
  }
  if (detail.state === 'error' || detail.data === null) {
    return (
      <DetailFrame onBack={onBack}>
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
      </DetailFrame>
    )
  }

  const c = detail.data
  const area = c.areas.find((a) => a.id === areaId) ?? null
  const region = policy ? regionOf(policy, c.sigunguCode, c.isCapitalArea) : null

  return (
    <DetailFrame
      onBack={onBack}
      action={c.areas.length > 0 ? <StarButton scrapped={(scrapped?.length ?? 0) > 0} disabled={scrapped === null} onClick={() => setScrapOpen(true)} /> : null}
    >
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
      <Header complex={c} todayYear={Number(today.slice(0, 4))} />
      {c.areas.length > 0 ? (
        <>
          <div className="areatabs-head">
            <span className="caption">평형</span>
            <UnitToggle value={unit} onChange={setUnit} />
          </div>
          <div className="areatabs" role="tablist" aria-label="평형">
            {c.areas.map((a) => {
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
                  <span className="num">{l.sub}</span>
                </button>
              )
            })}
          </div>
          {area && (
            <AreaBody
              key={area.id}
              complex={c}
              area={area}
              today={today}
              policy={policy}
              region={region}
              profile={profile}
              lastCollected={lastCollected}
              supplyChecking={supplyChecking}
              onOpenConditions={onOpenConditions}
            />
          )}
        </>
      ) : (
        <div className="detail-body">
          <EmptyState icon={<FileX size={20} />} title="평형 정보가 없어요">
            이 단지는 실거래 평형이 아직 없어요.
          </EmptyState>
        </div>
      )}
    </DetailFrame>
  )
}

function DetailFrame({ onBack, action, children }: { onBack: () => void; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="detail" aria-label="단지 상세">
      <div className="detail-bar">
        <button type="button" className="iconbtn" onClick={onBack} aria-label="뒤로 가기">
          <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />
        </button>
        {action && <span className="detail-act">{action}</span>}
      </div>
      {children}
    </section>
  )
}

function Header({ complex: c, todayYear }: { complex: ComplexDetail; todayYear: number }) {
  const age = ageYears(c.approvedOn, c.buildYear, todayYear)
  const addr = [shortSido(c.sidoName), c.sigunguName, c.umdName, c.jibun].filter(Boolean).join(' ')
  const approved = c.approvedOn ? `${dot(c.approvedOn.slice(0, 7))} 사용승인` : c.buildYear ? `${c.buildYear}년 준공` : null
  const parking =
    c.parkingSpaces !== null && c.households ? `${(Math.round((c.parkingSpaces / c.households) * 10) / 10).toFixed(1)}대` : null
  const noInfo = c.households === null && c.hallwayType === null && c.parkingSpaces === null
  return (
    <header className="detail-head">
      <h1>{c.name}</h1>
      <p className="caption">{[addr, approved].filter(Boolean).join(' · ')}</p>
      {/* 값이 없는 칸만 흐리게(실제 값인 연식은 그대로) — 디자인 리뷰 권장 */}
      <div className="card kv">
        <KvCell value={age !== null ? `${age}년차` : null} label="연식" />
        <KvCell value={c.households !== null ? c.households.toLocaleString('ko-KR') : null} label="세대" />
        <KvCell value={c.hallwayType} label="복도유형" />
        <KvCell value={parking} label="세대당 주차" />
      </div>
      {noInfo && <p className="caption kv-note">단지 정보 없음 — 공동주택 단지정보(K-apt)와 연결되지 않았어요. 실거래는 정상으로 보여요.</p>}
    </header>
  )
}

function KvCell({ value, label }: { value: string | null; label: string }) {
  return (
    <div>
      <b className={value === null ? 'num none' : 'num'}>{value ?? '–'}</b>
      <span>{label}</span>
    </div>
  )
}

interface BodyProps {
  complex: ComplexDetail
  area: DetailArea
  today: string
  policy: Policy | null | undefined
  region: Region | null
  profile: BuyerProfile | null | undefined
  lastCollected: string | null
  supplyChecking: boolean
  onOpenConditions: () => void
}

function AreaBody({ area, today, policy, region, profile, lastCollected, supplyChecking, onOpenConditions }: BodyProps) {
  const [unit] = useAreaUnit()
  const [trades, setTrades] = useState<Load<Trade[]>>({ state: 'loading' })
  const [halves, setHalves] = useState<Load<HalfPoint[]>>({ state: 'loading' })
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const ac = new AbortController()
    fetchAreaTrades(area.id, ac.signal)
      .then((t) => setTrades({ state: 'ready', data: t }))
      .catch(() => !ac.signal.aborted && setTrades({ state: 'error' }))
    fetchHalfSeries(area.id, ac.signal)
      .then((h) => setHalves({ state: 'ready', data: h }))
      .catch(() => !ac.signal.aborted && setHalves({ state: 'error' }))
    return () => ac.abort()
  }, [area.id, retry])

  const label = areaLabel(area, supplyChecking, unit)
  const range = trades.state === 'ready' ? recentRange(trades.data, today) : null
  const latest = area.latestPrice !== null && area.latestDate !== null ? { price: area.latestPrice, date: area.latestDate } : null
  const latestTrade =
    latest && trades.state === 'ready'
      ? trades.data.find((t) => !t.isCancelled && t.date === latest.date && t.price === latest.price) ?? null
      : null

  return (
    <div className="detail-body">
      {/* 가격 요약 */}
      <div className="card">
        {trades.state === 'loading' ? (
          <p className="caption">거래를 불러오는 중이에요…</p>
        ) : range ? (
          <>
            <p className="caption">최근 6개월 거래 (해제 제외 · {range.count}건)</p>
            <p className="money-l num">
              {range.min === range.max ? formatManwon(range.min) : `${formatManwon(range.min)} ~ ${formatManwon(range.max)}`}
            </p>
          </>
        ) : latest ? (
          <>
            <p className="caption">최근 6개월 거래 없음 · 최근 1건 기준</p>
            <p className="money-l num">{formatManwon(latest.price)}</p>
          </>
        ) : (
          <>
            <p className="caption">최근 6개월 거래</p>
            <p className="money-l muted">거래 없음</p>
          </>
        )}
        <dl className="pricegrid">
          <div>
            <dt>최근 1건 (현재가)</dt>
            <dd>
              {latest ? (
                <>
                  <b className="num">{formatManwon(latest.price)}</b>{' '}
                  <span className="caption num">
                    {dot(latest.date)}
                    {latestTrade?.floor != null ? ` · ${latestTrade.floor}층` : ''}
                  </span>
                </>
              ) : (
                <b>–</b>
              )}
            </dd>
          </div>
          <PeakRow name="전고점" period="2013~" price={area.peakPrice} date={area.peakDate} current={latest?.price ?? null} />
          <PeakRow name="전전고점" period="2006~2012" price={area.earlyPeakPrice} date={area.earlyPeakDate} current={latest?.price ?? null} />
        </dl>
      </div>

      {/* 이 평형 살 각? */}
      <LoanCard
        area={area}
        latestPrice={latest?.price ?? null}
        range={range}
        policy={policy}
        region={region}
        profile={profile}
        onOpenConditions={onOpenConditions}
      />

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
      {trades.state === 'ready' && <MonthlyCard trades={trades.data} today={today} area={area} />}
      <LongCard halves={halves} area={area} />
      {trades.state === 'ready' && (
        <TradesCard trades={trades.data} today={today} title={label.title} lastCollected={lastCollected} />
      )}
    </div>
  )
}

function PeakRow(props: { name: string; period: string; price: number | null; date: string | null; current: number | null }) {
  const tenths = changeTenths(props.current, props.price)
  return (
    <div>
      <dt>
        {props.name} <span className="muted">({props.period})</span>
      </dt>
      <dd>
        {props.price !== null && props.date !== null ? (
          <>
            <b className="num">{formatManwon(props.price)}</b> <span className="caption num">{dot(props.date)}</span>{' '}
            <span className={`num chg ${tenths === null ? '' : tenths < 0 ? 'down' : tenths > 0 ? 'up' : ''}`}>
              대비 {formatChange(tenths)}
            </span>
          </>
        ) : (
          <span className="caption">–(그 기간 거래 없음)</span>
        )}
      </dd>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 이 평형 살 각? (명세 5절: 대출 가능액 = min(LTV, 가격 구간 한도, DSR), 필요 자금)
// ---------------------------------------------------------------------------

const HOUSE_LABEL = ['무주택', '1주택', '2주택 이상'] as const

function LoanCard(props: {
  area: DetailArea
  latestPrice: number | null
  range: { min: number; max: number } | null
  policy: Policy | null | undefined
  region: Region | null
  profile: BuyerProfile | null | undefined
  onOpenConditions: () => void
}) {
  const { area, latestPrice, range, policy, region, profile, onOpenConditions } = props
  const [costOpen, setCostOpen] = useState(false)

  const calc = useMemo(() => {
    if (!policy || !region || !isProfileReady(profile ?? null) || latestPrice === null) return null
    try {
      const p = profile as BuyerProfile
      const need = computeNeed(policy, p, region, latestPrice, area.exclusiveArea)
      const low = range ? computeNeed(policy, p, region, range.min, area.exclusiveArea) : null
      const high = range ? computeNeed(policy, p, region, range.max, area.exclusiveArea) : null
      const ltvKey = need.loan.firstTimeApplied ? 'ltv.first_time' : 'ltv.base'
      const ltvPct = num(requireRule(policy, ltvKey, region), 'rate_pct', ltvKey)
      return { need, low, high, ltvPct }
    } catch {
      return 'failed' as const
    }
  }, [policy, region, profile, latestPrice, range, area.exclusiveArea])

  const head = (
    <div className="seclabel">
      <h2>이 평형 살 각?</h2>
      {latestPrice !== null && <span className="badge b-gray">최근 1건 기준</span>}
    </div>
  )

  if (latestPrice === null) {
    return (
      <div className="card">
        {head}
        <EmptyState icon={<FileX size={20} />} title="7년간 거래가 없어요">
          기준가를 만들 수 없어 필요 자금을 계산하지 않아요.
        </EmptyState>
      </div>
    )
  }
  if (profile === undefined || (policy === undefined && isProfileReady(profile))) {
    return (
      <div className="card">
        {head}
        <p className="caption">계산 준비 중이에요…</p>
      </div>
    )
  }
  if (!isProfileReady(profile)) {
    return (
      <div className="card">
        {head}
        <EmptyState icon={<Wallet size={20} />} title="내 조건을 먼저 알려주세요">
          종잣돈과 소득을 넣으면 이 평형을 살 수 있는지 바로 계산해요.
        </EmptyState>
        <button type="button" className="btn primary" onClick={onOpenConditions}>
          내 조건 입력하기
        </button>
      </div>
    )
  }
  if (calc === null || calc === 'failed') {
    return (
      <div className="card">
        {head}
        <p className="caption">규제·세율 설정값을 읽지 못해 계산하지 못했어요. 잠시 후 다시 열어 주세요.</p>
      </div>
    )
  }

  const { need, low, high, ltvPct } = calc
  const { loan, costs } = need
  const banned = loan.binding === 'banned'
  const ltvShown = loan.cap !== null ? Math.min(loan.ltv, loan.cap) : loan.ltv
  const ltvApplied = loan.binding === 'ltv' || loan.binding === 'cap'
  const ltvSub = banned
    ? '2주택 이상 주담대 불가'
    : loan.binding === 'cap'
      ? `가격 구간 한도 ${formatManwon(loan.cap!)}`
      : `${region!.isRegulated ? '규제지역' : region!.isCapital ? '수도권 비규제' : '비규제'} · ${
          loan.firstTimeApplied ? '생애최초' : HOUSE_LABEL[profile.houseCount]
        } ${ltvPct}%`
  const balance = need.balanceWon !== null ? displayBalance(need.balanceWon) : null
  const manwon = (won: number) => Math.round(won / 10000)
  const taxWon = costs.acquisitionTax - costs.firstTimeRelief + costs.educationTax + costs.ruralSpecialTax
  const notices = [...new Set(need.notices)].filter((n) => n !== 'multiHouseBanned')

  return (
    <div className="card">
      {head}
      {banned && (
        <div className="banner danger">
          <Ban aria-hidden size={16} />
          <div>
            <b>이 지역은 주담대가 나오지 않아요</b>
            {NOTICE_TEXT.multiHouseBanned}
          </div>
        </div>
      )}
      <div className="loan2">
        <div className={ltvApplied ? 'loanbox apply' : 'loanbox'}>
          <div className="t">
            LTV 기준 {ltvApplied && <span className="badge b-brand">적용</span>}
          </div>
          <div className="v num">{formatManwon(ltvShown)}</div>
          <div className="s">{ltvSub}</div>
        </div>
        {loan.dsr === null ? (
          <div className="loanbox off">
            <div className="t">DSR 기준</div>
            <div className="v">계산 불가</div>
            <div className="s">
              <button type="button" className="linkbtn" onClick={onOpenConditions}>
                연소득 입력 ›
              </button>
            </div>
          </div>
        ) : (
          <div className={loan.binding === 'dsr' ? 'loanbox apply' : 'loanbox'}>
            <div className="t">
              DSR 기준 {loan.binding === 'dsr' && <span className="badge b-brand">적용</span>}
            </div>
            <div className="v num">{formatManwon(loan.dsr)}</div>
            <div className="s num">스트레스 금리 포함 {loan.dsrRatePct.toFixed(2)}%</div>
          </div>
        )}
      </div>
      <div className="costs">
        <div className="costline">
          <span>매매가</span>
          <b className="num">{formatManwon(need.price)}</b>
        </div>
        <div className="costline">
          <span>− 대출 가능액</span>
          <b className="num">{formatManwon(loan.available)}</b>
        </div>
        <button type="button" className="costline toggle-costs" aria-expanded={costOpen} onClick={() => setCostOpen((v) => !v)}>
          <span>
            + 부대비용 <ChevronDown aria-hidden size={16} className={costOpen ? 'flip' : undefined} />
          </span>
          <b className="num">{formatManwon(manwon(costs.total))}</b>
        </button>
        {costOpen && (
          <ul className="costdetail num">
            <li>
              취득세·교육세{costs.ruralSpecialTax > 0 ? '·농특세' : ''} {formatManwon(manwon(taxWon))}
              {costs.firstTimeRelief > 0 ? ` (생애최초 감면 −${formatManwon(manwon(costs.firstTimeRelief))} 반영)` : ''}
            </li>
            <li>중개보수 {formatManwon(manwon(costs.brokerage))}</li>
            <li>법무·등기비 {formatManwon(manwon(costs.legalRegistration))}</li>
            {costs.moving > 0 && <li>이사비 {formatManwon(manwon(costs.moving))}</li>}
          </ul>
        )}
      </div>
      <div className="needrow">
        <div>
          <p className="caption">필요 자금</p>
          <p className="money-l num">{formatManwon(displayNeed(need.needWon))}</p>
        </div>
        {balance && profile.seedMoney !== null && (
          <div className="right">
            <p className="caption">종잣돈 {formatManwon(profile.seedMoney)}</p>
            <p className={`money-m num ${balance.kind === 'short' ? 'short' : 'enough'}`}>
              {balance.kind === 'short' ? '부족' : '여유'} {formatManwon(balance.manwon)}
            </p>
          </div>
        )}
      </div>
      {low && high && (
        <p className="caption num">
          6개월 구간 기준: {formatNeed(low)}
          {low.needWon !== high.needWon ? ` ~ ${formatNeed(high)}` : ''}
        </p>
      )}
      {notices.length > 0 && (
        <ul className="notices">
          {notices.map((n) => (
            <li key={n}>
              <Info aria-hidden size={14} /> {NOTICE_TEXT[n]}
            </li>
          ))}
        </ul>
      )}
      <Disclaimer>{disclaimerText(policy?.regulationDate ?? null)}</Disclaimer>
    </div>
  )
}

const formatNeed = (n: NeedResult) => formatManwon(displayNeed(n.needWon))

// ---------------------------------------------------------------------------
// 월별 차트 (7년)
// ---------------------------------------------------------------------------

const RANGES = [
  { months: 12, label: '1년' },
  { months: 36, label: '3년' },
  { months: 84, label: '7년' },
] as const

function MonthlyCard({ trades, today, area }: { trades: Trade[]; today: string; area: DetailArea }) {
  const [months, setMonths] = useState<number>(36)
  const fromYm = rangeStartYm(today, months)
  const toYm = today.slice(0, 7)
  const series = useMemo(() => monthlySeries(trades, fromYm, toYm, today), [trades, fromYm, toYm, today])
  const points: ChartPoint[] = series.map((m) => ({
    label: dot(m.ym),
    count: m.stats?.count ?? 0,
    min: m.stats?.min ?? null,
    max: m.stats?.max ?? null,
    median: m.stats?.median ?? null,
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
      return months <= 12 ? (mo - 1) % yearTick === 0 : mo === 1 && (Number(m.ym.slice(0, 4)) % (yearTick / 12) === 0)
    })
    .map(({ m, i }) => ({ index: i, text: months <= 12 ? `${Number(m.ym.slice(5))}월` : `${m.ym.slice(2, 4)}년` }))
  const hasAny = points.some((p) => p.median !== null)

  return (
    <div className="card">
      <div className="seclabel">
        <h2>월별 실거래</h2>
        <div className="seg mini" role="group" aria-label="기간">
          {RANGES.map((r) => (
            <button key={r.months} type="button" className={months === r.months ? 'on' : undefined} aria-pressed={months === r.months} onClick={() => setMonths(r.months)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {hasAny ? (
        <PriceChart points={points} marks={marks} ticks={ticks} partialText="집계 중" ariaLabel={`월별 실거래 ${months / 12}년 차트`} />
      ) : (
        <p className="caption chart-empty">이 기간에 거래가 없어요.</p>
      )}
      <p className="caption">해제 거래 제외 · 최근 1개월은 신고 기한(30일) 때문에 집계 중이에요.</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 장기 흐름 차트 (2006~, 반기)
// ---------------------------------------------------------------------------

function LongCard({ halves, area }: { halves: Load<HalfPoint[]>; area: DetailArea }) {
  // 앞쪽 빈 반기는 빼고 첫 거래 반기부터 그린다(디자인 리뷰). 중간 빈 반기는 선을 끊어 비운다.
  const data = halves.state === 'ready' ? trimLeadingEmpty(halves.data) : []
  const startYear = data.length > 0 ? 2006 + (data[0].half >> 1) : null
  const body = () => {
    if (halves.state === 'loading') return <p className="caption chart-empty">불러오는 중이에요…</p>
    if (halves.state === 'error') return <p className="caption chart-empty">장기 흐름을 불러오지 못했어요.</p>
    if (data.length === 0) {
      return <p className="caption chart-empty">아직 장기 요약이 없어요.</p>
    }
    const points: ChartPoint[] = data.map((h) => ({
      label: halfLabel(h.half),
      count: h.count,
      min: h.minPrice,
      max: h.maxPrice,
      median: h.medianPrice,
      partial: h.inProgress,
    }))
    const at = (iso: string | null) => (iso ? data.findIndex((h) => h.half === halfOf(iso.slice(0, 7))) : -1)
    const marks: ChartMark[] = []
    const pi = at(area.peakDate)
    if (area.peakPrice !== null && pi >= 0) marks.push({ index: pi, price: area.peakPrice, label: '전고점', tone: 'up' })
    const ei = at(area.earlyPeakDate)
    if (area.earlyPeakPrice !== null && ei >= 0) marks.push({ index: ei, price: area.earlyPeakPrice, label: '전전고점', tone: 'ink' })
    const ticks = halfTicks(data.map((h) => h.half))
    return <PriceChart points={points} marks={marks} ticks={ticks} partialText="진행 중" ariaLabel="장기 흐름 반기 차트" />
  }
  return (
    <div className="card">
      <div className="seclabel">
        <h2>장기 흐름</h2>
        <span className="caption">{startYear ?? 2006}년~ · 반기</span>
      </div>
      {body()}
      <p className="caption">해제 거래 제외 · 7년 안의 반기 값은 월별 차트 6개월 값과 같아요.</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 실거래 표 (7년, 해제 취소선)
// ---------------------------------------------------------------------------

const FIRST_ROWS = 10

function dongFloor(t: Trade): string {
  const dong = t.dong?.trim() ? (/\d$/.test(t.dong.trim()) ? `${t.dong.trim()}동` : t.dong.trim()) : null
  const floor = t.floor !== null ? `${t.floor}층` : null
  return [dong, floor].filter(Boolean).join(' ') || '–'
}

function TradesCard(props: { trades: Trade[]; today: string; title: string; lastCollected: string | null }) {
  const { trades, today, title, lastCollected } = props
  const [all, setAll] = useState(false)
  const shown = all ? trades : trades.slice(0, FIRST_ROWS)
  const collected = lastCollected ? dot(new Date(Date.parse(lastCollected) + 9 * 3600_000).toISOString().slice(5, 10)) : null
  const showAll = useCallback(() => setAll(true), [])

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
              {shown.map((t, i) => (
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
                  <td>{dongFloor(t)}</td>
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
          {!all && trades.length > FIRST_ROWS && (
            <button type="button" className="btn secondary more" onClick={showAll}>
              전체 {trades.length.toLocaleString('ko-KR')}건 보기
            </button>
          )}
        </>
      )}
    </div>
  )
}
