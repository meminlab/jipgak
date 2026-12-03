import type { Session } from '@supabase/supabase-js'
import { Map as MapIcon, Star, Wallet } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import UpdatePrompt from './components/UpdatePrompt'
import { readPublicEnv } from './lib/env'
import { getSession, onSessionChange } from './lib/repo'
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
  // 단지 상세는 탭 위에 덮는 푸시 화면(docs/design.md 레이아웃). 브라우저·안드로이드 뒤로 가기로 닫힌다.
  const [detail, setDetail] = useState<{ complexId: number; areaTypeId: number | null } | null>(null)

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = e.state as { jipgakDetail?: { complexId: number; areaTypeId: number | null } } | null
      setDetail(s?.jipgakDetail ?? null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const openDetail = useCallback((complexId: number, areaTypeId: number | null) => {
    const next = { complexId, areaTypeId }
    window.history.pushState({ jipgakDetail: next }, '')
    setDetail(next)
  }, [])
  const closeDetail = useCallback(() => {
    if ((window.history.state as { jipgakDetail?: unknown } | null)?.jipgakDetail) window.history.back()
    else setDetail(null)
  }, [])
  const openConditions = useCallback(() => {
    closeDetail()
    setTab('conditions')
  }, [closeDetail])

  return (
    // 내 자금은 PC(≥768)에서 2열이라 폭을 넓힌다(BANB-87 A안)
    <div className={tab === 'conditions' && detail === null ? 'shell wide' : 'shell'}>
      <div className="shell-body">
        {/* 지도는 탭을 옮겨도 위치·선택이 유지되도록 숨기기만 한다 */}
        <div hidden={tab !== 'map'}>
          <MapScreen
            kakaoKey={kakaoKey}
            active={tab === 'map' && detail === null}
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
      {detail && (
        <DetailScreen
          key={detail.complexId}
          userId={userId}
          onScrapChange={bumpScrap}
          complexId={detail.complexId}
          initialAreaId={detail.areaTypeId}
          onBack={closeDetail}
          onOpenConditions={openConditions}
        />
      )}
      <nav className="tabbar" aria-label="화면" hidden={detail !== null}>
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
  )
}
