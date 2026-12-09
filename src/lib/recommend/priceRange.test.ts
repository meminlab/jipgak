/** 추천 금액 범위(BANB-149, QA tc-recommend-v1 RR 묶음) — 순수 함수 */
import { describe, expect, it } from 'vitest'
import { priceSummary, DEFAULT_FILTER } from '../map/filter'
import {
  budgetFloor,
  budgetFloorLabel,
  emptySettings,
  fewResultsLine,
  filterSummary,
  isPriceApplied,
  parseSettings,
  priceShort,
  recommendParams,
  serializeSettings,
  settingsPriceError,
  type RecommendSettings,
} from './settings'

const base = (over: Partial<RecommendSettings> = {}): RecommendSettings => ({ ...emptySettings(), ...over })
const row = (filters: unknown) => ({ filters, commuters: [], preferences: {}, excluded_complex_ids: [] })
const read = (filters: unknown) => {
  const s = parseSettings(row(filters))!
  return [s.priceMin, s.priceMax]
}
const noGeo = new Map()
const budget = { area_over: 85, limits: { '11680': [92968, 92968] as [number, number] } }

describe('기본값(RR-39·RR-40)', () => {
  it('하한 없음 · 상한 내 예산', () => {
    expect(emptySettings().priceMin).toBeNull()
    expect(emptySettings().priceMax).toBe('budget')
  })
})

describe('저장·옛 설정 호환(RR-11~RR-20)', () => {
  it('옛 행 3종: budget:true / budget:false / 키 없음', () => {
    expect(read({ budget: true })).toEqual([null, 'budget']) // RR-11
    expect(read({ budget: false })).toEqual([null, null]) // RR-12
    expect(read({ buckets: ['p30'] })).toEqual([null, 'budget']) // RR-13
  })

  it('새 키 그대로(RR-14·RR-15)', () => {
    expect(read({ price_min: 40000, price_max: 'budget' })).toEqual([40000, 'budget'])
    expect(read({ price_min: null, price_max: 80000 })).toEqual([null, 80000])
    expect(read({ price_min: null, price_max: null })).toEqual([null, null])
  })

  it('새로 저장하면 price_* 만 쓰고 budget 키는 없음, 다시 읽어도 같음(RR-16)', () => {
    for (const [min, max] of [[40000, 'budget'], [null, 80000], [null, null], [50000, 50000]] as const) {
      const s = base({ priceMin: min, priceMax: max })
      const r = serializeSettings(s)
      expect(r.filters).not.toHaveProperty('budget')
      expect(r.filters.price_min).toBe(min)
      expect(r.filters.price_max).toBe(max)
      expect(parseSettings(r)).toEqual(s)
    }
  })

  it('옛 키·새 키가 함께 있으면 새 키 우선(RR-17, RQ-P4 A)', () => {
    expect(read({ budget: false, price_max: 80000 })).toEqual([null, 80000])
    expect(read({ budget: true, price_max: null })).toEqual([null, null])
  })

  it('잘못된 값은 그 값만 기본값(RR-18, RQ-P4 A)', () => {
    for (const v of [42000, 4000, 310000, '4억', 40000.5, -5000, true]) {
      expect(read({ price_min: v, price_max: 80000 })).toEqual([null, 80000])
      expect(read({ price_min: 40000, price_max: v })).toEqual([40000, 'budget'])
    }
  })

  it('하한 > 상한인 오래된 행은 하한만 버림', () => {
    expect(read({ price_min: 80000, price_max: 40000 })).toEqual([null, 40000])
  })

  it('하한 > 상한은 지도와 같은 문구로 거부, 상한 budget 이면 비교 안 함(RR-19·RR-20)', () => {
    expect(settingsPriceError({ priceMin: 80000, priceMax: 40000 })).toBe('최소 금액이 최대 금액보다 커요. 다시 골라 주세요.')
    expect(settingsPriceError({ priceMin: 300000, priceMax: 'budget' })).toBeNull()
    expect(settingsPriceError({ priceMin: 50000, priceMax: 50000 })).toBeNull()
    expect(settingsPriceError({ priceMin: 50000, priceMax: null })).toBeNull()
  })
})

describe('RPC 인자(RR-03~RR-07, RR-10)', () => {
  const p = (s: RecommendSettings, b = budget as typeof budget | null) => recommendParams(s, b, noGeo, {})
  it('금액 상한은 p_price_max, 예산 한도 없음', () => {
    const r = p(base({ priceMin: 40000, priceMax: 80000 }))
    expect([r.p_price_min, r.p_price_max, r.p_budget]).toEqual([40000, 80000, null])
  })
  it('상한 budget 이면 p_price_max 는 null 이고 시군구별 한도만(RR-03·RR-04·RR-10)', () => {
    const r = p(base({ priceMin: 40000, priceMax: 'budget' }))
    expect([r.p_price_min, r.p_price_max, r.p_budget]).toEqual([40000, null, budget])
  })
  it('없음 · 없음 = 금액 거르기 없음(내 자금이 있어도, RR-07)', () => {
    const r = p(base({ priceMin: null, priceMax: null }))
    expect([r.p_price_min, r.p_price_max, r.p_budget]).toEqual([null, null, null])
  })
  it('자금 미입력 + 상한 budget: 예산 상한만 빠지고 하한은 적용(RR-46, RQ-P2 A)', () => {
    const r = p(base({ priceMin: 40000, priceMax: 'budget' }), null)
    expect([r.p_price_min, r.p_price_max, r.p_budget]).toEqual([40000, null, null])
  })
  it('하한만(RR-06)', () => {
    const r = p(base({ priceMin: 30000, priceMax: null }))
    expect([r.p_price_min, r.p_price_max, r.p_budget]).toEqual([30000, null, null])
  })
})

describe('"내 예산의 70%부터" 칩(RR-30~RR-36)', () => {
  it('5천만 단위 내림', () => {
    expect(budgetFloor(48600)).toBe(30000) // RR-30: 34,020
    expect(budgetFloor(92900)).toBe(65000) // RR-31: 65,030
    expect(budgetFloor(150000)).toBe(105000) // RR-32: 나누어떨어짐
  })
  it('부동소수 오차 없음: 350,000 × 0.7 = 245,000(RR-33)', () => {
    expect(budgetFloor(350000)).toBe(245000)
    expect(budgetFloor(250000)).toBe(175000)
  })
  it('0.5억 미만이면 숨김(null), 30억 초과면 30억(RR-34·RR-35, RQ-P1 A)', () => {
    expect(budgetFloor(7100)).toBeNull() // 4,970
    expect(budgetFloor(7142)).toBeNull() // 4,999.4
    expect(budgetFloor(7143)).toBe(5000) // 5,000.1
    expect(budgetFloor(500000)).toBe(300000)
    expect(budgetFloor(1_000_000)).toBe(300000) // 100억 이상(capped)
    expect(budgetFloor(428571)).toBe(295000) // 299,999.7 → 5천만 내림 29.5억(30억 바로 아래)
    expect(budgetFloor(428572)).toBe(300000) // 300,000.4 → 30억
  })
  it('자금 미입력·가용 현금 0 이면 숨김(RR-36)', () => {
    expect(budgetFloor(null)).toBeNull()
    expect(budgetFloor(0)).toBeNull()
  })
  it('칩 아래 문구', () => {
    expect(budgetFloorLabel(30000)).toBe('지금 기준 3억')
    expect(budgetFloorLabel(65000)).toBe('지금 기준 6.5억')
    expect(budgetFloorLabel(105000)).toBe('지금 기준 10.5억')
    expect(budgetFloorLabel(245000)).toBe('지금 기준 24.5억')
  })
})

describe('결과 요약 문구(RR-41~RR-47)', () => {
  it('지도 칩과 같은 표기', () => {
    expect(filterSummary(base({ buckets: ['p30'], priceMin: 40000, priceMax: 'budget', minHouseholds: 300 }), true)).toBe('30평대 · 4억~예산 안 · 300세대+') // RR-41
    expect(filterSummary(base({ priceMin: 40000, priceMax: 80000, minHouseholds: 0 }), true)).toBe('전체 평형 · 4억~8억') // RR-42
    expect(filterSummary(base({ priceMin: null, priceMax: 'budget', minHouseholds: 0 }), true)).toBe('전체 평형 · ~예산 안') // RR-43
    expect(filterSummary(base({ priceMin: 35000, priceMax: null, minHouseholds: 0 }), true)).toBe('전체 평형 · 3.5억~') // RR-44
    expect(filterSummary(base({ priceMin: null, priceMax: null, minHouseholds: 0 }), true)).toBe('전체 평형') // RR-45
  })
  it('자금 미입력이면 예산 상한은 빼고 보임(RR-46)', () => {
    expect(filterSummary(base({ priceMin: 40000, priceMax: 'budget', minHouseholds: 0 }), false)).toBe('전체 평형 · 4억~')
    expect(filterSummary(base({ priceMin: null, priceMax: 'budget', minHouseholds: 0 }), false)).toBe('전체 평형')
  })
  it('같은 범위의 지도 priceSummary 와 문자열이 같음(RR-47)', () => {
    const cases: [number | null, RecommendSettings['priceMax']][] = [[40000, 'budget'], [40000, 80000], [null, 'budget'], [35000, null], [null, 50000], [50000, 50000]]
    for (const [min, max] of cases) {
      expect(priceShort({ priceMin: min, priceMax: max }, true)).toBe(priceSummary({ ...DEFAULT_FILTER, priceMin: min, priceMax: max }))
    }
  })
})

describe('적은 결과 안내 줄(RR-48~RR-51, RQ-P3)', () => {
  it('금액이 적용되는지', () => {
    expect(isPriceApplied({ priceMin: null, priceMax: 'budget' }, true)).toBe(true)
    expect(isPriceApplied({ priceMin: null, priceMax: 'budget' }, false)).toBe(false)
    expect(isPriceApplied({ priceMin: 40000, priceMax: 'budget' }, false)).toBe(true)
    expect(isPriceApplied({ priceMin: null, priceMax: null }, true)).toBe(false)
    expect(isPriceApplied({ priceMin: null, priceMax: 80000 }, false)).toBe(true)
  })
  it('세대수·금액 둘 다 켬 → 세대수 문구 + 버튼 2개', () => {
    expect(fewResultsLine(300, true, 5)).toEqual({ text: '300세대 이상 후보가 5곳이에요.', households: true, price: true })
  })
  it('금액만 켬 → "금액 범위 안 후보가 N곳이에요." + 버튼 1개', () => {
    expect(fewResultsLine(0, true, 3)).toEqual({ text: '금액 범위 안 후보가 3곳이에요.', households: false, price: true })
  })
  it('10개 이상·0개·둘 다 끔이면 없음', () => {
    expect(fewResultsLine(0, true, 10)).toBeNull()
    expect(fewResultsLine(300, true, 0)).toBeNull()
    expect(fewResultsLine(0, false, 3)).toBeNull()
  })
})
