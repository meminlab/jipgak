import type { Session } from '@supabase/supabase-js'
import { Map as MapIcon, Star, Wallet } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import UpdatePrompt from './components/UpdatePrompt'
import { readPublicEnv } from './lib/env'
import { getSession, onSessionChange } from './lib/repo'
import { CompareProvider } from './screens/compare/CompareContext'
import { useCompare } from './screens/compare/compareCtx'
import { CompareDock } from './screens/compare/CompareParts'
import CompareScreen from './screens/compare/CompareScreen'
import DetailScreen from './screens/DetailScreen'
import FundsScreen from './screens/FundsScreen'
import ListScreen from './screens/ListScreen'
import LoginScreen from './screens/LoginScreen'
import MapScreen from './screens/MapScreen'

type Tab = 'map' | 'list' | 'conditions'

const TABS = [
  { id: 'map', label: '지도', Icon: MapIcon },
  { id: 'list', label: '내 단지', Icon: Star },
  { id: 'conditions', label: '내 자금', Icon: Wallet },
] as const

export default function App() {
  return (
    <>
      <AppContent />
      {/* 새 버전 안내(BANB-116): 로그인 화면 포함 모든 화면 위 */}
      <UpdatePrompt />
    </>
  )
}

function AppContent() {
  const env = readPublicEnv(import.meta.env)
  if (!env.supabaseUrl || !env.supabaseAnonKey) {
    return (
      <main className="screen">
        <h1>집각</h1>
        <p role="status" className="notice">
          설정 필요: {env.missing.join(', ')}
        </p>
      </main>
    )
  }
  return <AuthGate kakaoKey={env.kakaoJsKey} />
}

function AuthGate({ kakaoKey }: { kakaoKey: string | null }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  /** 계정 카드의 [로그아웃]으로 나갔을 때만 로그인 화면에 "로그아웃했어요"(처음 접속·세션 만료 땐 안 보임) */
  const [signedOut, setSignedOut] = useState(false)

  useEffect(() => {
    let alive = true
    getSession()
      .then((s) => alive && setSession(s))
      .catch(() => alive && setSession(null))
    const unsubscribe = onSessionChange((s) => {
      setSession(s)
      if (s) setSignedOut(false)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  if (session === undefined) {
    return (
      <p className="loading" role="status">
        불러오는 중이에요…
      </p>
    )
  }
  if (session === null) return <LoginScreen signedOut={signedOut} onDismissSignedOut={() => setSignedOut(false)} />
  return (
    <Shell
      userId={session.user.id}
      email={session.user.email ?? null}
      kakaoKey={kakaoKey}
      onSignedOut={() => setSignedOut(true)}
    />
  )
}

function Shell({
  userId,
  email,
  kakaoKey,
  onSignedOut,
}: {
  userId: string
  email: string | null
  kakaoKey: string | null
  onSignedOut: () => void
}) {
  // 지도가 첫 화면(시안: 탭 지도·내 단지·내 자금).
  const [tab, setTab] = useState<Tab>('map')
  // 스크랩이 바뀔 때마다 올려서 내 단지 목록을 다시 읽게 한다(상세가 목록 위에 덮여 있을 때)
  const [scrapVersion, setScrapVersion] = useState(0)
  const bumpScrap = useCallback(() => setScrapVersion((n) => n + 1), [])
  // 단지 상세·비교 화면은 탭 위에 덮는 푸시 화면(docs/design.md 레이아웃). 브라우저·안드로이드 뒤로 가기로 하나씩 닫힌다.
  // 비교 화면에서 단지 상세를 열 수 있어(CH-06) 층을 쌓아 history.state 에 함께 둔다.
  const [layers, setLayers] = useState<Layer[]>([])
  const layersRef = useRef(layers)
  useEffect(() => {
    layersRef.current = layers
  }, [layers])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => setLayers(layersOf(e.state))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const push = useCallback((layer: Layer) => {
    const next = [...layersRef.current, layer]
    window.history.pushState({ jipgakLayers: next }, '')
    layersRef.current = next
    setLayers(next)
  }, [])
  const openDetail = useCallback((complexId: number, areaTypeId: number | null) => push({ kind: 'detail', complexId, areaTypeId }), [push])
  /** 위 층 하나 닫기 */
  const closeTop = useCallback(() => {
    if (layersOf(window.history.state).length > 0) window.history.back()
    else setLayers((l) => l.slice(0, -1))
  }, [])
  /** 비교 화면 열기. 아래 층에 이미 비교 화면이 있으면 그 층으로 돌아간다(같은 화면을 두 번 쌓지 않음) */
  const openCompare = useCallback(() => {
    const cur = layersRef.current
    const at = cur.findLastIndex((l) => l.kind === 'compare')
    if (at < 0) push({ kind: 'compare' })
    else if (at < cur.length - 1) window.history.go(at - (cur.length - 1))
  }, [push])
  const openConditions = useCallback(() => {
    const n = layersOf(window.history.state).length
    if (n > 0) window.history.go(-n)
    setLayers([])
    setTab('conditions')
  }, [])
  const top = layers.length > 0 ? layers[layers.length - 1] : null

  return (
    <CompareProvider onOpen={openCompare}>
      {/* 내 자금은 PC(≥768)에서 2열이라 폭을 넓힌다(BANB-87 A안) */}
      <div className={tab === 'conditions' && top === null ? 'shell wide' : 'shell'}>
        <div className="shell-body">
          {/* 지도는 탭을 옮겨도 위치·선택이 유지되도록 숨기기만 한다 */}
          <div hidden={tab !== 'map'}>
            <MapScreen
              kakaoKey={kakaoKey}
              active={tab === 'map' && top === null}
              onOpenConditions={() => setTab('conditions')}
              onOpenDetail={openDetail}
              userId={userId}
              onScrapChange={bumpScrap}
            />
          </div>
          {tab === 'conditions' && <FundsScreen userId={userId} email={email} onSignedOut={onSignedOut} />}
          {tab === 'list' && (
            <ListScreen
              userId={userId}
              reloadKey={scrapVersion}
              onOpenDetail={openDetail}
              onOpenMap={() => setTab('map')}
              onOpenConditions={() => setTab('conditions')}
            />
          )}
        </div>
        {/* 층마다 하나씩, 뒤에 쌓인 층이 위에 그려진다 */}
        {layers.map((l, i) =>
          l.kind === 'detail' ? (
            <DetailScreen
              key={`${i}:${l.complexId}`}
              userId={userId}
              onScrapChange={bumpScrap}
              complexId={l.complexId}
              initialAreaId={l.areaTypeId}
              onBack={closeTop}
              onOpenConditions={openConditions}
            />
          ) : (
            <CompareScreen key={`${i}:compare`} onBack={closeTop} onOpenDetail={openDetail} onOpenConditions={openConditions} />
          ),
        )}
        <ShellCompareDock tab={tab} top={top} />
        <nav className="tabbar" aria-label="화면" hidden={top !== null}>
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={tab === id ? 'on' : undefined}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              <Icon aria-hidden size={20} strokeWidth={1.75} />
              {label}
            </button>
          ))}
        </nav>
      </div>
    </CompareProvider>
  )
}

/**
 * 비교 바·안내 자리(시안 BANB-110): 탭 화면은 탭 바 위 16, 단지 상세는 아래 12(+ safe-area). 비교 화면 안에서는 바를 숨긴다.
 * 지도 요약 시트가 열려 있으면 바를 숨기고 안내만 시트 위 12에 띄운다(오른쪽 버튼 줄과 겹치지 않게 오른쪽을 비움).
 */
function ShellCompareDock({ tab, top }: { tab: Tab; top: Layer | null }) {
  const { mapSheetH } = useCompare()
  const TABBAR = '(76px + env(safe-area-inset-bottom))'
  if (top?.kind === 'compare') return <CompareDock bottom="calc(16px + env(safe-area-inset-bottom))" showBar={false} railGap={false} />
  if (top?.kind === 'detail') return <CompareDock bottom="calc(12px + env(safe-area-inset-bottom))" showBar railGap={false} />
  const onMap = tab === 'map'
  if (onMap && mapSheetH !== null) return <CompareDock bottom={`calc(${TABBAR} + ${mapSheetH + 12}px)`} showBar={false} railGap />
  return <CompareDock bottom={`calc(${TABBAR} + 16px)`} showBar railGap={onMap} />
}

type Layer = { kind: 'detail'; complexId: number; areaTypeId: number | null } | { kind: 'compare' }

function layersOf(state: unknown): Layer[] {
  const l = (state as { jipgakLayers?: unknown } | null)?.jipgakLayers
  return Array.isArray(l) ? (l as Layer[]) : []
}
