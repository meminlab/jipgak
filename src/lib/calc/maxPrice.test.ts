/**
 * QA 손계산 tc-my-funds-v1(BANB-86) S4: 살 수 있는 최대 금액(규제·비규제), 경계, 단조성, 전수 탐색 일치(D4-07).
 * 공통 전제: 금리 4.0%, 30년, 은행, 이사비 없음, 무주택, 전용 84㎡.
 */
import { describe, expect, it } from 'vitest'
import { fundsPolicy } from './__fixtures__/seedPolicy'
import { computeNeed, displayNeed, type BuyerProfile, type HouseCount, type LoanBinding } from './engine'
import { assumedArea, basisLabel, maxAffordablePrice, REGULATED_CAPITAL as REG, SEARCH_MAX, UNREGULATED_CAPITAL as UNREG } from './maxPrice'
import type { Region } from './policy'

const policy = fundsPolicy()
const AREA = 84

function profile(cash: number, income: number | null, debt = 0, over: Partial<BuyerProfile> = {}): BuyerProfile {
  return {
    seedMoney: cash,
    annualIncome: income,
    existingAnnualDebt: debt,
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

const need = (p: BuyerProfile, r: Region, price: number) => displayNeed(computeNeed(policy, p, r, price, AREA).needWon)

/** 100만 단위 전수 탐색(D4-07): 들어가는 가장 큰 가격 */
function bruteForce(p: BuyerProfile, r: Region): number {
  let best = 0
  for (let price = 100; price <= SEARCH_MAX; price += 100) if (need(p, r, price) <= p.seedMoney!) best = price
  return best
}

interface Expect {
  max: number
  need?: number
  loan?: number
  binding?: LoanBinding
  plus100?: number
}

function check(p: BuyerProfile, r: Region, e: Expect) {
  const res = maxAffordablePrice(policy, p, r, AREA)
  expect(res.price).toBe(e.max)
  if (e.need !== undefined) expect(displayNeed(res.need!.needWon)).toBe(e.need)
  if (e.loan !== undefined) expect(res.need!.loan.available).toBe(e.loan)
  if (e.binding !== undefined) expect(res.need!.loan.binding).toBe(e.binding)
  if (e.plus100 !== undefined) expect(need(p, r, e.max + 100)).toBe(e.plus100)
  // 단조성: 최대 + 100만이면 가용 현금을 넘는다
  if (!res.capped) expect(need(p, r, res.price + 100)).toBeGreaterThan(p.seedMoney!)
  return res
}

describe('S4-A 기본·적용 기준별', () => {
  it('A-01', () => {
    const p = profile(30000, 10000)
    check(p, REG, { max: 48600, need: 29987, loan: 19440, binding: 'ltv', plus100: 30048 })
    check(p, UNREG, { max: 77700, need: 29928, loan: 50102, binding: 'dsr', plus100: 30040 })
  })
  it('A-02 비규제 가격 구간 한도', () => {
    const p = profile(30000, 20000)
    check(p, REG, { max: 48600, need: 29987, loan: 19440, binding: 'ltv', plus100: 30048 })
    check(p, UNREG, { max: 86800, need: 29985, loan: 60000, binding: 'cap', plus100: 30089 })
  })
  it('A-03 기존 연 원리금 1,200', () => {
    const p = profile(30000, 10000, 1200)
    check(p, REG, { max: 48600, binding: 'ltv' })
    check(p, UNREG, { max: 63800, need: 29990, loan: 35071, binding: 'dsr', plus100: 30099 })
  })
  it('A-04 규제도 DSR', () => {
    const p = profile(30000, 3000)
    check(p, REG, { max: 44200, need: 29922, loan: 15030, binding: 'dsr', plus100: 30024 })
    check(p, UNREG, { max: 44200, need: 29922, loan: 15030, binding: 'dsr', plus100: 30024 })
  })
  it('A-05 이사비 300', () => {
    const p = profile(30000, 10000, 0, { includeMovingCost: true, movingCost: 300 })
    check(p, REG, { max: 48100, need: 29978, loan: 19240, binding: 'ltv', plus100: 30040 })
    check(p, UNREG, { max: 77400, need: 29902, loan: 50102, binding: 'dsr', plus100: 30013 })
  })
  it('A-06 DSR 여력 없음 → 기준 "DSR"', () => {
    const p = profile(30000, 5000, 2000)
    const r = check(p, REG, { max: 29400, need: 29900, loan: 0, binding: 'dsr', plus100: 30002 })
    check(p, UNREG, { max: 29400, need: 29900, loan: 0, binding: 'dsr', plus100: 30002 })
    expect(basisLabel(r.need!)).toBe('DSR 기준')
  })
})

describe('S4-B 경계(연소득 20,000, 무주택)', () => {
  it.each([
    ['B-01', REG, 96300, { max: 150000, need: 96300, loan: 60000, binding: 'ltv', plus100: 116405 }],
    ['B-02', REG, 96299, { max: 149900, need: 96086, loan: 59960, binding: 'ltv', plus100: 96300 }],
    ['B-03 15억 직후 점프를 건너뛰지 않음', REG, 116404, { max: 150000, need: 96300, loan: 60000, plus100: 116405 }],
    ['B-04', REG, 116405, { max: 150100, need: 116405, loan: 40000, binding: 'cap', plus100: 116509 }],
    ['B-05', REG, 220500, { max: 250000, need: 220500, loan: 40000, binding: 'cap', plus100: 240605 }],
    ['B-06', REG, 240604, { max: 250000, need: 220500, plus100: 240605 }],
    ['B-07', REG, 240605, { max: 250100, need: 240605, loan: 20000, binding: 'cap', plus100: 240709 }],
    ['B-08 6억', REG, 37020, { max: 60000, need: 37020, loan: 24000, binding: 'ltv', plus100: 37089 }],
    ['B-09', REG, 37088, { max: 60000, plus100: 37089 }],
    ['B-10', REG, 37089, { max: 60100, need: 37089, loan: 24040, binding: 'ltv', plus100: 37151 }],
    ['B-11 9억', UNREG, 33600, { max: 90000, need: 33600, loan: 60000, binding: 'cap', plus100: 33704 }],
    ['B-12', UNREG, 33599, { max: 89900, need: 33397, loan: 60000, binding: 'cap', plus100: 33600 }],
    ['B-13', UNREG, 33703, { max: 90000, plus100: 33704 }],
    ['B-14', UNREG, 33704, { max: 90100, need: 33704, loan: 60000, binding: 'cap', plus100: 33808 }],
    ['B-15 규제', REG, 1000000, { max: 978800, need: 999910, loan: 20000, binding: 'cap', plus100: 1000014 }],
    ['B-15 비규제', UNREG, 1000000, { max: 978800, need: 999910, loan: 20000, binding: 'cap', plus100: 1000014 }],
  ] as const)('%s', (_id, region, cash, e) => {
    check(profile(cash, 20000), region, e as Expect)
  })

  it('B-01 동률(한도 6억 = LTV 6억)은 LTV 로 표시(Q7)', () => {
    const r = maxAffordablePrice(policy, profile(96300, 20000), REG, AREA)
    expect(basisLabel(r.need!)).toBe('LTV 기준')
  })

  it('B-16 100억으로도 남으면 탐색 상한 + capped("100억 이상")', () => {
    for (const region of [REG, UNREG]) {
      const r = maxAffordablePrice(policy, profile(1100000, 20000), region, AREA)
      expect(r).toMatchObject({ price: 1000000, capped: true })
      expect(displayNeed(r.need!.needWon)).toBe(1022000)
    }
  })
})

describe('S4-C 주택 수·연소득·생애최초', () => {
  const house = (n: HouseCount) => ({ houseCount: n })
  it('C4-01 2주택 이상 = 대출 불가(취득세 중과)', () => {
    const p = profile(30000, 10000, 0, house(2))
    const r = check(p, REG, { max: 26500, need: 29945, loan: 0, binding: 'banned', plus100: 30058 })
    check(p, UNREG, { max: 27500, need: 29975, loan: 0, binding: 'banned', plus100: 30084 })
    expect(basisLabel(r.need!)).toBe('대출 없음 · 2주택 이상')
  })
  it('C4-02 1주택 = 무주택과 같은 값', () => {
    const p = profile(30000, 10000, 0, house(1))
    check(p, REG, { max: 48600, binding: 'ltv' })
    check(p, UNREG, { max: 77700, binding: 'dsr' })
  })
  it('C4-03 연소득 미입력·0 → DSR 없이', () => {
    for (const income of [null, 0]) {
      const p = profile(30000, income)
      const reg = check(p, REG, { max: 48600, loan: 19440, binding: 'ltv' })
      const un = check(p, UNREG, { max: 86800, loan: 60000, binding: 'cap' })
      expect(basisLabel(reg.need!)).toBe('LTV 기준 · DSR 계산 불가')
      expect(basisLabel(un.need!)).toBe('가격 구간 한도 기준 · DSR 계산 불가')
    }
  })
  it('C4-04 생애최초(규제도 LTV 70%, 감면 200만)', () => {
    const p = profile(30000, 10000, 0, { isFirstTimeBuyer: true })
    check(p, REG, { max: 77900, need: 29943, loan: 50102, binding: 'dsr', plus100: 30054 })
    check(p, UNREG, { max: 77900, need: 29943, loan: 50102, binding: 'dsr', plus100: 30054 })
  })
  it.each([
    [64720, 120000],
    [65024, 120000],
    [65025, 120100],
  ])('C4-05 생애최초 12억 경계: 가용 현금 %i → %i', (cash, max) => {
    const p = profile(cash, 20000, 0, { isFirstTimeBuyer: true })
    check(p, REG, { max })
    check(p, UNREG, { max })
  })
  it('C4-06 생애최초 + 1주택 → 생애최초 무시', () => {
    const p = profile(30000, 10000, 0, { houseCount: 1, isFirstTimeBuyer: true })
    check(p, REG, { max: 48600 })
    check(p, UNREG, { max: 77700 })
  })
  it('C4-07 가용 현금 0 → 최대 0', () => {
    const p = profile(0, 10000)
    expect(need(p, REG, 100)).toBe(62)
    expect(need(p, UNREG, 100)).toBe(32)
    expect(maxAffordablePrice(policy, p, REG, AREA)).toEqual({ price: 0, capped: false, need: null })
    expect(maxAffordablePrice(policy, p, UNREG, AREA)).toEqual({ price: 0, capped: false, need: null })
  })
})

describe('D4 표시 보조값', () => {
  it('D4-02 전용 85㎡ 초과(100㎡)는 농특세만큼 줄어든다', () => {
    const p = profile(30000, 10000)
    expect(maxAffordablePrice(policy, p, REG, 100).price).toBe(48400)
    expect(maxAffordablePrice(policy, p, UNREG, 100).price).toBe(77600)
  })
  it('면적을 안 주면 85㎡(농특세 비과세 상한) 가정 = 84㎡와 같은 값', () => {
    expect(assumedArea(policy, REG)).toBe(85)
    const p = profile(30000, 10000)
    expect(maxAffordablePrice(policy, p, REG).price).toBe(48600)
    expect(maxAffordablePrice(policy, p, UNREG).price).toBe(77700)
  })
  it('X-01 통합(가용 현금 42,000 · 기존 1,972 · 연소득 10,000) = 규제·비규제 6억 5,900만(DSR)', () => {
    const p = profile(42000, 10000, 1972)
    check(p, REG, { max: 65900, loan: 25401, binding: 'dsr' })
    check(p, UNREG, { max: 65900, loan: 25401, binding: 'dsr' })
    // D4-04: 6억 6,000만 평형은 예산 밖(필요 42,012)
    expect(need(p, REG, 66000)).toBe(42012)
  })
})

describe('D4-07 이분 탐색 = 100만 단위 전수 탐색', () => {
  const cases: [string, BuyerProfile][] = [
    ['A-01', profile(30000, 10000)],
    ['A-02', profile(30000, 20000)],
    ['A-04', profile(30000, 3000)],
    ['A-06', profile(30000, 5000, 2000)],
    ['B-03', profile(116404, 20000)],
    ['B-06', profile(240604, 20000)],
    ['B-12', profile(33599, 20000)],
    ['B-15', profile(1000000, 20000)],
    ['C4-01', profile(30000, 10000, 0, { houseCount: 2 })],
    ['C4-05', profile(65024, 20000, 0, { isFirstTimeBuyer: true })],
  ]
  it.each(cases)('%s', (_id, p) => {
    for (const region of [REG, UNREG]) expect(maxAffordablePrice(policy, p, region, AREA).price).toBe(bruteForce(p, region))
  })
})

describe('단조성: 6억·9억·12억·15억·25억 경계 근처에서 필요 자금이 가격과 함께 줄지 않는다', () => {
  const profiles: [string, BuyerProfile][] = [
    ['무주택 연소득 20,000', profile(0, 20000)],
    ['무주택 연소득 10,000', profile(0, 10000)],
    ['연소득 미입력', profile(0, null)],
    ['생애최초', profile(0, 20000, 0, { isFirstTimeBuyer: true })],
    ['1주택', profile(0, 20000, 0, { houseCount: 1 })],
    ['2주택 이상', profile(0, 20000, 0, { houseCount: 2 })],
    ['이사비 포함', profile(0, 20000, 0, { includeMovingCost: true, movingCost: 500 })],
  ]
  const boundaries = [60000, 90000, 120000, 150000, 250000]
  it.each(profiles)('%s', (_id, p) => {
    for (const region of [REG, UNREG]) {
      for (const b of boundaries) {
        let prev = -Infinity
        // 경계 ±2,000만을 1만원 단위로
        for (let price = b - 2000; price <= b + 2000; price += 1) {
          const n = computeNeed(policy, p, region, price, AREA).needWon
          expect(n, `${region.isRegulated ? '규제' : '비규제'} ${price}`).toBeGreaterThanOrEqual(prev)
          prev = n
        }
      }
    }
  })
})
