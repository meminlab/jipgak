/** 새 버전 확인 주기·복귀·오프라인(BANB-116) */
import { describe, expect, it, vi } from 'vitest'
import { checkForUpdate, startUpdateChecks, UPDATE_CHECK_INTERVAL_MS } from './pwaUpdate'

function fakeEnv(online = true) {
  const listeners = new Map<string, () => void>()
  let tick: (() => void) | null = null
  const env = {
    document: {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: vi.fn((type: string, fn: () => void) => listeners.set(type, fn)),
      removeEventListener: vi.fn((type: string) => listeners.delete(type)),
    },
    navigator: { onLine: online },
    setInterval: vi.fn((fn: () => void) => {
      tick = fn
      return 7
    }),
    clearInterval: vi.fn(),
  }
  return {
    env,
    fireVisibility: (state: DocumentVisibilityState) => {
      env.document.visibilityState = state
      listeners.get('visibilitychange')?.()
    },
    fireTick: () => tick?.(),
    listeners,
  }
}

const fakeReg = (update = vi.fn(async () => undefined)) => ({ installing: null, update })

describe('checkForUpdate', () => {
  it('온라인이면 update() 호출', async () => {
    const reg = fakeReg()
    await checkForUpdate(reg, { onLine: true })
    expect(reg.update).toHaveBeenCalledTimes(1)
  })

  it('오프라인·설치 중이면 묻지 않음', async () => {
    const reg = fakeReg()
    await checkForUpdate(reg, { onLine: false })
    await checkForUpdate({ ...reg, installing: {} }, { onLine: true })
    expect(reg.update).not.toHaveBeenCalled()
  })

  it('update() 실패는 조용히 삼킴(에러 안 던짐)', async () => {
    const reg = fakeReg(vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(checkForUpdate(reg, { onLine: true })).resolves.toBeUndefined()
  })
})

describe('startUpdateChecks', () => {
  it('30분 간격으로 등록, 보이는 동안만 확인', () => {
    const { env, fireTick } = fakeEnv()
    const reg = fakeReg()
    startUpdateChecks(reg, env as never)
    expect(env.setInterval).toHaveBeenCalledWith(expect.any(Function), UPDATE_CHECK_INTERVAL_MS)
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000)
    fireTick()
    expect(reg.update).toHaveBeenCalledTimes(1)
    env.document.visibilityState = 'hidden'
    fireTick()
    expect(reg.update).toHaveBeenCalledTimes(1)
  })

  it('백그라운드 → 복귀(visible) 때 확인, hidden 전환 땐 안 함', () => {
    const { env, fireVisibility } = fakeEnv()
    const reg = fakeReg()
    startUpdateChecks(reg, env as never)
    fireVisibility('hidden')
    expect(reg.update).not.toHaveBeenCalled()
    fireVisibility('visible')
    expect(reg.update).toHaveBeenCalledTimes(1)
  })

  it('오프라인 복귀 땐 묻지 않음', () => {
    const { env, fireVisibility } = fakeEnv(false)
    const reg = fakeReg()
    startUpdateChecks(reg, env as never)
    fireVisibility('visible')
    expect(reg.update).not.toHaveBeenCalled()
  })

  it('멈추면 리스너·타이머 해제', () => {
    const { env, listeners } = fakeEnv()
    const stop = startUpdateChecks(fakeReg(), env as never)
    stop()
    expect(listeners.size).toBe(0)
    expect(env.clearInterval).toHaveBeenCalledWith(7)
  })
})
