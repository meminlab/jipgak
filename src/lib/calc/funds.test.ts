/**
 * QA 손계산 tc-my-funds-v1(BANB-86) S3: 월 상환액(M) · 대출별 DSR 연 원리금(D) · 합계(T) · 가용 현금(C) · 순자산(N).
 * 설정값은 마이그레이션 20261208000000_user_funds.sql 의 dsr.existing_loan JSON 을 그대로 읽는다.
 */
import { describe, expect, it } from 'vitest'
import { fundsPolicy } from './__fixtures__/seedPolicy'
import {
  autoMonthlyWon,
  availableCash,
  dsrIgnoresMonthly,
  dsrMethodText,
  existingAnnualDebt,
  existingLoanRule,
  loanAnnualDsrWon,
  monthlyWon,
  needsManualMonthlyHint,
  netWorth,
  type Asset,
  type Loan,
} from './funds'

const rule = existingLoanRule(fundsPolicy())

function loan(over: Partial<Loan>): Loan {
  return {
    kind: 'mortgage',
    balance: 0,
    creditLimit: null,
    ratePct: 0,
    remainingMonths: 360,
    repayment: 'annuity',
    monthlyOverrideWon: null,
    repayBeforePurchase: false,
    jeonseRegulated: false,
    ...over,
  }
}
const asset = (kind: Asset['kind'], amount: number, useForPurchase = true): Asset => ({ kind, amount, useForPurchase })
const showManwon = (won: number) => Math.ceil(won / 10000)

// 자주 쓰는 대출
const M01 = loan({ balance: 10000, ratePct: 4.0, remainingMonths: 360 })
const M04 = loan({ balance: 600, ratePct: 6.0, remainingMonths: 6 })
const M05 = loan({ balance: 12000, ratePct: 3.6, remainingMonths: 240, repayment: 'equal_principal' })
const M06 = loan({ balance: 600, ratePct: 6.0, remainingMonths: 6, repayment: 'equal_principal' })
const M07 = loan({ balance: 5000, ratePct: 4.8, remainingMonths: 60, repayment: 'bullet' })
const D08 = loan({ kind: 'other', balance: 1200, ratePct: 6.0, remainingMonths: 24, repayment: 'equal_principal' })
const D09 = loan({ kind: 'other', balance: 1000, ratePct: 4.85, remainingMonths: 12, repayment: 'bullet' })
const D10 = loan({ kind: 'credit', balance: 3000, ratePct: 5.5, remainingMonths: 36 })
const D11 = loan({ kind: 'overdraft', balance: 1000, creditLimit: 5000, ratePct: 6.0, remainingMonths: 12 })
const D13 = loan({ kind: 'jeonse', balance: 20000, ratePct: 3.5, remainingMonths: 24, repayment: 'bullet' })
const D14 = { ...D13, jeonseRegulated: true }

describe('S3-M 월 상환액', () => {
  it.each([
    ['M-01 원리금균등 1억 4.0% 360', M01, 477415, 48],
    ['M-02 원리금균등 3억 3.9% 420', loan({ balance: 30000, ratePct: 3.9, remainingMonths: 420 }), 1310390, 132],
    ['M-03 금리 0%', loan({ balance: 10000, ratePct: 0, remainingMonths: 120 }), 833333, 84],
    ['M-04 원리금균등 6개월', M04, 1017573, 102],
    ['M-05 원금균등 첫 달', M05, 860000, 86],
    ['M-06 원금균등 6개월', M06, 1030000, 103],
    ['M-07 만기일시', M07, 200000, 20],
    ['M-08 만기일시 4.85%(반올림)', D09, 40417, 5],
  ])('%s', (_id, l, won, shown) => {
    expect(Math.abs(autoMonthlyWon(l) - won)).toBeLessThanOrEqual(1)
    expect(showManwon(autoMonthlyWon(l))).toBe(shown)
  })

  it('M-09·M-10 직접 입력 → 되돌리기', () => {
    const manual = { ...M01, monthlyOverrideWon: 600000 }
    expect(monthlyWon(manual)).toBe(600000)
    expect(monthlyWon({ ...manual, monthlyOverrideWon: null })).toBe(477415)
  })

  it('M-11 상환방식 변경(원금균등 → 만기일시)', () => {
    expect(autoMonthlyWon({ ...M01, repayment: 'equal_principal' })).toBe(611111)
    expect(autoMonthlyWon({ ...M01, repayment: 'bullet' })).toBe(333333)
  })
})

describe('S3-D 대출별 기존 연 원리금', () => {
  const dsr = (l: Loan) => loanAnnualDsrWon(rule, l)
  it('D-01 주담대 원리금균등 = 월 × 12(±12원)', () => expect(Math.abs(dsr(M01) - 5728984)).toBeLessThanOrEqual(12))
  it('D-02 주담대 원금균등 = 12개월 실제 합(첫 달 × 12 아님)', () => expect(dsr(M05)).toBe(10221000))
  it('D-03 주담대 원리금균등 남은 6개월 = 월 × 6', () => expect(Math.abs(dsr(M04) - 6105436)).toBeLessThanOrEqual(6))
  it('D-04 주담대 원금균등 남은 6개월', () => expect(dsr(M06)).toBe(6105000))
  it('D-05 직접 입력 60만, 360개월', () => expect(dsr({ ...M01, monthlyOverrideWon: 600000 })).toBe(7200000))
  it('D-06 직접 입력 60만, 8개월', () => expect(dsr({ ...M01, remainingMonths: 8, monthlyOverrideWon: 600000 })).toBe(4800000))
  it('D-07 주담대 만기일시 = 월 × 12', () => expect(dsr(M07)).toBe(2400000))
  it('D-08 기타 원금균등 = 첫 달 × 12(Q2 A)', () => expect(dsr(D08)).toBe(6720000))
  it('D-09 기타 만기일시', () => expect(Math.abs(dsr(D09) - 485000)).toBeLessThanOrEqual(12))
  it('D-10 신용대출 = 잔액 ÷ 5 + 이자(상환방식·기간 무관)', () => {
    expect(dsr(D10)).toBe(7650000)
    expect(dsr({ ...D10, repayment: 'bullet', remainingMonths: 600 })).toBe(7650000)
  })
  it('D-11 마이너스통장 = 약정 한도 기준', () => expect(dsr(D11)).toBe(13000000))
  it('D-12 마이너스통장 사용 0', () => expect(dsr({ ...D11, balance: 0 })).toBe(13000000))
  it('D-13 전세대출 체크 안 함 = 0', () => expect(dsr(D13)).toBe(0))
  it('D-14 전세대출 "1주택·수도권·규제지역" = 이자만', () => expect(dsr(D14)).toBe(7000000))
  it('D-16~18 매수 전 상환 = 0(전세 체크보다 우선)', () => {
    expect(dsr({ ...D10, repayBeforePurchase: true })).toBe(0)
    expect(dsr({ ...D11, repayBeforePurchase: true })).toBe(0)
    expect(dsr({ ...D14, repayBeforePurchase: true })).toBe(0)
  })
  it('D-19 5년은 policy_rules 값(4년 픽스처 → 9,150,000)', () => {
    const four = existingLoanRule(
      fundsPolicy('2026-12-03', (rows) =>
        rows.map((r) =>
          r.key === 'dsr.existing_loan' ? { ...r, value: { ...(r.value as object), amortization_years: 4 } } : r,
        ),
      ),
    )
    expect(loanAnnualDsrWon(four, D10)).toBe(9150000)
  })
  it('dsr.existing_loan 이 없으면 조용히 넘기지 않는다', () => {
    expect(() => existingLoanRule(fundsPolicy('2026-12-03', (rows) => rows.filter((r) => r.key !== 'dsr.existing_loan')))).toThrow()
  })
})

describe('S3-T 합계(원 단위 합 → 만원 미만 한 번 올림)', () => {
  const T03 = loan({ kind: 'jeonse', balance: 100, ratePct: 0.01, jeonseRegulated: true })
  it.each([
    ['T-01 나누어떨어지면 올리지 않음', [D10], 765],
    ['T-02 813.5 → 814', [D10, D09], 814],
    ['T-03 100원 → 1', [T03], 1],
    ['T-04', [M01, M05, D11], 2895],
    ['T-05 0건', [], 0],
    ['T-05 모두 매수 전 상환', [{ ...D10, repayBeforePurchase: true }], 0],
    ['T-06 대출별로 올리지 않음(49)', [D09, T03], 49],
  ])('%s', (_id, loans, expected) => {
    expect(existingAnnualDebt(rule, loans as Loan[])).toBe(expected)
  })
})

describe('S3-C 가용 현금', () => {
  const C01 = [asset('cash', 10000), asset('investment', 5000), asset('jeonse_deposit', 30000)]
  const credit3000 = loan({ kind: 'credit', balance: 3000, ratePct: 5.5, repayBeforePurchase: true })
  it('C-01', () => expect(availableCash(C01, [])).toEqual({ cash: 45000, clamped: false }))
  it('C-02 해제 자산 제외', () => expect(availableCash([...C01, asset('other', 2000, false)], [])).toEqual({ cash: 45000, clamped: false }))
  it('C-03 매수 전 상환 차감', () => expect(availableCash(C01, [credit3000]).cash).toBe(42000))
  it('C-04 0 미만 → 0 + 안내', () => expect(availableCash([asset('cash', 2000)], [credit3000])).toEqual({ cash: 0, clamped: true }))
  it('C-05 딱 0 → 안내 없음', () => expect(availableCash([asset('cash', 3000)], [credit3000])).toEqual({ cash: 0, clamped: false }))
  it('C-06 해제만 있으면 0', () => expect(availableCash([asset('cash', 3000, false)], []).cash).toBe(0))
  it('C-08 마통은 사용액을 뺀다', () => {
    expect(availableCash([asset('cash', 5000)], [{ ...D11, repayBeforePurchase: true }]).cash).toBe(4000)
  })
})

describe('S3-N 순자산(참고)', () => {
  const assetsN01 = [asset('cash', 10000), asset('investment', 5000), asset('jeonse_deposit', 30000), asset('other', 2000, false)]
  const loansN01 = [
    loan({ kind: 'credit', balance: 3000 }),
    D11,
    loan({ kind: 'jeonse', balance: 20000 }),
    loan({ kind: 'other', balance: 1200 }),
  ]
  it('N-01 마통은 사용액, 해제 자산 포함', () => expect(netWorth(assetsN01, loansN01)).toBe(21800))
  it('N-02 음수 그대로', () => expect(netWorth([asset('cash', 2000)], [loan({ kind: 'credit', balance: 3000 })])).toBe(-1000))
  it('N-03 해제 자산을 바꿔도 가용 현금은 그대로', () => {
    const changed = assetsN01.map((a) => (a.kind === 'other' ? { ...a, amount: 10000 } : a))
    expect(netWorth(changed, loansN01)).toBe(29800)
    expect(availableCash(changed, loansN01)).toEqual(availableCash(assetsN01, loansN01))
  })
})

describe('대출 시트 안내 조건', () => {
  it('주담대 만기일시·기타 → 월 원리금 직접 입력 안내', () => {
    expect(needsManualMonthlyHint({ kind: 'mortgage', repayment: 'bullet' })).toBe(true)
    expect(needsManualMonthlyHint({ kind: 'other', repayment: 'annuity' })).toBe(true)
    expect(needsManualMonthlyHint({ kind: 'mortgage', repayment: 'annuity' })).toBe(false)
  })
  it('신용·마통·전세는 월 상환액이 DSR 에 안 쓰임', () => {
    expect(dsrIgnoresMonthly('credit')).toBe(true)
    expect(dsrIgnoresMonthly('overdraft')).toBe(true)
    expect(dsrIgnoresMonthly('jeonse')).toBe(true)
    expect(dsrIgnoresMonthly('mortgage')).toBe(false)
    // 실제로 직접 입력을 바꿔도 반영액이 같다(D-10)
    expect(loanAnnualDsrWon(rule, { ...D10, monthlyOverrideWon: 9_990_000 })).toBe(7650000)
  })
})

describe('대출 시트 DSR 계산 방식 한 줄(BANB-93, 디자인 경미 2)', () => {
  it('종류·상환 방식·설정값에 따라 loanAnnualDsrWon 과 같은 분기', () => {
    expect(dsrMethodText(rule, M01)).toBe('앞으로 12개월 원리금 합')
    expect(dsrMethodText(rule, M04)).toBe('앞으로 6개월 원리금 합')
    expect(dsrMethodText(rule, M07)).toBe('월 상환액 × 12개월')
    expect(dsrMethodText(rule, loan({ kind: 'other', remainingMonths: 3 }))).toBe('월 상환액 × 3개월')
    expect(dsrMethodText(rule, loan({ kind: 'overdraft' }))).toBe(`한도 ÷ ${rule.amortizationYears}년 + 1년 이자`)
    expect(dsrMethodText({ ...rule, overdraftBasis: 'used' }, loan({ kind: 'overdraft' }))).toBe(`사용액 ÷ ${rule.amortizationYears}년 + 1년 이자`)
    expect(dsrMethodText({ ...rule, creditMethod: 'amortization' }, loan({ kind: 'credit' }))).toBe(`잔액 ÷ ${rule.amortizationYears}년 + 1년 이자`)
    expect(dsrMethodText({ ...rule, creditMethod: 'actual' }, loan({ kind: 'credit' }))).toBe('앞으로 12개월 원리금 합')
    expect(dsrMethodText(rule, loan({ kind: 'jeonse', jeonseRegulated: true }))).toBe('잔액 × 금리(1년 이자만)')
    expect(dsrMethodText(rule, loan({ kind: 'jeonse', jeonseRegulated: false }))).toBe('전세대출은 DSR에 넣지 않아요')
    expect(dsrMethodText(rule, loan({ repayBeforePurchase: true }))).toBe('매수 전에 갚는 대출이라 DSR에 넣지 않아요')
  })
})
