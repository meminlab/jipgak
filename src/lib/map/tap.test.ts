import { describe, expect, it } from 'vitest'
import { MAP_CLICK_GUARD_MS, TAP_MOVE_PX, isGuardedMapClick, isTap, trackMove } from './tap'

describe('isTap', () => {
  const start = { x: 100, y: 100, multi: false, maxMove: 0 }

  it('제자리·조금 흔들린 탭은 탭', () => {
    expect(isTap(start, { x: 100, y: 100 })).toBe(true)
    expect(isTap(start, { x: 106, y: 106 })).toBe(true) // 약 8.5px
  })

  it('임계값 이상 움직이면 드래그(탭 아님)', () => {
    expect(isTap(start, { x: 100 + TAP_MOVE_PX, y: 100 })).toBe(false)
    expect(isTap(start, { x: 160, y: 40 })).toBe(false)
  })

  it('두 손가락(핀치) 중이었으면 움직임이 없어도 탭 아님', () => {
    expect(isTap({ ...start, multi: true }, { x: 100, y: 100 })).toBe(false)
  })

  it('끌고 나갔다가 시작점으로 돌아와 놓아도 드래그(BANB-91 QA)', () => {
    let t = { ...start }
    for (const p of [{ x: 150, y: 100 }, { x: 200, y: 100 }, { x: 100, y: 100 }]) t = { ...t, maxMove: trackMove(t, p) }
    expect(t.maxMove).toBe(100)
    expect(isTap(t, { x: 100, y: 100 })).toBe(false)
  })

  it('trackMove 는 가장 멀리 간 거리를 유지', () => {
    expect(trackMove({ ...start, maxMove: 30 }, { x: 103, y: 104 })).toBe(30)
    expect(trackMove(start, { x: 103, y: 104 })).toBe(5)
  })
})

describe('isGuardedMapClick', () => {
  it('마커 탭 직후의 지도 click 은 무시', () => {
    expect(isGuardedMapClick(1000, 1000)).toBe(true)
    expect(isGuardedMapClick(1000, 1000 + MAP_CLICK_GUARD_MS - 1)).toBe(true)
  })

  it('시간이 지났거나 탭이 없었으면 정상 지도 click', () => {
    expect(isGuardedMapClick(1000, 1000 + MAP_CLICK_GUARD_MS)).toBe(false)
    expect(isGuardedMapClick(0, 5000)).toBe(false)
  })
})
