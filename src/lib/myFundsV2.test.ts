/** 부부합산 소득·계산 과정(BANB-147): QA tc-my-funds-v2 I-A·I-15·I-16·P-A·P-B·P-C·S-01·S-05 */
import { describe, expect, it } from 'vitest'
import { fundsPolicy } from './calc/__fixtures__/seedPolicy'
import { computeNeed, displayNeed, type BuyerProfile } from './calc/engine'
import { assumedArea, REGULATED_CAPITAL, UNREGULATED_CAPITAL } from './calc/maxPrice'
import type { Region } from './calc/policy'
import {
  buyerProfileFromFunds,
  buyerProfileOf,
  cashSteps,
  fundsSummary,
  householdIncome,
  incomeDetailText,
  loanSteps,
  needsIncomeSplitNotice,
  type AssetRow,
  type FundsData,
  type LoanRow,
} from './myFunds'
import type { ProfileRow } from './profileForm'
import { exactMaxPrice } from './recommend/budget'

const policy = fundsPolicy()

/** 공통 전제: 금리 4.0%, 30년, 은행, 이사비 없음, 생애최초 아님, 무주택 */
const PROFILE: ProfileRow = {
  seed_money: null,
  annual_income: null,
  spouse_income: null,
  include_spouse_income: true,
  existing_annual_debt: 0,
  house_count: 0,
  is_first_time_buyer: false,
  interest_rate: 4.0,
  loan_term_years: 30,
  repayment_type: 'annuity',
  include_moving_cost: false,
  moving_cost: 0,
  lender_type: 'bank',
}

let nextId = 1
const asset = (kind: string, amount: number, use = true): AssetRow => ({ id: nextId++, kind, amount, use_for_purchase: use })
function loan(over: Partial<LoanRow>): LoanRow {
  return {
    id: nextId++,
    kind: 'mortgage',
    balance: 0,
    credit_limit: null,
    interest_rate: 0,
    remaining_months: 12,
    repayment: 'annuity',
    monthly_payment_won: null,
    repay_before_purchase: false,
    jeonse_regulated: false,
    ...over,
  }
}

function funds(income: Partial<ProfileRow>, cash = 30000, extra: Partial<ProfileRow> = {}): FundsData {
  return { profile: { ...PROFILE, ...income, ...extra }, assets: [asset('cash', cash)], loans: [] }
}

const inc = (self: number | null, spouse: number | null, include = true) => ({
  annual_income: self,
  spouse_income: spouse,
  include_spouse_income: include,
})

describe('I-A DSR 소득 합산 (가용 현금 30,000, 무주택)', () => {
  const cases: [string, Partial<ProfileRow>, number | null, number | null, number, number][] = [
    // id, 소득, DSR 소득, DSR 기준액(비규제 최대 금액에서), 규제 최대, 비규제 최대
    ['I-01 본인만', inc(6000, null), 6000, 30061, 48600, 59000],
    ['I-02 본인+배우자 켬', inc(6000, 4000), 10000, 50102, 48600, 77700],
    ['I-03 체크 끔', inc(6000, 4000, false), 6000, 30061, 48600, 59000],
    ['I-04 7,000+5,000', inc(7000, 5000), 12000, 60123, 48600, 86800],
    ['I-05 둘 다 비움', inc(null, null), null, null, 48600, 86800],
    ['I-07 배우자만(Q3)', inc(null, 4000), 4000, 20041, 48600, -1],
    ['I-08 배우자만 + 체크 끔', inc(null, 4000, false), null, null, 48600, 86800],
  ]
  for (const [id, income, total, dsr, reg, unreg] of cases) {
    it(id, () => {
      const data = funds(income)
      expect(householdIncome(data.profile).total).toBe(total)
      const p = buyerProfileFromFunds(data, policy)
      expect(p.annualIncome).toBe(total)
      const s = fundsSummary(data, policy)
      expect(s.regulated!.price).toBe(reg)
      expect(s.unregulated!.need!.loan.dsr).toBe(dsr)
      if (unreg >= 0) expect(s.unregulated!.price).toBe(unreg) // I-07 은 QA 표에 값 없음(-1)
      if (dsr === null) expect(s.unregulated!.need!.notices).toContain('dsrUnavailable')
    })
  }
  it('I-06 0 + 0 켬 → 소득 0, DSR 계산 불가(I-05와 같은 최대 금액)', () => {
    const data = funds(inc(0, 0))
    expect(householdIncome(data.profile)).toEqual({ total: 0, self: 0, spouse: 0 })
    const s = fundsSummary(data, policy)
    expect(s.unregulated!.need!.loan.dsr).toBeNull()
    expect([s.regulated!.price, s.unregulated!.price]).toEqual([48600, 86800])
  })
  it('I-07 비규제는 DSR 기준', () => {
    const s = fundsSummary(funds(inc(null, 4000)), policy)
    expect(s.unregulated!.need!.loan.binding).toBe('dsr')
  })
  it('I-02 손계산: 비규제 77,700 에서 LTV 54,390 > DSR 50,102, 필요 29,928 ≤ 30,000, +100 = 30,040', () => {
    const p = buyerProfileFromFunds(funds(inc(6000, 4000)), policy)
    const area = assumedArea(policy, UNREGULATED_CAPITAL)
    const n = computeNeed(policy, p, UNREGULATED_CAPITAL, 77700, area)
    expect([n.loan.ltv, n.loan.dsr]).toEqual([54390, 50102])
    expect(displayNeed(n.needWon)).toBe(29928)
    expect(displayNeed(computeNeed(policy, p, UNREGULATED_CAPITAL, 77800, area).needWon)).toBe(30040)
  })
})

describe('I-15·I-16 옛 사용자 안내', () => {
  it('I-15 본인 10,000 + 배우자 null → 안내, 계산은 본인 10,000(자동으로 나누지 않음)', () => {
    const row = { ...PROFILE, annual_income: 10000 }
    expect(needsIncomeSplitNotice(row)).toBe(true)
    expect(householdIncome(row).total).toBe(10000)
  })
  it('I-15 배우자 칸 저장 뒤(0 포함) 안내 없음', () => {
    expect(needsIncomeSplitNotice({ ...PROFILE, annual_income: 10000, spouse_income: 0 })).toBe(false)
  })
  it('I-16 본인 없음 + 배우자 null → 안내 없음 / 행 없음 → 안내 없음', () => {
    expect(needsIncomeSplitNotice(PROFILE)).toBe(false)
    expect(needsIncomeSplitNotice(null)).toBe(false)
  })
})

/** v1 X-01: 현금 1억·투자 5,000·전세보증금 3억 사용, 기타 2,000 해제 / 신용 3,000 매수 전 상환, 마통 사용 1,000, 전세대출 2억, 기타 대출 1,200 */
function x01(): FundsData {
  return {
    profile: PROFILE,
    assets: [asset('cash', 10000), asset('investment', 5000), asset('jeonse_deposit', 30000), asset('other', 2000, false)],
    loans: [
      loan({ kind: 'credit', balance: 3000, interest_rate: 5, remaining_months: 60, repay_before_purchase: true }),
      loan({ kind: 'overdraft', balance: 1000, credit_limit: 5000, interest_rate: 6, remaining_months: 12 }),
      loan({ kind: 'jeonse', balance: 20000, interest_rate: 4, remaining_months: 24, repayment: 'bullet' }),
      loan({ kind: 'other', balance: 1200, interest_rate: 5, remaining_months: 24, monthly_payment_won: 500000 }),
    ],
  }
}

describe('P-A 순자산 → 가용 현금 줄 맞춤', () => {
  it('P-01 X-01: 21,800 − 2,000 + 22,200 = 42,000', () => {
    expect(cashSteps(x01())).toMatchObject({
      netWorth: 21800,
      unusedAssets: 2000,
      keptLoans: 22200,
      cashBeforeClamp: 42000,
      cash: 42000,
      clamped: false,
    })
  })
  it('P-02 모두 사용·대출 없음: ②·③ 0(숨김)', () => {
    const c = cashSteps({ profile: PROFILE, assets: [asset('cash', 15000), asset('investment', 30000)], loans: [] })
    expect([c.netWorth, c.unusedAssets, c.keptLoans, c.cash]).toEqual([45000, 0, 0, 45000])
  })
  it('P-03 현금 2,000 / 신용 3,000 매수 전 상환 → 순자산 −1,000, 가용 현금 0 + clamped', () => {
    const c = cashSteps({
      profile: PROFILE,
      assets: [asset('cash', 2000)],
      loans: [loan({ kind: 'credit', balance: 3000, interest_rate: 5, remaining_months: 60, repay_before_purchase: true })],
    })
    expect(c).toMatchObject({ netWorth: -1000, unusedAssets: 0, keptLoans: 0, cashBeforeClamp: -1000, cash: 0, clamped: true })
  })
  it('P-04 현금 3,000 해제만 → 3,000 − 3,000 = 0, 안내 없음', () => {
    const c = cashSteps({ profile: PROFILE, assets: [asset('cash', 3000, false)], loans: [] })
    expect([c.netWorth, c.unusedAssets, c.cash, c.clamped]).toEqual([3000, 3000, 0, false])
  })
  it('P-05 임의 조합(20건까지): ① − ② + ③ = 가용 현금(0 맞춤 전), 마통은 사용액', () => {
    let seed = 7
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    const kinds = ['mortgage', 'credit', 'overdraft', 'jeonse', 'other']
    for (let t = 0; t < 300; t++) {
      const data: FundsData = {
        profile: PROFILE,
        assets: Array.from({ length: rnd(21) }, () => asset('cash', rnd(50000), rnd(2) === 0)),
        loans: Array.from({ length: rnd(21) }, () =>
          loan({ kind: kinds[rnd(5)], balance: rnd(30000), credit_limit: 40000, repay_before_purchase: rnd(2) === 0 }),
        ),
      }
      const c = cashSteps(data)
      expect(c.netWorth - c.unusedAssets + c.keptLoans).toBe(c.cashBeforeClamp)
      expect(c.cash).toBe(Math.max(0, c.cashBeforeClamp))
      expect(c.clamped).toBe(c.cashBeforeClamp < 0)
    }
  })
})

/** ⑤~⑦: fundsSummary 의 최대 금액에서 */
function steps(data: FundsData, region: Region) {
  const s = fundsSummary(data, policy)
  const max = region === REGULATED_CAPITAL ? s.regulated : s.unregulated
  return loanSteps(policy, region, max)!
}

describe('P-B 대출 가능액 줄(걸린 한도)', () => {
  it('P-10 규제 / 6,000 + 4,000 → LTV 19,440 · 한도 60,000 · DSR 50,102, LTV 적용, 부대비용 826.2, 최대 48,600', () => {
    const l = steps(funds(inc(6000, 4000)), REGULATED_CAPITAL)
    expect([l.ltv, l.cap, l.dsr, l.available, l.binding, l.basis]).toEqual([19440, 60000, 50102, 19440, 'ltv', 'LTV 기준'])
    expect([l.costsWon, l.price, l.stressPct]).toEqual([8262000, 48600, 3])
  })
  it('P-11 비규제 → DSR 50,102 적용, 부대비용 2,329.4, 최대 77,700', () => {
    const l = steps(funds(inc(6000, 4000)), UNREGULATED_CAPITAL)
    expect([l.ltv, l.cap, l.dsr, l.available, l.binding, l.basis]).toEqual([54390, 60000, 50102, 50102, 'dsr', 'DSR 기준'])
    expect([Math.round(l.costsWon / 1000) / 10, l.price]).toEqual([2329.4, 77700])
  })
  it('P-12 비규제 / 7,000 + 5,000 → 가격 구간 한도 60,000 적용, 최대 86,800', () => {
    const l = steps(funds(inc(7000, 5000)), UNREGULATED_CAPITAL)
    expect([l.ltv, l.cap, l.dsr, l.available, l.binding, l.basis]).toEqual([60760, 60000, 60123, 60000, 'cap', '가격 구간 한도 기준'])
    expect([Math.round(l.costsWon / 1000) / 10, l.price]).toEqual([3184.7, 86800])
  })
  it('P-13 규제 / 10,000 / 2주택 이상 → 대출 없음, 부대비용 3,445, 최대 26,500', () => {
    const l = steps(funds(inc(10000, null), 30000, { house_count: 2 }), REGULATED_CAPITAL)
    expect([l.ltv, l.available, l.binding, l.basis]).toEqual([0, 0, 'banned', '대출 없음 · 2주택 이상'])
    expect([Math.round(l.costsWon / 1000) / 10, l.price]).toEqual([3445, 26500])
  })
  it('P-14 비규제 / 소득 없음 → 한도 적용 · DSR 계산 불가, 최대 86,800', () => {
    const l = steps(funds(inc(null, null)), UNREGULATED_CAPITAL)
    expect([l.dsr, l.binding, l.basis, l.price]).toEqual([null, 'cap', '가격 구간 한도 기준 · DSR 계산 불가', 86800])
  })
  it('가용 현금 0 → 최대 금액 없음(null, 화면 "—")', () => {
    const s = fundsSummary(funds(inc(6000, null), 0), policy)
    expect(loanSteps(policy, REGULATED_CAPITAL, s.regulated)).toBeNull()
  })
  it('DSR 줄 옆 소득 내역', () => {
    expect(incomeDetailText(householdIncome({ ...PROFILE, ...inc(6000, 4000) }))).toBe('소득 1억(본인 6,000만 + 배우자 4,000만)')
    expect(incomeDetailText(householdIncome({ ...PROFILE, ...inc(6000, 4000, false) }))).toBe('소득 6,000만(본인 6,000만)')
    expect(incomeDetailText(householdIncome({ ...PROFILE, ...inc(null, 4000) }))).toBe('소득 4,000만(배우자 4,000만)')
    expect(incomeDetailText(householdIncome({ ...PROFILE, ...inc(null, null) }))).toBe('소득 없음(DSR 계산 불가)')
  })
})

describe('P-C 검산: 최대 금액의 필요 자금 ≤ 가용 현금, 최대 + 100만원의 필요 자금 > 가용 현금 (BANB-146 Q2)', () => {
  const cases: [string, FundsData, Region][] = [
    ['P-20(P-10)', funds(inc(6000, 4000)), REGULATED_CAPITAL],
    ['P-21(P-11)', funds(inc(6000, 4000)), UNREGULATED_CAPITAL],
    ['P-22(P-12)', funds(inc(7000, 5000)), UNREGULATED_CAPITAL],
    ['P-13 2주택', funds(inc(10000, null), 30000, { house_count: 2 }), REGULATED_CAPITAL],
    ['P-14 소득 없음', funds(inc(null, null)), UNREGULATED_CAPITAL],
    // v1 A-06: 현금 30,000 / 소득 5,000 / 기존 연 원리금 2,000(DSR 0)
    [
      'P-23 DSR 0',
      {
        profile: { ...PROFILE, annual_income: 5000 },
        assets: [asset('cash', 30000)],
        loans: [loan({ kind: 'other', balance: 10000, remaining_months: 60, monthly_payment_won: Math.floor((2000 * 10000) / 12) })],
      },
      UNREGULATED_CAPITAL,
    ],
    // v1 B-03: 현금 116,404 (15억 직후 한도 감소 구간)
    ['P-25 한도 구간 경계', funds(inc(10000, null), 116404), UNREGULATED_CAPITAL],
  ]
  for (const [id, data, region] of cases) {
    it(id, () => {
      const p = buyerProfileFromFunds(data, policy)
      const l = steps(data, region)
      const area = assumedArea(policy, region)
      const cash = p.seedMoney!
      expect(displayNeed(computeNeed(policy, p, region, l.price, area).needWon)).toBeLessThanOrEqual(cash)
      expect(displayNeed(computeNeed(policy, p, region, l.price + 100, area).needWon)).toBeGreaterThan(cash)
    })
  }
})

describe('S 세 화면 일치(소득 합산)', () => {
  it('S-01·S-05 I-02: 지도·목록·상세·추천이 쓰는 buyerProfileOf 와 내 자금 카드가 같은 프로필(소득 10,000)', () => {
    const data = funds(inc(6000, 4000))
    const shared = buyerProfileOf(data, policy) as BuyerProfile
    const card = buyerProfileFromFunds(data, policy)
    expect(shared).toEqual(card)
    expect(shared.annualIncome).toBe(10000)
    expect(shared.seedMoney).toBe(cashSteps(data).cash)
    expect(shared.existingAnnualDebt).toBe(fundsSummary(data, policy).existingAnnualDebt)
  })
  it('S-01 같은 판정: 추천 예산(1만원 단위) ↔ 내 자금 최대 금액(100만원 내림) ↔ 상세 카드 필요 자금', () => {
    const data = funds(inc(6000, 4000))
    const p = buyerProfileOf(data, policy) as BuyerProfile
    const s = fundsSummary(data, policy)
    for (const [region, max] of [
      [REGULATED_CAPITAL, s.regulated!],
      [UNREGULATED_CAPITAL, s.unregulated!],
    ] as const) {
      const area = assumedArea(policy, region)
      const exact = exactMaxPrice(policy, p, region, area)
      expect(Math.floor(exact / 100) * 100).toBe(max.price)
      // 상세 카드(computeNeed): 추천 한도 가격은 들어가고 1만원 위는 안 들어감 = 지도 "내 예산까지"와 같은 판정
      expect(computeNeed(policy, p, region, exact, area).balanceWon!).toBeGreaterThanOrEqual(0)
      expect(computeNeed(policy, p, region, exact + 1, area).balanceWon!).toBeLessThan(0)
    }
  })
})
