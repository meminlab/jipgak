/** 지도 필터·마커·평/㎡ 전환(QA BANB-79 케이스 F·M·U·S절). 케이스 ID 는 QA 표와 같다. 금액 단위 만원. */
import { describe, expect, it } from 'vitest'
import type { NeedResult } from '../calc/engine'
import { parseAreaUnit } from '../areaUnit'
import { areaLabel, sheetAreaLabel } from '../detail/area'
import { areaTexts } from '../list/rows'
import { shouldCluster } from './cluster'
import {
  applyMapFilter,
  bucketLabel,
  bucketOf,
  BUCKETS,
  bucketSummary,
  clusterCounts,
  DEFAULT_FILTER,
  effectiveFilter,
  eokLabel,
  HOUSEHOLD_OPTIONS,
  householdSummary,
  isFilterOn,
  parseMapFilter,
  PRICE_OPTIONS,
  priceRangeError,
  priceSummary,
  serializeMapFilter,
  unknownHouseholdCount,
  viewFiltered,
  type BucketKey,
  type MapFilter,
} from './filter'
import {
  markerAreaLabel,
  markerAriaLabel,
  markerSubLabel,
  viewComplex,
  type AreaSummary,
  type ComplexSummary,
  type Judge,
} from './summary'

const EOK = 10000

function area(over: Partial<AreaSummary> & { id: number }): AreaSummary {
  return { exclusiveArea: 84.8, supplyArea: null, latestPrice: 87000, latestDate: '2026-10-24', ...over }
}

let nextId = 1
function complex(areas: AreaSummary[], over: Partial<ComplexSummary> = {}): ComplexSummary {
  return {
    id: nextId++,
    name: '테스트단지',
    lat: 37.5,
    lng: 127.0,
    sigunguCode: '11680',
    umdName: '대치동',
    approvedOn: '2008-03-01',
    buildYear: 2008,
    households: 1230,
    hallwayType: '계단식',
    heatingType: '지역난방',
    parkingSpaces: 1476,
    areas,
    ...over,
  }
}

/** 공통 표본 단지 X: 59㎡(전용 59.9, 공급 79.3=24평) 7억 / 84㎡(전용 84.8, 공급 111.5=34평) 12억 / 1,230세대 */
const A59 = area({ id: 59, exclusiveArea: 59.9, supplyArea: 79.3, latestPrice: 7 * EOK, latestDate: '2026-11-01' })
const A84 = area({ id: 84, exclusiveArea: 84.8, supplyArea: 111.5, latestPrice: 12 * EOK, latestDate: '2026-10-01' })
const X = complex([A59, A84])

const f = (over: Partial<MapFilter>): MapFilter => ({ ...DEFAULT_FILTER, ...over })
/** 평형 id → 잔액(원). 잔액 = 종잣돈 − 필요 자금 */
const fakeJudge =
  (balanceById: Record<number, number>): Judge =>
  (_c, a) =>
    ({ balanceWon: balanceById[a.id] }) as NeedResult
const visible = (c: ComplexSummary, filter: MapFilter, judge: Judge | null = null) =>
  applyMapFilter([c], filter, judge).views.length === 1
const repOf = (c: ComplexSummary, filter: MapFilter, judge: Judge | null = null) => viewFiltered(c, filter, judge)?.rep?.id

describe('F. 필터 판정 — 금액', () => {
  it('F-01 X, 7~10억 → 보임, 대표 59㎡(7억)', () => {
    expect(repOf(X, f({ priceMin: 7 * EOK, priceMax: 10 * EOK }))).toBe(59)
  })
  it('F-02 X, 7~10억 + 30평대 → 숨김(같은 평형이 동시에 만족 못 함)', () => {
    expect(visible(X, f({ priceMin: 7 * EOK, priceMax: 10 * EOK, buckets: ['p30'] }))).toBe(false)
  })
  it('F-03 X, 10~12억 + 30평대 → 보임, 대표 84㎡', () => {
    expect(repOf(X, f({ priceMin: 10 * EOK, priceMax: 12 * EOK, buckets: ['p30'] }))).toBe(84)
  })
  it('F-04 7억 평형, 하한 7억 / 상한 7억 → 둘 다 보임(경계 포함)', () => {
    const c = complex([area({ id: 1, latestPrice: 70000 })])
    expect(visible(c, f({ priceMin: 70000 }))).toBe(true)
    expect(visible(c, f({ priceMax: 70000 }))).toBe(true)
  })
  it('F-05 6.99억(69999) 하한 7억 / 10.0001억(100001) 상한 10억 → 둘 다 숨김', () => {
    expect(visible(complex([area({ id: 1, latestPrice: 69999 })]), f({ priceMin: 70000 }))).toBe(false)
    expect(visible(complex([area({ id: 1, latestPrice: 100001 })]), f({ priceMax: 100000 }))).toBe(false)
  })
  it('F-06 하한 10억 > 상한 7억 → 적용 막힘(검증 문구)', () => {
    expect(priceRangeError(10 * EOK, 7 * EOK)).not.toBeNull()
    expect(priceRangeError(7 * EOK, 7 * EOK)).toBeNull()
    expect(priceRangeError(10 * EOK, 'budget')).toBeNull()
    expect(priceRangeError(null, 7 * EOK)).toBeNull()
  })
  it('F-07 하한·상한 "제한 없음" → 조건 없을 때와 결과 동일(거래 없음 단지 포함)', () => {
    const none = complex([area({ id: 1, latestPrice: null, latestDate: null })])
    const r = applyMapFilter([X, none], f({ priceMin: null, priceMax: null }), null)
    expect(r.views.map((v) => v.complex.id)).toEqual([X.id, none.id])
    expect(isFilterOn(f({}))).toBe(false)
  })
  it('F-08 선택지: 0.5억 간격, 0.5억 ~ 30억', () => {
    expect(PRICE_OPTIONS[0]).toBe(5000)
    expect(PRICE_OPTIONS[PRICE_OPTIONS.length - 1]).toBe(300000)
    expect(PRICE_OPTIONS).toHaveLength(60)
    expect(PRICE_OPTIONS.every((v, i) => i === 0 || v - PRICE_OPTIONS[i - 1] === 5000)).toBe(true)
    expect([eokLabel(5000), eokLabel(75000), eokLabel(300000)]).toEqual(['0.5억', '7.5억', '30억'])
  })
  it('F-09 금액 칩 요약', () => {
    expect(priceSummary(f({ priceMin: 7 * EOK, priceMax: 10 * EOK }))).toBe('7억~10억')
    expect(priceSummary(f({ priceMin: 7 * EOK, priceMax: 'budget' }))).toBe('7억~예산 안')
    expect(priceSummary(f({ priceMin: 7 * EOK }))).toBe('7억~')
    expect(priceSummary(f({ priceMax: 'budget' }))).toBe('~예산 안')
    expect(priceSummary(f({}))).toBeNull()
  })
})

describe('F. 필터 판정 — 내 예산까지', () => {
  it('F-10 하한 7억 + 내 예산까지, 평형 A 8억·예산 안 → 보임', () => {
    const c = complex([area({ id: 1, latestPrice: 8 * EOK })])
    expect(visible(c, f({ priceMin: 7 * EOK, priceMax: 'budget' }), fakeJudge({ 1: 0 }))).toBe(true)
  })
  it('F-11 A 6억·예산 안 / B 8억·예산 밖 → 숨김', () => {
    const c = complex([area({ id: 1, latestPrice: 6 * EOK }), area({ id: 2, latestPrice: 8 * EOK })])
    expect(visible(c, f({ priceMin: 7 * EOK, priceMax: 'budget' }), fakeJudge({ 1: 5 * EOK, 2: -1 }))).toBe(false)
  })
  it('F-12 필요 자금 = 종잣돈 → 보임 / +1원 → 숨김', () => {
    const c = complex([area({ id: 1 })])
    expect(visible(c, f({ priceMax: 'budget' }), fakeJudge({ 1: 0 }))).toBe(true)
    expect(visible(c, f({ priceMax: 'budget' }), fakeJudge({ 1: -1 }))).toBe(false)
  })
  it('F-13 / S-04 내 조건 없음 → 예산 조건 미적용(하한은 유지)', () => {
    const saved = f({ priceMin: 7 * EOK, priceMax: 'budget' })
    expect(effectiveFilter(saved, false)).toEqual(f({ priceMin: 7 * EOK, priceMax: null }))
    expect(effectiveFilter(saved, true)).toBe(saved)
    const c = complex([area({ id: 1, latestPrice: 20 * EOK })])
    expect(visible(c, effectiveFilter(saved, false), null)).toBe(true)
  })
  it('예산 안 평형 중 최근 거래를 대표로(예산 밖이 더 최근이어도)', () => {
    const c = complex([
      area({ id: 1, latestPrice: 8 * EOK, latestDate: '2026-09-01' }),
      area({ id: 2, latestPrice: 9 * EOK, latestDate: '2026-11-01' }),
    ])
    const v = viewFiltered(c, f({ priceMax: 'budget' }), fakeJudge({ 1: 0, 2: -1 }))
    expect(v?.rep?.id).toBe(1)
    expect(v?.inBudget).toBe(true)
  })
})

describe('F. 필터 판정 — 평형', () => {
  it.each<[number, BucketKey]>([
    [49.99, 'u10'],
    [50, 'p20'],
    [74.99, 'p20'],
    [75, 'p30'],
    [99.99, 'p30'],
    [100, 'p40'],
    [124.99, 'p40'],
    [125, 'o50'],
  ])('F-14 전용 %f → %s (이상~미만)', (ex, key) => {
    expect(bucketOf(ex)).toBe(key)
  })
  it('F-15 20평대+40평대 선택: 30평대만 있으면 숨김, 20평대 평형 있으면 보임', () => {
    const only30 = complex([area({ id: 1, exclusiveArea: 84.8 })])
    const with20 = complex([area({ id: 1, exclusiveArea: 84.8 }), area({ id: 2, exclusiveArea: 59.9 })])
    expect(visible(only30, f({ buckets: ['p20', 'p40'] }))).toBe(false)
    expect(repOf(with20, f({ buckets: ['p20', 'p40'] }))).toBe(2)
  })
  it('F-16 평형 칩 라벨·요약', () => {
    const p30 = BUCKETS.find((b) => b.key === 'p30')!
    expect(bucketLabel(p30, 'pyeong')).toBe('30평대 · 전용 75~100㎡')
    expect(bucketLabel(p30, 'm2')).toBe('전용 75~100㎡')
    expect(bucketSummary(['p20', 'p30'], 'pyeong')).toBe('20·30평대')
    expect(bucketSummary(['p30'], 'pyeong')).toBe('30평대')
    expect(bucketSummary(['u10', 'p30'], 'pyeong')).toBe('10평대 이하 외 1')
    expect(bucketSummary(['p20', 'p30'], 'm2')).toBe('전용 50~100㎡')
    expect(bucketSummary(['p40', 'o50'], 'm2')).toBe('전용 100㎡ 이상')
    expect(bucketSummary(['u10', 'p30'], 'm2')).toBe('전용 50㎡ 미만 외 1')
    expect(bucketSummary([], 'pyeong')).toBeNull()
  })
  it('F-17 공급 34평인데 전용 74.9㎡(복도식) + 30평대 → 숨김(전용 기준)', () => {
    const c = complex([area({ id: 1, exclusiveArea: 74.9, supplyArea: 112.4 })])
    expect(markerAreaLabel(c.areas[0])).toBe('34평')
    expect(visible(c, f({ buckets: ['p30'] }))).toBe(false)
  })
  it('F-18 거래 없는 평형만 있는 단지 + 금액 또는 평형 조건 → 숨김', () => {
    const c = complex([area({ id: 1, latestPrice: null, latestDate: null })])
    expect(visible(c, f({ priceMin: 5000 }))).toBe(false)
    expect(visible(c, f({ buckets: ['p30'] }))).toBe(false)
  })
  it('F-19 거래 없는 84 + 거래 있는 59, 30평대 → 숨김', () => {
    const c = complex([
      area({ id: 1, exclusiveArea: 84.8, latestPrice: null, latestDate: null }),
      area({ id: 2, exclusiveArea: 59.9 }),
    ])
    expect(visible(c, f({ buckets: ['p30'] }))).toBe(false)
  })
  it('F-20 거래 없는 단지, 조건 전부 꺼짐(세대수만 켜진 경우 포함) → "거래 없음"으로 보임', () => {
    const c = complex([area({ id: 1, latestPrice: null, latestDate: null })])
    for (const filter of [f({}), f({ minHouseholds: 500 })]) {
      const r = applyMapFilter([c], filter, null)
      expect(r.views).toHaveLength(1)
      expect(r.views[0].rep).toBeNull()
    }
  })
})

describe('F. 필터 판정 — 세대수', () => {
  it('F-21 500+: 499 숨김 / 500 보임 / 1,230 보임', () => {
    const cs = [499, 500, 1230].map((h) => complex([area({ id: 1 })], { households: h }))
    expect(applyMapFilter(cs, f({ minHouseholds: 500 }), null).views.map((v) => v.complex.households)).toEqual([500, 1230])
  })
  it('F-22 선택지·칩 요약', () => {
    expect(HOUSEHOLD_OPTIONS).toEqual([100, 300, 500, 1000, 2000])
    expect(householdSummary(f({ minHouseholds: 500 }))).toBe('500세대+')
    expect(householdSummary(f({ minHouseholds: 1000 }))).toBe('1,000세대+')
    expect(householdSummary(f({}))).toBeNull()
  })
  it('F-23 households null + 500+ → 숨김, "미확인 N곳" N = 다른 조건은 통과한 미확인 단지 수(Q2)', () => {
    const unknownPass = complex([area({ id: 1, latestPrice: 8 * EOK })], { households: null })
    const unknownFail = complex([area({ id: 1, latestPrice: 20 * EOK })], { households: null }) // 금액에서 탈락
    const known = complex([area({ id: 1, latestPrice: 8 * EOK })], { households: 600 })
    const filter = f({ minHouseholds: 500, priceMax: 10 * EOK })
    const r = applyMapFilter([unknownPass, unknownFail, known], filter, null)
    expect(r.views.map((v) => v.complex.id)).toEqual([known.id])
    expect(r.unknownExcluded.households).toBe(1)
    expect(unknownHouseholdCount([unknownPass, unknownFail, known], filter, null)).toBe(1)
  })
  it('F-24 "미확인 단지도 보기" 켬 → 보임(늘어난 수 = N)', () => {
    const u = complex([area({ id: 1 })], { households: null })
    const r = applyMapFilter([u], f({ minHouseholds: 500, includeUnknownHouseholds: true }), null)
    expect(r.views).toHaveLength(1)
    expect(r.unknownExcluded.households).toBe(0)
    expect(DEFAULT_FILTER.includeUnknownHouseholds).toBe(false)
  })
  it('F-25 households null + "전체" → 보임, 미확인 0', () => {
    const r = applyMapFilter([complex([area({ id: 1 })], { households: null })], f({}), null)
    expect(r.views).toHaveLength(1)
    expect(r.unknownExcluded.households).toBe(0)
  })
})

describe('F-26 완료 기준: 7~10억 + 30평대 + 500세대+', () => {
  const filter = f({ priceMin: 7 * EOK, priceMax: 10 * EOK, buckets: ['p30'], minHouseholds: 500 })
  it('한 평형이 셋 다 만족하는 단지만, 마커 숫자 = 그 평형 가격', () => {
    const ok = complex(
      [
        area({ id: 1, exclusiveArea: 59.9, latestPrice: 6 * EOK, latestDate: '2026-11-20' }),
        area({ id: 2, exclusiveArea: 84.8, latestPrice: 9.5 * EOK, latestDate: '2026-10-01' }),
      ],
      { households: 800 },
    )
    const small = complex([area({ id: 1, exclusiveArea: 84.8, latestPrice: 9 * EOK })], { households: 300 })
    const r = applyMapFilter([X, ok, small], filter, null)
    expect(r.views.map((v) => v.complex.id)).toEqual([ok.id])
    expect(r.views[0].rep?.latestPrice).toBe(95000)
  })
})

describe('M. 마커·클러스터', () => {
  const A = area({ id: 1, exclusiveArea: 84.8, latestPrice: 9 * EOK, latestDate: '2026-10-01' })
  const B = area({ id: 2, exclusiveArea: 84.9, latestPrice: 9.5 * EOK, latestDate: '2026-11-20' })
  const C = area({ id: 3, exclusiveArea: 59.9, latestPrice: 9.2 * EOK, latestDate: '2026-11-28' })
  const c = complex([A, B, C])
  const filter = f({ buckets: ['p30'] })

  it('M-01 통과 A(10.01)·B(11.20), 탈락 C(11.28) → 대표 B', () => {
    expect(repOf(c, filter)).toBe(2)
  })
  it('M-01b 내 조건 있음: 통과 A(예산 안)·B(예산 밖) → 대표 A, 색 = 예산 안(Q1)', () => {
    const v = viewFiltered(c, filter, fakeJudge({ 1: 0, 2: -1, 3: 5 * EOK }))
    expect(v?.rep?.id).toBe(1)
    expect(v?.inBudget).toBe(true)
  })
  it('M-01c 통과 평형이 모두 예산 밖이면 색 = 예산 밖(탈락 평형 C가 예산 안이어도)', () => {
    const v = viewFiltered(c, filter, fakeJudge({ 1: -1, 2: -1, 3: 5 * EOK }))
    expect(v?.inBudget).toBe(false)
    expect(v?.rep?.id).toBe(2)
  })
  it('M-02 조건 없음 → 기존 viewComplex 그대로(C-08 회귀)', () => {
    const judge = fakeJudge({ 1: -1, 2: -1, 3: 1 })
    expect(viewFiltered(c, f({}), judge)).toEqual(viewComplex(c, judge))
  })
  it('필터를 거쳐도 단지 정보(스크랩 평형 목록)는 원래 평형 전부', () => {
    expect(viewFiltered(c, filter, null)?.complex.areas).toHaveLength(3)
  })
  it('M-03 클러스터 대상 10곳 중 필터 통과 4곳(예산 안 2) → 4, 예산 안 2', () => {
    const members = [true, true, false, false].map((inBudget) => ({ inBudget }))
    expect(clusterCounts(members)).toEqual({ count: 4, inBudget: 2 })
  })
  const a34 = { exclusiveArea: 84.8, supplyArea: 111.5 }
  it('M-04 레벨 1~3, 세대수 1230 → "34평 · 1,230세대"', () => {
    for (const level of [1, 2, 3]) expect(markerSubLabel(a34, 1230, level)).toBe('34평 · 1,230세대')
  })
  it('M-05 레벨 4 → "34평"만', () => {
    expect(markerSubLabel(a34, 1230, 4)).toBe('34평')
  })
  it('M-06 레벨 1~3, households null → "34평"만', () => {
    expect(markerSubLabel(a34, null, 2)).toBe('34평')
  })
  it('M-07 레벨 5 이상 → 클러스터(기존)', () => {
    expect(shouldCluster(4)).toBe(false)
    expect(shouldCluster(5)).toBe(true)
    expect(markerSubLabel(a34, 1230, 5)).toBe('34평') // 클러스터에서 혼자 남은 마커
  })
  it('M-08 aria-label 에 세대수(레벨 무관), 미확인이면 생략', () => {
    const v = viewComplex(complex([area({ id: 1, supplyArea: 111.5, latestPrice: 87000 })], { name: '가단지', households: 1230 }), null)
    expect(markerAriaLabel(v, 'pyeong')).toBe('가단지, 1,230세대, 34평 최근 거래 8억 7,000만')
    const u = viewComplex(complex([area({ id: 1, supplyArea: 111.5 })], { name: '나단지', households: null }), null)
    expect(markerAriaLabel(u, 'pyeong')).not.toContain('세대')
    const none = viewComplex(complex([area({ id: 1, latestPrice: null, latestDate: null })], { name: '다단지' }), null)
    expect(markerAriaLabel(none, 'pyeong')).toBe('다단지, 1,230세대, 거래 없음')
  })
})

describe('U. 평/㎡ 전환', () => {
  it('U-01 마커 ㎡ 모드: 전용 84.80 → "84㎡", 84.97 → "84㎡"(버림, Q3)', () => {
    expect(markerAreaLabel({ exclusiveArea: 84.8, supplyArea: 111.5 }, 'm2')).toBe('84㎡')
    expect(markerAreaLabel({ exclusiveArea: 84.97, supplyArea: null }, 'm2')).toBe('84㎡')
    expect(markerAreaLabel({ exclusiveArea: 59.99, supplyArea: null }, 'm2')).toBe('59㎡')
    expect(markerSubLabel({ exclusiveArea: 84.8, supplyArea: 111.5 }, 1230, 3, 'm2')).toBe('84㎡ · 1,230세대')
  })
  it('U-02 상세·요약 시트·목록, ㎡ 모드, 공급 있음 → 제목 84.80㎡, 부제 "공급 111.52㎡ · 34평"', () => {
    const l = areaLabel({ exclusiveArea: 84.8, supplyArea: 111.52, supplySource: 'ledger' }, false, 'm2')
    expect(l.title).toBe('84.80㎡')
    expect(l.sub).toBe('공급 111.52㎡ · 34평')
    expect(sheetAreaLabel({ exclusiveArea: 84.8, supplyArea: 111.52 }, 'm2')).toBe('84.80㎡ · 공급 111.52㎡ · 34평')
    expect(areaTexts(84.8, { value: 111.52, source: 'ledger' }, 'm2')).toEqual({ title: '84.80㎡', areaText: '공급 111.52㎡ · 34평' })
  })
  it('U-03 ㎡ 모드, 공급 없음 → 부제 "공급 미확인"', () => {
    expect(areaLabel({ exclusiveArea: 84.97, supplyArea: null, supplySource: 'not_found' }, false, 'm2').sub).toBe('공급 미확인')
    expect(areaLabel({ exclusiveArea: 84.97, supplyArea: null, supplySource: null }, true, 'm2').sub).toBe('공급 확인 중')
    expect(sheetAreaLabel({ exclusiveArea: 84.97, supplyArea: null }, 'm2')).toBe('84.97㎡ · 공급 미확인')
    expect(areaTexts(84.97, null, 'm2')).toEqual({ title: '84.97㎡', areaText: '공급 미확인' })
  })
  it('U-04 평 모드 → 기존 표기 그대로', () => {
    expect(areaLabel({ exclusiveArea: 84.8, supplyArea: 112.4, supplySource: 'ledger' }).title).toBe('34평')
    expect(areaLabel({ exclusiveArea: 84.97, supplyArea: null, supplySource: 'not_found' }, false, 'pyeong').full).toBe('전용 84.97㎡(전용 26평)')
    expect(sheetAreaLabel({ exclusiveArea: 84.8, supplyArea: 112.4 })).toBe('34평 · 전용 84.80㎡')
    expect(sheetAreaLabel({ exclusiveArea: 84.8, supplyArea: null })).toBe('전용 84.80㎡')
    expect(markerAreaLabel({ exclusiveArea: 84.97, supplyArea: null }, 'pyeong')).toBe('전용 84㎡')
  })
})

describe('S. 저장값(localStorage) 해석', () => {
  const full = f({ priceMin: 7 * EOK, priceMax: 'budget', buckets: ['p20', 'p30'], minHouseholds: 500, includeUnknownHouseholds: true })
  it('S-01 저장 → 다시 읽기 = 같은 값', () => {
    expect(parseMapFilter(serializeMapFilter(full))).toEqual(full)
    const priced = f({ priceMin: 7 * EOK, priceMax: 10 * EOK })
    expect(parseMapFilter(serializeMapFilter(priced))).toEqual(priced)
  })
  it('S-02 값 없음 → 기본값(조건 없음, 평)', () => {
    expect(parseMapFilter(null)).toEqual(DEFAULT_FILTER)
    expect(parseAreaUnit(null)).toBe('pyeong')
  })
  it.each(['{', 'null', '42', '"x"', '[]'])('S-03 깨진 값 %s → 기본값', (raw) => {
    expect(parseMapFilter(raw)).toEqual(DEFAULT_FILTER)
  })
  it('S-03 항목 단위: 하한>상한·모르는 평형 키·음수 세대수·간격 안 맞는 금액은 그 항목만 기본값', () => {
    expect(parseMapFilter(JSON.stringify({ priceMin: 10 * EOK, priceMax: 7 * EOK, buckets: ['p30'] }))).toEqual(f({ buckets: ['p30'] }))
    expect(parseMapFilter(JSON.stringify({ buckets: ['p30', 'p99', 3] })).buckets).toEqual(['p30'])
    expect(parseMapFilter(JSON.stringify({ minHouseholds: -500 })).minHouseholds).toBeNull()
    expect(parseMapFilter(JSON.stringify({ minHouseholds: 400 })).minHouseholds).toBeNull()
    expect(parseMapFilter(JSON.stringify({ priceMin: 12345 })).priceMin).toBeNull()
    expect(parseMapFilter(JSON.stringify({ priceMax: 'all' })).priceMax).toBeNull()
    expect(parseMapFilter(JSON.stringify({ includeUnknownHouseholds: 'yes' })).includeUnknownHouseholds).toBe(false)
  })
  it('S-03 areaUnit "ft" 등 → 평', () => {
    for (const raw of ['ft', '', '{', 'M2']) expect(parseAreaUnit(raw)).toBe('pyeong')
    expect(parseAreaUnit('m2')).toBe('m2')
  })
  it('평형 키는 화면 순서로 정리', () => {
    expect(parseMapFilter(JSON.stringify({ buckets: ['p30', 'p20'] })).buckets).toEqual(['p20', 'p30'])
  })
})
