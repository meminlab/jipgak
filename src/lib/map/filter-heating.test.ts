/**
 * 지도 필터 난방 방식(BANB-94, BANB-92 F2·F4).
 * 케이스 ID 는 docs/qa/tc-map-filter-sheet-v1.md(BANB-96) H·U·W·C절과 같다. 표본 T1~T8 도 QA 표 그대로.
 */
import { describe, expect, it } from 'vitest'
import {
  activeCount,
  applyMapFilter,
  DEFAULT_FILTER,
  filterSummary,
  heatingChipLabel,
  heatingSummary,
  HEATING_TYPES,
  manyUnknown,
  normalizeHeating,
  readMapFilter,
  serializeMapFilter,
  unknownCounts,
  type MapFilter,
} from './filter'
import type { AreaSummary, ComplexSummary } from './summary'

const YEAR = 2026
let nextId = 1

function complex(over: Partial<ComplexSummary> = {}): ComplexSummary {
  const id = nextId++
  const area: AreaSummary = { id, exclusiveArea: 84.8, supplyArea: null, latestPrice: 80000, latestDate: '2026-10-24' }
  return {
    id,
    name: `단지${id}`,
    lat: 37.5,
    lng: 127.0,
    sigunguCode: '11680',
    umdName: null,
    approvedOn: '2010-01-01',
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
const shown = (cs: readonly ComplexSummary[], filter: MapFilter) =>
  applyMapFilter(cs, filter, null, YEAR).views.map((v) => v.complex.name)

// 공통 표본 — 난방(F4)
const T1 = complex({ name: 'T1', heatingType: '지역난방' })
const T2 = complex({ name: 'T2', heatingType: ' 개별난방 ' })
const T3 = complex({ name: 'T3', heatingType: '중앙난방' })
const T4 = complex({ name: 'T4', heatingType: '' })
const T5 = complex({ name: 'T5', heatingType: null })
const T6 = complex({ name: 'T6', heatingType: '개별난방(도시가스)' })
const T7 = complex({ name: 'T7', heatingType: '지역' })
const T8 = complex({ name: 'T8', heatingType: '지역 난방' })
const ALL = [T1, T2, T3, T4, T5, T6, T7, T8]

describe('F4-H. 난방 판정·표기', () => {
  it('H-01 `지역`만 → T1만, T4~T8 미확인 5곳', () => {
    const filter = f({ heatings: ['지역난방'] })
    expect(shown(ALL, filter)).toEqual(['T1'])
    expect(applyMapFilter(ALL, filter, null, YEAR).unknownExcluded.heating).toBe(5)
  })
  it('H-02 `지역`+`개별` → T1·T2', () => {
    expect(shown(ALL, f({ heatings: ['지역난방', '개별난방'] }))).toEqual(['T1', 'T2'])
  })
  it('H-03 셋 다 → T1~T3, T4~T8 은 미확인(전체와 다름)', () => {
    const filter = f({ heatings: [...HEATING_TYPES] })
    expect(shown(ALL, filter)).toEqual(['T1', 'T2', 'T3'])
    expect(shown(ALL, DEFAULT_FILTER)).toHaveLength(8)
  })
  it('H-04·H-05·H-06 앞뒤 공백만 정리, 빈 값·null·변형은 미확인', () => {
    expect(normalizeHeating(' 개별난방 ')).toBe('개별난방')
    for (const raw of ['', null, '개별난방(도시가스)', '지역', '지역 난방']) expect(normalizeHeating(raw)).toBeNull()
  })
  it('H-07 선택 0개 = 조건 꺼짐', () => {
    expect(shown(ALL, f({ heatings: [] }))).toHaveLength(8)
    expect(activeCount(f({ heatings: [] }))).toBe(0)
    expect(activeCount(f({ heatings: ['중앙난방'] }))).toBe(1)
  })
  it('H-08 칩 요약: 1개 `지역난방`, 여러 개 `지역·개별난방`, 순서 지역→개별→중앙 고정', () => {
    expect(heatingSummary(DEFAULT_FILTER)).toBeNull()
    expect(heatingSummary(f({ heatings: ['지역난방'] }))).toBe('지역난방')
    expect(heatingSummary(f({ heatings: ['개별난방', '지역난방'] }))).toBe('지역·개별난방')
    expect(heatingSummary(f({ heatings: ['중앙난방', '개별난방', '지역난방'] }))).toBe('지역·개별·중앙난방')
  })
  it('H-09 시트 칩 표기 `지역`·`개별`·`중앙`', () => {
    expect(HEATING_TYPES.map(heatingChipLabel)).toEqual(['지역', '개별', '중앙'])
  })
})

describe('F4-U·W. 미확인(난방 포함)', () => {
  it('U-08 난방 지역만, T1 + T4~T8 → T1 보임, 난방 미확인 5곳, 토글 켜면 다섯 곳 추가', () => {
    const cs = [T1, T4, T5, T6, T7, T8]
    const filter = f({ heatings: ['지역난방'] })
    expect(unknownCounts(cs, filter, null, YEAR).heating).toBe(5)
    expect(shown(cs, { ...filter, includeUnknownHeating: true })).toHaveLength(6)
    // 토글을 켜도 "미확인 N곳"은 같은 수(조건 값·토글과 무관)
    expect(unknownCounts(cs, { ...filter, includeUnknownHeating: true }, null, YEAR).heating).toBe(5)
  })
  it('U-09 난방 + 입주년차 켬, 둘 다 미확인 → 어디에도 안 셈', () => {
    const Y = complex({ heatingType: null, approvedOn: null, buildYear: null })
    const filter = f({ heatings: ['지역난방'], maxAge: 20 })
    const r = applyMapFilter([Y], filter, null, YEAR)
    expect(r.views).toHaveLength(0)
    expect(r.unknownExcluded).toEqual({ households: 0, age: 0, ratios: 0, parking: 0, hallway: 0, heating: 0, jeonse: 0, rentYield: 0 })
  })
  it('U-10 다섯 조건 모두 켬, 단지마다 한 조건만 미확인 → 각 항목에 자기 N, 토글 독립', () => {
    const cs = [
      complex({ households: null, parkingSpaces: null }), // 세대수 null 이면 주차도 미확인(두 조건) → 어디에도 안 셈
      complex({ approvedOn: null }),
      complex({ parkingSpaces: null }),
      complex({ hallwayType: '기타' }),
      complex({ heatingType: '' }),
    ]
    const filter = f({ minHouseholds: 500, maxAge: 30, minParking: 1.0, hallways: ['계단식'], heatings: ['지역난방'] })
    expect(applyMapFilter(cs, filter, null, YEAR).unknownExcluded).toEqual({ households: 0, age: 1, ratios: 0, parking: 1, hallway: 1, heating: 1, jeonse: 0, rentYield: 0 })
    const heatOn = { ...filter, includeUnknownHeating: true }
    const r = applyMapFilter(cs, heatOn, null, YEAR)
    expect(r.views).toHaveLength(1)
    expect(r.unknownExcluded).toEqual({ households: 0, age: 1, ratios: 0, parking: 1, hallway: 1, heating: 0, jeonse: 0, rentYield: 0 })
  })
  it('W-05 난방만 켬, 10곳 중 5곳 미확인 → "미확인이 많아요"', () => {
    const cs = [...Array.from({ length: 5 }, () => complex()), ...Array.from({ length: 5 }, () => complex({ heatingType: null }))]
    expect(manyUnknown(cs, f({ heatings: ['개별난방'] }), YEAR)).toBe(true)
    expect(manyUnknown(cs.slice(0, 6), f({ heatings: ['개별난방'] }), YEAR)).toBe(false)
    expect(manyUnknown(cs, DEFAULT_FILTER, YEAR)).toBe(false)
  })
})

describe('F4-C. 저장값 호환(난방)', () => {
  it('C-01 옛 형식(난방 필드 없음) → 기본값, 문구 없음', () => {
    const old = { priceMin: 70000, hallways: ['계단식'], includeUnknownHallway: false }
    expect(readMapFilter(old)).toEqual({ filter: f(old as Partial<MapFilter>), broken: false, widened: false })
  })
  it('C-04 `heatings:["지역난방"]` → 그대로, 문구 없음, 왕복 같은 값', () => {
    const r = readMapFilter({ heatings: ['지역난방'], includeUnknownHeating: false })
    expect(r).toEqual({ filter: f({ heatings: ['지역난방'] }), broken: false, widened: false })
    expect(readMapFilter(JSON.parse(serializeMapFilter(r.filter))).filter).toEqual(r.filter)
  })
  it.each([
    ['배열 아님', '지역난방', []],
    ['모르는 값 섞임', ['지역난방', 'x'], ['지역난방']],
    ['칩 표기', ['지역'], []],
  ])('C-18 %s → 아는 값만 + 문구', (_n, v, want) => {
    expect(readMapFilter({ heatings: v })).toMatchObject({ filter: f({ heatings: want as MapFilter['heatings'] }), broken: true })
  })
  it('C-18 중복·순서 뒤섞임 → 고정 순서 한 번씩(문구 없음)', () => {
    expect(readMapFilter({ heatings: ['중앙난방', '지역난방', '중앙난방'] })).toEqual({
      filter: f({ heatings: ['지역난방', '중앙난방'] }),
      broken: false,
      widened: false,
    })
  })
  it('includeUnknownHeating 타입이 다르면 그 항목만 기본값 + 문구', () => {
    expect(readMapFilter({ heatings: ['개별난방'], includeUnknownHeating: 'yes' })).toEqual({
      filter: f({ heatings: ['개별난방'] }),
      broken: true,
      widened: false,
    })
  })
  it('C-21 목록 요약에 난방 포함', () => {
    expect(filterSummary(f({ hallways: ['계단식'], heatings: ['지역난방'] }), 'pyeong')).toBe('계단식 · 지역난방')
  })
})
