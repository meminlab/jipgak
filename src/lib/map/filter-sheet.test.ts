/**
 * 지도 상세 필터 시트(BANB-93, BANB-92 F1~F3): 세대수 범위·입주년차·미확인·저장값 호환·슬라이더 눈금.
 * 케이스 ID 는 docs/qa/tc-map-filter-sheet-v1.md(BANB-96)와 같다. 올해 = 2026, 금액 단위 만원.
 */
import { describe, expect, it } from 'vitest'
import {
  activeCount,
  ageSummary,
  ageText,
  applyMapFilter,
  bucketSummary,
  contiguousBuckets,
  DEFAULT_FILTER,
  filterSummary,
  householdSummary,
  householdText,
  isFilterOn,
  kstYear,
  manyUnknown,
  readMapFilter,
  serializeMapFilter,
  unknownCounts,
  type MapFilter,
} from './filter'
import {
  AGE_SCALE,
  ageToPos,
  areaPresetLabel,
  areaTicks,
  AREA_SCALE,
  bucketsToPos,
  HOUSEHOLD_SCALE,
  householdsToPos,
  keyTarget,
  nearestStep,
  parkingToPos,
  posToAge,
  posToBuckets,
  posToHouseholds,
  posToParking,
  posToPrice,
  PRICE_SCALE,
  priceRangeText,
  priceToPos,
  setLower,
  setUpper,
} from './range'
import { ageYears, type AreaSummary, type ComplexSummary } from './summary'
import { loadedNotice, loadSaved } from './savedFilters'

const Y = 2026
let nextId = 1
function complex(over: Partial<ComplexSummary> = {}, price = 80000): ComplexSummary {
  const id = nextId++
  const area: AreaSummary = { id, exclusiveArea: 84.8, supplyArea: null, latestPrice: price, latestDate: '2026-10-24' }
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
const ids = (cs: readonly ComplexSummary[], filter: MapFilter) => applyMapFilter(cs, filter, null, Y).views.map((v) => v.complex.id)

// 공통 표본 — 입주년차(QA 표 그대로)
const A1 = complex({ approvedOn: '2017-03-02', buildYear: 2016 }) // 10
const A2 = complex({ approvedOn: '2016-12-31', buildYear: null }) // 11
const A3 = complex({ approvedOn: null, buildYear: 2017 }) // 10
const A4 = complex({ approvedOn: null, buildYear: 2016 }) // 11
const A5 = complex({ approvedOn: null, buildYear: null }) // 미확인
const A6 = complex({ approvedOn: '2026-06-30', buildYear: null }) // 1
const A7 = complex({ approvedOn: '2027-02-01', buildYear: null }) // 미래 → 미확인
const A8 = complex({ approvedOn: null, buildYear: 0 }) // 미확인
const A9 = complex({ approvedOn: '1997-01-01', buildYear: null }) // 30
const A10 = complex({ approvedOn: '1996-12-31', buildYear: null }) // 31
const A11 = complex({ approvedOn: '2007-05-01', buildYear: null }) // 20
const AGES = [A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11]

describe('F2-A. 입주년차', () => {
  it('표본의 ageYears(화면 N년차)', () => {
    expect(AGES.map((c) => ageYears(c.approvedOn, c.buildYear, Y))).toEqual([10, 11, 10, 11, null, 1, null, null, 30, 31, 20])
  })
  it('A-01·A-02 상한 10(10년 이내): approved_on 우선, build_year 로도 판정', () => {
    expect(ids(AGES, f({ maxAge: 10 }))).toEqual([A1.id, A3.id, A6.id])
    expect(ageText(f({ maxAge: 10 }), 'long')).toBe('10년 이내')
  })
  it('A-03 10~20년(양 끝 포함)', () => {
    expect(ids(AGES, f({ minAge: 10, maxAge: 20 }))).toEqual([A1.id, A2.id, A3.id, A4.id, A11.id])
    expect(ageText(f({ minAge: 10, maxAge: 20 }), 'long')).toBe('10~20년')
  })
  it('A-04·A-05 하한만', () => {
    expect(ids(AGES, f({ minAge: 20 }))).toEqual([A9.id, A10.id, A11.id])
    expect(ageText(f({ minAge: 20 }), 'long')).toBe('20년 이상')
    expect(ids(AGES, f({ minAge: 30 }))).toEqual([A9.id, A10.id])
  })
  it('A-06 상한 30은 제한 없음과 다름(31년차 숨김)', () => {
    expect(ids(AGES, f({ maxAge: 30 }))).not.toContain(A10.id)
  })
  it('A-07 하한 1·상한 제한 없음 = 꺼짐(미확인도 보임), 슬라이더 왼쪽 끝은 null 로 저장', () => {
    expect(posToAge({ lo: 0, hi: AGE_SCALE.size - 1 })).toEqual({ min: null, max: null })
    expect(ids(AGES, DEFAULT_FILTER)).toHaveLength(AGES.length)
  })
  it('A-08·A-09 같은 값', () => {
    expect(ids(AGES, f({ minAge: 10, maxAge: 10 }))).toEqual([A1.id, A3.id])
    expect(ageText(f({ minAge: 10, maxAge: 10 }), 'long')).toBe('10년차')
    expect(ids(AGES, f({ maxAge: 1 }))).toEqual([A6.id])
    expect(ageText(f({ maxAge: 1 }), 'long')).toBe('신축(1년차)')
    expect(ageSummary(f({ maxAge: 1 }))).toBe('신축')
  })
  it('A-10~A-12 미확인(둘 다 없음·build_year 0·미래 사용승인) → 숨김, 토글 켜면 보임', () => {
    expect(ids([A5, A7, A8], f({ maxAge: 10 }))).toEqual([])
    expect(ids([A5, A7, A8], f({ maxAge: 10, includeUnknownAge: true }))).toEqual([A5.id, A7.id, A8.id])
  })
  it('A-14 올해는 한국 시간', () => {
    expect(kstYear(new Date('2026-12-31T14:59:59Z'))).toBe(2026)
    expect(kstYear(new Date('2026-12-31T15:00:00Z'))).toBe(2027)
    // 2027년이 되면 A1(2017) 은 11년차 → "10년 이내"에서 빠짐
    expect(applyMapFilter([A1], f({ maxAge: 10 }), null, 2027).views).toHaveLength(0)
  })
})

describe('F2-N. 세대수 범위', () => {
  const H = [99, 100, 500, 1000, 1001, 2000, 0].map((h) => complex({ households: h }))
  const [h99, h100, h500, h1000, h1001, h2000, h0] = H
  const hNull = complex({ households: null })
  it('N-01 하한 500', () => {
    expect(ids(H, f({ minHouseholds: 500 }))).toEqual([h500.id, h1000.id, h1001.id, h2000.id])
    expect(householdText(f({ minHouseholds: 500 }), 'long')).toBe('500세대 이상')
    expect(householdSummary(f({ minHouseholds: 500 }))).toBe('500세대+')
  })
  it('N-02 상한 1,000(하한 없음) — 세대수 0은 확인된 0이라 보임(Q5)', () => {
    expect(ids(H, f({ maxHouseholds: 1000 }))).toEqual([h99.id, h100.id, h500.id, h1000.id, h0.id])
  })
  it('N-03 100~1,000', () => {
    expect(ids(H, f({ minHouseholds: 100, maxHouseholds: 1000 }))).toEqual([h100.id, h500.id, h1000.id])
  })
  it('N-04·N-06 양 끝 = 꺼짐, 왼쪽 끝 0은 null 로 저장', () => {
    expect(posToHouseholds({ lo: 0, hi: HOUSEHOLD_SCALE.size - 1 })).toEqual({ min: null, max: null })
    expect(isFilterOn(DEFAULT_FILTER)).toBe(false)
    expect(ids([...H, hNull], DEFAULT_FILTER)).toHaveLength(H.length + 1)
  })
  it('N-05 같은 값 500', () => {
    expect(ids(H, f({ minHouseholds: 500, maxHouseholds: 500 }))).toEqual([h500.id])
    expect(householdText(f({ minHouseholds: 500, maxHouseholds: 500 }), 'long')).toBe('500세대')
  })
  it('N-07·N-08 상한만 켜도 조건 켜짐 → 미확인 처리, 요약 표기', () => {
    const filter = f({ maxHouseholds: 300 })
    expect(ids([hNull], filter)).toEqual([])
    expect(applyMapFilter([hNull], filter, null, Y).unknownExcluded.households).toBe(1)
    expect(householdText(filter, 'long')).toBe('300세대 이하')
    expect(householdText(filter, 'short')).toBe('~300세대')
    expect(householdText(f({ minHouseholds: 500, maxHouseholds: 1000 }), 'short')).toBe('500~1,000세대')
  })
  it('N-09 하한 최댓값은 2,000(제한 없음까지 못 감), 상한 최솟값은 100', () => {
    expect(setLower(HOUSEHOLD_SCALE, householdsToPos(null, null), 99)).toEqual({ lo: 5, hi: 6 })
    expect(posToHouseholds({ lo: 5, hi: 6 })).toEqual({ min: 2000, max: null })
    expect(setUpper(HOUSEHOLD_SCALE, householdsToPos(null, null), -5)).toEqual({ lo: 0, hi: 1 })
    expect(posToHouseholds({ lo: 0, hi: 1 })).toEqual({ min: null, max: 100 })
  })
  it('N-10 옛 저장값(하한만) 그대로', () => {
    expect(readMapFilter({ minHouseholds: 500 }).filter).toEqual(f({ minHouseholds: 500 }))
  })
})

describe('F1-K. 슬라이더 공통(눈금·엇갈림·키보드)', () => {
  it('K-01 가까운 눈금으로', () => {
    expect(nearestStep(0.49, 5)).toBe(2)
    expect(nearestStep(-1, 5)).toBe(0)
    expect(nearestStep(2, 5)).toBe(4)
  })
  it('K-02~K-05 같은 값 허용, 엇갈리면 밀어냄, 끝에서 멈춤', () => {
    const p = { lo: 1, hi: 3 }
    expect(setLower(AGE_SCALE, p, 3)).toEqual({ lo: 3, hi: 3 })
    expect(setLower(AGE_SCALE, p, 5)).toEqual({ lo: 5, hi: 5 })
    expect(setUpper(AGE_SCALE, p, 0)).toEqual({ lo: 0, hi: 0 })
    expect(setLower(AGE_SCALE, p, 99)).toEqual({ lo: AGE_SCALE.loMax, hi: AGE_SCALE.loMax })
  })
  it('K-08 키보드 ←→ 한 칸, PageUp/Down 세 칸, Home/End', () => {
    expect(keyTarget('ArrowRight', 2, 0, 6)).toBe(3)
    expect(keyTarget('ArrowLeft', 2, 0, 6)).toBe(1)
    expect(keyTarget('PageUp', 2, 0, 6)).toBe(5)
    expect(keyTarget('PageDown', 2, 0, 6)).toBe(-1) // 범위 정리는 setLower/setUpper
    expect(keyTarget('Home', 2, 1, 6)).toBe(1)
    expect(keyTarget('End', 2, 0, 6)).toBe(6)
    expect(keyTarget('a', 2, 0, 6)).toBeNull()
  })
})

describe('F2-P. 금액 눈금', () => {
  it('P-01 0.5억 단위 0~30억 + 양 끝 제한 없음', () => {
    expect(PRICE_SCALE).toEqual({ size: 62, loMax: 60, hiMin: 1 })
    expect(posToPrice({ lo: 0, hi: 61 })).toEqual({ min: null, max: null })
    expect(posToPrice({ lo: 14, hi: 20 })).toEqual({ min: 70000, max: 100000 })
    expect(posToPrice({ lo: 60, hi: 60 })).toEqual({ min: 300000, max: 300000 })
    expect(priceToPos(5000, 300000)).toEqual({ lo: 1, hi: 60 })
  })
  it('항목 요약', () => {
    expect(priceRangeText(null, null, false)).toBe('전체')
    expect(priceRangeText(null, 100000, false)).toBe('10억 이하')
    expect(priceRangeText(70000, null, false)).toBe('7억 이상')
    expect(priceRangeText(30000, 100000, false)).toBe('3억 ~ 10억')
    expect(priceRangeText(75000, 75000, false)).toBe('7억 5,000만')
    expect(priceRangeText(30000, null, true)).toBe('3억 ~ 내 예산까지')
    expect(priceRangeText(null, null, true)).toBe('내 예산까지')
  })
})

describe('F2-G. 평형(연속 구간)', () => {
  it('G-01~G-04 슬라이더 위치 ↔ 구간', () => {
    expect(posToBuckets({ lo: 1, hi: 2 })).toEqual(['p20', 'p30'])
    expect(posToBuckets({ lo: 2, hi: 2 })).toEqual(['p30'])
    expect(posToBuckets({ lo: 0, hi: 4 })).toEqual([])
    expect(bucketsToPos([])).toEqual({ lo: 0, hi: 4 })
    expect(bucketsToPos(['p20', 'p30', 'p40'])).toEqual({ lo: 1, hi: 3 })
    for (let lo = 0; lo < AREA_SCALE.size; lo++)
      for (let hi = lo; hi < AREA_SCALE.size; hi++) expect(contiguousBuckets(posToBuckets({ lo, hi })).widened).toBe(false)
  })
  it('G-06 요약: 기존 표기 + 끝에 닿는 범위', () => {
    expect(bucketSummary(['p20', 'p30'], 'pyeong')).toBe('20·30평대')
    expect(bucketSummary(['p20', 'p30'], 'm2')).toBe('전용 50~100㎡')
    expect(bucketSummary(['u10', 'p20'], 'pyeong')).toBe('20평대 이하')
    expect(bucketSummary(['p40', 'o50'], 'pyeong')).toBe('40평대 이상')
  })
  it('G-07 ㎡ 모드 눈금·빠른 선택 칩', () => {
    expect(areaTicks('m2').map((t) => t.label)).toEqual(['~50㎡', '50~75', '75~100', '100~125', '125㎡~'])
    expect(areaPresetLabel(['p20'], 'pyeong')).toBe('20평대')
    expect(areaPresetLabel(['p20'], 'm2')).toBe('전용 50~75㎡')
    expect(areaPresetLabel(['p20', 'p30'], 'm2')).toBe('전용 50~100㎡')
    expect(areaPresetLabel(['p40', 'o50'], 'm2')).toBe('전용 100㎡ 이상')
  })
})

describe('F2-PK. 주차 한쪽 슬라이더', () => {
  it('PK-01 전체·0.8·1.0·1.2·1.5', () => {
    expect([0, 1, 2, 3, 4].map(posToParking)).toEqual([null, 0.8, 1.0, 1.2, 1.5])
    expect(parkingToPos(1.2)).toBe(3)
    expect(parkingToPos(null)).toBe(0)
  })
})

describe('F2-U·W. 미확인(입주년차 포함)', () => {
  it('U-01·U-02 입주년차 10년 이내: 미확인 1곳 제외 → 토글 켜면 보임', () => {
    const r = applyMapFilter([A5, A1], f({ maxAge: 10 }), null, Y)
    expect(r.views.map((v) => v.complex.id)).toEqual([A1.id])
    expect(r.unknownExcluded.age).toBe(1)
    expect(ids([A5, A1], f({ maxAge: 10, includeUnknownAge: true }))).toEqual([A5.id, A1.id])
  })
  it('U-03~U-05 세대수·입주년차 둘 다 미확인 → 어디에도 안 셈, 세대수 토글만 켜면 입주년차에 셈', () => {
    const Z = complex({ households: null, approvedOn: null, buildYear: null })
    const on = f({ maxAge: 10, minHouseholds: 500 })
    expect(unknownCounts([Z], on, null, Y)).toMatchObject({ households: 0, age: 0 })
    const hhToggle = { ...on, includeUnknownHouseholds: true }
    expect(unknownCounts([Z], hhToggle, null, Y).age).toBe(1)
    expect(ids([Z], hhToggle)).toEqual([])
    expect(ids([Z], { ...hhToggle, includeUnknownAge: true })).toEqual([Z.id])
  })
  it('U-06 금액에서 탈락하면 안 셈', () => {
    const cheap = complex({ approvedOn: null }, 30000)
    expect(unknownCounts([cheap], f({ maxAge: 10, priceMin: 50000 }), null, Y).age).toBe(0)
  })
  it('U-07 세대수 상한만 켬 + null → 세대수에 셈', () => {
    expect(unknownCounts([complex({ households: null })], f({ maxHouseholds: 1000 }), null, Y).households).toBe(1)
  })
  it('W-01~W-04·W-06·W-07 "미확인이 많아요"', () => {
    const known = Array.from({ length: 5 }, () => complex())
    const unk = Array.from({ length: 5 }, () => complex({ approvedOn: null, buildYear: null }))
    expect(manyUnknown([...known, ...unk], f({ maxAge: 10 }), Y)).toBe(true)
    expect(manyUnknown([...known, ...unk.slice(0, 4)], f({ minAge: 5 }), Y)).toBe(false) // 4/9
    expect(manyUnknown([...known.slice(0, 1), ...unk.slice(0, 4), ...known], f({ maxAge: 10 }), Y)).toBe(false) // 4/10
    expect(manyUnknown(unk, DEFAULT_FILTER, Y)).toBe(false)
    const both = complex({ approvedOn: null, parkingSpaces: null })
    expect(manyUnknown([both, complex(), complex()], f({ maxAge: 10, minParking: 1.0 }), Y)).toBe(false) // 1/3
    const hhNull = Array.from({ length: 5 }, () => complex({ households: null }))
    expect(manyUnknown([...known, ...hhNull], f({ maxHouseholds: 1000 }), Y)).toBe(true)
    expect(manyUnknown([], f({ maxAge: 10 }), Y)).toBe(false)
  })
})

describe('F3-C. 저장값 호환', () => {
  const old = {
    priceMin: 70000,
    priceMax: 100000,
    buckets: ['p30'],
    minHouseholds: 500,
    includeUnknownHouseholds: true,
    minParking: 1.2,
    includeUnknownParking: false,
    hallways: ['계단식'],
    includeUnknownHallway: false,
  }
  it('C-01 옛 형식 → 그대로 + 새 필드 기본값, 문구 없음', () => {
    expect(readMapFilter(old)).toEqual({ filter: f(old as Partial<MapFilter>), broken: false, widened: false })
  })
  it('C-03·C-05·C-19 새 필드는 아는 키, 왕복 같은 값', () => {
    const v = { ...old, maxHouseholds: 1000, minAge: 5, maxAge: 20, includeUnknownAge: true }
    const r = readMapFilter(v)
    expect(r.broken).toBe(false)
    expect(readMapFilter(JSON.parse(serializeMapFilter(r.filter))).filter).toEqual(r.filter)
    expect(readMapFilter({ foo: 1 }).broken).toBe(true)
  })
  it('C-06·C-08 떨어진 평형 → 넓혀 읽고 안내, 원본 그대로', () => {
    const saved = { id: 1, name: 'x', filter: { buckets: ['p20', 'p40'] }, updatedAt: '' }
    const r = loadSaved(saved)
    expect(r.filter.buckets).toEqual(['p20', 'p30', 'p40'])
    expect(r).toMatchObject({ broken: false, widened: true })
    expect(loadedNotice(r)).toBe('평형 조건을 범위로 바꿔 불러왔어요')
    expect(saved.filter.buckets).toEqual(['p20', 'p40'])
  })
  it('C-07 전 구간으로 넓어지면 꺼짐 + 안내, 연속 다섯 구간은 조용히 꺼짐', () => {
    expect(readMapFilter({ buckets: ['u10', 'o50'] })).toMatchObject({ filter: f({}), widened: true })
    expect(readMapFilter({ buckets: ['u10', 'p20', 'p30', 'p40', 'o50'] })).toMatchObject({ filter: f({}), widened: false })
  })
  it('C-10 평형 넓힘 + 다른 깨짐 → 두 문구 모두', () => {
    const r = readMapFilter({ buckets: ['p20', 'p40'], minParking: 'x' })
    expect(r.filter.minParking).toBeNull()
    expect(loadedNotice(r)).toBe('일부 조건을 불러오지 못했어요 · 평형 조건을 범위로 바꿔 불러왔어요')
  })
  it('C-12·C-13 하한 > 상한 → 그 항목만 기본값 + 문구', () => {
    expect(readMapFilter({ minHouseholds: 1000, maxHouseholds: 500, minAge: 5 })).toEqual({
      filter: f({ minAge: 5 }),
      broken: true,
      widened: false,
    })
    expect(readMapFilter({ minAge: 20, maxAge: 10, minHouseholds: 500 })).toEqual({
      filter: f({ minHouseholds: 500 }),
      broken: true,
      widened: false,
    })
  })
  it('C-14 같은 값은 정상', () => {
    expect(readMapFilter({ minHouseholds: 500, maxHouseholds: 500, minAge: 10, maxAge: 10 }).broken).toBe(false)
  })
  it.each([
    ['maxHouseholds', 400],
    ['minAge', 7],
    ['maxAge', 0],
    ['minAge', '10'],
    ['maxHouseholds', -5],
    ['maxAge', 1.5],
    ['includeUnknownAge', 'true'],
  ])('C-15·C-17 %s = %s → 그 항목만 기본값 + 문구', (key, v) => {
    const r = readMapFilter({ [key]: v, minParking: 1.2 })
    expect(r.broken).toBe(true)
    expect(r.filter).toEqual(f({ minParking: 1.2 }))
  })
  it('C-16 왼쪽 끝 숫자(세대수 0·입주년차 1)는 null 로, 문구 없음', () => {
    expect(readMapFilter({ minHouseholds: 0, minAge: 1, maxAge: 1 })).toEqual({ filter: f({ maxAge: 1 }), broken: false, widened: false })
  })
  it('C-21 전체 요약 순서', () => {
    const v = f({
      priceMin: 70000,
      priceMax: 'budget',
      buckets: ['p20', 'p30'],
      minHouseholds: 500,
      maxAge: 10,
      minParking: 1.2,
      hallways: ['계단식'],
    })
    expect(filterSummary(v, 'pyeong')).toBe('7억~예산 안 · 20·30평대 · 500세대+ · 10년 이내 · 주차 1.2대+ · 계단식')
    expect(activeCount(v)).toBe(6)
  })
})

describe('슬라이더 위치 ↔ 저장값 왕복', () => {
  it('세대수·입주년차', () => {
    expect(posToHouseholds(householdsToPos(500, 1000))).toEqual({ min: 500, max: 1000 })
    expect(posToAge(ageToPos(10, 20))).toEqual({ min: 10, max: 20 })
    expect(posToAge(ageToPos(null, 1))).toEqual({ min: null, max: 1 })
  })
})
