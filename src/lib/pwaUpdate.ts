/**
 * 새 버전 확인(BANB-116). 서비스워커 등록 객체에 update()를 걸어 새 번들이 있는지 묻는다.
 * 앱이 다시 보일 때(visibilitychange → visible) + 열려 있는 동안 30분마다.
 * 오프라인·네트워크 실패는 조용히 무시한다(에러 토스트 없음).
 */

export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000

/** ServiceWorkerRegistration 중 쓰는 부분만(테스트에서 가짜로 바꿔 끼우기 쉽게) */
export interface UpdatableRegistration {
  installing: unknown
  update: () => Promise<unknown>
}

interface Env {
  document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
  navigator: Pick<Navigator, 'onLine'>
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (id: unknown) => void
}

/** 한 번 확인. 설치 중이거나 오프라인이면 건너뛰고, 실패는 삼킨다. */
export async function checkForUpdate(reg: UpdatableRegistration, nav: Pick<Navigator, 'onLine'>): Promise<void> {
  if (reg.installing || nav.onLine === false) return
  try {
    await reg.update()
  } catch {
    // 오프라인·서버 오류: 다음 확인 때 다시 본다
  }
}

/** 복귀·주기 확인을 시작하고, 멈추는 함수를 돌려준다. */
export function startUpdateChecks(
  reg: UpdatableRegistration,
  env: Env = {
    document,
    navigator,
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id as number),
  },
  intervalMs = UPDATE_CHECK_INTERVAL_MS,
): () => void {
  const check = () => void checkForUpdate(reg, env.navigator)
  const onVisibility = () => {
    if (env.document.visibilityState === 'visible') check()
  }
  env.document.addEventListener('visibilitychange', onVisibility)
  const timer = env.setInterval(() => {
    // 백그라운드에선 묻지 않는다(복귀 때 어차피 확인)
    if (env.document.visibilityState === 'visible') check()
  }, intervalMs)
  return () => {
    env.document.removeEventListener('visibilitychange', onVisibility)
    env.clearInterval(timer)
  }
}
