/**
 * 지도 마커·클러스터의 "짧은 탭" 판정(BANB-91).
 * 마커 위에서 시작한 드래그·핀치는 지도로 넘기고, 거의 움직이지 않은 한 손가락 탭만 마커 동작으로 본다.
 */

/** 이 거리(px) 이상 움직이면 드래그로 본다 */
export const TAP_MOVE_PX = 10
/** 마커 탭 직후 이 시간(ms) 안에 오는 지도 click 은 마커 탭에서 온 것으로 보고 무시한다 */
export const MAP_CLICK_GUARD_MS = 500

export interface TapTrack {
  x: number
  y: number
  /** 누르는 동안 다른 손가락이 닿았으면(핀치) true */
  multi: boolean
  /** 누르는 동안 시작점에서 가장 멀리 간 거리(px). 끌고 갔다 돌아와도 드래그로 보기 위함 */
  maxMove: number
}

/** 누르는 중 이동을 반영한 maxMove */
export function trackMove(track: TapTrack, p: { x: number; y: number }): number {
  return Math.max(track.maxMove, Math.hypot(p.x - track.x, p.y - track.y))
}

export function isTap(start: TapTrack, end: { x: number; y: number }, threshold = TAP_MOVE_PX): boolean {
  if (start.multi) return false
  return trackMove(start, end) < threshold
}

/** 지도 click 이 방금 있었던 마커 탭에서 온 것인지 */
export function isGuardedMapClick(lastTapAt: number, now: number, guardMs = MAP_CLICK_GUARD_MS): boolean {
  return now - lastTapAt >= 0 && now - lastTapAt < guardMs
}
