/**
 * 인접 구 계산(명세 A2 v4 "출퇴근 지역 기준") — 경계를 200m 이상 선으로 공유하면 인접, 꼭짓점만 닿으면 아님.
 * 실제 파일(public/geo/sigungu-adjacency-20261001.json)이 계산 규칙과 같은지도 본다.
 */
import { describe, expect, it } from 'vitest'
import boundary from '../../../public/geo/sigungu-boundary-20261001.json'
import adjacencyFile from '../../../public/geo/sigungu-adjacency-20261001.json'
import stationsFile from '../../../public/geo/stations-20260625.json'
import stationPoints from '../../../supabase/functions/commute-time/station-points.json'
import { adjacencyOf, centerOf, sharedBorderLengths, sigunguAt, type BoundaryFeature, type Position } from './geo'

// 위도 37.5°에서 경도 0.01° ≈ 884m, 위도 0.01° ≈ 1,112m
const square = (code: string, x0: number, y0: number, x1: number, y1: number): BoundaryFeature => ({
  properties: { code },
  geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] as Position[]] },
})

describe('adjacencyOf', () => {
  // A | B 는 한 변(약 1.1km)을 공유, C 는 A 와 꼭짓점 하나만, D 는 B 와 아주 짧은 변(약 110m)만 공유
  const A = square('11000', 127.0, 37.5, 127.01, 37.51)
  const B = square('22000', 127.01, 37.5, 127.02, 37.51)
  const C = square('33000', 127.01, 37.51, 127.02, 37.52)
  const C2 = square('33000', 126.99, 37.51, 127.0, 37.52) // A 와 꼭짓점(127.0, 37.51)만 닿음
  const D: BoundaryFeature = {
    properties: { code: '44000' },
    geometry: {
      type: 'Polygon',
      coordinates: [[[127.02, 37.5], [127.03, 37.5], [127.03, 37.501], [127.02, 37.501], [127.02, 37.5]] as Position[]],
    },
  }
  // B 의 오른쪽 변을 (37.5~37.501) 과 (37.501~37.51) 두 조각으로 나눈 모양이어야 D 와 공유 변이 생긴다
  const B2: BoundaryFeature = {
    properties: { code: '22000' },
    geometry: {
      type: 'Polygon',
      coordinates: [[[127.01, 37.5], [127.02, 37.5], [127.02, 37.501], [127.02, 37.51], [127.01, 37.51], [127.01, 37.5]] as Position[]],
    },
  }

  it('변을 공유하면 인접(대칭), 자기 자신은 없음', () => {
    const adj = adjacencyOf([A, B])
    expect(adj).toEqual({ '11000': ['22000'], '22000': ['11000'] })
  })

  it('꼭짓점만 닿으면 인접 아님', () => {
    expect(adjacencyOf([A, C2])).toEqual({ '11000': [], '33000': [] })
  })

  it('200m 미만 공유는 인접 아님, 길이는 따로 셀 수 있음', () => {
    const lens = sharedBorderLengths([B2, D])
    expect(lens.get('22000|44000')).toBeGreaterThan(100)
    expect(lens.get('22000|44000')).toBeLessThan(200)
    expect(adjacencyOf([B2, D])).toEqual({ '22000': [], '44000': [] })
    expect(adjacencyOf([B2, D], 100)).toEqual({ '22000': ['44000'], '44000': ['22000'] })
  })

  it('B·C 위아래 변 공유', () => {
    expect(adjacencyOf([A, B, C])['33000']).toEqual(['22000'])
  })
})

describe('sigunguAt', () => {
  const A = square('11000', 127.0, 37.5, 127.01, 37.51)
  const B = square('22000', 127.01, 37.5, 127.02, 37.51)
  it('들어 있는 구, 밖이면 null', () => {
    expect(sigunguAt([A, B], 127.005, 37.505)).toBe('11000')
    expect(sigunguAt([A, B], 127.015, 37.505)).toBe('22000')
    expect(sigunguAt([A, B], 127.05, 37.505)).toBeNull()
  })
  it('구멍 안은 밖', () => {
    const holed: BoundaryFeature = {
      properties: { code: '55000' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[127.0, 37.5], [127.03, 37.5], [127.03, 37.53], [127.0, 37.53], [127.0, 37.5]],
          [[127.01, 37.51], [127.02, 37.51], [127.02, 37.52], [127.01, 37.52], [127.01, 37.51]],
        ] as Position[][],
      },
    }
    expect(sigunguAt([holed], 127.005, 37.505)).toBe('55000')
    expect(sigunguAt([holed], 127.015, 37.515)).toBeNull()
  })
})

describe('정적 파일', () => {
  const features = (boundary as unknown as { features: BoundaryFeature[] }).features
  const adj = (adjacencyFile as { adjacency: Record<string, string[]> }).adjacency

  it('인접 파일 = 경계 파일에서 다시 계산한 값', () => {
    expect(adj).toEqual(adjacencyOf(features))
  })

  it('대칭, 자기 자신 없음, 모든 수집 구가 키', () => {
    expect(Object.keys(adj).sort()).toEqual(features.map((f) => f.properties.code).sort())
    for (const [k, list] of Object.entries(adj)) {
      expect(list).not.toContain(k)
      for (const o of list) expect(adj[o]).toContain(k)
    }
  })

  it('알려진 이웃: 강남구 ↔ 서초·송파, 한강 건너 성동·광진·용산도 인접', () => {
    expect(adj['11680']).toEqual(expect.arrayContaining(['11650', '11710', '11200', '11215', '11170']))
    expect(adj['11680']).not.toContain('11350') // 노원구
  })

  it('역 목록: 역 ID 형식·중복 없음, 구는 수집 구, 강남역 = 강남구(주소 기준)', () => {
    const st = (stationsFile as { stations: { id: string; name: string; sigungu: string }[] }).stations
    const ids = new Set(st.map((s) => s.id))
    expect(ids.size).toBe(st.length)
    for (const s of st) {
      expect(s.id).toMatch(/^[A-Z0-9]{2,8}$/)
      expect(adj[s.sigungu]).toBeDefined()
    }
    expect(st.find((s) => s.id === '0222')).toMatchObject({ name: '강남역', sigungu: '11680' })
    expect(st.filter((s) => s.name === '이촌역')).toHaveLength(1) // 4호선·경의중앙선 한 역
  })
})

describe('역·동 대표 좌표(출퇴근 시간 도착지, BANB-134 QA G-01·G-02·G-04)', () => {
  it('centerOf: 평균(소수 6자리), 좌표 없는 점은 뺀다', () => {
    expect(centerOf([{ lat: 37.5, lng: 127.0 }, { lat: 37.52, lng: 127.02 }, { lat: null, lng: null }])).toEqual({ lat: 37.51, lng: 127.01 })
    expect(centerOf([{ lat: null, lng: 127 }])).toBeNull()
    expect(centerOf([])).toBeNull()
  })
  it('환승역(강남: 2호선 + 신분당선 원본 좌표 평균) · 단일역(가능) 손계산과 같다', () => {
    const pts: Record<string, number[]> = stationPoints.points
    // 원본(역사정보 2026-06-25): 0222 강남 2호선 37.49805, 127.02795 / D007 강남 신분당선 37.4973854397871, 127.02787893753
    expect(pts['0222']).toEqual([37.497718, 127.027914])
    // 0132 시청 1호선 37.565211, 126.977207 / 0201 시청 2호선 37.563534, 126.975271
    expect(pts['0132'][1]).toBe(126.976239)
    expect(Math.abs(pts['0132'][0] - 37.5643725)).toBeLessThan(1e-6)
    // 1907 가능역 경원선 37.748362, 127.044251 (단일)
    expect(pts['1907']).toEqual([37.748362, 127.044251])
  })
  it('근무지 역 목록의 모든 역 ID 에 대표 좌표가 있다(누락 0)', () => {
    const pts: Record<string, number[]> = stationPoints.points
    const missing = stationsFile.stations.filter((s) => !pts[s.id])
    expect(missing).toEqual([])
    expect(Object.keys(pts).length).toBe(stationsFile.stations.length)
    expect(stationPoints.basis_date).toBe(stationsFile.basis_date)
  })
})

