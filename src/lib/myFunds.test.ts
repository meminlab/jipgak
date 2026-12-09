/** 내 자금 조립(myFunds)·시트 검증(fundsForm): QA tc-my-funds-v1 MIG(G-01~05)·X-01·C-07·V-01~06 */
import { describe, expect, it } from 'vitest'
import { fundsPolicy } from './calc/__fixtures__/seedPolicy'
import { maxAffordablePrice, REGULATED_CAPITAL, UNREGULATED_CAPITAL } from './calc/maxPrice'
import { NEW_LOAN, loanFormFromRow, validateAsset, validateLoan, type LoanForm } from './fundsForm'
import { budgetLine, buyerProfileFromFunds, buyerProfileOf, fundsSummary, maxNote, maxPriceView, type AssetRow, type FundsData, type LoanRow } from './myFunds'
import type { ProfileRow } from './profileForm'

const policy = fundsPolicy()

const PROFILE: ProfileRow = {
  seed_money: null,
  annual_income: 10000,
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
const assetRow = (kind: string, amount: number, use = true): AssetRow => ({ id: nextId++, kind, amount, use_for_purchase: use })
function loanRow(over: Partial<LoanRow>): LoanRow {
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

/** 마이그레이션 20261208000000_user_funds.sql 의 이관 규칙과 같은 행(옛 seed_money·existing_annual_debt) */
function migrated(seedMoney: number | null, debt: number): FundsData {
  return {
    profile: { ...PROFILE, seed_money: seedMoney, existing_annual_debt: debt },
    assets: seedMoney === null ? [] : [assetRow('cash', seedMoney)],
    loans: debt > 0 ? [loanRow({ kind: 'other', monthly_payment_won: Math.floor((debt * 10000) / 12) })] : [],
  }
}

describe('MIG 이관 전후 엔진 입력이 같다', () => {
  it('G-01 seed 30,000 / 기존 1,200 → 가용 현금 30,000, 기존 1,200, 최대 48,600 · 63,800', () => {
    const p = buyerProfileFromFunds(migrated(30000, 1200), policy)
    expect(p.seedMoney).toBe(30000)
    expect(p.existingAnnualDebt).toBe(1200)
    expect(maxAffordablePrice(policy, p, REGULATED_CAPITAL).price).toBe(48600)
    expect(maxAffordablePrice(policy, p, UNREGULATED_CAPITAL).price).toBe(63800)
  })
  it('G-02 12로 안 나뉘는 1,205 도 그대로(월 100만 × 12 = 1,200 이 되면 실패)', () => {
    const p = buyerProfileFromFunds(migrated(30000, 1205), policy)
    expect(p.existingAnnualDebt).toBe(1205)
    expect(maxAffordablePrice(policy, p, UNREGULATED_CAPITAL).price).toBe(63700)
  })
  it.each([1, 7, 11, 13, 999, 1205, 12345, 9999999])('기존 연 원리금 %i 은 이관 후에도 같은 값', (debt) => {
    expect(buyerProfileFromFunds(migrated(0, debt), policy).existingAnnualDebt).toBe(debt)
  })
  it('G-03 기존 0 → 대출 0건', () => {
    const d = migrated(30000, 0)
    expect(d.loans).toHaveLength(0)
    expect(buyerProfileFromFunds(d, policy).existingAnnualDebt).toBe(0)
  })
  it('G-04 seed null → 자산 0건 → 계산 안 함("자산을 입력하세요")', () => {
    expect(buyerProfileFromFunds(migrated(null, 0), policy).seedMoney).toBeNull()
  })
  it('G-05 seed 0 → 0원 현금 자산 1건(Q8 A) → 계산됨', () => {
    expect(buyerProfileFromFunds(migrated(0, 0), policy).seedMoney).toBe(0)
  })
  it('G-07 옛 컬럼 값은 계산에 다시 쓰지 않는다', () => {
    const d: FundsData = { profile: { ...PROFILE, seed_money: 99999, existing_annual_debt: 5000 }, assets: [assetRow('cash', 100)], loans: [] }
    const p = buyerProfileFromFunds(d, policy)
    expect(p.seedMoney).toBe(100)
    expect(p.existingAnnualDebt).toBe(0)
  })
  it('이관 대출을 시트에서 열고 그대로 저장하면 원 단위 값이 유지된다', () => {
    const row = migrated(0, 1205).loans[0]
    const r = validateLoan(loanFormFromRow(row))
    expect(r.ok && r.values.monthly_payment_won).toBe(row.monthly_payment_won)
  })
})

describe('X-01 통합 시나리오', () => {
  const data: FundsData = {
    profile: PROFILE,
    assets: [assetRow('cash', 10000), assetRow('investment', 5000), assetRow('jeonse_deposit', 30000), assetRow('other', 2000, false)],
    loans: [
      loanRow({ kind: 'credit', balance: 3000, interest_rate: 5.5, remaining_months: 36, repay_before_purchase: true }),
      loanRow({ kind: 'overdraft', balance: 1000, credit_limit: 5000, interest_rate: 6 }),
      loanRow({ kind: 'jeonse', balance: 20000, interest_rate: 3.5, repayment: 'bullet' }),
      loanRow({ kind: 'other', balance: 1200, interest_rate: 6, remaining_months: 24, repayment: 'equal_principal' }),
    ],
  }
  it('가용 현금 42,000 / 순자산 21,800 / 기존 1,972 / 최대 65,900 · 65,900', () => {
    const s = fundsSummary(data, policy)
    expect(s).toMatchObject({ hasAssets: true, cash: 42000, cashClamped: false, netWorth: 21800, existingAnnualDebt: 1972 })
    expect(s.regulated?.price).toBe(65900)
    expect(s.unregulated?.price).toBe(65900)
    expect(s.regulated?.need?.loan.binding).toBe('dsr')
  })
})

describe('요약 카드 상태', () => {
  it('C-07 자산 0건 → hasAssets false, 최대 금액 없음', () => {
    const s = fundsSummary({ profile: PROFILE, assets: [], loans: [] }, policy)
    expect(s).toMatchObject({ hasAssets: false, regulated: null, unregulated: null })
  })
  it('C-04 가용 현금 0(갚을 대출이 더 많음) → 최대 금액 "—" + 안내', () => {
    const s = fundsSummary(
      { profile: PROFILE, assets: [assetRow('cash', 2000)], loans: [loanRow({ kind: 'credit', balance: 3000, interest_rate: 5.5, repay_before_purchase: true })] },
      policy,
    )
    expect(s).toMatchObject({ cash: 0, cashClamped: true, regulated: null, unregulated: null })
  })
  it('소득·대출 조건(user_profile)이 없어도 자산만으로 계산(기본값: 무주택·30년·은행)', () => {
    const p = buyerProfileFromFunds({ profile: null, assets: [assetRow('cash', 30000)], loans: [] }, policy)
    expect(p).toMatchObject({ seedMoney: 30000, annualIncome: null, houseCount: 0, loanTermYears: 30, lenderType: 'bank' })
  })
})

describe('buyerProfileOf(화면 상태)', () => {
  const withLoan: FundsData = { profile: PROFILE, assets: [assetRow('cash', 100)], loans: [loanRow({ kind: 'credit', balance: 100 })] }
  it('불러오는 중·실패를 그대로 넘긴다', () => {
    expect(buyerProfileOf(undefined, policy)).toBeUndefined()
    expect(buyerProfileOf(null, policy)).toBeNull()
  })
  it('DSR 반영 대출이 있으면 설정값을 기다린다(undefined) / 설정값 실패면 null', () => {
    expect(buyerProfileOf(withLoan, undefined)).toBeUndefined()
    expect(buyerProfileOf(withLoan, null)).toBeNull()
    expect(buyerProfileOf(withLoan, policy)?.existingAnnualDebt).toBe(20) // 신용 100만 ÷ 5년, 금리 0
  })
  it('대출이 없으면 설정값 없이도 계산', () => {
    expect(buyerProfileOf({ ...withLoan, loans: [] }, undefined)?.seedMoney).toBe(100)
  })
})

describe('V 입력 검증', () => {
  const base: LoanForm = { ...NEW_LOAN, balance: '1,000', rate: '4', months: '12' }
  const err = (f: Partial<LoanForm>) => {
    const r = validateLoan({ ...base, ...f })
    return r.ok ? null : r.errors
  }
  it('V-01 금리 0 / 20 허용, 20.01 / 3.555 거부', () => {
    expect(err({ rate: '0' })).toBeNull()
    expect(err({ rate: '20' })).toBeNull()
    expect(err({ rate: '20.01' })?.rate).toBeDefined()
    expect(err({ rate: '3.555' })?.rate).toBeDefined()
  })
  it('V-02 남은 기간 1·600 허용, 0·601·12.5 거부', () => {
    expect(err({ months: '1' })).toBeNull()
    expect(err({ months: '600' })).toBeNull()
    for (const m of ['0', '601', '12.5']) expect(err({ months: m })?.months).toBeDefined()
  })
  it('V-03 금액 음수·소수·빈 값 거부', () => {
    for (const b of ['-300', '1.5', '']) expect(err({ balance: b })?.balance).toBeDefined()
    for (const a of ['-300', '1.5', '']) expect(validateAsset({ kind: 'cash', amount: a, useForPurchase: true }).ok).toBe(false)
    expect(validateAsset({ kind: 'cash', amount: '0', useForPurchase: true }).ok).toBe(true)
  })
  it('V-05 마통: 한도 필수, 사용액 > 한도 거부(Q10 A)', () => {
    expect(err({ kind: 'overdraft', creditLimit: '' })?.creditLimit).toBeDefined()
    expect(err({ kind: 'overdraft', balance: '6,000', creditLimit: '5,000' })?.balance).toBe('사용액이 약정 한도보다 커요')
    expect(err({ kind: 'overdraft', balance: '5,000', creditLimit: '5,000' })).toBeNull()
  })
  it('V-06 직접 입력 월 상환액 음수·소수 거부, 만원 → 원 저장', () => {
    expect(err({ monthlyManual: true, monthly: '-1' })?.monthly).toBeDefined()
    expect(err({ monthlyManual: true, monthly: '1.5' })?.monthly).toBeDefined()
    const r = validateLoan({ ...base, monthlyManual: true, monthly: '60' })
    expect(r.ok && r.values.monthly_payment_won).toBe(600000)
  })
  it('종류에 맞지 않는 값은 저장하지 않는다(마통 외 한도, 전세 외 체크)', () => {
    const r = validateLoan({ ...base, creditLimit: '5,000', jeonseRegulated: true })
    expect(r.ok && r.values.credit_limit).toBeNull()
    expect(r.ok && r.values.jeonse_regulated).toBe(false)
  })
})

describe('최대 금액 표시(BANB-90 보완 3·4)', () => {
  const data = (cash: number, over: Partial<FundsData> = {}): FundsData => ({ profile: PROFILE, assets: [assetRow('cash', cash)], loans: [], ...over })
  it('정상: 금액 + 기준, 지도 줄 "규제 N · 비규제 M"', () => {
    const s = fundsSummary(data(30000), policy)
    expect(maxPriceView(s.regulated)).toEqual({ amount: '4억 8,600만', basis: 'LTV 기준' })
    expect(maxPriceView(s.unregulated)).toEqual({ amount: '7억 7,700만', basis: 'DSR 기준' })
    expect(budgetLine(s)).toBe('규제 4억 8,600만 · 비규제 7억 7,700만')
    expect(maxNote(s)).toBeNull()
  })
  it('가용 현금 0 → "—" + 주황 안내, 지도 "가용 현금 없음"', () => {
    const s = fundsSummary(data(0), policy)
    expect(maxPriceView(s.regulated)).toEqual({ amount: '—', basis: null })
    expect(maxNote(s)).toBe('noCash')
    expect(budgetLine(s)).toBe('가용 현금 없음')
  })
  it('자산 0건 → 안내 noAssets, 지도 줄 없음', () => {
    const s = fundsSummary({ profile: PROFILE, assets: [], loans: [] }, policy)
    expect(maxNote(s)).toBe('noAssets')
    expect(budgetLine(s)).toBeNull()
  })
  it('100억 이상', () => {
    const s = fundsSummary({ ...data(1100000), profile: { ...PROFILE, annual_income: 20000 } }, policy)
    expect(maxPriceView(s.regulated).amount).toBe('100억 이상')
  })
  it('2주택 이상 기준 = "대출 없음 · 2주택 이상"', () => {
    const s = fundsSummary({ ...data(30000), profile: { ...PROFILE, house_count: 2 } }, policy)
    expect(maxPriceView(s.regulated).basis).toBe('대출 없음 · 2주택 이상')
  })
  it('가용 현금이 아주 적으면 "살 수 있는 금액이 없어요"(none)', () => {
    const s = fundsSummary(data(10), policy)
    expect(maxNote(s)).toBe('none')
    expect(maxPriceView(s.regulated)).toEqual({ amount: '—', basis: null })
  })
})
