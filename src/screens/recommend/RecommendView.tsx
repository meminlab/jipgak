/**
 * 내 단지 탭 "추천"(BANB-128, 명세 A2 v4, 시안 BANB-125 B안).
 *   설정 없음 → 시작 카드(조건 고르기 / 건너뛰고 시장 지표 순으로 보기)
 *   설정 있음 → 결과: 요약 줄 + 우선순위 칩 + 카드 100개 + 뺀 단지 · 시장 지표란? · 고지 · 설정 지우기
 * 계산은 서버(recommend_complexes), 예산 한도·출퇴근 구·칩 문구는 lib/recommend 의 순수 함수, 저장소는 lib/repo 만 쓴다.
 * 칩을 끄거나 순서를 바꾸면 바로 다시 계산하고(0.3초 모아서) user_preferences 에 저장한다(0.8초 모아서).
 */
import { ChartColumn, ChevronRight, EyeOff, FileSearch, Info, LoaderCircle, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState } from '../../components/ui'
import type { AreaUnit } from '../../lib/areaUnit'
import { isProfileReady, type BuyerProfile } from '../../lib/calc/engine'
import { buildPolicy, lookup, type Policy } from '../../lib/calc/policy'
import { groupRegions, shortSido, type SigunguRow } from '../../lib/map/regions'
import { buyerProfileOf, fundsSummary, type FundsData } from '../../lib/myFunds'
import { budgetLimits } from '../../lib/recommend/budget'
import { DEFAULT_SCORING, parseScoring, resultCount, type RecommendResult } from '../../lib/recommend/card'
import { commuteLine, commuteNotices, commuteTargets, hasGuOnlyTransit, isTopCard, topComplexIds, type CommuteTarget } from '../../lib/recommend/commute'
import {
  activeCommuters,
  budgetFloor,
  effectivePrefs,
  emptySettings,
  excludeComplex,
  fewResultsLine,
  filterSummary,
  isPriceApplied,
  MAX_EXCLUDED,
  movePref,
  recommendParams,
  regionsLine,
  restoreComplex,
  setPrefOn,
  togglePref,
  WHO_LABEL,
  type PrefKey,
  type RecommendSettings,
} from '../../lib/recommend/settings'
import { kstToday } from '../../lib/regulation'
import {
  deleteRecommendSettings,
  fetchAdjacency,
  fetchComplexNames,
  fetchFunds,
  fetchPolicyRules,
  fetchRecommend,
  fetchRecommendSettings,
  fetchSigunguCodes,
  fetchStations,
  saveRecommendSettings,
} from '../../lib/repo'
import Questions, { type GeoData } from './Questions'
import { ClearSheet, ExcludedSheet, OrderSheet, PriorityChips, ResultCard } from './ResultParts'
import { useCommuteLookup } from './useCommute'
import { umdsOf } from './umds'

interface Props {
  userId: string
  unit: AreaUnit
  onOpenDetail: (complexId: number, areaTypeId: number) => void
  onOpenConditions: () => void
}

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T; key: string }

const SAVE_MS = 800
const FETCH_MS = 300

export default function RecommendView({ userId, unit, onOpenDetail, onOpenConditions }: Props) {
  const [today] = useState(() => kstToday())
  const todayYear = Number(today.slice(0, 4))
  const [settings, setSettingsState] = useState<RecommendSettings | null | undefined | 'error'>(undefined)
  const [retry, setRetry] = useState(0)
  const [policyRows, setPolicyRows] = useState<Awaited<ReturnType<typeof fetchPolicyRules>> | null | undefined>(undefined)
  const [funds, setFunds] = useState<FundsData | null | undefined>(undefined)
  const [sigungus, setSigungus] = useState<SigunguRow[] | null | undefined>(undefined)
  const [geoRaw, setGeoRaw] = useState<{ stations: Awaited<ReturnType<typeof fetchStations>>; adjacency: Record<string, string[]> } | null | undefined>(undefined)
  /** 질문 화면 열림(false = 닫힘, 'price' = 금액 위치로 스크롤해서 열기) */
  const [asking, setAsking] = useState<boolean | 'price'>(false)
  const [result, setResult] = useState<Load<RecommendResult>>({ state: 'loading' })
  const [sheet, setSheet] = useState<'order' | 'excluded' | 'clear' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [clearing, setClearing] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  const [excludedNames, setExcludedNames] = useState<{ id: number; name: string; place: string }[] | null | 'error'>(null)

  // 처음 한 번: 설정 · 설정값 · 내 자금 · 시군구 · 역/인접 정적 파일
  useEffect(() => {
    let alive = true
    fetchRecommendSettings()
      .then((s) => alive && setSettingsState(s))
      .catch(() => alive && setSettingsState('error'))
    return () => {
      alive = false
    }
  }, [retry])
  useEffect(() => {
    let alive = true
    fetchPolicyRules()
      .then((r) => alive && setPolicyRows(r))
      .catch(() => alive && setPolicyRows(null))
    fetchFunds()
      .then((d) => alive && setFunds(d))
      .catch(() => alive && setFunds(null))
    fetchSigunguCodes()
      .then((r) => alive && setSigungus(r))
      .catch(() => alive && setSigungus(null))
    Promise.all([fetchStations(), fetchAdjacency()])
      .then(([stations, adjacency]) => alive && setGeoRaw({ stations, adjacency }))
      .catch(() => alive && setGeoRaw(null))
    return () => {
      alive = false
    }
  }, [retry])

  const policy = useMemo<Policy | null | undefined>(() => {
    if (policyRows === undefined) return undefined
    if (policyRows === null) return null
    try {
      return buildPolicy(policyRows, today)
    } catch {
      return null
    }
  }, [policyRows, today])
  const scoring = useMemo(() => (policy ? parseScoring(lookup(policy, 'recommend.scoring', { isCapital: false, isRegulated: false })) : DEFAULT_SCORING), [policy])
  const profile = useMemo<BuyerProfile | null | undefined>(() => buyerProfileOf(funds, policy), [funds, policy])
  const ready = isProfileReady(profile ?? null)
  const budget = useMemo(() => {
    if (!ready || !policy || !sigungus) return null
    const collected = sigungus.filter((r) => r.is_collected && r.is_active).map((r) => ({ code: r.code, isCapital: r.is_capital_area }))
    try {
      return budgetLimits(policy, profile as BuyerProfile, collected)
    } catch {
      return null
    }
  }, [ready, policy, profile, sigungus])

  /** "내 예산의 70%부터" 칩 값: 내 자금 카드의 수도권 규제 최대 금액 × 0.7(5천만 내림). 자금 미입력이면 null */
  const floor = useMemo(() => {
    if (!funds || !policy) return null
    try {
      return budgetFloor(fundsSummary(funds, policy).regulated?.price ?? null)
    } catch {
      return null
    }
  }, [funds, policy])

  const geo = useMemo<GeoData | null>(() => {
    if (!geoRaw || !sigungus) return null
    const place = new Map(sigungus.map((r) => [r.code, { sido: shortSido(r.sido_name), name: r.sigungu_name }]))
    return {
      stations: new Map(geoRaw.stations.map((s) => [s.id, s])),
      stationList: geoRaw.stations,
      adjacency: geoRaw.adjacency,
      groups: groupRegions(sigungus),
      place,
    }
  }, [geoRaw, sigungus])
  const geoSettled = geoRaw !== undefined && sigungus !== undefined
  const emptyGeo = useMemo(() => ({ stations: new Map(), adjacency: {} }), [])

  // ---- 저장(모아서) ----
  const saveTimer = useRef<number | null>(null)
  const pending = useRef<RecommendSettings | null>(null)
  const flush = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = null
    const s = pending.current
    pending.current = null
    if (s) saveRecommendSettings(userId, s).catch(() => setToast('설정을 저장하지 못했어요. 다시 열면 이전 설정으로 보여요.'))
  }, [userId])
  useEffect(() => flush, [flush]) // 화면을 떠날 때 남은 저장
  const update = useCallback(
    (next: RecommendSettings, now = false) => {
      setSettingsState(next)
      pending.current = next
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      if (now) flush()
      else saveTimer.current = window.setTimeout(flush, SAVE_MS)
    },
    [flush],
  )

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(null), 3000)
    return () => window.clearTimeout(id)
  }, [toast])

  // ---- 계산 ----
  const s = settings && settings !== 'error' ? settings : null
  const budgetApplied = s?.priceMax === 'budget' && budget !== null
  const params = useMemo(() => {
    if (!s) return null
    // 출퇴근이 있으면 역·인접 표가 필요(실패하면 출퇴근 없이 계산)
    if (activeCommuters(s).length > 0 && !geoSettled) return null
    if (s.priceMax === 'budget' && (policy === undefined || funds === undefined || sigungus === undefined)) return null
    return recommendParams(s, budget, geo?.stations ?? emptyGeo.stations, geo?.adjacency ?? emptyGeo.adjacency)
  }, [s, geoSettled, policy, funds, sigungus, budget, geo, emptyGeo])
  const paramsKey = params ? JSON.stringify(params) : null
  const seq = useRef(0)
  const firstFetch = useRef(true)
  useEffect(() => {
    if (!paramsKey || !params) return
    const id = ++seq.current
    const run = () => {
      setResult((cur) => (cur.state === 'ready' ? cur : { state: 'loading' }))
      fetchRecommend(params)
        .then((data) => id === seq.current && setResult({ state: 'ready', data, key: paramsKey }))
        .catch(() => id === seq.current && setResult({ state: 'error' }))
    }
    if (firstFetch.current) {
      firstFetch.current = false
      run()
      return
    }
    const t = window.setTimeout(run, FETCH_MS)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- paramsKey 가 params 의 값
  }, [paramsKey, retry])
  /** 보이는 결과가 지금 조건보다 예전 것(칩을 바꾼 직후) */
  const busy = result.state === 'ready' && paramsKey !== null && result.key !== paramsKey

  const countOf = useCallback(
    (draft: RecommendSettings) =>
      fetchRecommend(recommendParams({ ...draft, order: [], excluded: [] }, budget, emptyGeo.stations, emptyGeo.adjacency)).then((r) => r.candidates),
    [budget, emptyGeo],
  )

  // ---- 출퇴근 시간(위 5곳 카드, BANB-134) — 순위·점수와 무관하게 표시만 ----
  const targets = useMemo<CommuteTarget[]>(() => (s ? commuteTargets(s) : []), [s])
  const shownItems = useMemo(
    () => (result.state === 'ready' && s ? result.data.items.filter((it) => !s.excluded.includes(it.complexId)) : []),
    [result, s],
  )
  const commuteLookup = useCommuteLookup(topComplexIds(shownItems), targets)
  /** 동 근무지 이름(키 → 이름, 못 찾으면 '') */
  const [dongNames, setDongNames] = useState<Record<string, string>>({})
  useEffect(() => {
    let alive = true
    for (const t of targets) {
      if ('station' in t.work || t.key in dongNames) continue
      const { sigungu, umd } = t.work
      umdsOf(sigungu)
        .then((list) => alive && setDongNames((cur) => ({ ...cur, [t.key]: list.find((u) => u.code === umd)?.name ?? '' })))
        .catch(() => alive && setDongNames((cur) => ({ ...cur, [t.key]: '' })))
    }
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 대상이 바뀔 때만 이름을 찾는다
  }, [targets])

  // ---- 뺀 단지 시트 ----
  useEffect(() => {
    if (sheet !== 'excluded' || !s) return
    let alive = true
    setExcludedNames(null)
    fetchComplexNames(s.excluded)
      .then((rows) => {
        if (!alive) return
        const byId = new Map(rows.map((r) => [r.id, r]))
        setExcludedNames(
          s.excluded.map((id) => {
            const r = byId.get(id)
            const p = r && geo?.place.get(r.sigungu_code)
            return { id, name: r?.name ?? '사라진 단지', place: r ? `${p ? `${p.sido} ${p.name}` : r.sigungu_code}${r.umd_name ? ` ${r.umd_name}` : ''}` : '' }
          }),
        )
      })
      .catch(() => alive && setExcludedNames('error'))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 시트를 열 때만 읽는다
  }, [sheet])

  // ---- 화면 ----
  if (settings === undefined) {
    return (
      <p className="loading" role="status">
        추천 설정을 불러오는 중이에요…
      </p>
    )
  }
  if (settings === 'error') {
    return (
      <div className="card">
        <EmptyState icon={<RefreshCw size={20} />} title="추천 설정을 불러오지 못했어요">
          연결을 확인하고 다시 시도해 주세요.
        </EmptyState>
        <button type="button" className="btn secondary" onClick={() => setRetry((n) => n + 1)}>
          다시 시도
        </button>
      </div>
    )
  }

  const questions = asking && (
    <Questions
      initial={s ?? emptySettings()}
      seedMoney={ready ? (profile as BuyerProfile).seedMoney : null}
      budgetFloor={floor}
      focus={asking === 'price' ? 'price' : undefined}
      geo={geo}
      countOf={countOf}
      onOpenConditions={() => {
        setAsking(false)
        onOpenConditions()
      }}
      onClose={() => setAsking(false)}
      onDone={(next) => {
        setAsking(false)
        update(next, true)
      }}
    />
  )

  if (s === null) {
    return (
      <>
        <div className="card rc-intro">
          <h2>
            내 조건으로
            <br />
            단지를 줄 세워 볼까요?
          </h2>
          <p className="rc-lead">세 가지만 고르면 조건에 맞는 단지를 기준대로 줄 세워 보여 드려요. 모두 건너뛰어도 돼요.</p>
          <ol className="rc-steps">
            <li>
              <span className="rq-num num">1</span>
              <span>
                거르기
                <small>평형 · 세대수 · 금액 범위</small>
              </span>
            </li>
            <li>
              <span className="rq-num num">2</span>
              <span>
                출퇴근 <em>(선택)</em>
                <small>최대 2명 · 근무지 근처 역 또는 구</small>
              </span>
            </li>
            <li>
              <span className="rq-num num">3</span>
              <span>
                중요한 순서 <em>(선택)</em>
                <small>역세권 · 학군 · 선호 지역 · 출퇴근</small>
              </span>
            </li>
          </ol>
          <button type="button" className="btn primary" onClick={() => setAsking(true)}>
            조건 고르기
          </button>
          <button type="button" className="btn text" onClick={() => update(emptySettings(), true)}>
            건너뛰고 시장 지표 순으로 보기
          </button>
        </div>
        {questions}
      </>
    )
  }

  const prefs = params?.p_prefs ?? effectivePrefs(s)
  const commuters = activeCommuters(s).map((c) => ({
    who: c.who,
    place: geo && c.work ? ('station' in c.work ? (geo.stations.get(c.work.station)?.name ?? '') : (geo.place.get(c.work.sigungu)?.name ?? '')) : '',
  }))
  // 카드 설명은 구 기준("나 강남구 옆 구 60")
  const commuterGu = activeCommuters(s).map((c) => {
    const code = geo && c.work ? ('station' in c.work ? geo.stations.get(c.work.station)?.sigungu : c.work.sigungu) : undefined
    return { who: c.who, place: (code && geo?.place.get(code)?.name) || '' }
  })
  const describe = (k: PrefKey) => {
    if (k === 'commute') return commuters.map((c) => `${WHO_LABEL[c.who]} ${c.place}`).join(' · ')
    if (k === 'region') return regionsLine(s.regions.map((c) => geo?.place.get(c)?.name ?? c)) || '구를 골라야 반영돼요'
    if (k === 'station') return '가까운 역까지 걸어서 몇 분인지'
    return '초등학교 거리 · 1km 안 학원 수'
  }
  const data = result.state === 'ready' ? result.data : null
  const items = shownItems
  // 결과 머리 요약 N개 = 뺀 단지를 제외한 후보 수(BANB-140). 적은 결과 안내 줄도 같은 수
  const n = data ? resultCount(data.candidates, data.items.length, items.length, scoring.limit) : null
  const placeName = (t: CommuteTarget) => ('station' in t.work ? (geo?.stations.get(t.work.station)?.name ?? null) : dongNames[t.key] || null)
  const namesReady = targets.every((t) => 'station' in t.work || t.key in dongNames)
  const commuteOf = (index: number, complexId: number) => {
    if (!isTopCard(index) || !commuteLookup.watches(complexId)) return undefined
    const line = commuteLine(commuteLookup.cellsFor(complexId), targets, placeName)
    return line?.kind === 'text' && !namesReady ? ({ kind: 'loading' } as const) : line
  }
  const notices =
    result.state === 'ready' && items.length > 0
      ? commuteNotices({ targets: targets.length, guOnly: hasGuOnlyTransit(s), limited: commuteLookup.limited, night: commuteLookup.night })
      : []
  // 적은 결과 안내(BANB-138·149): 세대수 또는 금액 거르기가 켜져 있고 요약 N개가 1~9개
  const priceOn = isPriceApplied(s, budgetApplied)
  const fewLine = n !== null ? fewResultsLine(s.minHouseholds, priceOn, n) : null
  const changeHouseholds = (
    <button type="button" className="linkbtn brand" onClick={() => setAsking(true)}>
      세대수 바꾸기
    </button>
  )
  const changePrice = (
    <button type="button" className="linkbtn brand" onClick={() => setAsking('price')}>
      금액 범위 바꾸기
    </button>
  )
  const metricsDate = data?.metricsAt ? new Date(new Date(data.metricsAt).getTime() + 9 * 3600_000).toISOString().slice(0, 10) : null

  const exclude = (complexId: number) => {
    const r = excludeComplex(s, complexId)
    if (r.full) {
      setToast(`뺀 단지는 ${MAX_EXCLUDED}곳까지예요`)
      return
    }
    update(r.next)
  }

  return (
    <div className="rc-results">
      <aside className="rc-side">
        <div className="rc-summary">
          <p className="num">
            {n !== null ? <b>{n.toLocaleString('ko-KR')}개</b> : <b>…</b>} · {filterSummary(s, budgetApplied)}
          </p>
          <button type="button" className="linkbtn brand rc-again" onClick={() => setAsking(true)}>
            <SlidersHorizontal aria-hidden size={18} strokeWidth={1.75} /> 조건 다시 고르기
          </button>
        </div>
        {fewLine && (
          <div className="rc-banner rc-few" role="status">
            <span className="num">{fewLine.text}</span>
            <span className="rc-few-btns">
              {fewLine.households && changeHouseholds}
              {fewLine.price && changePrice}
            </span>
          </div>
        )}
        {s.priceMax === 'budget' && profile !== undefined && !ready && (
          <div className="rc-banner">
            <span>내 자금을 넣으면 예산 안 단지만 보여 드려요</span>
            <button type="button" className="linkbtn brand" onClick={onOpenConditions}>
              내 자금 입력 ›
            </button>
          </div>
        )}
        <PriorityChips
          s={s}
          onToggle={(k) => update(togglePref(s, k))}
          onMove={(from, to) => update(movePref(s, from, to))}
          onOpenOrder={() => setSheet('order')}
        />
        {geoRaw === null && activeCommuters(s).length > 0 && <p className="notice">역·구 목록을 불러오지 못해 출퇴근 없이 줄 세웠어요.</p>}
      </aside>

      <div className="rc-main">
        {result.state === 'error' ? (
          <div className="card">
            <EmptyState icon={<RefreshCw size={20} />} title="결과를 불러오지 못했어요">
              연결을 확인하고 다시 시도해 주세요. 고른 조건은 그대로 있어요.
            </EmptyState>
            <button type="button" className="btn secondary" onClick={() => setRetry((x) => x + 1)}>
              다시 시도
            </button>
          </div>
        ) : result.state === 'loading' ? (
          <>
            <p className="loading rc-loading" role="status">
              <LoaderCircle aria-hidden size={18} className="spin" /> 줄 세우는 중이에요…
            </p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="lcard rc-skel" aria-hidden>
                <i />
                <i />
                <i />
                <span>
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            ))}
          </>
        ) : items.length === 0 ? (
          <div className="card">
            <EmptyState icon={<FileSearch size={20} />} title="조건에 맞는 단지가 없어요">
              평형을 넓히거나 금액 범위를 바꿔 보세요.
              <br />
              지금: {filterSummary(s, budgetApplied)}
            </EmptyState>
            <button type="button" className="btn secondary" onClick={() => setAsking(true)}>
              조건 다시 고르기
            </button>
            {(s.minHouseholds > 0 || priceOn) && (
              <div className="rc-empty-hh">
                {s.minHouseholds > 0 && changeHouseholds}
                {priceOn && changePrice}
              </div>
            )}
          </div>
        ) : (
          <>
            {busy && (
              <p className="loading rc-loading" role="status">
                <LoaderCircle aria-hidden size={18} className="spin" /> 줄 세우는 중이에요…
              </p>
            )}
            <ul className={busy ? 'lcards rc-cards busy' : 'lcards rc-cards'}>
              {items.map((it, i) => (
                <li key={it.id}>
                  <ResultCard
                    it={it}
                    prefs={prefs}
                    commuters={commuterGu}
                    marketCandidates={data!.marketCandidates}
                    scoring={scoring}
                    unit={unit}
                    todayYear={todayYear}
                    place={geo?.place.get(it.sigunguCode)?.name ?? ''}
                    commute={commuteOf(i, it.complexId)}
                    onOpenDetail={() => onOpenDetail(it.complexId, it.id)}
                    onExclude={() => exclude(it.complexId)}
                  />
                </li>
              ))}
            </ul>
          </>
        )}

        {s.excluded.length > 0 && (
          <button type="button" className="card rc-exrow" onClick={() => setSheet('excluded')}>
            <EyeOff aria-hidden size={20} strokeWidth={1.75} />
            <b className="num">뺀 단지 {s.excluded.length}곳</b>
            <span className="caption">보기 · 되돌리기</span>
            <ChevronRight aria-hidden size={18} strokeWidth={1.75} />
          </button>
        )}

        <section className="card rc-about" aria-labelledby="rc-about-h">
          <h3 id="rc-about-h">
            <ChartColumn aria-hidden size={18} strokeWidth={1.75} /> 시장 지표란?
          </h3>
          <p className="caption">후보 단지 안에서 세 가지를 비교한 백분위예요. 점수가 높다고 오른다는 뜻은 아니에요.</p>
          <p className="caption">
            세 항목 중 2개 이상 값이 있는 단지만 점수를 매겨요. {scoring.turnoverMinHouseholds.toLocaleString('ko-KR')}세대 미만 단지는 회전율을 빼요.
          </p>
          <dl>
            <dt>가격 방어 · 지금 가격 ÷ 전고점</dt>
            <dd>
              높으면 고점 근처를 지키는 단지예요. <span>다만 이미 많이 올라 있을 수 있어요.</span>
            </dd>
            <dt>거래 회전율 · 12개월 거래 ÷ 세대수</dt>
            <dd>
              높으면 사고팔기 쉬워요. <span>다만 거래가 몰린 시기의 영향을 받아요.</span>
            </dd>
            <dt>주변 시설 · 초등학교 · 병원 · 마트 · 공원</dt>
            <dd>
              가까울수록 높아요. <span>직선거리 기준 추정이에요.</span>
            </dd>
          </dl>
          <p className="caption">
            ‘거래 적음’은 최근 12개월 거래가 {scoring.thinMinTrades}건 미만이라 가격 방어를 빼고 계산했다는 뜻이에요. 전세가율은 점수에 넣지 않고 표시만 해요. 7년보다 오래된
            전고점에는 직거래가 섞여 있을 수 있어요.
          </p>
        </section>

        <p className="disclaimer">
          <Info aria-hidden size={16} strokeWidth={1.75} />
          <span>기준대로 줄 세운 결과예요. 가격 상승 예측이나 매수 권유가 아니에요. 직거래·해제 거래는 빼고 계산했어요.</span>
        </p>
        <p className="caption rc-source">
          출처: 국토교통부 실거래가 · 공공데이터포털(도시철도역사·초중등학교·도시공원·상가정보·대규모점포)
          {metricsDate && ` · 기준일 ${metricsDate}`}
        </p>
        {notices.length > 0 && (
          <div className="rc-notes">
            {notices.map((t) => (
              <p key={t} className="caption">
                {t}
              </p>
            ))}
          </div>
        )}
        <button type="button" className="linkbtn rc-clear" onClick={() => setSheet('clear')}>
          내 추천 설정 지우기
        </button>
      </div>

      {sheet === 'order' && (
        <OrderSheet
          s={s}
          canCommute={activeCommuters(s).length > 0}
          describe={describe}
          onSet={(k, on) => update(setPrefOn(s, k, on))}
          onMove={(from, to) => update(movePref(s, from, to))}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'excluded' && (
        <ExcludedSheet
          items={excludedNames}
          onRestore={(id) => {
            update(restoreComplex(s, id))
            setExcludedNames((cur) => (Array.isArray(cur) ? cur.filter((c) => c.id !== id) : cur))
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'clear' && (
        <ClearSheet
          busy={clearing.busy}
          error={clearing.error}
          onClose={() => setSheet(null)}
          onConfirm={() => {
            setClearing({ busy: true, error: null })
            pending.current = null
            if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
            deleteRecommendSettings(userId)
              .then(() => {
                setClearing({ busy: false, error: null })
                setSheet(null)
                firstFetch.current = true
                setResult({ state: 'loading' })
                setSettingsState(null)
              })
              .catch(() => setClearing({ busy: false, error: '지우지 못했어요. 다시 시도해 주세요.' }))
          }}
        />
      )}
      {toast && (
        <div className="rc-toast-wrap">
          <p className="cmp-toast" role="status">
            <span>{toast}</span>
          </p>
        </div>
      )}
      {questions}
    </div>
  )
}
