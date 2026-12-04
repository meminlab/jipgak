/**
 * 예산 거르기(QA RF-03·RF-04): 서버에 넘기는 최대 매수가가 지도 "내 예산까지" 판정(computeNeed balanceWon ≥ 0)과
 * 만원 단위까지 같아야 한다 — 최대가는 들어가고, 1만원 더 비싸면 안 들어간다.
 */
import { describe, expect, it } from 'vitest'
import { fundsPolicy } from '../calc/__fixtures__/seedPolicy'
import { computeNeed, type BuyerProfile } from '../calc/engine'
import { SEARCH_MAX } from '../calc/maxPrice'
import { isRegulatedSigungu, regionOf, type Region } from '../calc/policy'
import { budgetLimits, exactMaxPrice } from './budget'

const policy = fundsPolicy()

function profile(cash: number, income: number | null, over: Partial<BuyerProfile> = {}): BuyerProfile {
  return {
    seedMoney: cash,
    annualIncome: income,
    existingAnnualDebt: 0,
    houseCount: 0,
    isFirstTimeBuyer: false,
    interestRatePct: 4.0,
    loanTermYears: 30,
    lenderType: 'bank',
    includeMovingCost: false,
    movingCost: 0,
    ...over,
  }
}
const inBudget = (p: BuyerProfile, r: Region, price: number, area: number) => (computeNeed(policy, p, r, price, area).balanceWon ?? -1) >= 0

const REG: Region = { isCapital: true, isRegulated: true }
const UNREG: Region = { isCapital: true, isRegulated: false }

describe('exactMaxPrice', () => {
  const cases: [string, BuyerProfile, Region][] = [
    ['규제·소득 있음', profile(38000, 8000), REG],
    ['비규제·소득 있음', profile(38000, 8000), UNREG],
    ['소득 없음(DSR 계산 불가)', profile(20000, null), UNREG],
    ['2주택(대출 불가)', profile(50000, 9000, { houseCount: 2 }), REG],
    ['생애최초', profile(30000, 7000, { isFirstTimeBuyer: true }), UNREG],
  ]
  for (const [name, p, r] of cases) {
    for (const area of [84, 86]) {
      it(`${name} · 전용 ${area}㎡: 최대가는 예산 안, +1만원은 밖`, () => {
        const max = exactMaxPrice(policy, p, r, area)
        expect(max).toBeGreaterThan(0)
        expect(inBudget(p, r, max, area)).toBe(true)
        expect(inBudget(p, r, max + 1, area)).toBe(false)
      })
    }
  }

  it('85㎡ 초과(농특세)는 최대가가 같거나 낮다', () => {
    const p = profile(38000, 8000)
    expect(exactMaxPrice(policy, p, UNREG, 86)).toBeLessThanOrEqual(exactMaxPrice(policy, p, UNREG, 85))
  })

  it('1만원도 못 사면 0, 100억에서도 남으면 상한', () => {
    expect(exactMaxPrice(policy, profile(0, 5000), UNREG, 84)).toBe(0)
    expect(exactMaxPrice(policy, profile(2_000_000, 50000), UNREG, 84)).toBe(SEARCH_MAX)
  })
})

describe('budgetLimits', () => {
  it('시군구마다 [85㎡ 이하, 초과] — 규제·수도권 여부가 같으면 같은 값', () => {
    const p = profile(38000, 8000)
    const sig = [
      { code: '11680', isCapital: true }, // 강남(규제)
      { code: '11650', isCapital: true }, // 서초(규제)
      { code: '28237', isCapital: true }, // 인천 부평(비규제)
    ]
    expect(isRegulatedSigungu(policy, '11680')).toBe(true)
    expect(isRegulatedSigungu(policy, '28237')).toBe(false)
    const b = budgetLimits(policy, p, sig)
    expect(b.area_over).toBe(85)
    expect(b.limits['11680']).toEqual(b.limits['11650'])
    const r = regionOf(policy, '28237', true)
    expect(b.limits['28237']).toEqual([exactMaxPrice(policy, p, r, 85), exactMaxPrice(policy, p, r, 86)])
    expect(b.limits['28237'][0]).toBeGreaterThan(b.limits['11680'][0]) // 비규제가 LTV 높음
  })
})
