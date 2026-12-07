/**
 * 지도·지역 조회 화면(명세 2절 지도, 시나리오 3, 시안 1-map).
 * - 카카오맵 + 화면 안 단지 마커(area_types 요약값만) + 축척별 클러스터
 * - 지역 선택(시·도 > 시·군·구 > 동)
 * - 필터(BANB-93 상세 필터 시트): 칩 줄 [저장 N] [초기화] [켜진 조건 요약…] [필터 N] [평|㎡]. 시트 [N곳 보기]로 적용, 마지막 설정은 기기에 저장
 * - 저장한 조건(BANB-84 S2): 칩 줄 맨 앞 [저장 N] → 별도 시트. 불러오면 필터를 통째로 바꾸고 기기 저장값도 바꾼다
 * - 좌표 없는 단지는 마커에서 뺀다(지역을 고르면 뺀 수를 안내).
 * - 규제 레이어(BANB-106 R2): 오른쪽 [규제] 버튼(현재 위치 버튼 위)으로 켜고 끔, 기기에 저장. 켜면 시군구 면(규제 = 채움,
 *   토허 = 실선, 확인 중 = 점선)과 범례(칩 줄 아래 왼쪽). 경계 파일은 처음 켤 때 한 번만 받는다.
 */
import { Bookmark, Info, Layers, LoaderCircle, LocateFixed, MapPinOff, Search, SlidersHorizontal, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState, UnitToggle } from '../components/ui'
import { computeNeed, isProfileReady } from '../lib/calc/engine'
import { buildPolicy, regionOf, type Policy } from '../lib/calc/policy'
import { CLUSTER_RADIUS_PX, greedyCluster, shouldCluster, type ScreenPoint } from '../lib/map/cluster'
import { boundsOf, countMissingCoords, groupRegions, regionAddress, type Bounds, type SidoGroup } from '../lib/map/regions'
import {
  activeCount,
  ageSummary,
  applyMapFilter,
  buildingCoverageSummary,
  floorAreaRatioSummary,
  gapSummary,
  jeonseRatioSummary,
  rentYieldSummary,
  bucketSummary,
  clusterCounts,
  DEFAULT_FILTER,
  effectiveFilter,
  hallwaySummary,
  heatingSummary,
  householdSummary,
  isFilterOn,
  kstYear,
  manyUnknown,
  parkingSummary,
  priceSummary,
  unknownCounts,
  type MapFilter,
} from '../lib/map/filter'
import type { ComplexSummary, ComplexView, Judge } from '../lib/map/summary'
import { geocode, loadKakaoMaps, type KakaoMaps, type KCustomOverlay, type KMap } from '../lib/kakaoMap'
import { legendItems, regulationShapes, warnOnce, type Boundaries, type MapLayers } from '../lib/map/regulationLayer'
import { budgetLine, buyerProfileOf, fundsSummary, type FundsData, type FundsSummary } from '../lib/myFunds'
import { loadSaved, loadedNotice } from '../lib/map/savedFilters'
import { isGuardedMapClick } from '../lib/map/tap'
import { loadMapFilter, loadMapLayers, saveMapFilter, saveMapLayers } from '../lib/prefs'
import { kstToday, regulationOf } from '../lib/regulation'
import { fetchComplexesInBounds, fetchFunds, fetchPolicyRules, fetchRegulationBoundaries, fetchSigunguCodes } from '../lib/repo'
import { useCompareOptional } from './compare/compareCtx'
import ComplexSheet from './map/ComplexSheet'
import FilterSheet, { type FilterSection, type SheetEval } from './map/FilterSheet'
import { clusterElement, lastOverlayTapAt, markerElement } from './map/overlays'
import RegionPicker, { type RegionChoice } from './map/RegionPicker'
import SavedFiltersSheet from './map/SavedFiltersSheet'
import useSavedFilters from './map/useSavedFilters'
import RegulationSheet, { Swatch } from './RegulationSheet'
import useAreaUnit from './useAreaUnit'

/** 처음 위치: 서울시청, 레벨 6 */
const START = { lat: 37.5665, lng: 126.978, level: 6 }
/** 이보다 넓게 보면(레벨이 크면) 단지를 읽지 않는다 */
const MAX_FETCH_LEVEL = 8
/** 한 화면에서 읽는 단지 상한 */
const MAX_ROWS = 3000
const EMPTY: ComplexSummary[] = []

type Sdk = { state: 'loading' } | { state: 'error' } | { state: 'ready'; maps: KakaoMaps }
type Base =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; policy: Policy | null; groups: SidoGroup[]; capital: Map<string, boolean> }
type Fetch =
  | { state: 'idle' }
  | { state: 'zoomOut' }
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; truncated: boolean }

interface Viewport {
  bounds: Bounds
  level: number
}

function todayIso(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

interface Props {
  kakaoKey: string | null
  /** 지도 탭이 보이는지(숨겨져 있다 돌아오면 크기 재계산·내 조건 다시 읽기) */
  active: boolean
  onOpenConditions: () => void
  /** 요약 시트에서 단지 상세 열기(QA C-13). areaTypeId = 시트에 보이던 평형 */
  onOpenDetail: (complexId: number, areaTypeId: number | null) => void
  userId: string
  /** 스크랩이 바뀌면 알린다(BANB-70) */
  onScrapChange: () => void
}

export default function MapScreen({ kakaoKey, active, onOpenConditions, onOpenDetail, userId, onScrapChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<KMap | null>(null)
  const overlaysRef = useRef<KCustomOverlay[]>([])
  const [sdk, setSdk] = useState<Sdk>({ state: 'loading' })
  const [base, setBase] = useState<Base>({ state: 'loading' })
  const [baseRetry, setBaseRetry] = useState(0)
  /** 소득·대출 조건 + 자산 + 대출. 오류면 null(예산 판정 안 함) */
  const [funds, setFunds] = useState<FundsData | null>(null)
  const [viewport, setViewport] = useState<Viewport | null>(null)
  /** 마지막으로 읽어 온 단지(새로 읽는 동안에도 이전 마커를 유지) */
  const [loaded, setLoaded] = useState<ComplexSummary[]>([])
  /** 어떤 요청(viewport·retry)에 대한 결과인지 함께 둬서 "읽는 중"을 파생한다 */
  const [result, setResult] = useState<{ vp: Viewport; retry: number; ok: boolean; truncated: boolean } | null>(null)
  const [fetchRetry, setFetchRetry] = useState(0)
  const [filter, setFilterState] = useState<MapFilter>(loadMapFilter)
  /** 상세 필터 시트: 닫힘 null / 열림(스크롤할 항목, 없으면 맨 위) */
  const [filterOpen, setFilterOpen] = useState<{ section: FilterSection | null } | null>(null)
  const saved = useSavedFilters(userId)
  const [savedOpen, setSavedOpen] = useState(false)
  const [unit, setUnit] = useAreaUnit()
  /** 지도 탭이 다시 보일 때마다 올려 요약 시트가 스크랩 상태(☆)를 다시 읽게 한다(BANB-76) */
  const [shownSeq, setShownSeq] = useState(0)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // 하단 시트(요약·조건 없음) 실제 높이 → 현재 위치 버튼을 시트 위 12px 에 둔다(배지 줄로 시트 높이가 바뀜, BANB-105)
  const [sheetEl, setSheetEl] = useState<HTMLElement | null>(null)
  const [sheetH, setSheetH] = useState<number | null>(null)
  useEffect(() => {
    if (!sheetEl) return
    // observe 직후 첫 알림이 오므로 여기서 바로 재지 않는다
    const ro = new ResizeObserver(() => setSheetH(sheetEl.offsetHeight))
    ro.observe(sheetEl)
    return () => ro.disconnect()
  }, [sheetEl])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [region, setRegion] = useState<RegionChoice | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // 규제 레이어(BANB-106). 경계 결과는 어떤 시도(retry)에 대한 것인지 함께 둬서 "받는 중"을 파생한다
  const [layers, setLayers] = useState<MapLayers>(loadMapLayers)
  const regOn = layers.regulation
  const [bndResult, setBndResult] = useState<{ retry: number; data: Boundaries | null } | null>(null)
  const [bndRetry, setBndRetry] = useState(0)
  const boundaries = bndResult?.data ?? null
  const bndState: 'off' | 'loading' | 'error' | 'ready' = !regOn
    ? 'off'
    : boundaries
      ? 'ready'
      : bndResult && bndResult.retry === bndRetry
        ? 'error'
        : 'loading'
  const [regSheetOpen, setRegSheetOpen] = useState(false)
  /** 입주년차(N년차) 기준 연도 = 한국 시간 올해(BANB-92 Q 답). 요약 시트 표시와 필터 판정이 같은 값을 쓴다 */
  const todayYear = kstYear()

  // 1) SDK + 지도 생성
  useEffect(() => {
    if (!kakaoKey) return
    let alive = true
    loadKakaoMaps(kakaoKey)
      .then((maps) => alive && setSdk({ state: 'ready', maps }))
      .catch(() => alive && setSdk({ state: 'error' }))
    return () => {
      alive = false
    }
  }, [kakaoKey])

  useEffect(() => {
    if (sdk.state !== 'ready' || !containerRef.current || mapRef.current) return
    const { maps } = sdk
    const map = new maps.Map(containerRef.current, { center: new maps.LatLng(START.lat, START.lng), level: START.level })
    mapRef.current = map
    const onIdle = () => {
      const b = map.getBounds()
      const sw = b.getSouthWest()
      const ne = b.getNorthEast()
      setViewport({
        bounds: { sw: { lat: sw.getLat(), lng: sw.getLng() }, ne: { lat: ne.getLat(), lng: ne.getLng() } },
        level: map.getLevel(),
      })
    }
    const onClick = () => {
      // 마커·클러스터 탭이 지도까지 전달돼 생긴 click 이면 선택을 풀지 않는다(BANB-91)
      if (isGuardedMapClick(lastOverlayTapAt(), Date.now())) return
      setSelectedId(null)
    }
    maps.event.addListener(map, 'idle', onIdle)
    maps.event.addListener(map, 'click', onClick)
    onIdle()
    return () => {
      maps.event.removeListener(map, 'idle', onIdle)
      maps.event.removeListener(map, 'click', onClick)
    }
  }, [sdk])

  // 탭이 다시 보이면 지도 크기 재계산
  useEffect(() => {
    if (active) mapRef.current?.relayout()
  }, [active])
  // 탭이 다시 보이면 시트 ☆ 다시 읽기(렌더 중 이전 값과 비교 — effect 안 setState 대신)
  const [wasActive, setWasActive] = useState(active)
  if (active !== wasActive) {
    setWasActive(active)
    if (active) setShownSeq((n) => n + 1)
  }

  // 2) 설정값·지역 목록(1회), 내 조건(탭이 보일 때마다 — 내 조건 화면에서 바꾼 값을 반영)
  useEffect(() => {
    let alive = true
    Promise.all([fetchPolicyRules(), fetchSigunguCodes()])
      .then(([rules, codes]) => {
        if (!alive) return
        let policy: Policy | null = null
        try {
          policy = buildPolicy(rules, todayIso())
        } catch {
          policy = null // 설정값이 비면 판정 없이 지도만 보여준다
        }
        setBase({
          state: 'ready',
          policy,
          groups: groupRegions(codes),
          capital: new Map(codes.map((c) => [c.code, c.is_capital_area])),
        })
      })
      .catch(() => alive && setBase({ state: 'error' }))
    return () => {
      alive = false
    }
  }, [baseRetry])

  useEffect(() => {
    if (!active) return
    let alive = true
    fetchFunds()
      .then((d) => alive && setFunds(d))
      .catch(() => alive && setFunds(null))
    return () => {
      alive = false
    }
  }, [active])

  // 3) 화면 안 단지 읽기
  useEffect(() => {
    if (!viewport || viewport.level > MAX_FETCH_LEVEL) return
    const ctrl = new AbortController()
    const retry = fetchRetry
    fetchComplexesInBounds(viewport.bounds, { maxRows: MAX_ROWS, signal: ctrl.signal })
      .then(({ complexes: rows, truncated }) => {
        if (ctrl.signal.aborted) return
        setLoaded(rows)
        setResult({ vp: viewport, retry, ok: true, truncated })
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setResult({ vp: viewport, retry, ok: false, truncated: false })
      })
    return () => ctrl.abort()
  }, [viewport, fetchRetry])

  const zoomedOut = viewport !== null && viewport.level > MAX_FETCH_LEVEL
  const current = result && result.vp === viewport && result.retry === fetchRetry ? result : null
  const fetchState: Fetch = !viewport
    ? { state: 'idle' }
    : zoomedOut
      ? { state: 'zoomOut' }
      : current === null
        ? { state: 'loading' }
        : current.ok
          ? { state: 'ready', truncated: current.truncated }
          : { state: 'error' }
  const complexes = zoomedOut ? EMPTY : loaded

  // 4) 예산 판정
  const policy = base.state === 'ready' ? base.policy : null
  const profile = useMemo(() => buyerProfileOf(funds, policy) ?? null, [funds, policy])
  const profileReady = isProfileReady(profile)
  // 금액 시트 "내 예산까지" 옆 "규제 N · 비규제 M"(요약 카드와 같은 계산, BANB-84 S4)
  const fundsInfo = useMemo<FundsSummary | null>(() => {
    if (!policy || !funds) return null
    try {
      return fundsSummary(funds, policy)
    } catch {
      return null
    }
  }, [funds, policy])
  const judge = useMemo<Judge | null>(() => {
    if (!policy || !isProfileReady(profile) || base.state !== 'ready') return null
    const capital = base.capital
    return (c, a) =>
      computeNeed(policy, profile, regionOf(policy, c.sigunguCode, capital.get(c.sigunguCode) ?? true), a.latestPrice, a.exclusiveArea)
  }, [policy, profile, base])

  // 규제 배지·안내 시트(BANB-105). 오늘 = KST, 자정을 넘기면 다음 진입·새로고침 때 반영(QA Q8)
  const regulation = useMemo(() => regulationOf(policy), [policy])
  const regToday = kstToday()
  const placeOf = useMemo(() => {
    const m = new Map<string, string>()
    if (base.state === 'ready') for (const g of base.groups) for (const s of g.sigungus) m.set(s.code, `${g.short} ${s.name}`)
    return m
  }, [base])

  // 규제 레이어: 켜져 있고 아직 경계가 없으면 받는다(처음 켤 때 1회, 실패 후엔 다시 시도·다시 켜기 때)
  const hasBoundaries = boundaries !== null
  useEffect(() => {
    if (!regOn || hasBoundaries) return
    let alive = true
    const retry = bndRetry
    fetchRegulationBoundaries()
      .then((data) => alive && setBndResult({ retry, data }))
      .catch(() => alive && setBndResult({ retry, data: null }))
    return () => {
      alive = false
    }
  }, [regOn, hasBoundaries, bndRetry])

  const toggleRegulation = () => {
    const next: MapLayers = { ...layers, regulation: !regOn }
    setLayers(next)
    saveMapLayers(next)
    // 실패한 채로 껐다 켜면 다시 받는다(QA Q1). 끈 동안은 bndState 가 'off' 라 마지막 결과로 판단한다
    if (next.regulation && bndResult && !bndResult.data && bndResult.retry === bndRetry) setBndRetry((n) => n + 1)
  }

  // 목록에 있는데 경계가 없는 코드는 코드마다 한 번만 경고(QA L-E01)
  const [warnMissing] = useState(() => warnOnce())
  const regShapes = useMemo(
    () => (regOn && boundaries ? regulationShapes(regulation, boundaries, regToday, warnMissing) : []),
    [regOn, boundaries, regulation, regToday, warnMissing],
  )
  const legend = useMemo(() => legendItems(regulation, regToday), [regulation, regToday])

  // 5) 필터(BANB-80). 내 조건이 없거나 계산이 실패하면 "내 예산까지"는 적용하지 않는다(S-04)
  const { visible, applied, calcFailed } = useMemo(() => {
    const run = (j: Judge | null) => {
      const f = effectiveFilter(filter, j !== null)
      return { visible: applyMapFilter(complexes, f, j, todayYear).views, applied: f }
    }
    try {
      return { ...run(judge), calcFailed: false }
    } catch {
      return { ...run(null), calcFailed: judge !== null }
    }
  }, [complexes, judge, filter, todayYear])
  const judged = judge !== null && !calcFailed
  const filterOn = isFilterOn(applied)
  const budgetFiltered = applied.priceMax === 'budget'
  const selected = visible.find((v) => v.complex.id === selectedId) ?? null
  // 비교함(BANB-112): 마커 왼쪽 위 번호 점(그 단지의 가장 앞 열 번호). 요약 시트가 열리면 비교 바를 숨기고 안내를 시트 위로
  const cmp = useCompareOptional()
  const cmpItems = cmp?.items
  const cmpNoOf = useMemo(() => {
    const m = new Map<number, number>()
    cmpItems?.forEach((it, i) => !m.has(it.complexId) && m.set(it.complexId, i + 1))
    return m
  }, [cmpItems])
  const setCmpSheetH = cmp?.setMapSheetH
  const sheetOpenH = selected && sheetH !== null ? sheetH : null
  useEffect(() => {
    setCmpSheetH?.(sheetOpenH)
  }, [setCmpSheetH, sheetOpenH])

  const setFilter = useCallback((next: MapFilter) => {
    setFilterState(next)
    saveMapFilter(next)
  }, [])

  // 상세 필터 시트: 시트 값으로 [N곳 보기]·"미확인 N곳"·"미확인이 많아요"를 지도와 같은 함수로 계산(QA S-08).
  // 영역을 불러오는 중이거나 실패·축소면 null(엉뚱한 0 대신 "적용" — S-14)
  const fetchReady = fetchState.state === 'ready'
  const evaluate = useCallback(
    (draft: MapFilter): SheetEval | null => {
      if (!fetchReady) return null
      const run = (j: Judge | null): SheetEval => {
        const f = effectiveFilter(draft, j !== null)
        return {
          count: applyMapFilter(complexes, f, j, todayYear).views.length,
          unknown: unknownCounts(complexes, f, j, todayYear),
          many: manyUnknown(complexes, f, todayYear),
        }
      }
      try {
        return run(calcFailed ? null : judge)
      } catch {
        return run(null)
      }
    },
    [fetchReady, complexes, judge, calcFailed, todayYear],
  )

  // 5) 마커·클러스터 그리기
  useEffect(() => {
    const map = mapRef.current
    if (sdk.state !== 'ready' || !map || !viewport) return
    const { maps } = sdk
    for (const o of overlaysRef.current) o.setMap(null)
    const next: KCustomOverlay[] = []
    const byId = new Map(visible.map((v) => [v.complex.id, v]))
    const projection = map.getProjection()

    const addMarker = (v: ComplexView) => {
      const isSel = v.complex.id === selectedId
      const content = markerElement(v, isSel, { level: viewport.level, unit, cmpNo: cmpNoOf.get(v.complex.id) ?? null }, () => setSelectedId(v.complex.id))
      const o = new maps.CustomOverlay({
        position: new maps.LatLng(v.complex.lat, v.complex.lng),
        content,
        yAnchor: 1,
        zIndex: isSel ? 3 : v.inBudget ? 2 : 1,
        clickable: false, // true 면 마커 위에서 시작한 드래그가 막힌다(BANB-91). 탭은 bindTap 이 판정
      })
      o.setMap(map)
      next.push(o)
    }

    const pool = visible.filter((v) => v.complex.id !== selectedId)
    if (shouldCluster(viewport.level)) {
      const points: ScreenPoint[] = pool.map((v) => {
        const p = projection.containerPointFromCoords(new maps.LatLng(v.complex.lat, v.complex.lng))
        return { id: v.complex.id, x: p.x, y: p.y }
      })
      for (const c of greedyCluster(points, CLUSTER_RADIUS_PX)) {
        if (c.ids.length === 1) {
          addMarker(byId.get(c.ids[0])!)
          continue
        }
        const members = c.ids.map((id) => byId.get(id)!)
        const seed = members[0].complex // 기준점 위치에 그려 클러스터끼리 겹치지 않게
        const counts = clusterCounts(members)
        // "내 예산까지"로 거른 상태면 모두 예산 안이라 "예산 안 N"은 생략(기존 토글과 같음)
        const inBudget = judged && !budgetFiltered ? counts.inBudget : null
        const center = new maps.LatLng(seed.lat, seed.lng)
        const content = clusterElement(counts.count, inBudget, () => {
          map.setLevel(Math.max(1, viewport.level - 2), { anchor: center })
        })
        const o = new maps.CustomOverlay({ position: center, content, zIndex: 1, clickable: false })
        o.setMap(map)
        next.push(o)
      }
    } else {
      pool.forEach(addMarker)
    }
    const sel = selectedId !== null ? byId.get(selectedId) : undefined
    if (sel) addMarker(sel)
    overlaysRef.current = next
  }, [sdk, viewport, visible, selectedId, judged, budgetFiltered, unit, cmpNoOf])

  // 규제 면 그리기: 마커(CustomOverlay)보다 아래 층. 이벤트를 달지 않고 CSS 로 터치도 통과시킨다(.mapview 규칙).
  // 줌·이동과 무관하게 한 번 그리고, 모양이 바뀌거나 끄면 모두 지운다(QA L-P08·P09)
  useEffect(() => {
    const map = mapRef.current
    if (sdk.state !== 'ready' || !map || regShapes.length === 0) return
    const { maps } = sdk
    const polygons = regShapes.map(
      (s) =>
        new maps.Polygon({
          path: s.rings.map((ring) => ring.map(([lat, lng]) => new maps.LatLng(lat, lng))),
          ...s.style,
          zIndex: 0,
        }),
    )
    for (const p of polygons) p.setMap(map)
    return () => {
      for (const p of polygons) p.setMap(null)
    }
  }, [sdk, regShapes])

  // 지역 선택 → 지도 이동
  const moveToRegion = useCallback(
    async (choice: RegionChoice) => {
      setPickerOpen(false)
      setRegion(choice)
      setSelectedId(null)
      const map = mapRef.current
      if (sdk.state !== 'ready' || !map) return
      const { maps } = sdk
      const rows = choice.umd ? choice.rows.filter((r) => r.umd_code === choice.umd!.code) : choice.rows
      const missing = countMissingCoords(rows)
      const b = boundsOf(rows)
      if (b) {
        if (b.sw.lat === b.ne.lat && b.sw.lng === b.ne.lng) {
          map.setLevel(4)
          map.setCenter(new maps.LatLng(b.sw.lat, b.sw.lng))
        } else {
          map.setBounds(
            new maps.LatLngBounds(new maps.LatLng(b.sw.lat, b.sw.lng), new maps.LatLng(b.ne.lat, b.ne.lng)),
            140,
            24,
            40,
            24,
          )
        }
      } else {
        const at = await geocode(
          maps,
          regionAddress(choice.sido.name, choice.sigungu.name, choice.umd?.name),
        )
        if (at) {
          map.setLevel(choice.umd ? 5 : 7)
          map.setCenter(new maps.LatLng(at.lat, at.lng))
        }
      }
      setNotice(
        missing > 0
          ? `이 지역 단지 ${missing.toLocaleString('ko-KR')}개는 위치 정보를 준비 중이라 지도에 아직 안 보여요.`
          : null,
      )
    },
    [sdk],
  )

  const locate = () => {
    const map = mapRef.current
    if (sdk.state !== 'ready' || !map || !navigator.geolocation) {
      setNotice('이 기기에서는 현재 위치를 쓸 수 없어요.')
      return
    }
    const { maps } = sdk
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        map.setLevel(5)
        map.setCenter(new maps.LatLng(pos.coords.latitude, pos.coords.longitude))
      },
      () => setNotice('현재 위치를 가져오지 못했어요. 브라우저의 위치 권한을 확인해 주세요.'),
      { timeout: 10000, maximumAge: 60000 },
    )
  }

  // ---------------------------------------------------------------------------
  if (!kakaoKey) {
    return (
      <section className="screen">
        <EmptyState icon={<MapPinOff size={20} />} title="지도 설정이 필요해요">
          카카오맵 키(VITE_KAKAO_JS_KEY)가 없어 지도를 띄울 수 없어요.
        </EmptyState>
      </section>
    )
  }

  const crumb = region
    ? [region.sido.short, region.sigungu.name, region.umd?.name].filter(Boolean)
    : null
  const filterEmpty = filterOn && fetchState.state === 'ready' && complexes.length > 0 && visible.length === 0
  // 켜진 조건만 요약 칩(BANB-93 F1). 누르면 시트가 그 항목으로 열린다
  const chips = (
    [
      { section: 'price', label: '금액', on: priceSummary(applied) },
      { section: 'area', label: '평형', on: bucketSummary(applied.buckets, unit) },
      { section: 'households', label: '세대수', on: householdSummary(applied) },
      { section: 'age', label: '입주년차', on: ageSummary(applied) },
      { section: 'ratios', label: '용적률', on: floorAreaRatioSummary(applied) },
      { section: 'ratios', label: '건폐율', on: buildingCoverageSummary(applied) },
      { section: 'jeonse', label: '전세가율', on: jeonseRatioSummary(applied) },
      { section: 'jeonse', label: '갭가격', on: gapSummary(applied) },
      { section: 'rentYield', label: '월세수익률', on: rentYieldSummary(applied) },
      { section: 'parking', label: '세대당 주차', on: parkingSummary(applied) },
      { section: 'hallway', label: '복도유형', on: hallwaySummary(applied) },
      { section: 'heating', label: '난방 방식', on: heatingSummary(applied) },
    ] satisfies { section: FilterSection; label: string; on: string | null }[]
  ).filter((c) => c.on !== null)
  const onCount = activeCount(applied)
  // K-apt 동기화(BANB-67) 전 대비: 켜진 세대수·입주년차·용적률·건폐율·주차·복도·난방·전세·월세 조건에서 불러온 단지 절반 이상이 미확인이면 한 줄 안내(BANB-84 S1)
  const showManyUnknown = fetchState.state === 'ready' && manyUnknown(complexes, applied, todayYear)
  const status = (() => {
    if (sdk.state !== 'ready') return null
    if (base.state === 'error') return {
        text: '지역·설정값을 불러오지 못했어요.',
        retry: () => {
          setBase({ state: 'loading' })
          setBaseRetry((n) => n + 1)
        },
      }
    switch (fetchState.state) {
      case 'loading':
        return { text: '단지를 불러오는 중이에요…' }
      case 'zoomOut':
        return { text: '지도를 확대하면 단지가 보여요' }
      case 'error':
        return { text: '단지를 불러오지 못했어요.', retry: () => setFetchRetry((n) => n + 1) }
      case 'ready':
        if (fetchState.truncated) return { text: '단지가 많아 일부만 보여요. 확대해 주세요' }
        if (complexes.length === 0) return { text: '이 화면에는 위치가 확인된 단지가 없어요' }
        return null
      default:
        return null
    }
  })()

  return (
    <div className="mapscreen">
      <div ref={containerRef} className="mapview" aria-label="단지 지도" role="region" />

      {sdk.state === 'loading' && (
        <p className="map-overlay loading" role="status">
          지도를 불러오는 중이에요…
        </p>
      )}
      {sdk.state === 'error' && (
        <div className="map-overlay">
          <EmptyState icon={<MapPinOff size={20} />} title="지도를 불러오지 못했어요">
            연결을 확인하고 새로고침해 주세요.
          </EmptyState>
        </div>
      )}

      <div className="map-top">
        <button
          type="button"
          className="searchbar"
          onClick={() => setPickerOpen(true)}
          disabled={base.state !== 'ready'}
          aria-label={crumb ? `지역: ${crumb.join(' ')}. 눌러서 바꾸기` : '지역 선택'}
        >
          <span className="crumb">
            {crumb ? (
              crumb.map((c, i) => (
                <span key={c}>
                  {i > 0 && <span className="sep"> › </span>}
                  {c}
                </span>
              ))
            ) : (
              <span className="placeholder">시·도 › 시·군·구 › 동</span>
            )}
          </span>
          <Search aria-hidden size={20} strokeWidth={1.75} />
        </button>
        {/* 순서(BANB-93, 시안 BANB-97 B안): [저장 N] [초기화] [켜진 조건 요약…] [필터 N] [평|㎡]. 조건이 없으면 [저장] [필터] [평|㎡] */}
        <div className="chiprow" role="toolbar" aria-label="지도 필터">
          <button
            type="button"
            className="chip float"
            aria-haspopup="dialog"
            aria-label={saved.list.state === 'ready' ? `저장한 조건 ${saved.list.items.length}개` : '저장한 조건'}
            onClick={() => setSavedOpen(true)}
          >
            <Bookmark aria-hidden className="chip-ico" size={14} strokeWidth={2} />
            {saved.list.state === 'ready' ? `저장 ${saved.list.items.length}` : '저장'}
          </button>
          {filterOn && (
            <button type="button" className="chip float reset" onClick={() => setFilter(DEFAULT_FILTER)}>
              초기화
            </button>
          )}
          {chips.map((c) => (
            <button
              key={c.label}
              type="button"
              className="chip float brand"
              aria-haspopup="dialog"
              aria-label={`${c.label} 필터: ${c.on}. 눌러서 바꾸기`}
              onClick={() => setFilterOpen({ section: c.section })}
            >
              {c.on}
            </button>
          ))}
          <button
            type="button"
            className={`chip float${onCount > 0 ? ' dark' : ''}`}
            aria-haspopup="dialog"
            aria-label={onCount > 0 ? `필터 ${onCount}개 켜짐. 상세 필터 열기` : '상세 필터 열기'}
            onClick={() => setFilterOpen({ section: null })}
          >
            <SlidersHorizontal aria-hidden className="chip-ico" size={14} strokeWidth={2} />
            필터
            {onCount > 0 && <span className="chip-n num">{onCount}</span>}
          </button>
          <UnitToggle value={unit} onChange={setUnit} float />
        </div>
        {regOn && (
          <div className="reg-legend" role="group" aria-label="규제 지역 범례">
            {legend.map((item) => (
              <p key={item.kind} className="reg-legend-it">
                <Swatch kind={item.kind} />
                {item.label}
              </p>
            ))}
            <div className="reg-legend-ft">
              {regulation?.checkedOn ? <span className="num">확인일 {regulation.checkedOn}</span> : <span />}
              {regulation && base.state === 'ready' && (
                <button
                  type="button"
                  className="reg-legend-info"
                  aria-haspopup="dialog"
                  aria-label="규제 안내 보기"
                  onClick={() => setRegSheetOpen(true)}
                >
                  <Info aria-hidden size={16} strokeWidth={2} />
                </button>
              )}
            </div>
          </div>
        )}
        {bndState === 'error' && (
          <p className="map-pill" role="status">
            규제 지역 경계를 불러오지 못했어요
            <button type="button" className="linkbtn" onClick={() => setBndRetry((n) => n + 1)}>
              다시 시도
            </button>
          </p>
        )}
        {calcFailed && <p className="map-pill warn">계산 설정값을 읽지 못해 예산 판정을 끄고 보여줘요.</p>}
        {showManyUnknown && (
          <p className="map-pill" role="status">
            단지 정보를 모으는 중이라 미확인이 많아요
          </p>
        )}
        {status && (
          <p className="map-pill" role="status">
            {status.text}
            {status.retry && (
              <button type="button" className="linkbtn" onClick={status.retry}>
                다시 시도
              </button>
            )}
          </p>
        )}
        {notice && (
          <p className="map-pill warn" role="status">
            {notice}
            <button type="button" className="pill-x" onClick={() => setNotice(null)} aria-label="안내 닫기">
              <X aria-hidden size={14} strokeWidth={1.75} />
            </button>
          </p>
        )}
      </div>

      {/* 오른쪽 버튼 줄: [규제] 위, 현재 위치 아래(간격 8). 시트가 열리면 줄째로 시트 위 12px(BANB-105 기준) */}
      <div
        className={`map-rail${selected || filterEmpty ? ' raised' : ''}`}
        style={(selected || filterEmpty) && sheetEl && sheetH !== null ? { bottom: sheetH + 12 } : undefined}
      >
        <button
          type="button"
          className={`layer-btn${regOn ? ' on' : ''}`}
          aria-pressed={regOn}
          aria-busy={bndState === 'loading'}
          aria-label="규제지역·토지거래허가구역 표시"
          onClick={toggleRegulation}
        >
          {bndState === 'loading' ? (
            <LoaderCircle aria-hidden className="spin" size={20} strokeWidth={1.75} />
          ) : (
            <Layers aria-hidden size={20} strokeWidth={1.75} />
          )}
          <span aria-hidden>규제</span>
        </button>
        <button type="button" className="fab" onClick={locate} aria-label="현재 위치로 이동">
          <LocateFixed aria-hidden size={20} strokeWidth={1.75} />
        </button>
      </div>

      {filterEmpty && !selected && (
        <section className="sheet" aria-label="조건에 맞는 단지 없음" ref={setSheetEl}>
          <EmptyState icon={<MapPinOff size={20} />} title="조건에 맞는 단지가 없어요">
            지도를 옮기거나 필터를 바꿔 보세요.
          </EmptyState>
          <button type="button" className="btn secondary" onClick={() => setFilter(DEFAULT_FILTER)}>
            필터 초기화
          </button>
        </section>
      )}

      {selected && (
        <ComplexSheet
          key={selected.complex.id}
          userId={userId}
          onScrapChange={onScrapChange}
          scrapReloadKey={shownSeq}
          unit={unit}
          view={selected}
          profileReady={profileReady}
          seedMoney={profile?.seedMoney ?? null}
          regulationDate={policy?.regulationDate ?? null}
          todayYear={todayYear}
          onClose={() => setSelectedId(null)}
          onOpenConditions={onOpenConditions}
          // 요약 시트에는 평형을 바꾸는 곳이 없어 시트 평형은 기본값 — 상세가 거래 최다 평형을 고른다(BANB-124)
          onOpenDetail={() => onOpenDetail(selected.complex.id, null)}
          regulation={regulation}
          today={regToday}
          place={placeOf.get(selected.complex.sigunguCode) ?? null}
          sheetRef={setSheetEl}
        />
      )}

      {filterOpen && (
        <FilterSheet
          section={filterOpen.section}
          filter={filter}
          unit={unit}
          canJudge={judged}
          budgetLine={budgetLine(fundsInfo)}
          evaluate={evaluate}
          onApply={(next) => {
            setFilter(next)
            setFilterOpen(null)
          }}
          onClose={() => setFilterOpen(null)}
          onOpenConditions={onOpenConditions}
        />
      )}

      {savedOpen && (
        <SavedFiltersSheet
          saved={saved}
          filter={filter}
          unit={unit}
          onLoad={(item) => {
            // 통째로 바꾼다(병합 아님, QA R-01). 깨진 항목만 기본값 + 안내(R-04). "내 예산까지"는 지금 내 조건으로 다시 판정
            const r = loadSaved(item)
            setFilter(r.filter)
            setSavedOpen(false)
            setSelectedId(null)
            setNotice(loadedNotice(r))
          }}
          onClose={() => setSavedOpen(false)}
        />
      )}

      {regSheetOpen && regulation && base.state === 'ready' && (
        <RegulationSheet
          regulation={regulation}
          target={{ kind: 'region', groups: base.groups, boundary: boundaries?.info ?? null }}
          today={regToday}
          regulationDate={policy?.regulationDate ?? null}
          onClose={() => setRegSheetOpen(false)}
        />
      )}

      {pickerOpen && base.state === 'ready' && (
        <RegionPicker groups={base.groups} onSelect={moveToRegion} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  )
}
