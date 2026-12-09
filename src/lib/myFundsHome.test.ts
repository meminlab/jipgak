/** 보유 주택(BANB-148): QA tc-my-funds-v2 H-A·H-B·H-C·H-D·H-G·S-02~S-05 */
import { describe, expect, it } from 'vitest'
import { currentPolicy, homePolicy } from './calc/__fixtures__/seedPolicy'
import { computeCosts, computeNeed, isAddOnPurchase, type BuyerProfile } from './calc/engine'
import { dsrLoans, existingAnnualDebt, existingLoanRule, houseStateFromHomes, sellBrokerage } from './calc/funds'
import { assumedArea, basisLabel, REGULATED_CAPITAL, UNREGULATED_CAPITAL } from './calc/maxPrice'
import { bannedNoticeText, NOTICE_TEXT } from './calc/notices'
import { validateAsset, NEW_ASSET } from './fundsForm'
import {
  assetFromRow,
  buyerProfileFromFunds,
  buyerProfileOf,
  cashSteps,
  fundsSummary,
  houseStateOf,
  loanFromRow,
  needsOtherAssetNotice,
  saleDetailText,
  type AssetRow,
  type FundsData,
  type LoanRow,
} from './myFunds'
import type { ProfileRow } from './profileForm'
import { budgetLimits, exactMaxPrice } from './recommend/budget'
import { regulationOf } from './regulation'

const policy = homePolicy()

/** 공통 전제: 금리 4.0%, 30년, 은행, 이사비 없음, 생애최초 아님. 소득 본인 6,000 + 배우자 4,000 = 10,000 */
const PROFILE: ProfileRow = {
  seed_money: null,
  annual_income: 6000,
  spouse_income: 4000,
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
const cash = (amount: number, use = true): AssetRow => ({ id: nextId++, kind: 'cash', amount, use_for_purchase: use })
const home = (amount: number, plan: 'sell' | 'keep', over: Partial<AssetRow> = {}): AssetRow => ({
  id: nextId++,
  kind: 'home',
  amount,
  use_for_purchase: plan === 'sell',
  home_plan: plan,
  sell_extra_cost: 0,
  sale_before_closing: true,
  ...over,
})
function loan(over: Partial<LoanRow>): LoanRow {
  return {
    id: nextId++,
    kind: 'mortgage',
    balance: 0,
    credit_limit: null,
    interest_rate: 4.0,
    remaining_months: 360,
    repayment: 'annuity',
    monthly_payment_won: null,
    repay_before_purchase: false,
    jeonse_regulated: false,
    asset_id: null,
    ...over,
  }
}
const data = (assets: AssetRow[], loans: LoanRow[] = [], profile: Partial<ProfileRow> = {}): FundsData => ({
  profile: { ...PROFILE, ...profile },
  assets,
  loans,
})

/** H-10 클라이언트 예시: 현금 0, 시세 100,000 sell, 연결 주담대 40,000 */
function h10(over: Partial<AssetRow> = {}, loanOver: Partial<LoanRow> = {}, extra: AssetRow[] = [], profile: Partial<ProfileRow> = {}) {
  const h = home(100000, 'sell', over)
  return data([...extra, h], [loan({ balance: 40000, asset_id: h.id, ...loanOver })], profile)
}

const cashOf = (d: FundsData) => buyerProfileFromFunds(d, policy).seedMoney
const debtOf = (d: FundsData) => buyerProfileFromFunds(d, policy).existingAnnualDebt
const maxOf = (d: FundsData) => {
  const s = fundsSummary(d, policy)
  return { reg: s.regulated?.price ?? 0, unreg: s.unregulated?.price ?? 0, s }
}

describe('H-A 매도 중개보수(시세에 fee.brokerage, 만원 미만 올림)', () => {
  const cases: [string, number, number][] = [
    ['H-01 10억 0.5%', 100000, 500],
    ['H-02 8억 9,999만 0.4% 올림', 89999, 360],
    ['H-03 9억은 0.5% 구간', 90000, 450],
    ['H-04 올림(340 아님)', 85001, 341],
    ['H-05 상한 25만', 4999, 25],
    ['H-06 15억 0.7%', 150000, 1050],
  ]
  for (const [id, price, fee] of cases) it(id, () => expect(sellBrokerage(policy, price)).toBe(fee))
  it('시세 0 → 0', () => expect(sellBrokerage(policy, 0)).toBe(0))
})

describe('H-A 매도 순수령액 → 가용 현금', () => {
  it('H-10 클라이언트 예시: 100,000 − 40,000 − 500 = 59,500', () => expect(cashOf(h10())).toBe(59500))
  it('H-11 연결 대출에 "매수 전 상환" 체크해도 한 번만 뺌', () => expect(cashOf(h10({}, { repay_before_purchase: true }))).toBe(59500))
  it('H-12 기타 매도 비용 3,000', () => expect(cashOf(h10({ sell_extra_cost: 3000 }))).toBe(56500))
  it('H-13 연결 2건(주담대 30,000 + 마통 사용 1,000/한도 5,000) → 마통은 사용액', () => {
    const h = home(100000, 'sell')
    const d = data([h], [
      loan({ balance: 30000, asset_id: h.id }),
      loan({ kind: 'overdraft', balance: 1000, credit_limit: 5000, asset_id: h.id }),
    ])
    expect(cashOf(d)).toBe(68500)
  })
  it('H-14 깡통: 현금 8,000 + (30,000 − 35,000 − 120) = 2,880 (먼저 0으로 맞추지 않음)', () => {
    const h = home(30000, 'sell')
    expect(cashOf(data([cash(8000), h], [loan({ balance: 35000, asset_id: h.id })]))).toBe(2880)
  })
  it('H-15 깡통 단독 → 0 + clamped', () => {
    const h = home(30000, 'sell')
    const s = fundsSummary(data([h], [loan({ balance: 35000, asset_id: h.id })]), policy)
    expect(s.cash).toBe(0)
    expect(s.cashClamped).toBe(true)
  })
  it('H-16 sell 2채: −5,120 + 39,760 = 34,640', () => {
    const a = home(30000, 'sell')
    const b = home(60000, 'sell')
    expect(cashOf(data([a, b], [loan({ balance: 35000, asset_id: a.id }), loan({ balance: 20000, asset_id: b.id })]))).toBe(34640)
  })
  it('H-17 연결 안 된 신용 3,000 매수 전 상환은 그대로 차감 → 56,500', () => {
    const d = h10()
    d.loans.push(loan({ kind: 'credit', balance: 3000, repay_before_purchase: true }))
    expect(cashOf(d)).toBe(56500)
  })
  it('H-55 옛 데이터(기타 10억 사용 + 주담대 4억 매수 전 상환)는 그대로 60,000', () => {
    const d = data([{ id: nextId++, kind: 'other', amount: 100000, use_for_purchase: true }], [loan({ balance: 40000, repay_before_purchase: true })])
    expect(cashOf(d)).toBe(60000)
    expect(houseStateOf(d)).toBeNull()
  })
  it('H-67 연결된 자산이 지워지면(asset_id null) 일반 대출 규칙: 매수 전 상환이면 가용 현금에서 다시 뺌', () => {
    const d = data([cash(50000)], [loan({ balance: 40000, repay_before_purchase: true, asset_id: 999999 })])
    expect(cashOf(d)).toBe(10000)
  })
})

describe('H-B 주택 수 판정·최대 금액', () => {
  it('주택 수 3분기 + 보유 주택 없으면 null(수동 값)', () => {
    const state = (assets: AssetRow[]) => houseStateFromHomes(assets.map(assetFromRow))
    expect(state([cash(1000)])).toBeNull()
    expect(state([home(1, 'sell')])).toEqual({ houseCount: 1, addOnPurchase: false })
    expect(state([home(1, 'sell'), home(1, 'sell')])).toEqual({ houseCount: 1, addOnPurchase: false })
    expect(state([home(1, 'keep')])).toEqual({ houseCount: 1, addOnPurchase: true })
    expect(state([home(1, 'sell'), home(1, 'keep')])).toEqual({ houseCount: 1, addOnPurchase: true })
    expect(state([home(1, 'keep'), home(1, 'keep')])).toEqual({ houseCount: 2, addOnPurchase: false })
  })
  it('H-25·H-51 보유 주택이 없으면 내 조건의 수동 값, 있으면 수동 값을 덮지 않고 프로필만 바꿈', () => {
    const manual = data([cash(30000)], [], { house_count: 2 })
    expect(buyerProfileFromFunds(manual, policy).houseCount).toBe(2)
    const withHome = data([cash(30000), home(50000, 'sell')], [], { house_count: 2 })
    expect(buyerProfileFromFunds(withHome, policy)).toMatchObject({ houseCount: 1, addOnPurchase: false })
    expect(withHome.profile!.house_count).toBe(2)
  })

  it('H-20 sell 1채: 59,500 / DSR 0 / 규제 92,900(LTV) · 비규제 105,300(DSR)', () => {
    const d = h10()
    expect(debtOf(d)).toBe(0)
    const { reg, unreg, s } = maxOf(d)
    expect(reg).toBe(92900)
    expect(unreg).toBe(105300)
    expect(s.regulated!.need!.loan).toMatchObject({ available: 37160, binding: 'ltv' })
    expect(Math.ceil(s.regulated!.need!.needWon / 10000)).toBe(59456)
    expect(s.unregulated!.need!.loan).toMatchObject({ available: 50102, binding: 'dsr' })
  })
  it('H-26 H-10 + 소득 6,000: 86,400(DSR 30,061) 규제·비규제 모두', () => {
    const { reg, unreg, s } = maxOf(h10({}, {}, [], { spouse_income: null }))
    expect(reg).toBe(86400)
    expect(unreg).toBe(86400)
    expect(s.regulated!.need!.loan).toMatchObject({ available: 30061, binding: 'dsr' })
    expect(Math.ceil(s.regulated!.need!.needWon / 10000)).toBe(59481)
  })

  /** H-21: 현금 30,000 + keep 50,000, 연결 주담대 20,000·4.0%·360·원리금균등 */
  const h21 = (profile: Partial<ProfileRow> = {}) => {
    const h = home(50000, 'keep')
    return data([cash(30000), h], [loan({ balance: 20000, asset_id: h.id })], profile)
  }
  it('H-21 keep 1채: 가용 30,000 / 기존 1,146 / 추가 구입 / 규제 27,500(대출 0, 필요 29,975) · 비규제(Q1 A) 29,400', () => {
    const d = h21()
    const p = buyerProfileFromFunds(d, policy)
    expect(p).toMatchObject({ seedMoney: 30000, existingAnnualDebt: 1146, houseCount: 1, addOnPurchase: true })
    const { reg, unreg, s } = maxOf(d)
    expect(reg).toBe(27500)
    expect(s.regulated!.need!.loan).toMatchObject({ available: 0, binding: 'banned' })
    expect(Math.ceil(s.regulated!.need!.needWon / 10000)).toBe(29975)
    expect(unreg).toBe(29400)
    expect(Math.ceil(s.unregulated!.need!.needWon / 10000)).toBe(29900)
  })
  it('H-22 keep 2채(대출 없음) + 현금 30,000: 2주택 이상 26,500 · 27,500', () => {
    const d = data([cash(30000), home(1000, 'keep'), home(1000, 'keep')])
    expect(buyerProfileFromFunds(d, policy).houseCount).toBe(2)
    const { reg, unreg } = maxOf(d)
    expect([reg, unreg]).toEqual([26500, 27500])
  })
  it('H-23 sell 1채(60,000/20,000) + keep 1채(40,000/10,000): 39,760 / 573 / 추가 구입 36,400 · 39,000', () => {
    const s1 = home(60000, 'sell')
    const k1 = home(40000, 'keep')
    const d = data([s1, k1], [loan({ balance: 20000, asset_id: s1.id }), loan({ balance: 10000, asset_id: k1.id })])
    expect(buyerProfileFromFunds(d, policy)).toMatchObject({ seedMoney: 39760, existingAnnualDebt: 573, addOnPurchase: true })
    const { reg, unreg } = maxOf(d)
    expect([reg, unreg]).toEqual([36400, 39000])
  })
  it('H-24 H-14(깡통 sell): 2,880 / 처분조건부 4,600(LTV 1,840) · 9,000(LTV 6,300)', () => {
    const h = home(30000, 'sell')
    const { reg, unreg, s } = maxOf(data([cash(8000), h], [loan({ balance: 35000, asset_id: h.id })]))
    expect([reg, unreg]).toEqual([4600, 9000])
    expect(s.regulated!.need!.loan.available).toBe(1840)
    expect(s.unregulated!.need!.loan.available).toBe(6300)
  })
})

describe('H-C keep 1채 세금·안내', () => {
  const base: BuyerProfile = {
    seedMoney: 30000,
    annualIncome: 10000,
    existingAnnualDebt: 1146,
    houseCount: 1,
    addOnPurchase: true,
    isFirstTimeBuyer: false,
    interestRatePct: 4,
    loanTermYears: 30,
    lenderType: 'bank',
    includeMovingCost: false,
    movingCost: 0,
  }
  it('H-30 규제 6억: 취득세 8%(800bp), 지방교육세 0.4%, 85㎡ 초과 농특세 0.6%', () => {
    const c = computeCosts(policy, base, REGULATED_CAPITAL, 60000, 100)
    expect(c.acquisitionRateBp).toBe(800)
    expect(c.acquisitionTax).toBe(60000 * 800)
    expect(c.educationTax).toBe(60000 * 40)
    expect(c.ruralSpecialTax).toBe(60000 * 60)
  })
  it('H-31 비규제 6억: 일반 1%, 교육세 0.1%, 농특세 0.2%', () => {
    const c = computeCosts(policy, base, UNREGULATED_CAPITAL, 60000, 100)
    expect(c.acquisitionRateBp).toBe(100)
    expect(c.educationTax).toBe(60000 * 10)
    expect(c.ruralSpecialTax).toBe(60000 * 20)
  })
  it('H-32 비규제 7억: 일반세율 보간 1.67%', () =>
    expect(computeCosts(policy, base, UNREGULATED_CAPITAL, 70000, 84).acquisitionRateBp).toBe(167))
  it('H-33 생애최초 체크해도 무시(LTV·감면 없음)', () => {
    const ft = { ...base, isFirstTimeBuyer: true }
    expect(computeNeed(policy, ft, UNREGULATED_CAPITAL, 60000, 84)).toEqual(computeNeed(policy, base, UNREGULATED_CAPITAL, 60000, 84))
    const d = data([cash(30000), home(50000, 'keep')], [], { is_first_time_buyer: true })
    expect(maxOf(d).reg).toBe(maxOf(data([cash(30000), home(50000, 'keep')])).reg)
  })
  it('H-34 규제 문구: 추가 구입 전용(2주택 이상 문구와 다름)', () => {
    const n = computeNeed(policy, base, REGULATED_CAPITAL, 27500, 84)
    expect(n.notices).toContain('addOnBanned')
    expect(n.notices).not.toContain('multiHouseBanned')
    expect(n.notices).not.toContain('disposalCondition')
    expect(n.notices).not.toContain('temporaryTwoHouseTax')
    expect(bannedNoticeText(n.notices)).toBe('집을 팔지 않고 추가로 사면 수도권·규제지역은 주택담보대출을 받을 수 없어요.')
    expect(basisLabel(n)).toBe('대출 없음 · 추가 구입')
    const two = computeNeed(policy, { ...base, houseCount: 2, addOnPurchase: false }, REGULATED_CAPITAL, 27500, 84)
    expect(basisLabel(two)).toBe('대출 없음 · 2주택 이상')
    expect(bannedNoticeText(two.notices)).toBe(NOTICE_TEXT.multiHouseBanned)
  })
  it('H-35 sell 1채(처분조건부): 처분조건부 + 규제지역 일시적 2주택 안내', () => {
    const p = buyerProfileFromFunds(h10(), policy)
    expect(isAddOnPurchase(p)).toBe(false)
    const n = computeNeed(policy, p, REGULATED_CAPITAL, 92900, 84)
    expect(n.notices).toEqual(expect.arrayContaining(['disposalCondition', 'temporaryTwoHouseTax']))
  })
  it('추가 구입이 아니면(houseCount 0·2) addOnPurchase 를 무시', () => {
    expect(isAddOnPurchase({ houseCount: 0, addOnPurchase: true })).toBe(false)
    expect(isAddOnPurchase({ houseCount: 2, addOnPurchase: true })).toBe(false)
  })
})

describe('H-D 계산 과정 카드 줄(보이는 줄의 합 = ④)', () => {
  const sum = (c: ReturnType<typeof cashSteps>) => c.netWorth - c.unusedAssets + c.keptLoans + c.sales.reduce((t, x) => t + x.net, 0)
  it('H-40 H-10: ① 60,000 / ② −100,000 / ③ +40,000 / 순수령액 +59,500 / ④ 59,500', () => {
    const c = cashSteps(h10(), policy)
    expect(c).toMatchObject({ netWorth: 60000, unusedAssets: 100000, homeValue: 100000, keptLoans: 40000, cash: 59500, laterNet: null, hasSell: true })
    expect(c.sales).toHaveLength(1)
    expect(c.sales[0]).toMatchObject({ price: 100000, loans: 40000, brokerage: 500, extra: 0, net: 59500 })
    expect(saleDetailText(c.sales[0])).toBe('시세 10억 − 대출 4억 − 중개보수 500만 − 기타 0원')
    expect(sum(c)).toBe(c.cash)
  })
  it('H-11 연결 대출 매수 전 상환 체크여도 ③에 들어감(합 유지)', () => {
    const c = cashSteps(h10({}, { repay_before_purchase: true }), policy)
    expect(c.keptLoans).toBe(40000)
    expect(sum(c)).toBe(59500)
  })
  it('H-41 H-21: ① 60,000 / ② −50,000 / ③ +20,000 / ④ 30,000, 6개월 안내 없음', () => {
    const h = home(50000, 'keep')
    const c = cashSteps(data([cash(30000), h], [loan({ balance: 20000, asset_id: h.id })]), policy)
    expect(c).toMatchObject({ netWorth: 60000, unusedAssets: 50000, keptLoans: 20000, cash: 30000, sales: [], hasSell: false })
  })
  it('H-42 H-14: ① 3,000 / ② −30,000 / ③ +35,000 / 순수령액 −5,120 / ④ 2,880', () => {
    const h = home(30000, 'sell')
    const c = cashSteps(data([cash(8000), h], [loan({ balance: 35000, asset_id: h.id })]), policy)
    expect(c).toMatchObject({ netWorth: 3000, unusedAssets: 30000, keptLoans: 35000, cash: 2880 })
    expect(c.sales[0].net).toBe(-5120)
    expect(sum(c)).toBe(2880)
  })
  it('P-05 회귀: 무작위 조합(보유 주택·연결 대출 포함)에서 줄의 합 = clamp 전 가용 현금', () => {
    let seed = 7
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (let i = 0; i < 300; i++) {
      const assets: AssetRow[] = []
      for (let k = rnd(5); k > 0; k--) assets.push(cash(rnd(50000), rnd(2) === 0))
      for (let k = rnd(3); k > 0; k--)
        assets.push(home(rnd(150000), rnd(2) === 0 ? 'sell' : 'keep', { sale_before_closing: rnd(3) > 0, sell_extra_cost: rnd(2000) }))
      const homes = assets.filter((a) => a.kind === 'home')
      const loans: LoanRow[] = []
      for (let k = rnd(5); k > 0; k--)
        loans.push(
          loan({
            balance: rnd(60000),
            repay_before_purchase: rnd(2) === 0,
            asset_id: homes.length > 0 && rnd(2) === 0 ? homes[rnd(homes.length)].id : null,
          }),
        )
      const c = cashSteps(data(assets, loans), policy)
      expect(sum(c)).toBe(c.cashBeforeClamp)
      expect(c.cash).toBe(Math.max(0, c.cashBeforeClamp))
      expect(buyerProfileFromFunds(data(assets, loans), policy).seedMoney).toBe(assets.length === 0 ? null : c.cash)
    }
  })
})

describe('H-G 매도 대금 받는 때: 잔금 전 vs 먼저 사고', () => {
  // 연결 주담대 40,000·4.0%·360·원리금균등 → DSR 연 2,292
  const later = (extra: AssetRow[] = [], profile: Partial<ProfileRow> = {}) => h10({ sale_before_closing: false }, {}, extra, profile)
  it('연결 대출 연 원리금 2,292', () => {
    const d = later()
    expect(debtOf(d)).toBe(2292)
    const rule = existingLoanRule(policy)
    const assets = d.assets.map(assetFromRow)
    const loans = d.loans.map(loanFromRow)
    expect(existingAnnualDebt(rule, dsrLoans(assets, loans))).toBe(2292)
  })
  it('H-70 잔금 전, 현금 0 = H-20', () => expect([maxOf(h10()).reg, maxOf(h10()).unreg]).toEqual([92900, 105300]))
  it('H-71 먼저 사고, 현금 0: 가용 0 / 기존 2,292 / 최대 0, 주택 수는 처분조건부 그대로', () => {
    const d = later()
    expect(buyerProfileFromFunds(d, policy)).toMatchObject({ seedMoney: 0, existingAnnualDebt: 2292, houseCount: 1, addOnPurchase: false })
    expect(fundsSummary(d, policy).regulated).toBeNull()
  })
  it('H-72 잔금 전 + 현금 20,000: 79,500 / 0 / 124,000 · 124,400', () => {
    const d = h10({}, {}, [cash(20000)])
    expect([cashOf(d), debtOf(d)]).toEqual([79500, 0])
    expect([maxOf(d).reg, maxOf(d).unreg]).toEqual([124000, 124400])
  })
  it('H-73 먼저 사고 + 현금 20,000: 20,000 / 2,292 / 32,400(LTV, DSR 21,393) · 40,700(DSR)', () => {
    const d = later([cash(20000)])
    expect([cashOf(d), debtOf(d)]).toEqual([20000, 2292])
    const { reg, unreg, s } = maxOf(d)
    expect([reg, unreg]).toEqual([32400, 40700])
    expect(s.regulated!.need!.loan).toMatchObject({ available: 12960, dsr: 21393, binding: 'ltv' })
    expect(s.unregulated!.need!.loan).toMatchObject({ available: 21393, binding: 'dsr' })
  })
  it('H-74 먼저 사고 + 현금 20,000 + 소득 6,000: 20,900(DSR 1,352)', () => {
    const { reg, unreg, s } = maxOf(later([cash(20000)], { spouse_income: null }))
    expect([reg, unreg]).toEqual([20900, 20900])
    expect(s.regulated!.need!.loan.available).toBe(1352)
  })
  it('H-75 H-74를 잔금 전으로: 105,300', () => {
    const { reg, unreg } = maxOf(h10({}, {}, [cash(20000)], { spouse_income: null }))
    expect([reg, unreg]).toEqual([105300, 105300])
  })
  it('H-76 회색 줄 59,500 은 ④에 안 들어감, 연결 대출은 ③(되돌림)', () => {
    const c = cashSteps(later([cash(20000)]), policy)
    expect(c).toMatchObject({ netWorth: 80000, unusedAssets: 100000, keptLoans: 40000, sales: [], laterNet: 59500, cash: 20000, hasSell: true })
  })
  it('H-79·H-80 6개월 처분 약정 안내: sell 있을 때만(2채여도 한 번)', () => {
    expect(cashSteps(h10(), policy).hasSell).toBe(true)
    expect(cashSteps(later(), policy).hasSell).toBe(true)
    expect(cashSteps(data([home(1, 'keep')]), policy).hasSell).toBe(false)
    expect(cashSteps(data([cash(1)]), policy).hasSell).toBe(false)
  })
  it('H-81 sell 2채 중 한 채만 먼저 사고: 잔금 전 주택만 가용 현금, 먼저 사는 주택 대출만 DSR', () => {
    const a = home(60000, 'sell')
    const b = home(100000, 'sell', { sale_before_closing: false })
    const d = data([a, b], [loan({ balance: 20000, asset_id: a.id }), loan({ balance: 40000, asset_id: b.id })])
    expect(cashOf(d)).toBe(39760)
    expect(debtOf(d)).toBe(2292)
    expect(cashSteps(d, policy).laterNet).toBe(59500)
  })
  it('H-82 먼저 사고 + 깡통: 가용 현금 8,000 그대로, 연결 35,000 은 DSR, 회색 줄 −5,120(Q7 A)', () => {
    const h = home(30000, 'sell', { sale_before_closing: false })
    const d = data([cash(8000), h], [loan({ balance: 35000, asset_id: h.id })])
    expect(cashOf(d)).toBe(8000)
    expect(debtOf(d)).toBeGreaterThan(0)
    expect(cashSteps(d, policy).laterNet).toBe(-5120)
  })
  it('먼저 사고 주택의 연결 대출은 "매수 전 상환" 체크여도 가용 현금에서 빼지 않고 DSR 에 넣음', () => {
    const d = later([cash(20000)])
    d.loans[0] = { ...d.loans[0], repay_before_purchase: true }
    expect([cashOf(d), debtOf(d)]).toEqual([20000, 2292])
  })
  it('H-83 keep + 잔금 전 false 는 계산에 영향 없음', () => {
    const k = (v: boolean) => {
      const h = home(50000, 'keep', { sale_before_closing: v, sell_extra_cost: 999 })
      return buyerProfileFromFunds(data([cash(30000), h], [loan({ balance: 20000, asset_id: h.id })]), policy)
    }
    expect(k(false)).toEqual(k(true))
  })
})

describe('H-E 기타 자산 안내 · 저장 값', () => {
  it('H-53·H-54 other 자산이 있을 때만', () => {
    expect(needsOtherAssetNotice(data([{ id: 1, kind: 'other', amount: 1, use_for_purchase: true }]))).toBe(true)
    expect(needsOtherAssetNotice(data([home(1, 'sell'), cash(1)]))).toBe(false)
  })
  it('H-56a 새 주택 기본 = 팔고 갈아타기, 잔금 전', () => {
    expect(NEW_ASSET.homePlan).toBe('sell')
    expect(NEW_ASSET.saleBeforeClosing).toBe(true)
  })
  it('H-63 저장 값: sell → 매수에 사용 true, keep → false. 다른 종류는 home 값 기본값', () => {
    const v = (over: Partial<typeof NEW_ASSET>) => {
      const r = validateAsset({ ...NEW_ASSET, amount: '100,000', ...over })
      return r.ok ? r.values : null
    }
    expect(v({ kind: 'home', sellExtraCost: '3,000' })).toEqual({
      kind: 'home',
      amount: 100000,
      use_for_purchase: true,
      home_plan: 'sell',
      sell_extra_cost: 3000,
      sale_before_closing: true,
    })
    expect(v({ kind: 'home', homePlan: 'keep', useForPurchase: true })).toMatchObject({ use_for_purchase: false, home_plan: 'keep' })
    expect(v({ kind: 'cash', homePlan: 'keep', sellExtraCost: '3,000', saleBeforeClosing: false })).toEqual({
      kind: 'cash',
      amount: 100000,
      use_for_purchase: true,
      home_plan: null,
      sell_extra_cost: 0,
      sale_before_closing: true,
    })
    const bad = validateAsset({ ...NEW_ASSET, kind: 'home', amount: '1', sellExtraCost: '1.5' })
    expect(bad.ok ? null : bad.errors.sellExtraCost).toBeDefined()
  })
})

describe('S 세 화면 일치(보유 주택)', () => {
  /** 지도·목록·상세·추천은 buyerProfileOf, 내 자금 카드는 buyerProfileFromFunds/cashSteps — 같은 값이어야 한다 */
  const same = (d: FundsData) => {
    const shared = buyerProfileOf(d, policy) as BuyerProfile
    expect(shared).toEqual(buyerProfileFromFunds(d, policy))
    expect(shared.seedMoney).toBe(cashSteps(d, policy).cash)
    expect(shared.existingAnnualDebt).toBe(fundsSummary(d, policy).existingAnnualDebt)
    return shared
  }
  it('S-02 H-20(sell): 추천 규제 시군구 85㎡ 이하 = 92,968, 상세 92,900 대출 37,160 · 필요 59,456', () => {
    const p = same(h10())
    const area = assumedArea(policy, REGULATED_CAPITAL)
    expect(exactMaxPrice(policy, p, REGULATED_CAPITAL, area)).toBe(92968)
    const n = computeNeed(policy, p, REGULATED_CAPITAL, 92900, area)
    expect(n.loan.available).toBe(37160)
    expect(Math.ceil(n.needWon / 10000)).toBe(59456)
    expect(computeNeed(policy, p, REGULATED_CAPITAL, 92968, area).balanceWon!).toBeGreaterThanOrEqual(0)
    expect(computeNeed(policy, p, REGULATED_CAPITAL, 92969, area).balanceWon!).toBeLessThan(0)
  })
  it('S-03 H-21(keep 1채): 규제 = 27,522, 상세 대출 0 + 추가 구입 문구', () => {
    const h = home(50000, 'keep')
    const p = same(data([cash(30000), h], [loan({ balance: 20000, asset_id: h.id })]))
    const area = assumedArea(policy, REGULATED_CAPITAL)
    expect(exactMaxPrice(policy, p, REGULATED_CAPITAL, area)).toBe(27522)
    const n = computeNeed(policy, p, REGULATED_CAPITAL, 27522, area)
    expect(n.loan.available).toBe(0)
    expect(bannedNoticeText(n.notices)).toBe(NOTICE_TEXT.addOnBanned)
    expect(n.costs.acquisitionRateBp).toBe(800)
  })
  it('S-04 H-21 비규제(Q1 A, 정책 행 그대로) = 29,498', () => {
    const h = home(50000, 'keep')
    const p = same(data([cash(30000), h], [loan({ balance: 20000, asset_id: h.id })]))
    expect(exactMaxPrice(policy, p, UNREGULATED_CAPITAL, assumedArea(policy, UNREGULATED_CAPITAL))).toBe(29498)
  })
  it('S-05 추천 budgetLimits 도 같은 프로필에서 나옴(H-20 규제 85㎡ 이하 92,968)', () => {
    const p = buyerProfileOf(h10(), policy) as BuyerProfile
    const limits = budgetLimits(policy, p, [{ code: '11440', isCapital: true }] as never)
    expect(JSON.stringify(limits)).toContain('92968')
  })
  it('정책값을 아직 못 읽었으면(undefined) 잔금 전 매도 주택이 있을 때 불러오는 중, 실패(null)면 null', () => {
    const d = data([home(100000, 'sell')])
    expect(buyerProfileOf(d, undefined)).toBeUndefined()
    expect(buyerProfileOf(d, null)).toBeNull()
    // keep 만 있고 DSR 대출도 없으면 정책값 없이도 계산(지금까지와 같음)
    expect(buyerProfileOf(data([home(1, 'keep'), cash(1)]), null)).toMatchObject({ houseCount: 1, addOnPurchase: true })
  })
  it('houseStateOf: 내 자금 화면 주택 수 잠금 표시', () => {
    expect(houseStateOf(h10())).toEqual({ houseCount: 1, addOnPurchase: false })
  })
})

describe('H-37 규제 안내 시트: 새 정책 행', () => {
  it('second_house regulated 8% 를 시트 문구 값으로 읽음, 행이 없으면 null(문구 숨김)', () => {
    expect(regulationOf(policy, () => {})!.secondHouseTaxPct).toBe(8)
    expect(regulationOf(currentPolicy(), () => {})!.secondHouseTaxPct).toBeNull()
  })
  it('규제 기준일(최신 확인일)이 2026-12-09 로 바뀜 — 새 행 확인일', () => expect(policy.regulationDate).toBe('2026-12-09'))
})
