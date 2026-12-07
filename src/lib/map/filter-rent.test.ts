/**
 * 지도 필터 전세(전세가율·갭)·월세수익률(BANB-99, BANB-92 F6).
 * 케이스 ID 는 docs/qa/tc-map-filter-sheet-v1.md(BANB-96) F6-R·G6·J·F절과 같다.
 * 비율·갭·수익률은 DB(calc_rent_stats) 계산값(정수 %, 만원, 0.1% 단위 정수)을 그대로 받으므로, 여기서는 판정 경계만 본다.
 */
import { describe, expect, it } from 'vitest'
import type { NeedResult } from '../calc/engine'
import {
  activeCount,
  applyMapFilter,
  DEFAULT_FILTER,
  filterSummary,
  gapSummary,
  gapText,
  jeonseRatioSummary,
  jeonseRatioText,
  jeonseSheetSummary,
  manyUnknown,
  readMapFilter,
  rentYieldSummary,
  rentYieldText,
  serializeMapFilter,
  unknownCounts,
  type MapFilter,
} from './filter'
import {
  edgeToPos,
  GAP_AXIS,
  GAP_TICKS,
  gapPosText,
  JEONSE_RATIO_AXIS,
  posToEdge,
  RENT_YIELD_AXIS,
  RENT_YIELD_TICKS,
  rentYieldPosText,
  setLower,
  setUpper,
} from './range'
import type { AreaSummary, ComplexSummary, Judge } from './summary'

const YEAR = 2026
const EOK = 10000
let nextId = 1

type Rent = Pick<AreaSummary, 'jeonseRatio' | 'jeonseGap' | 'rentYieldTenths'>

function area(over: Partial<AreaSummary> = {}): AreaSummary {
  const id = nextId++
  return {
    id,
    exclusiveArea: 84.8,
    supplyArea: null,
    latestPrice: 10 * EOK,
    latestDate: '2026-10-24',
    jeonseRatio: 60,
    jeonseGap: 4 * EOK,
    rentYieldTenths: 33,
    ...over,
  }
}

function complex(name: string, areas: AreaSummary[], over: Partial<ComplexSummary> = {}): ComplexSummary {
  const id = nextId++
  return {
    id,
    name,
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
    areas,
    ...over,
  }
}

const one = (name: string, rent: Partial<Rent>, over: Partial<AreaSummary> = {}) => complex(name, [area({ ...rent, ...over })])
const f = (over: Partial<MapFilter>): MapFilter => ({ ...DEFAULT_FILTER, ...over })
const shown = (cs: readonly ComplexSummary[], filter: MapFilter, judge: Judge | null = null) =>
  applyMapFilter(cs, filter, judge, YEAR).views.map((v) => v.complex.name)
const UNKNOWN_JEONSE: Partial<Rent> = { jeonseRatio: null, jeonseGap: null }

describe('F6-R. 전세가율·월세수익률 경계(표시값 = 판정값, 양 끝 포함)', () => {
  it('R-01·R-02 전세가율 60% 하한: 60 통과, 59 탈락', () => {
    const cs = [one('R01', { jeonseRatio: 60 }), one('R02', { jeonseRatio: 59 })]
    expect(shown(cs, f({ jeonseRatioMin: 60 }))).toEqual(['R01'])
  })
  it('R-03·R-04 DB 정수값 58·57을 그대로 비교(부동소수 경로 없음)', () => {
    const cs = [one('R03', { jeonseRatio: 58 }), one('R04', { jeonseRatio: 57 })]
    expect(shown(cs, f({ jeonseRatioMax: 50 }))).toEqual([])
    expect(shown(cs, f({ jeonseRatioMin: 50, jeonseRatioMax: 60 }))).toEqual(['R03', 'R04'])
  })
  it('R-05 상한 70%: 70 통과, 71 탈락', () => {
    const cs = [one('R05', { jeonseRatio: 70 }), one('R05b', { jeonseRatio: 71 })]
    expect(shown(cs, f({ jeonseRatioMax: 70 }))).toEqual(['R05'])
  })
  it('R-06 105%: 상한 90% 탈락, 상한 제한 없음 통과', () => {
    const cs = [one('R06', { jeonseRatio: 105 })]
    expect(shown(cs, f({ jeonseRatioMax: 90 }))).toEqual([])
    expect(shown(cs, f({ jeonseRatioMin: 90 }))).toEqual(['R06'])
  })
  it('R-07·R-08 월세수익률 하한 3%: 3.0%(30) 통과, 2.9%(29) 탈락', () => {
    const cs = [one('R07', { rentYieldTenths: 30 }), one('R08', { rentYieldTenths: 29 })]
    expect(shown(cs, f({ rentYieldMin: 3 }))).toEqual(['R07'])
  })
  it('R-09·R-12 상한 6%: 6.0% 통과, 6.1% 탈락 / 3.6%(36)은 3~4% 안', () => {
    const cs = [one('R09', { rentYieldTenths: 60 }), one('R09b', { rentYieldTenths: 61 }), one('R12', { rentYieldTenths: 36 })]
    expect(shown(cs, f({ rentYieldMax: 6 }))).toEqual(['R09', 'R12'])
    expect(shown(cs, f({ rentYieldMin: 3, rentYieldMax: 4 }))).toEqual(['R12'])
  })
})

describe('F6-G. 갭가격·마이너스 갭', () => {
  it('G6-01 38,500, 하한 0·상한 5억 → 통과', () => {
    expect(shown([one('G1', { jeonseGap: 38500 })], f({ gapMin: 0, gapMax: 5 * EOK }))).toEqual(['G1'])
  })
  it('G6-02 갭 0: 하한 0 통과, 마이너스 갭만 탈락', () => {
    const cs = [one('G2', { jeonseGap: 0 })]
    expect(shown(cs, f({ gapMin: 0 }))).toEqual(['G2'])
    expect(shown(cs, f({ gapNegativeOnly: true }))).toEqual([])
  })
  it('G6-03·G6-04 −5,000: 하한 제한 없음(마이너스 포함)·상한 1억 통과, 하한 0 탈락', () => {
    const cs = [one('G3', { jeonseGap: -5000 })]
    expect(shown(cs, f({ gapMax: EOK }))).toEqual(['G3'])
    expect(shown(cs, f({ gapMin: 0 }))).toEqual([])
  })
  it('G6-05 상한 1억: 10,000 통과, 10,001 탈락', () => {
    const cs = [one('G5a', { jeonseGap: 10000 }), one('G5b', { jeonseGap: 10001 })]
    expect(shown(cs, f({ gapMax: EOK }))).toEqual(['G5a'])
  })
  it('G6-06·Q12 마이너스 갭만 켜면 슬라이더 값은 무시(−1만 보임), 끄면 슬라이더 값대로', () => {
    const cs = [one('neg', { jeonseGap: -1 }), one('zero', { jeonseGap: 0 }), one('pos', { jeonseGap: 2 * EOK })]
    const on = f({ gapMin: EOK, gapMax: 3 * EOK, gapNegativeOnly: true })
    expect(shown(cs, on)).toEqual(['neg'])
    expect(shown(cs, { ...on, gapNegativeOnly: false })).toEqual(['pos'])
  })
  it('G6-08 양 끝 제한 없음·스위치 끔 → 갭 조건 꺼짐', () => {
    expect(activeCount(f({ gapMin: null, gapMax: null }))).toBe(0)
    expect(shown([one('x', UNKNOWN_JEONSE)], f({}))).toEqual(['x'])
  })
})

describe('F6-J. 평형 단위 동시 만족·미확인', () => {
  const A = area({ latestPrice: 9 * EOK, jeonseRatio: 50 })
  const B = area({ latestPrice: 12 * EOK, jeonseRatio: 70 })
  const Q = complex('Q', [A, B])

  it('J-01 금액 ~10억 + 전세가율 60%+: 평형마다 조건 하나씩만 만족 → 숨김', () => {
    expect(shown([Q], f({ priceMax: 10 * EOK, jeonseRatioMin: 60 }))).toEqual([])
  })
  it('J-02 금액 ~13억이면 B가 둘 다 만족 → 보임, 대표 평형 = B', () => {
    const r = applyMapFilter([Q], f({ priceMax: 13 * EOK, jeonseRatioMin: 60 }), null, YEAR)
    expect(r.views.map((v) => v.rep?.id)).toEqual([B.id])
  })
  it('J-04 전세 0건·월세 있음: 전세 묶음만 미확인, 월세수익률은 판정', () => {
    const c = one('J4', { ...UNKNOWN_JEONSE, rentYieldTenths: 40 })
    expect(shown([c], f({ rentYieldMin: 3 }))).toEqual(['J4'])
    expect(applyMapFilter([c], f({ jeonseRatioMin: 60 }), null, YEAR).unknownExcluded.jeonse).toBe(1)
  })
  it('J-05 월세 0건: 월세수익률만 미확인', () => {
    const c = one('J5', { rentYieldTenths: null })
    expect(shown([c], f({ jeonseRatioMin: 60 }))).toEqual(['J5'])
    expect(applyMapFilter([c], f({ rentYieldMin: 3 }), null, YEAR).unknownExcluded.rentYield).toBe(1)
  })
  it('J-06 전세가율·갭 둘 다 켬, 전세 0건 단지 → 전세 N에 1곳(한 묶음)', () => {
    const c = one('J6', UNKNOWN_JEONSE)
    const filter = f({ jeonseRatioMin: 60, gapMax: 3 * EOK })
    expect(applyMapFilter([c], filter, null, YEAR).unknownExcluded).toMatchObject({ jeonse: 1, rentYield: 0 })
    expect(unknownCounts([c], filter, null, YEAR).jeonse).toBe(1)
  })
  it('J-07 전세·월세 둘 다 미확인 → 어느 N에도 안 셈', () => {
    const c = one('J7', { ...UNKNOWN_JEONSE, rentYieldTenths: null })
    const filter = f({ jeonseRatioMin: 60, rentYieldMin: 3 })
    expect(applyMapFilter([c], filter, null, YEAR).unknownExcluded).toMatchObject({ jeonse: 0, rentYield: 0 })
    expect(unknownCounts([c], filter, null, YEAR)).toMatchObject({ jeonse: 0, rentYield: 0 })
  })
  it('J-08 전세 토글만 켬: 전세 미확인 단지 보임, 월세 토글은 독립', () => {
    const jOnly = one('jOnly', UNKNOWN_JEONSE)
    const both = one('both', { ...UNKNOWN_JEONSE, rentYieldTenths: null })
    const filter = f({ jeonseRatioMin: 60, rentYieldMin: 3, includeUnknownJeonse: true })
    const r = applyMapFilter([jOnly, both], filter, null, YEAR)
    expect(r.views.map((v) => v.complex.name)).toEqual(['jOnly'])
    expect(r.unknownExcluded.rentYield).toBe(1)
  })
  it('J-09·Q13 평형 A 탈락 + 평형 B 전세 미확인 → 단지는 미확인(토글 켜면 보임)', () => {
    const c = complex('J9', [area({ jeonseRatio: 40 }), area(UNKNOWN_JEONSE)])
    const filter = f({ jeonseRatioMin: 60 })
    expect(shown([c], filter)).toEqual([])
    expect(applyMapFilter([c], filter, null, YEAR).unknownExcluded.jeonse).toBe(1)
    expect(shown([c], { ...filter, includeUnknownJeonse: true })).toEqual(['J9'])
  })
  it('Q13 조건을 모두 만족하는 평형이 있으면 다른 평형이 미확인이어도 그냥 보임', () => {
    const c = complex('ok', [area({ jeonseRatio: 70 }), area(UNKNOWN_JEONSE)])
    const r = applyMapFilter([c], f({ jeonseRatioMin: 60 }), null, YEAR)
    expect(r.views.map((v) => v.complex.name)).toEqual(['ok'])
    expect(r.unknownExcluded.jeonse).toBe(0)
  })
  it('Q13 평형마다 다른 조건이 미확인(전세 / 월세) → 합집합이 둘이라 어디에도 안 셈, 토글 하나만 켜도 보임', () => {
    const c = complex('mix', [area(UNKNOWN_JEONSE), area({ rentYieldTenths: null })])
    const filter = f({ jeonseRatioMin: 50, rentYieldMin: 3 })
    expect(applyMapFilter([c], filter, null, YEAR).unknownExcluded).toMatchObject({ jeonse: 0, rentYield: 0 })
    expect(shown([c], { ...filter, includeUnknownJeonse: true })).toEqual(['mix'])
  })
  it('미확인 평형이 금액 조건에서 탈락하면 미확인으로 세지 않음(U-06과 같은 규칙)', () => {
    const c = one('cheap', UNKNOWN_JEONSE, { latestPrice: 5 * EOK })
    expect(applyMapFilter([c], f({ priceMin: 8 * EOK, jeonseRatioMin: 60 }), null, YEAR).unknownExcluded.jeonse).toBe(0)
  })
  it('단지 단위 미확인(세대수) + 평형 전세 미확인 → 둘이라 어디에도 안 셈', () => {
    const c = one('hh', UNKNOWN_JEONSE)
    const z = { ...c, households: null }
    const filter = f({ minHouseholds: 500, jeonseRatioMin: 60 })
    expect(applyMapFilter([z], filter, null, YEAR).unknownExcluded).toMatchObject({ households: 0, jeonse: 0 })
    expect(unknownCounts([z], filter, null, YEAR)).toMatchObject({ households: 0, jeonse: 0 })
    expect(unknownCounts([z], { ...filter, includeUnknownHouseholds: true }, null, YEAR).jeonse).toBe(1)
  })
  it('U-11 토글을 켜면 늘어나는 단지 수 = 그 조건의 N', () => {
    const cs = [one('a', UNKNOWN_JEONSE), one('b', UNKNOWN_JEONSE), one('c', { jeonseRatio: 70 }), one('d', { jeonseRatio: 40 })]
    const filter = f({ jeonseRatioMin: 60 })
    const n = unknownCounts(cs, filter, null, YEAR).jeonse
    expect(n).toBe(2)
    expect(shown(cs, { ...filter, includeUnknownJeonse: true }).length - shown(cs, filter).length).toBe(n)
    // 토글을 켠 뒤에도 같은 수(시트 문구 "포함")
    expect(unknownCounts(cs, { ...filter, includeUnknownJeonse: true }, null, YEAR).jeonse).toBe(n)
  })
  it('조건이 꺼져 있으면 전세·월세 N = 0', () => {
    expect(unknownCounts([one('x', { ...UNKNOWN_JEONSE, rentYieldTenths: null })], f({}), null, YEAR)).toMatchObject({ jeonse: 0, rentYield: 0 })
  })
  it('요약값이 아예 없는 평형(필드 없음)도 미확인으로 본다', () => {
    const bare: AreaSummary = { id: nextId++, exclusiveArea: 59, supplyArea: null, latestPrice: 5 * EOK, latestDate: '2026-10-01' }
    const c = complex('bare', [bare])
    expect(applyMapFilter([c], f({ rentYieldMin: 3 }), null, YEAR).unknownExcluded.rentYield).toBe(1)
  })
})

describe('F6-J. "내 예산까지"와 동시 만족', () => {
  // 가격 ≤ 8억이면 예산 안으로 보는 가짜 판정
  const judge: Judge = (_c, a) => ({ balanceWon: a.latestPrice <= 8 * EOK ? 1 : -1 }) as unknown as NeedResult
  it('예산 안 평형은 전세 탈락, 전세 통과 평형은 예산 밖 → 숨김', () => {
    const c = complex('B1', [area({ latestPrice: 7 * EOK, jeonseRatio: 40 }), area({ latestPrice: 12 * EOK, jeonseRatio: 70 })])
    expect(shown([c], f({ priceMax: 'budget', jeonseRatioMin: 60 }), judge)).toEqual([])
  })
  it('예산 안 평형이 전세도 통과 → 보임, 대표 = 그 평형', () => {
    const ok = area({ latestPrice: 7 * EOK, jeonseRatio: 65 })
    const c = complex('B2', [ok, area({ latestPrice: 12 * EOK, jeonseRatio: 70 })])
    const r = applyMapFilter([c], f({ priceMax: 'budget', jeonseRatioMin: 60 }), judge, YEAR)
    expect(r.views.map((v) => v.rep?.id)).toEqual([ok.id])
  })
  it('예산 안 평형이 전세 미확인 → 미확인으로 셈 / 예산 밖 평형만 미확인이면 안 셈', () => {
    const inB = complex('B3', [area({ latestPrice: 7 * EOK, ...UNKNOWN_JEONSE })])
    const outB = complex('B4', [area({ latestPrice: 12 * EOK, ...UNKNOWN_JEONSE })])
    const r = applyMapFilter([inB, outB], f({ priceMax: 'budget', jeonseRatioMin: 60 }), judge, YEAR)
    expect(r.unknownExcluded.jeonse).toBe(1)
    expect(unknownCounts([inB, outB], f({ priceMax: 'budget', jeonseRatioMin: 60 }), judge, YEAR).jeonse).toBe(1)
  })
})

describe('F6-J10. "미확인이 많아요"에 전세·월세 포함', () => {
  it('전세가율만 켬, 10곳 중 5곳 전세 값 있는 평형 없음 → 표시 / 4곳 → 안 함', () => {
    const known = (n: number) => Array.from({ length: n }, (_, i) => one(`k${i}`, {}))
    const unk = (n: number) => Array.from({ length: n }, (_, i) => one(`u${i}`, UNKNOWN_JEONSE))
    const filter = f({ jeonseRatioMin: 60 })
    expect(manyUnknown([...known(5), ...unk(5)], filter, YEAR)).toBe(true)
    expect(manyUnknown([...known(6), ...unk(4)], filter, YEAR)).toBe(false)
  })
  it('평형 하나라도 전세 값이 있으면 그 단지는 분자에 안 넣음', () => {
    const partial = complex('p', [area(UNKNOWN_JEONSE), area({})])
    expect(manyUnknown([partial], f({ jeonseRatioMin: 60 }), YEAR)).toBe(false)
  })
  it('월세 조건이 꺼져 있으면 월세 미확인은 세지 않음 / 한 단지가 둘 다 미확인이어도 1곳', () => {
    const c = one('x', { ...UNKNOWN_JEONSE, rentYieldTenths: null })
    expect(manyUnknown([c, one('y', {})], f({ jeonseRatioMin: 60 }), YEAR)).toBe(true)
    expect(manyUnknown([c, one('y', {}), one('z', {})], f({ jeonseRatioMin: 60, rentYieldMin: 3 }), YEAR)).toBe(false)
  })
})

describe('F6-F. 요약 표기(BANB-92 F6 보충 표)', () => {
  it('전세가율', () => {
    expect(jeonseRatioText(f({ jeonseRatioMin: 60 }), 'long')).toBe('60% 이상')
    expect(jeonseRatioSummary(f({ jeonseRatioMin: 60 }))).toBe('전세가율 60%+')
    expect(jeonseRatioText(f({ jeonseRatioMax: 70 }), 'long')).toBe('70% 이하')
    expect(jeonseRatioSummary(f({ jeonseRatioMax: 70 }))).toBe('전세가율 ~70%')
    expect(jeonseRatioText(f({ jeonseRatioMin: 60, jeonseRatioMax: 80 }), 'long')).toBe('60~80%')
    expect(jeonseRatioSummary(f({ jeonseRatioMin: 60, jeonseRatioMax: 80 }))).toBe('전세가율 60~80%')
    expect(jeonseRatioSummary(f({ jeonseRatioMin: 60, jeonseRatioMax: 60 }))).toBe('전세가율 60%')
    expect(jeonseRatioSummary(f({}))).toBeNull()
  })
  it('갭가격', () => {
    expect(gapText(f({ gapMin: EOK }), 'long')).toBe('1억 이상')
    expect(gapSummary(f({ gapMin: EOK }))).toBe('갭 1억+')
    expect(gapText(f({ gapMax: EOK }), 'long')).toBe('1억 이하')
    expect(gapSummary(f({ gapMax: EOK }))).toBe('갭 ~1억')
    expect(gapText(f({ gapMin: 0, gapMax: EOK }), 'long')).toBe('0~1억')
    expect(gapSummary(f({ gapMin: 0, gapMax: EOK }))).toBe('갭 0~1억')
    expect(gapSummary(f({ gapMin: 5000, gapMax: EOK }))).toBe('갭 5천만~1억')
    expect(gapSummary(f({ gapMin: EOK, gapMax: 3 * EOK }))).toBe('갭 1~3억')
    expect(gapText(f({ gapMax: EOK, gapNegativeOnly: true }), 'long')).toBe('마이너스 갭만')
    expect(gapSummary(f({ gapMax: EOK, gapNegativeOnly: true }))).toBe('마이너스 갭')
  })
  it('월세수익률', () => {
    expect(rentYieldText(f({ rentYieldMin: 3 }), 'long')).toBe('3% 이상')
    expect(rentYieldSummary(f({ rentYieldMin: 3 }))).toBe('월세수익률 3%+')
    expect(rentYieldSummary(f({ rentYieldMax: 5 }))).toBe('월세수익률 ~5%')
    expect(rentYieldText(f({ rentYieldMin: 3, rentYieldMax: 5 }), 'long')).toBe('3~5%')
    expect(rentYieldSummary(f({ rentYieldMin: 3, rentYieldMax: 5 }))).toBe('월세수익률 3~5%')
  })
  it('시트 "전세" 큰 요약과 전체 요약 순서(입주년차 다음, 주차 앞)', () => {
    expect(jeonseSheetSummary(f({ jeonseRatioMin: 60, gapMax: 3 * EOK }))).toBe('전세가율 60% 이상 · 갭 3억 이하')
    expect(jeonseSheetSummary(f({ jeonseRatioMin: 60, gapNegativeOnly: true }))).toBe('전세가율 60% 이상 · 마이너스 갭만')
    expect(jeonseSheetSummary(f({}))).toBeNull()
    expect(filterSummary(f({ maxAge: 10, jeonseRatioMin: 60, gapMax: EOK, rentYieldMin: 3, minParking: 1.2 }), 'pyeong')).toBe(
      '10년 이내 · 전세가율 60%+ · 갭 ~1억 · 월세수익률 3%+ · 주차 1.2대+',
    )
    expect(activeCount(f({ jeonseRatioMin: 60, gapNegativeOnly: true, rentYieldMin: 3 }))).toBe(3)
  })
})

describe('F6-F. 저장값(아는 키·호환)', () => {
  const NEW = {
    jeonseRatioMin: 60,
    jeonseRatioMax: 80,
    gapMin: 0,
    gapMax: 10000,
    gapNegativeOnly: true,
    includeUnknownJeonse: true,
    rentYieldMin: 3,
    rentYieldMax: 5,
    includeUnknownRentYield: true,
  }
  it('F6-06 새 필드 9개는 아는 키, 왕복 같음', () => {
    const r = readMapFilter({ ...DEFAULT_FILTER, ...NEW })
    expect(r.broken).toBe(false)
    expect(r.filter).toMatchObject(NEW)
    expect(readMapFilter(JSON.parse(serializeMapFilter(r.filter))).filter).toEqual(r.filter)
  })
  it('F6-07 옛 형식(새 필드 없음) → 조용히 기본값', () => {
    const r = readMapFilter({ priceMin: 70000, buckets: ['p30'], heatings: ['지역난방'] })
    expect(r.broken).toBe(false)
    expect(r.filter).toMatchObject({ jeonseRatioMin: null, gapMin: null, gapNegativeOnly: false, rentYieldMin: null, includeUnknownJeonse: false })
  })
  it('F6-08 눈금 밖·타입 다름 → 그 항목만 기본값 + broken', () => {
    for (const bad of [{ jeonseRatioMin: 65 }, { gapMax: 15000 }, { rentYieldMin: 3.5 }, { jeonseRatioMin: '60' }, { gapMin: -5000 }]) {
      const r = readMapFilter({ minHouseholds: 500, ...bad })
      expect(r.broken).toBe(true)
      expect(r.filter.minHouseholds).toBe(500)
      expect(r.filter).toMatchObject({ jeonseRatioMin: null, gapMin: null, gapMax: null, rentYieldMin: null })
    }
  })
  it('F6-09 하한 > 상한 → 그 항목만 기본값 + broken', () => {
    const r1 = readMapFilter({ jeonseRatioMin: 80, jeonseRatioMax: 60, rentYieldMin: 3 })
    expect(r1).toMatchObject({ broken: true, filter: { jeonseRatioMin: null, jeonseRatioMax: null, rentYieldMin: 3 } })
    const r2 = readMapFilter({ rentYieldMin: 5, rentYieldMax: 3, jeonseRatioMin: 60 })
    expect(r2).toMatchObject({ broken: true, filter: { rentYieldMin: null, rentYieldMax: null, jeonseRatioMin: 60 } })
    const r3 = readMapFilter({ gapMin: 30000, gapMax: 10000, gapNegativeOnly: true })
    expect(r3).toMatchObject({ broken: true, filter: { gapMin: null, gapMax: null, gapNegativeOnly: true } })
  })
  it('하한 = 상한 정상, 갭 하한 0은 0으로 읽음(제한 없음과 다름)', () => {
    const r = readMapFilter({ jeonseRatioMin: 60, jeonseRatioMax: 60, gapMin: 0 })
    expect(r).toMatchObject({ broken: false, filter: { jeonseRatioMin: 60, jeonseRatioMax: 60, gapMin: 0 } })
  })
  it('F6-10 gapNegativeOnly "true"·1 → false + broken', () => {
    for (const v of ['true', 1]) {
      const r = readMapFilter({ gapNegativeOnly: v })
      expect(r).toMatchObject({ broken: true, filter: { gapNegativeOnly: false } })
    }
  })
})

describe('F6-F03·F04 슬라이더 눈금(lib/map/range)', () => {
  it('전세가율: 양 끝 = 제한 없음(null), 하한은 오른쪽 끝·상한은 왼쪽 끝 불가', () => {
    expect(JEONSE_RATIO_AXIS.scale).toEqual({ size: 8, loMax: 6, hiMin: 1 })
    expect(edgeToPos(JEONSE_RATIO_AXIS, null, null)).toEqual({ lo: 0, hi: 7 })
    expect(edgeToPos(JEONSE_RATIO_AXIS, 60, 80)).toEqual({ lo: 3, hi: 5 })
    expect(posToEdge(JEONSE_RATIO_AXIS, { lo: 3, hi: 5 })).toEqual({ min: 60, max: 80 })
    expect(posToEdge(JEONSE_RATIO_AXIS, { lo: 0, hi: 7 })).toEqual({ min: null, max: null })
    expect(posToEdge(JEONSE_RATIO_AXIS, setUpper(JEONSE_RATIO_AXIS.scale, { lo: 0, hi: 7 }, 0))).toEqual({ min: null, max: 40 })
  })
  it('갭: 왼쪽 끝 = 마이너스 포함 제한 없음, 0은 별도 눈금, 상한 0 가능', () => {
    expect(posToEdge(GAP_AXIS, { lo: 1, hi: 7 })).toEqual({ min: 0, max: null })
    expect(posToEdge(GAP_AXIS, { lo: 0, hi: 1 })).toEqual({ min: null, max: 0 })
    expect(edgeToPos(GAP_AXIS, 5000, 50000)).toEqual({ lo: 2, hi: 6 })
    expect(gapPosText(0)).toBe('제한 없음(마이너스 포함)')
    expect(gapPosText(3)).toBe('1억')
    expect(GAP_TICKS.map((t) => t.label)).toEqual(['–', '0', '5천', '1억', '2억', '3억', '5억'])
  })
  it('월세수익률: 2~6% 눈금, 손잡이 엇갈리면 밀어냄', () => {
    expect(RENT_YIELD_TICKS.map((t) => t.label)).toEqual(['2', '3', '4', '5', '6%'])
    const p = setLower(RENT_YIELD_AXIS.scale, edgeToPos(RENT_YIELD_AXIS, null, 3), 4)
    expect(posToEdge(RENT_YIELD_AXIS, p)).toEqual({ min: 5, max: 5 })
    expect(rentYieldPosText(6)).toBe('제한 없음')
  })
})
