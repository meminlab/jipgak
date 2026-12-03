/**
 * 새 버전 안내(BANB-116). 새 서비스워커가 대기하면 하단 배너를 띄우고, 사용자가 [새로고침]을 누를 때만 바꾼다.
 * 자동 새로고침은 하지 않는다(입력 중 값·지도 위치 유실 방지 — 기획 결정).
 * X로 닫으면 이번 실행 동안 숨긴다(상태가 메모리에만 있어 앱을 다시 열면 다시 보인다).
 */
import { useEffect, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { startUpdateChecks } from '../lib/pwaUpdate'
import { UpdateBanner } from './UpdateBanner'

/** [새로고침] 후 새 SW가 제어권을 못 가져와 페이지가 안 바뀌면 직접 다시 읽는다 */
const RELOAD_FALLBACK_MS = 4000

export default function UpdatePrompt() {
  const stopChecks = useRef<(() => void) | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [reloading, setReloading] = useState(false)
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return
      stopChecks.current?.()
      stopChecks.current = startUpdateChecks(reg)
    },
    // offlineReady 안내는 띄우지 않는다(요구 4)
  })

  useEffect(() => () => stopChecks.current?.(), [])

  if (!needRefresh || dismissed) return null
  return (
    <UpdateBanner
      reloading={reloading}
      onReload={() => {
        setReloading(true)
        // 새 SW가 제어권을 가져가면(controlling) 플러그인이 페이지를 1회 다시 읽는다
        void updateServiceWorker(true)
        window.setTimeout(() => window.location.reload(), RELOAD_FALLBACK_MS)
      }}
      onClose={() => setDismissed(true)}
    />
  )
}
