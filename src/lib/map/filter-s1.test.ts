/**
 * 지도 필터 확장 S1(BANB-84): 세대당 주차·복도유형·미확인 처리·이 기기 저장값.
 * 케이스 ID 는 docs/qa/tc-map-filter-v2.md(BANB-85)와 같다. 금액 단위 만원.
 */
import { describe, expect, it } from 'vitest'
import {
  applyMapFilter,
  DEFAULT_FILTER,
  HALLWAY_TYPES,
  hallwaySummary,
  isFilterOn,
  manyUnknown,
  normalizeHallway,
  PARKING_OPTIONS,
  parkingAtLeast,
  parkingOptionLabel,
  parkingPerHouseholdLabel,
  parkingSummary,
  parseMapFilter,
  serializeMapFilter,
  unknownCount,
  unknownCounts,
  type MapFilter,
} from './filter'
import type { AreaSummary, ComplexSummary } from './summary'

const EOK = 10000
let nextId = 1

function complex(over: Partial<ComplexSummary> = {}, price = 8 * EOK): ComplexSummary {
  const id = nextId++
  const area: AreaSummary = { id, exclusiveArea: 84.8, supplyArea: null, latestPrice: price, latestDate: '2026-10-24' }
  return {
    id,
    name: `단지${id}`,
    lat: 37.5,
    lng: 127.0,
    sigunguCode: '11680',
    umdName: null,
    approvedOn: null,
    buildYear: null,
    households: 1000,
    hallwayType: '계단식',
    heatingType: '지역난방',
    parkingSpaces: 1200,
    areas: [area],
    ...over,
  }
}

const f = (over: Partial<MapFilter>): MapFilter => ({ ...DEFAULT_FILTER, ...over })
const ids = (cs: readonly ComplexSummary[], filter: MapFilter) => applyMapFilter(cs, filter, null).views.map((v) => v.complex.id)
const visible = (c: ComplexSummary, filter: MapFilter) => ids([c], filter).length === 1

// 공통 표본(QA 표 그대로)
const P1 = complex({ households: 1000, parkingSpaces: 1199, hallwayType: '계단식' })
const P2 = complex({ households: 1000, parkingSpaces: 1200, hallwayType: '복도식' })
const P3 = complex({ households: 3, parkingSpaces: 4, hallwayType: '혼합식' })
const P4 = complex({ households: 200, parkingSpaces: 249, hallwayType: '기타' })
const P5 = complex({ households: 0, parkingSpaces: 100, hallwayType: null })
const P6 = complex({ households: null, parkingSpaces: 500, hallwayType: '' })
const P7 = complex({ households: 500, parkingSpaces: null, hallwayType: ' 계단식 ' })
const P8 = complex({ households: 800, parkingSpaces: 0, hallwayType: '계단' })
const P9 = complex({ households: 1000, parkingSpaces: 1005, hallwayType: '계단식' })

describe('S1-P. 세대당 주차', () => {
  it('P-01·P-02·P-11 비교는 반올림 전 값: 1199/1000 은 1.2대+ 탈락, 1200/1000 은 통과', () => {
    expect(visible(P1, f({ minParking: 1.2 }))).toBe(false)
    expect(parkingPerHouseholdLabel(1199, 1000)).toBe('1.19대') // 표시도 내림이라 판정과 일치(BANB-89)
    expect(visible(P2, f({ minParking: 1.2 }))).toBe(true)
  })
  it('P-03 4/3 → 1.2대+ 보임, 1.5대+ 숨김', () => {
    expect(visible(P3, f({ minParking: 1.2 }))).toBe(true)
    expect(visible(P3, f({ minParking: 1.5 }))).toBe(false)
  })
  it('P-04 주차 0 은 확인된 값 → 탈락(미확인 아님)', () => {
    const r = applyMapFilter([P8], f({ minParking: 0.8 }), null)
    expect(r.views).toHaveLength(0)
    expect(r.unknownExcluded.parking).toBe(0)
  })
  it('P-05·P-06 세대수 0·세대수 null·주차 null → 미확인(0 나누기 오류 없음)', () => {
    const r = applyMapFilter([P5, P6, P7], f({ minParking: 0.8 }), null)
    expect(r.views).toHaveLength(0)
    expect(r.unknownExcluded.parking).toBe(3)
    expect([P5, P6, P7].map((c) => parkingPerHouseholdLabel(c.parkingSpaces, c.households))).toEqual([null, null, null])
  })
  it('P-07 표시 내림(소수 둘째 자리, BANB-89 — 1199/1000 = 1.19대, 1005/1000 = 1.00대)', () => {
    const label = (c: ComplexSummary) => parkingPerHouseholdLabel(c.parkingSpaces, c.households)
    expect([P1, P2, P3, P4, P9, P8].map(label)).toEqual(['1.19대', '1.20대', '1.33대', '1.24대', '1.00대', '0.00대'])
    expect(parkingPerHouseholdLabel(2019, 1000)).toBe('2.01대')
    expect(parkingPerHouseholdLabel(1234, 1000)).toBe('1.23대')
    expect(parkingPerHouseholdLabel(2, 3)).toBe('0.66대') // 0.666… 내림
  })
  it('P-07b 표시값과 필터 판정이 항상 일치: 표시 ≥ 최소값 ⇔ 통과', () => {
    for (const hh of [1, 3, 7, 199, 1000, 1230, 4999])
      for (let p = 0; p <= hh * 2; p += Math.max(1, Math.floor(hh / 97))) {
        const shown = Number(parkingPerHouseholdLabel(p, hh)!.replace('대', ''))
        for (const min of PARKING_OPTIONS) expect(shown >= min).toBe(parkingAtLeast(p, hh, min))
      }
  })
  it('부동소수 경계: 선택지 모든 값에서 정확히 같은 비율은 통과, 1대 모자라면 탈락', () => {
    for (const min of PARKING_OPTIONS) {
      const hh = 1000
      const exact = Math.round(min * hh)
      expect(parkingAtLeast(exact, hh, min)).toBe(true)
      expect(parkingAtLeast(exact - 1, hh, min)).toBe(false)
    }
    expect(parkingAtLeast(4, 5, 0.8)).toBe(true) // 4/5 = 0.8
    expect(parkingAtLeast(6, 5, 1.2)).toBe(true) // 6/5 = 1.2
  })
  it('P-08 선택지: 0.8 / 1.0 / 1.2 / 1.5', () => {
    expect(PARKING_OPTIONS).toEqual([0.8, 1.0, 1.2, 1.5])
    expect(PARKING_OPTIONS.map(parkingOptionLabel)).toEqual(['0.8대', '1.0대', '1.2대', '1.5대'])
  })
  it('P-09 칩 요약', () => {
    expect(parkingSummary(f({ minParking: 1.2 }))).toBe('주차 1.2대+')
    expect(parkingSummary(f({ minParking: 1.0 }))).toBe('주차 1.0대+')
    expect(parkingSummary(f({ minParking: 0.8 }))).toBe('주차 0.8대+')
    expect(parkingSummary(f({}))).toBeNull()
  })
  it('P-10 주차 "전체" → 주차 미확인 단지도 보임, 미확인 0', () => {
    const r = applyMapFilter([P5, P6, P7], f({}), null)
    expect(r.views).toHaveLength(3)
    expect(r.unknownExcluded.parking).toBe(0)
  })
})

describe('S1-H. 복도유형', () => {
  it('H-01 계단식만 → P1 보임, P2·P3 숨김', () => {
    expect(ids([P1, P2, P3], f({ hallways: ['계단식'] }))).toEqual([P1.id])
  })
  it('H-02 계단식+혼합식 → P1·P3', () => {
    expect(ids([P1, P2, P3], f({ hallways: ['계단식', '혼합식'] }))).toEqual([P1.id, P3.id])
  })
  it('H-03 셋 다 → P1·P2·P3 보임, 기타·빈 값·null·변형은 미확인(전체와 다름)', () => {
    const r = applyMapFilter([P1, P2, P3, P4, P5, P6, P8], f({ hallways: [...HALLWAY_TYPES] }), null)
    expect(r.views.map((v) => v.complex.id)).toEqual([P1.id, P2.id, P3.id])
    expect(r.unknownExcluded.hallway).toBe(4)
  })
  it('H-04·H-05 정규화: 앞뒤 공백만 정리, 정확히 세 값일 때만 인정', () => {
    expect(normalizeHallway('계단식')).toBe('계단식')
    expect(normalizeHallway(' 계단식 ')).toBe('계단식')
    expect(normalizeHallway('계단식 ')).toBe('계단식')
    expect(normalizeHallway('계단')).toBeNull()
    expect(normalizeHallway('기타')).toBeNull()
    expect(normalizeHallway('')).toBeNull()
    expect(normalizeHallway(null)).toBeNull()
    expect(visible(P7, f({ hallways: ['계단식'] }))).toBe(true)
    expect(visible(P8, f({ hallways: ['계단식'] }))).toBe(false)
  })
  it('H-06 칩 요약: 고른 순서와 무관하게 계단식→복도식→혼합식', () => {
    expect(hallwaySummary(f({ hallways: ['계단식'] }))).toBe('계단식')
    expect(hallwaySummary(f({ hallways: ['혼합식', '계단식'] }))).toBe('계단식·혼합식')
    expect(hallwaySummary(f({ hallways: ['혼합식', '복도식', '계단식'] }))).toBe('계단식·복도식·혼합식')
  })
  it('H-07 0개 → 조건 꺼짐, 결과는 조건 없을 때와 같음', () => {
    expect(hallwaySummary(f({ hallways: [] }))).toBeNull()
    expect(isFilterOn(f({ hallways: [] }))).toBe(false)
    expect(ids([P1, P4, P5], f({ hallways: [] }))).toEqual([P1.id, P4.id, P5.id])
  })
})

describe('S1-U. 미확인 처리', () => {
  it('U-01·U-02 주차 1.2대+: 미확인 3곳 제외 → 토글 켜면 +3', () => {
    const cs = [P5, P6, P7, P2]
    const off = applyMapFilter(cs, f({ minParking: 1.2 }), null)
    expect(off.views.map((v) => v.complex.id)).toEqual([P2.id])
    expect(off.unknownExcluded.parking).toBe(3)
    const on = applyMapFilter(cs, f({ minParking: 1.2, includeUnknownParking: true }), null)
    expect(on.views).toHaveLength(4)
    // 시트 문구 "… 3곳 포함": 토글을 켜도 N 은 같다
    expect(unknownCount(cs, f({ minParking: 1.2, includeUnknownParking: true }), null, 'parking')).toBe(3)
    expect(DEFAULT_FILTER.includeUnknownParking).toBe(false)
    expect(DEFAULT_FILTER.includeUnknownHallway).toBe(false)
  })
  it('U-03 미확인 단지가 금액에서 탈락하면 N 에 안 셈', () => {
    const expensive = complex({ households: null, parkingSpaces: 500 }, 20 * EOK)
    const filter = f({ minParking: 1.2, priceMax: 10 * EOK })
    expect(applyMapFilter([expensive, P2], filter, null).unknownExcluded.parking).toBe(0)
    expect(unknownCount([expensive, P2], filter, null, 'parking')).toBe(0)
  })
  it('U-04 복도 계단식: 기타·null·빈 값·변형 4곳 제외(공백 정리된 P7 은 보임)', () => {
    const r = applyMapFilter([P4, P5, P6, P7, P8], f({ hallways: ['계단식'] }), null)
    expect(r.views.map((v) => v.complex.id)).toEqual([P7.id])
    expect(r.unknownExcluded.hallway).toBe(4)
  })
  const Z = complex({ households: null, parkingSpaces: 600 })
  it('U-05 세대수·주차 둘 다 미확인 → 어느 N 에도 안 셈', () => {
    const filter = f({ minHouseholds: 500, minParking: 1.0 })
    const r = applyMapFilter([Z], filter, null)
    expect(r.views).toHaveLength(0)
    expect(r.unknownExcluded).toEqual({ households: 0, age: 0, ratios: 0, parking: 0, hallway: 0, heating: 0, jeonse: 0, rentYield: 0 })
    expect(unknownCounts([Z], filter, null)).toEqual({ households: 0, age: 0, ratios: 0, parking: 0, hallway: 0, heating: 0, jeonse: 0, rentYield: 0 })
  })
  it('U-06 세대수 토글만 켬 → 주차 N 에 셈, 지도에는 숨김', () => {
    const filter = f({ minHouseholds: 500, includeUnknownHouseholds: true, minParking: 1.0 })
    const r = applyMapFilter([Z], filter, null)
    expect(r.views).toHaveLength(0)
    expect(r.unknownExcluded.parking).toBe(1)
    expect(unknownCount([Z], filter, null, 'parking')).toBe(1)
    expect(unknownCount([Z], filter, null, 'households')).toBe(0) // 주차가 미확인(토글 꺼짐)이라 세대수 N 에는 안 셈
  })
  it('U-07 두 토글 다 켬 → 보임', () => {
    const filter = f({ minHouseholds: 500, includeUnknownHouseholds: true, minParking: 1.0, includeUnknownParking: true })
    expect(visible(Z, filter)).toBe(true)
  })
  it('U-08 주차 통과 + 복도 null → 복도 N 에만 셈', () => {
    const W = complex({ households: 1000, parkingSpaces: 1500, hallwayType: null })
    const filter = f({ minParking: 1.2, hallways: ['계단식'] })
    expect(applyMapFilter([W], filter, null).unknownExcluded).toEqual({ households: 0, age: 0, ratios: 0, parking: 0, hallway: 1, heating: 0, jeonse: 0, rentYield: 0 })
  })
  it('U-09·U-10 세 조건 모두 켜짐: 조건마다 자기 N, 토글은 독립', () => {
    const hhU = complex({ households: null, parkingSpaces: null }) // 세대수·주차 둘 다 미확인 → 안 셈
    const hhOnly = complex({ households: null, parkingSpaces: 500 }) // 세대수 null 이면 주차도 미확인 → 안 셈
    const pkOnly = complex({ households: 1000, parkingSpaces: null })
    const hwOnly = complex({ hallwayType: '기타' })
    const hwOnly2 = complex({ hallwayType: null })
    const cs = [hhU, hhOnly, pkOnly, hwOnly, hwOnly2]
    const filter = f({ minHouseholds: 500, minParking: 1.0, hallways: ['계단식'] })
    expect(applyMapFilter(cs, filter, null).unknownExcluded).toEqual({ households: 0, age: 0, ratios: 0, parking: 1, hallway: 2, heating: 0, jeonse: 0, rentYield: 0 })
    // 복도 토글만 켜면 복도 N(2)만큼 늘고, 주차 N 은 그대로
    const hwOn = { ...filter, includeUnknownHallway: true }
    const r = applyMapFilter(cs, hwOn, null)
    expect(r.views.map((v) => v.complex.id)).toEqual([hwOnly.id, hwOnly2.id])
    expect(r.unknownExcluded).toEqual({ households: 0, age: 0, ratios: 0, parking: 1, hallway: 0, heating: 0, jeonse: 0, rentYield: 0 })
    // 입주년차 N 은 조건과 무관하게 센다(시트는 조건이 켜졌을 때만 보여 줌). 표본은 연도가 없어 hwOnly·hwOnly2 가 들어감
    expect(unknownCounts(cs, hwOn, null)).toEqual({ households: 0, age: 2, ratios: 0, parking: 1, hallway: 2, heating: 0, jeonse: 0, rentYield: 0 })
  })
  it('U-11 세대수 0: 세대수 조건에선 탈락(미확인 아님), 주차 조건에선 미확인', () => {
    expect(applyMapFilter([P5], f({ minHouseholds: 100 }), null).unknownExcluded.households).toBe(0)
    expect(visible(P5, f({ minHouseholds: 100 }))).toBe(false)
    expect(applyMapFilter([P5], f({ minParking: 0.8 }), null).unknownExcluded.parking).toBe(1)
  })
})

describe('S1-W. "미확인이 많아요" 안내', () => {
  const known = () => complex({})
  const unknown = () => complex({ parkingSpaces: null })
  const many = (k: number, u: number) => [...Array.from({ length: k }, known), ...Array.from({ length: u }, unknown)]
  const on = f({ minParking: 1.0 })
  it('W-01 10곳 중 5곳 → 표시(50% 포함)', () => expect(manyUnknown(many(5, 5), on)).toBe(true))
  it('W-02 10곳 중 4곳 → 안 함', () => expect(manyUnknown(many(6, 4), on)).toBe(false))
  it('W-03 3곳 중 2곳 / 1곳', () => {
    expect(manyUnknown(many(1, 2), on)).toBe(true)
    expect(manyUnknown(many(2, 1), on)).toBe(false)
  })
  it('W-04 세대수·주차·복도 조건이 모두 꺼짐 → 안 함', () => {
    expect(manyUnknown(many(0, 3), f({ priceMax: 10 * EOK, buckets: ['p30'] }))).toBe(false)
  })
  it('W-05 단지 0곳 → 안 함', () => expect(manyUnknown([], on)).toBe(false))
  it('W-06 한 단지가 주차·복도 둘 다 미확인 → 1곳으로 셈', () => {
    const both = complex({ parkingSpaces: null, hallwayType: null })
    const filter = f({ minParking: 1.0, hallways: ['계단식'] })
    expect(manyUnknown([both, known(), known()], filter)).toBe(false) // 1/3
    expect(manyUnknown([both, known()], filter)).toBe(true) // 1/2
  })
  it('토글 상태와 무관(켜진 조건 기준)', () => {
    expect(manyUnknown(many(1, 1), f({ minParking: 1.0, includeUnknownParking: true }))).toBe(true)
  })
})

describe('S1-L. 이 기기 저장값', () => {
  const v1 = '{"priceMin":70000,"priceMax":100000,"buckets":["p30"],"minHouseholds":500,"includeUnknownHouseholds":true}'
  it('L-01 옛 v1 값 → 다섯 항목 그대로 + 새 항목 기본값(키는 v1 유지)', () => {
    expect(parseMapFilter(v1)).toEqual({
      priceMin: 70000,
      priceMax: 100000,
      buckets: ['p30'],
      minHouseholds: 500,
      maxHouseholds: null,
      includeUnknownHouseholds: true,
      minAge: null,
      maxAge: null,
      includeUnknownAge: false,
      floorAreaRatioMin: null,
      floorAreaRatioMax: null,
      buildingCoverageMin: null,
      buildingCoverageMax: null,
      includeUnknownRatios: false,
      minParking: null,
      includeUnknownParking: false,
      hallways: [],
      includeUnknownHallway: false,
      heatings: [],
      includeUnknownHeating: false,
      jeonseRatioMin: null,
      jeonseRatioMax: null,
      gapMin: null,
      gapMax: null,
      gapNegativeOnly: false,
      includeUnknownJeonse: false,
      rentYieldMin: null,
      rentYieldMax: null,
      includeUnknownRentYield: false,
    })
  })
  it('L-02 새 값 저장 → 다시 읽기 = 같은 값', () => {
    const full = f({
      priceMin: 7 * EOK,
      priceMax: 'budget',
      buckets: ['p20'],
      minHouseholds: 500,
      includeUnknownHouseholds: true,
      minParking: 1.2,
      includeUnknownParking: true,
      hallways: ['계단식', '혼합식'],
      includeUnknownHallway: true,
    })
    expect(parseMapFilter(serializeMapFilter(full))).toEqual(full)
  })
  it.each([1.3, '1.2', -1, null])('L-03·L-07 주차 깨짐 %j → 주차만 기본값, 나머지 유지', (bad) => {
    const raw = JSON.stringify({ ...JSON.parse(v1), minParking: bad, hallways: ['복도식'] })
    expect(parseMapFilter(raw)).toEqual({ ...parseMapFilter(v1), hallways: ['복도식'] })
  })
  it('L-04 복도 깨짐 → 아는 값만(고정 순서·중복 제거), 배열 아니면 빈 배열', () => {
    const hw = (v: unknown) => parseMapFilter(JSON.stringify({ minHouseholds: 500, hallways: v }))
    expect(hw('계단식').hallways).toEqual([])
    expect(hw(['계단식', '기타']).hallways).toEqual(['계단식'])
    expect(hw(['x']).hallways).toEqual([])
    expect(hw(['계단식', '계단식']).hallways).toEqual(['계단식'])
    expect(hw(['혼합식', '계단식']).hallways).toEqual(['계단식', '혼합식'])
    expect(hw(['x']).minHouseholds).toBe(500)
  })
  it('L-05 토글 "true"·1 → false', () => {
    for (const v of ['true', 1]) {
      const r = parseMapFilter(JSON.stringify({ includeUnknownParking: v, includeUnknownHallway: v }))
      expect([r.includeUnknownParking, r.includeUnknownHallway]).toEqual([false, false])
    }
  })
  it.each(['{', 'null', '42', '"x"', '[]'])('L-06 깨진 값 %s → 예외 없이 기본값', (raw) => {
    expect(parseMapFilter(raw)).toEqual(DEFAULT_FILTER)
  })
})
