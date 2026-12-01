/**
 * 지도·지역 조회 화면(명세 2절 지도, 시나리오 3, 시안 1-map).
 * - 카카오맵 + 화면 안 단지 마커(area_types 요약값만) + 축척별 클러스터
 * - 지역 선택(시·도 > 시·군·구 > 동), "내 예산 안" 토글
 * - 좌표 없는 단지는 마커에서 뺀다(지역을 고르면 뺀 수를 안내).
 */
import { LocateFixed, MapPinOff, Search, SlidersHorizontal, Wallet, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState } from '../components/ui'
import { computeNeed, isProfileReady, type BuyerProfile } from '../lib/calc/engine'
import { buildPolicy, regionOf, type Policy } from '../lib/calc/policy'
import { CLUSTER_RADIUS_PX, greedyCluster, shouldCluster, type ScreenPoint } from '../lib/map/cluster'
import { boundsOf, countMissingCoords, groupRegions, regionAddress, type Bounds, type SidoGroup } from '../lib/map/regions'
import { viewComplex, visibleViews, type ComplexSummary, type ComplexView, type Judge } from '../lib/map/summary'
import { geocode, loadKakaoMaps, type KakaoMaps, type KCustomOverlay, type KMap } from '../lib/kakaoMap'
import { profileFromRow } from '../lib/profileForm'
import { fetchComplexesInBounds, fetchPolicyRules, fetchProfile, fetchSigunguCodes } from '../lib/repo'
import ComplexSheet from './map/ComplexSheet'
import { clusterElement, markerElement } from './map/overlays'
import RegionPicker, { type RegionChoice } from './map/RegionPicker'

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
  const [profile, setProfile] = useState<BuyerProfile | null>(null)
  const [viewport, setViewport] = useState<Viewport | null>(null)
  /** 마지막으로 읽어 온 단지(새로 읽는 동안에도 이전 마커를 유지) */
  const [loaded, setLoaded] = useState<ComplexSummary[]>([])
  /** 어떤 요청(viewport·retry)에 대한 결과인지 함께 둬서 "읽는 중"을 파생한다 */
  const [result, setResult] = useState<{ vp: Viewport; retry: number; ok: boolean; truncated: boolean } | null>(null)
  const [fetchRetry, setFetchRetry] = useState(0)
  const [budgetOnly, setBudgetOnly] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [region, setRegion] = useState<RegionChoice | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const today = todayIso()
  const todayYear = Number(today.slice(0, 4))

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
    const onClick = () => setSelectedId(null)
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
    fetchProfile()
      .then((row) => alive && setProfile(row ? profileFromRow(row) : null))
      .catch(() => alive && setProfile(null))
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
  const profileReady = isProfileReady(profile)
  const policy = base.state === 'ready' ? base.policy : null
  const judge = useMemo<Judge | null>(() => {
    if (!policy || !isProfileReady(profile) || base.state !== 'ready') return null
    const capital = base.capital
    return (c, a) =>
      computeNeed(policy, profile, regionOf(policy, c.sigunguCode, capital.get(c.sigunguCode) ?? true), a.latestPrice, a.exclusiveArea)
  }, [policy, profile, base])

  const { views, calcFailed } = useMemo(() => {
    try {
      return { views: complexes.map((c) => viewComplex(c, judge)), calcFailed: false }
    } catch {
      return { views: complexes.map((c) => viewComplex(c, null)), calcFailed: judge !== null }
    }
  }, [complexes, judge])
  const judged = judge !== null && !calcFailed
  const effectiveBudgetOnly = budgetOnly && judged
  const visible = useMemo(() => visibleViews(views, effectiveBudgetOnly), [views, effectiveBudgetOnly])
  const selected = visible.find((v) => v.complex.id === selectedId) ?? null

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
      const content = markerElement(v, isSel, () => setSelectedId(v.complex.id))
      const o = new maps.CustomOverlay({
        position: new maps.LatLng(v.complex.lat, v.complex.lng),
        content,
        yAnchor: 1,
        zIndex: isSel ? 3 : v.inBudget ? 2 : 1,
        clickable: true,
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
        const inBudget = judged && !effectiveBudgetOnly ? members.filter((m) => m.inBudget).length : null
        const center = new maps.LatLng(seed.lat, seed.lng)
        const content = clusterElement(members.length, inBudget, () => {
          map.setLevel(Math.max(1, viewport.level - 2), { anchor: center })
        })
        const o = new maps.CustomOverlay({ position: center, content, zIndex: 1, clickable: true })
        o.setMap(map)
        next.push(o)
      }
    } else {
      pool.forEach(addMarker)
    }
    const sel = selectedId !== null ? byId.get(selectedId) : undefined
    if (sel) addMarker(sel)
    overlaysRef.current = next
  }, [sdk, viewport, visible, selectedId, judged, effectiveBudgetOnly])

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

  const toggleBudget = () => {
    if (!judged) {
      setGuideOpen(true)
      return
    }
    setBudgetOnly((on) => !on)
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
  const budgetEmpty =
    effectiveBudgetOnly && fetchState.state === 'ready' && complexes.length > 0 && visible.length === 0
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
        <div className="chiprow">
          <button
            type="button"
            className={`chip float${effectiveBudgetOnly ? ' brand' : ''}`}
            aria-pressed={effectiveBudgetOnly}
            onClick={toggleBudget}
          >
            <Wallet aria-hidden size={16} strokeWidth={1.75} />
            내 예산 안{effectiveBudgetOnly && <span className="chip-on"> ON</span>}
          </button>
        </div>
        {judged && (
          <div className="legend" aria-hidden>
            <span>
              <i className="in" />
              예산 안
            </span>
            <span>
              <i />
              예산 밖
            </span>
          </div>
        )}
        {calcFailed && <p className="map-pill warn">계산 설정값을 읽지 못해 예산 판정을 끄고 보여줘요.</p>}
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

      <button
        type="button"
        className={`fab${selected || guideOpen || budgetEmpty ? ' raised' : ''}`}
        onClick={locate}
        aria-label="현재 위치로 이동"
      >
        <LocateFixed aria-hidden size={20} strokeWidth={1.75} />
      </button>

      {guideOpen && !judged && (
        <section className="sheet" aria-label="내 조건 안내">
          <div className="sheet-head end">
            <button type="button" className="iconbtn" onClick={() => setGuideOpen(false)} aria-label="안내 닫기">
              <X aria-hidden size={20} strokeWidth={1.75} />
            </button>
          </div>
          <EmptyState icon={<SlidersHorizontal size={20} />} title="내 조건을 먼저 알려주세요">
            종잣돈과 소득을 넣으면 예산 안 단지만 골라 볼 수 있어요.
          </EmptyState>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setGuideOpen(false)
              onOpenConditions()
            }}
          >
            내 조건 입력하기
          </button>
        </section>
      )}

      {budgetEmpty && !guideOpen && !selected && (
        <section className="sheet" aria-label="예산 안 단지 없음">
          <EmptyState icon={<MapPinOff size={20} />} title="이 지역엔 예산 안 단지가 없어요">
            지도를 옮기거나 필터를 꺼 보세요.
          </EmptyState>
          <button type="button" className="btn secondary" onClick={() => setBudgetOnly(false)}>
            예산 필터 끄기
          </button>
        </section>
      )}

      {selected && !guideOpen && (
        <ComplexSheet
          key={selected.complex.id}
          userId={userId}
          onScrapChange={onScrapChange}
          view={selected}
          profileReady={profileReady}
          seedMoney={profile?.seedMoney ?? null}
          regulationDate={policy?.regulationDate ?? null}
          todayYear={todayYear}
          onClose={() => setSelectedId(null)}
          onOpenConditions={onOpenConditions}
          onOpenDetail={() => onOpenDetail(selected.complex.id, selected.rep?.id ?? null)}
        />
      )}

      {pickerOpen && base.state === 'ready' && (
        <RegionPicker groups={base.groups} onSelect={moveToRegion} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  )
}
