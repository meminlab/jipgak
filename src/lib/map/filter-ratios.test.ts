/**
 * 지도 필터 용적률·건폐율(BANB-108, BANB-92 F7).
 * 케이스 ID 는 docs/qa/tc-map-filter-sheet-v1.md(BANB-96) F7-F절과 같다.
 * 값은 complexes 원값(numeric, 문자열로 올 수도 있음)이고 판정은 정수 % 내림(ratioPercent, 상세 표시와 같은 함수)이다.
 */
import { describe, expect, it } from 'vitest'
import {
  activeCount,
  applyMapFilter,
  buildingCoverageSummary,
  buildingCoverageText,
  DEFAULT_FILTER,
  filterSummary,
  floorAreaRatioSummary,
  floorAreaRatioText,
  manyUnknown,
  parseMapFilter,
  ratiosSheetSummary,
  readMapFilter,
  serializeMapFilter,
  unknownCounts,
  type MapFilter,
} from './filter'
import { loadedNotice } from './savedFilters'
import {
  BUILDING_COVERAGE_AXIS,
  BUILDING_COVERAGE_TICKS,
  edgeToPos,
  FLOOR_AREA_RATIO_AXIS,
  FLOOR_AREA_RATIO_TICKS,
  floorAreaRatioPosText,
  posToEdge,
  setLower,
  setUpper,
} from './range'
import type { AreaSummary, ComplexSummary } from './summary'

const YEAR = 2026
let nextId = 1

function area(): AreaSummary {
  return { id: nextId++, exclusiveArea: 84.8, supplyArea: null, latestPrice: 100000, latestDate: '2026-10-24' }
}

type Ratios = Pick<ComplexSummary, 'floorAreaRatio' | 'buildingCoverageRatio'>

function complex(r: Ratios, over: Partial<ComplexSummary> = {}): ComplexSummary {
  return {
    id: nextId++,
    name: `단지${nextId}`,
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
    areas: [area()],
    ...r,
    ...over,
  }
}

const f = (over: Partial<MapFilter>): MapFilter => ({ ...DEFAULT_FILTER, ...over })
const far = (v: number | string | null) => complex({ floorAreaRatio: v, buildingCoverageRatio: 18 })
const bcr = (v: number | string | null) => complex({ floorAreaRatio: 200, buildingCoverageRatio: v })
const shown = (cs: ComplexSummary[], filter: MapFilter) => applyMapFilter(cs, filter, null, YEAR).views.map((v) => v.complex)

describe('F7-F. 판정(정수 % 내림, 양 끝 포함)', () => {
  it('F7-01 용적률 하한 200: 199.9 숨김, 200·200.9 보임', () => {
    const [a, b, c] = [far(199.9), far(200), far(200.9)]
    expect(shown([a, b, c], f({ floorAreaRatioMin: 200 }))).toEqual([b, c])
  })
  it('F7-02 용적률 상한 200: 200.9(→200) 보임, 201 숨김', () => {
    const [a, b] = [far(200.9), far(201)]
    expect(shown([a, b], f({ floorAreaRatioMax: 200 }))).toEqual([a])
  })
  it('F7-03 용적률 150~250: 150·250 보임, 149.9·251 숨김', () => {
    const cs = [far(150), far(250), far(149.9), far(251)]
    expect(shown(cs, f({ floorAreaRatioMin: 150, floorAreaRatioMax: 250 }))).toEqual(cs.slice(0, 2))
  })
  it('F7-04 건폐율 하한 20: 19.99 숨김, 20 보임', () => {
    const [a, b] = [bcr(19.99), bcr(20)]
    expect(shown([a, b], f({ buildingCoverageMin: 20 }))).toEqual([b])
  })
  it('F7-05 하한 = 상한 = 200: 200.0~200.99만', () => {
    const cs = [far(199.99), far(200), far(200.99), far(201)]
    expect(shown(cs, f({ floorAreaRatioMin: 200, floorAreaRatioMax: 200 }))).toEqual([cs[1], cs[2]])
  })
  it('F7-06 양 끝 "제한 없음" = 조건 꺼짐, 미확인 단지도 보임', () => {
    const none = complex({ floorAreaRatio: null, buildingCoverageRatio: null })
    const p = posToEdge(FLOOR_AREA_RATIO_AXIS, { lo: 0, hi: FLOOR_AREA_RATIO_AXIS.scale.size - 1 })
    expect(p).toEqual({ min: null, max: null })
    expect(shown([none], f({ floorAreaRatioMin: p.min, floorAreaRatioMax: p.max }))).toEqual([none])
    expect(activeCount(f({ floorAreaRatioMin: p.min, floorAreaRatioMax: p.max }))).toBe(0)
  })
  it('F7-08 용적률 330, 하한 300·상한 없음 → 보임 / 상한 300 → 숨김', () => {
    const c = far(330)
    expect(shown([c], f({ floorAreaRatioMin: 300 }))).toEqual([c])
    expect(shown([c], f({ floorAreaRatioMax: 300 }))).toEqual([])
  })
  it('numeric 이 문자열로 와도 같은 판정(199.99 → 199)', () => {
    const [a, b] = [far('199.99'), far('200.00')]
    expect(shown([a, b], f({ floorAreaRatioMin: 200 }))).toEqual([b])
  })
})

describe('F7-F. 미확인(용적률·건폐율 한 묶음)', () => {
  const farOnly = complex({ floorAreaRatio: 245, buildingCoverageRatio: null }) // V13
  const bcrOnly = complex({ floorAreaRatio: null, buildingCoverageRatio: 18 })
  const none = complex({ floorAreaRatio: null, buildingCoverageRatio: null })
  const farLowNoBcr = complex({ floorAreaRatio: 180, buildingCoverageRatio: null })
  const both = { floorAreaRatioMin: 200, buildingCoverageMax: 20 }

  it('F7-09 용적률만 켬: 용적률 있는 단지는 판정, 건폐율만 있는 단지는 미확인', () => {
    const filter = f({ floorAreaRatioMin: 200 })
    const r = applyMapFilter([farOnly, bcrOnly], filter, null, YEAR)
    expect(r.views.map((v) => v.complex)).toEqual([farOnly])
    expect(r.unknownExcluded.ratios).toBe(1)
    expect(shown([farOnly], f({ floorAreaRatioMin: 250 }))).toEqual([]) // 245 탈락
  })
  it('F7-10 둘 다 켬, 용적률 245·건폐율 없음 → 미확인', () => {
    const r = applyMapFilter([farOnly], f(both), null, YEAR)
    expect(r.views).toEqual([])
    expect(r.unknownExcluded.ratios).toBe(1)
    expect(unknownCounts([farOnly], f(both), null, YEAR).ratios).toBe(1)
  })
  it('F7-11 둘 다 켬, 용적률 180(탈락)·건폐율 없음 → 탈락, 미확인 N에 안 셈', () => {
    const r = applyMapFilter([farLowNoBcr], f(both), null, YEAR)
    expect(r.views).toEqual([])
    expect(r.unknownExcluded.ratios).toBe(0)
    expect(unknownCounts([farLowNoBcr], f(both), null, YEAR).ratios).toBe(0)
  })
  it('F7-12 둘 다 켬, 둘 다 없음 → 미확인 1곳(한 묶음)', () => {
    expect(applyMapFilter([none], f(both), null, YEAR).unknownExcluded.ratios).toBe(1)
    expect(unknownCounts([none], f(both), null, YEAR).ratios).toBe(1)
  })
  it('F7-13 includeUnknownRatios 켬: F7-10·F7-12 보임, F7-11 그대로 숨김', () => {
    const filter = f({ ...both, includeUnknownRatios: true })
    const r = applyMapFilter([farOnly, none, farLowNoBcr], filter, null, YEAR)
    expect(r.views.map((v) => v.complex)).toEqual([farOnly, none])
    expect(r.unknownExcluded.ratios).toBe(0)
    // 시트의 "미확인 N곳"은 토글을 켜도 같은 수(다른 항목과 같은 규칙)
    expect(unknownCounts([farOnly, none, farLowNoBcr], filter, null, YEAR).ratios).toBe(2)
  })
  it('F7-14 용적률·건폐율 미확인 + 입주년차 미확인 → 어느 N에도 안 셈', () => {
    const c = complex({ floorAreaRatio: null, buildingCoverageRatio: null }, { approvedOn: null, buildYear: null })
    const filter = f({ floorAreaRatioMin: 200, maxAge: 10 })
    const r = applyMapFilter([c], filter, null, YEAR)
    expect(r.unknownExcluded.ratios).toBe(0)
    expect(r.unknownExcluded.age).toBe(0)
    const n = unknownCounts([c], filter, null, YEAR)
    expect([n.ratios, n.age]).toEqual([0, 0])
  })
  it('F7-15 다른 조건 탈락 + 용적률 미확인 → 용적률·건폐율 N에 안 셈', () => {
    const c = complex({ floorAreaRatio: null, buildingCoverageRatio: null }, { households: 100 })
    const filter = f({ floorAreaRatioMin: 200, minHouseholds: 500 })
    expect(applyMapFilter([c], filter, null, YEAR).unknownExcluded.ratios).toBe(0)
    expect(unknownCounts([c], filter, null, YEAR).ratios).toBe(0)
  })
  it('조건이 꺼져 있으면 미확인 N = 0', () => {
    expect(unknownCounts([none], DEFAULT_FILTER, null, YEAR).ratios).toBe(0)
  })
  it('F7-26 아직 조회 전(값 null)도 값 없음과 같이 미확인', () => {
    const fresh = complex({ floorAreaRatio: null, buildingCoverageRatio: null })
    expect(applyMapFilter([fresh], f({ buildingCoverageMin: 10 }), null, YEAR).unknownExcluded.ratios).toBe(1)
  })
  it('필드가 아예 없는 단지 요약(옛 호출부)도 미확인', () => {
    const c = complex({})
    delete c.floorAreaRatio
    delete c.buildingCoverageRatio
    expect(applyMapFilter([c], f({ floorAreaRatioMin: 100 }), null, YEAR).unknownExcluded.ratios).toBe(1)
  })
})

describe('F7-16 "미확인이 많아요"', () => {
  const known = () => complex({ floorAreaRatio: 200, buildingCoverageRatio: 20 })
  const farNone = () => complex({ floorAreaRatio: null, buildingCoverageRatio: 20 })
  it('켜진 용적률 조건의 값이 없는 단지를 분자에 셈(절반 이상이면 띄움)', () => {
    expect(manyUnknown([farNone(), known()], f({ floorAreaRatioMin: 100 }), YEAR)).toBe(true)
    expect(manyUnknown([farNone(), known(), known()], f({ floorAreaRatioMin: 100 }), YEAR)).toBe(false)
  })
  it('건폐율만 켰으면 용적률이 없는 단지는 안 셈', () => {
    expect(manyUnknown([farNone(), known()], f({ buildingCoverageMin: 10 }), YEAR)).toBe(false)
  })
  it('꺼져 있으면 안 셈', () => {
    expect(manyUnknown([farNone(), farNone()], DEFAULT_FILTER, YEAR)).toBe(false)
  })
  it('다른 조건과 겹쳐도 한 단지는 1번', () => {
    const c = complex({ floorAreaRatio: null, buildingCoverageRatio: null }, { households: null })
    expect(manyUnknown([c, known(), known()], f({ floorAreaRatioMin: 100, minHouseholds: 100 }), YEAR)).toBe(false)
  })
})

describe('F7-18 요약 표기', () => {
  it('상한만 / 하한만 / 범위 / 같은 값', () => {
    expect(floorAreaRatioText(f({ floorAreaRatioMax: 200 }), 'long')).toBe('200% 이하')
    expect(floorAreaRatioSummary(f({ floorAreaRatioMax: 200 }))).toBe('용적률 ~200%')
    expect(buildingCoverageText(f({ buildingCoverageMin: 20 }), 'long')).toBe('20% 이상')
    expect(buildingCoverageSummary(f({ buildingCoverageMin: 20 }))).toBe('건폐율 20%+')
    const range = f({ floorAreaRatioMin: 150, floorAreaRatioMax: 250 })
    expect(floorAreaRatioText(range, 'long')).toBe('150~250%')
    expect(floorAreaRatioSummary(range)).toBe('용적률 150~250%')
    const same = f({ floorAreaRatioMin: 200, floorAreaRatioMax: 200 })
    expect(floorAreaRatioText(same, 'long')).toBe('200%')
    expect(floorAreaRatioSummary(same)).toBe('용적률 200%')
    expect(floorAreaRatioSummary(DEFAULT_FILTER)).toBeNull()
  })
  it('시트 항목 요약 = 두 항목 이어 쓰기', () => {
    expect(ratiosSheetSummary(f({ floorAreaRatioMax: 200, buildingCoverageMin: 20 }))).toBe('용적률 200% 이하 · 건폐율 20% 이상')
    expect(ratiosSheetSummary(f({ buildingCoverageMin: 20 }))).toBe('건폐율 20% 이상')
    expect(ratiosSheetSummary(DEFAULT_FILTER)).toBeNull()
  })
  it('칩 개수·전체 요약 순서: 입주년차 다음, 전세 앞', () => {
    const all = f({ maxAge: 10, floorAreaRatioMax: 200, buildingCoverageMin: 20, jeonseRatioMin: 60 })
    expect(activeCount(all)).toBe(4)
    expect(filterSummary(all, 'pyeong')).toBe('10년 이내 · 용적률 ~200% · 건폐율 20%+ · 전세가율 60%+')
  })
})

describe('F7-07 슬라이더 눈금·손잡이 한계', () => {
  it('눈금: 제한 없음 · 100 … 300% · 제한 없음 / 제한 없음 · 10 … 30% · 제한 없음', () => {
    expect(FLOOR_AREA_RATIO_TICKS.map((t) => t.label)).toEqual(['100', '150', '200', '250', '300%'])
    expect(BUILDING_COVERAGE_TICKS.map((t) => t.label)).toEqual(['10', '15', '20', '25', '30%'])
    expect(FLOOR_AREA_RATIO_AXIS.scale.size).toBe(7)
    expect(floorAreaRatioPosText(0)).toBe('제한 없음')
    expect(floorAreaRatioPosText(3)).toBe('200%')
  })
  it('하한은 오른쪽 "제한 없음"까지 못 가고, 상한은 왼쪽 끝까지 못 감. 엇갈리면 밀어냄', () => {
    const s = BUILDING_COVERAGE_AXIS.scale
    const all = { lo: 0, hi: s.size - 1 }
    expect(setLower(s, all, 99)).toEqual({ lo: 5, hi: 6 })
    expect(posToEdge(BUILDING_COVERAGE_AXIS, setLower(s, all, 99))).toEqual({ min: 30, max: null })
    expect(setUpper(s, all, -5)).toEqual({ lo: 0, hi: 1 })
    expect(posToEdge(BUILDING_COVERAGE_AXIS, setUpper(s, all, -5))).toEqual({ min: null, max: 10 })
    expect(setLower(s, { lo: 1, hi: 2 }, 4)).toEqual({ lo: 4, hi: 4 })
  })
  it('저장값 ↔ 위치 왕복', () => {
    const p = edgeToPos(FLOOR_AREA_RATIO_AXIS, 150, 250)
    expect(p).toEqual({ lo: 2, hi: 4 })
    expect(posToEdge(FLOOR_AREA_RATIO_AXIS, p)).toEqual({ min: 150, max: 250 })
  })
})

describe('F7-21~25 저장값', () => {
  it('F7-21 새 필드는 아는 키, 저장 → 읽기 왕복 같음', () => {
    const full = f({
      floorAreaRatioMin: 150,
      floorAreaRatioMax: 250,
      buildingCoverageMin: null,
      buildingCoverageMax: 20,
      includeUnknownRatios: true,
    })
    const r = readMapFilter(JSON.parse(serializeMapFilter(full)))
    expect(r).toEqual({ filter: full, broken: false, widened: false })
    expect(parseMapFilter(serializeMapFilter(full))).toEqual(full)
  })
  it('F7-22 옛 형식(필드 없음) → 조용히 기본값', () => {
    const r = readMapFilter({ minHouseholds: 500 })
    expect(r.broken).toBe(false)
    expect(r.filter.floorAreaRatioMin).toBeNull()
    expect(r.filter.includeUnknownRatios).toBe(false)
    expect(loadedNotice(r)).toBeNull()
  })
  it('F7-23 눈금 밖·문자열 → 그 항목만 기본값 + 문구', () => {
    const r = readMapFilter({ floorAreaRatioMin: 175, floorAreaRatioMax: 250, buildingCoverageMax: 12, minHouseholds: 500 })
    expect(r.broken).toBe(true)
    expect(r.filter.floorAreaRatioMin).toBeNull()
    expect(r.filter.floorAreaRatioMax).toBe(250)
    expect(r.filter.buildingCoverageMax).toBeNull()
    expect(r.filter.minHouseholds).toBe(500)
    expect(loadedNotice(r)).toBe('일부 조건을 불러오지 못했어요')
    const s = readMapFilter({ floorAreaRatioMin: '200' })
    expect(s.broken).toBe(true)
    expect(s.filter.floorAreaRatioMin).toBeNull()
  })
  it('F7-24 하한 > 상한 → 그 항목만 기본값 + 문구, 건폐율은 그대로', () => {
    const r = readMapFilter({ floorAreaRatioMin: 250, floorAreaRatioMax: 150, buildingCoverageMin: 15, buildingCoverageMax: 25 })
    expect(r.broken).toBe(true)
    expect([r.filter.floorAreaRatioMin, r.filter.floorAreaRatioMax]).toEqual([null, null])
    expect([r.filter.buildingCoverageMin, r.filter.buildingCoverageMax]).toEqual([15, 25])
  })
  it('F7-25 includeUnknownRatios 가 "true"·1 → false + 문구', () => {
    for (const v of ['true', 1]) {
      const r = readMapFilter({ includeUnknownRatios: v })
      expect(r.broken).toBe(true)
      expect(r.filter.includeUnknownRatios).toBe(false)
    }
  })
})
