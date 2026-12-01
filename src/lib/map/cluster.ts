/**
 * 화면 좌표 격자 클러스터(순수 함수). 카카오 MarkerClusterer 대신 직접 묶는 이유:
 * 클러스터에 "예산 안 N"을 함께 보여야 하고(docs/design.md), 마커가 HTML 말풍선(CustomOverlay)이라서다.
 */

export interface ScreenPoint {
  id: number
  x: number // 지도 컨테이너 기준 px
  y: number
}

export interface Cluster {
  ids: number[]
  /** 클러스터를 그릴 위치(px) = 기준점 */
  x: number
  y: number
}

/**
 * 거리 기준 그리디 클러스터. 점을 순서대로 보며, 이미 있는 클러스터의 기준점(seed)에서 radiusPx 안이면 합치고
 * 아니면 그 점을 기준점으로 새 클러스터를 만든다. 클러스터는 기준점 위치에 그린다
 * → 기준점끼리는 radiusPx 이상 떨어져 있어 클러스터 원이 서로 겹치지 않는다(격자 방식은 이웃 칸끼리 겹침).
 * 탐색은 radiusPx 격자 해시로 이웃 9칸만 본다.
 */
export function greedyCluster(points: readonly ScreenPoint[], radiusPx: number): Cluster[] {
  if (!(radiusPx > 0)) throw new RangeError(`radiusPx must be positive: ${radiusPx}`)
  const clusters: Cluster[] = []
  const grid = new Map<string, Cluster[]>()
  const r2 = radiusPx * radiusPx
  for (const p of points) {
    const gx = Math.floor(p.x / radiusPx)
    const gy = Math.floor(p.y / radiusPx)
    let hit: Cluster | null = null
    let best = Infinity
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const c of grid.get(`${gx + dx}:${gy + dy}`) ?? []) {
          const d2 = (c.x - p.x) ** 2 + (c.y - p.y) ** 2
          if (d2 < r2 && d2 < best) {
            best = d2
            hit = c
          }
        }
      }
    }
    if (hit) {
      hit.ids.push(p.id)
      continue
    }
    const c: Cluster = { ids: [p.id], x: p.x, y: p.y }
    clusters.push(c)
    const key = `${gx}:${gy}`
    const cell = grid.get(key)
    if (cell) cell.push(c)
    else grid.set(key, [c])
  }
  return clusters
}

/** 카카오맵 레벨(1 = 가장 가까움)에 따라 묶을지. 가까이 보면(≤ 4) 단지를 하나씩 보여준다. */
export const CLUSTER_FROM_LEVEL = 5
/** 클러스터 원(56px) + 여백 */
export const CLUSTER_RADIUS_PX = 64

export function shouldCluster(level: number): boolean {
  return level >= CLUSTER_FROM_LEVEL
}
