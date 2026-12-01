import { describe, expect, it } from 'vitest'
import { greedyCluster, shouldCluster } from './cluster'

describe('greedyCluster', () => {
  it('기준점에서 반경 안의 점은 합치고, 기준점 위치에 그린다', () => {
    const r = greedyCluster(
      [
        { id: 1, x: 10, y: 10 },
        { id: 2, x: 40, y: 50 }, // 거리 50 → 1에 합침
        { id: 3, x: 100, y: 10 }, // 거리 90 → 새 클러스터
      ],
      64,
    )
    expect(r).toEqual([
      { ids: [1, 2], x: 10, y: 10 },
      { ids: [3], x: 100, y: 10 },
    ])
  })

  it('반경 경계: 정확히 64px 이면 따로', () => {
    const r = greedyCluster(
      [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 64, y: 0 },
      ],
      64,
    )
    expect(r.map((c) => c.ids)).toEqual([[1], [2]])
  })

  it('사슬(0·50·100)도 기준점끼리는 반경 이상 떨어진다', () => {
    const r = greedyCluster(
      [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 50, y: 0 },
        { id: 3, x: 100, y: 0 },
      ],
      64,
    )
    expect(r.map((c) => c.ids)).toEqual([[1, 2], [3]])
    expect(r[1].x - r[0].x).toBeGreaterThanOrEqual(64)
  })

  it('두 기준점 모두 반경 안이면 가까운 쪽에 합친다', () => {
    const r = greedyCluster(
      [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 70, y: 0 },
        { id: 3, x: 45, y: 0 }, // 1까지 45, 2까지 25
      ],
      64,
    )
    expect(r.map((c) => c.ids)).toEqual([[1], [2, 3]])
  })

  it('격자 칸을 넘어도(음수 좌표 포함) 이웃 칸까지 찾는다', () => {
    const r = greedyCluster(
      [
        { id: 1, x: -1, y: 5 },
        { id: 2, x: 1, y: 5 },
      ],
      64,
    )
    expect(r.map((c) => c.ids)).toEqual([[1, 2]])
  })

  it('많은 점에서도 기준점 사이 거리는 모두 반경 이상', () => {
    const pts = Array.from({ length: 500 }, (_, i) => ({ id: i, x: (i * 37) % 390, y: (i * 91) % 760 }))
    const r = greedyCluster(pts, 64)
    expect(r.reduce((s, c) => s + c.ids.length, 0)).toBe(500)
    for (let i = 0; i < r.length; i++)
      for (let j = i + 1; j < r.length; j++)
        expect(Math.hypot(r[i].x - r[j].x, r[i].y - r[j].y)).toBeGreaterThanOrEqual(64)
  })

  it('빈 입력 → 빈 결과, 잘못된 반경은 오류', () => {
    expect(greedyCluster([], 64)).toEqual([])
    expect(() => greedyCluster([], 0)).toThrow(RangeError)
  })
})

describe('shouldCluster', () => {
  it('레벨 4까지는 하나씩, 5부터 묶음', () => {
    expect(shouldCluster(4)).toBe(false)
    expect(shouldCluster(5)).toBe(true)
  })
})
