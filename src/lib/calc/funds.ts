/**
 * 내 자금(BANB-84 S3): 자산·대출 → 가용 현금 / 순자산 / 대출별 월 상환액·DSR 연 원리금 / 기존 연 원리금 합계.
 * 순수 함수만 둔다(화면·저장소와 분리). 손계산 케이스: docs/qa/tc-my-funds-v1.md
 *
 * 단위·반올림
 *   * 입력 금액은 만원 정수(DB 와 같음), 내부 계산은 원.
 *   * 월 상환액은 원 단위 반올림(BANB-86 Q1). 화면 표시는 만원 미만 올림.
 *   * 대출별 DSR 연 원리금은 원 정수, 합계는 원 단위로 다 더한 뒤 만원 미만 한 번만 올림(T-06).
 *   * 금리는 소수 둘째 자리까지라 bp(1/100 %) 정수로 바꿔 이자 = 잔액(만원) × bp 원으로 정수 연산한다
 *     (3,000만 × 5.5% 같은 값이 부동소수 오차로 765 → 766 이 되지 않게).
 */
import { num, pctToBp, requireRule, type Policy } from './policy'

const MAN = 10000
/** 정책값은 지역과 무관(all) */
const ANY_REGION = { isCapital: false, isRegulated: false }

export type AssetKind = 'cash' | 'investment' | 'jeonse_deposit' | 'other'
export type LoanKind = 'mortgage' | 'credit' | 'overdraft' | 'jeonse' | 'other'
export type Repayment = 'annuity' | 'equal_principal' | 'bullet'

export const ASSET_KIND_LABEL: Record<AssetKind, string> = {
  cash: '현금·예적금',
  investment: '투자자산',
  jeonse_deposit: '돌려받을 전세보증금',
  other: '기타',
}
export const LOAN_KIND_LABEL: Record<LoanKind, string> = {
  mortgage: '주담대',
  credit: '신용대출',
  overdraft: '마이너스통장',
  jeonse: '전세대출',
  other: '기타',
}
export const REPAYMENT_LABEL: Record<Repayment, string> = {
  annuity: '원리금균등',
  equal_principal: '원금균등',
  bullet: '만기일시',
}

/** 자산·대출 각각 최대 건수(DB 트리거와 같음) */
export const FUNDS_MAX_ITEMS = 20

export interface Asset {
  kind: AssetKind
  /** 만원 */
  amount: number
  /** "매수에 사용" */
  useForPurchase: boolean
}

export interface Loan {
  kind: LoanKind
  /** 잔액 만원(마이너스통장은 사용액) */
  balance: number
  /** 마이너스통장 약정 한도(만원). 다른 종류는 null */
  creditLimit: number | null
  /** 연 %, 소수 둘째 자리까지 */
  ratePct: number
  remainingMonths: number
  repayment: Repayment
  /** 직접 입력한 월 상환액(원). null = 자동 계산 */
  monthlyOverrideWon: number | null
  /** "매수 전 상환" */
  repayBeforePurchase: boolean
  /** 전세대출만: "1주택 보유 중 수도권·규제지역 전세대출" */
  jeonseRegulated: boolean
}

/** policy_rules dsr.existing_loan */
export interface ExistingLoanRule {
  amortizationYears: number
  creditMethod: 'amortization' | 'actual'
  overdraftBasis: 'limit' | 'used'
  jeonseInterestIfFlagged: boolean
}

export function existingLoanRule(policy: Policy): ExistingLoanRule {
  const key = 'dsr.existing_loan'
  const v = requireRule(policy, key, ANY_REGION)
  const years = num(v, 'amortization_years', key)
  if (!Number.isInteger(years) || years <= 0) throw new RangeError(`${key}.amortization_years 는 양의 정수여야 합니다`)
  return {
    amortizationYears: years,
    creditMethod: v.credit_method === 'actual' ? 'actual' : 'amortization',
    overdraftBasis: v.overdraft_basis === 'used' ? 'used' : 'limit',
    jeonseInterestIfFlagged: v.jeonse_interest_if_flagged !== false,
  }
}

function rateBp(loan: Loan): number {
  return pctToBp(loan.ratePct)
}

// ---------------------------------------------------------------------------
// 월 상환액
// ---------------------------------------------------------------------------

/** 자동 계산 월 상환액(원, 반올림). 원금균등은 첫 달 금액. */
export function autoMonthlyWon(loan: Pick<Loan, 'balance' | 'ratePct' | 'remainingMonths' | 'repayment'>): number {
  const principal = loan.balance * MAN
  const bp = pctToBp(loan.ratePct)
  const n = loan.remainingMonths
  const monthlyInterest = (loan.balance * bp) / 12 // 원 = 잔액(만원) × bp ÷ 12
  if (principal === 0) return 0
  switch (loan.repayment) {
    case 'bullet':
      return Math.round(monthlyInterest)
    case 'equal_principal':
      return Math.round(principal / n + monthlyInterest)
    case 'annuity': {
      if (bp === 0) return Math.round(principal / n)
      const r = bp / 10000 / 12
      return Math.round((principal * r) / (1 - Math.pow(1 + r, -n)))
    }
  }
}

/** 화면·DSR 에 쓰는 월 상환액(원): 직접 입력이 있으면 그 값 */
export function monthlyWon(loan: Loan): number {
  return loan.monthlyOverrideWon ?? autoMonthlyWon(loan)
}

/** 앞으로 min(12, n)개월 실제 상환액 합(원). 원리금균등은 (반올림한) 월 × 개월, 원금균등은 매달 줄어드는 이자까지 더한다. */
function next12Won(loan: Loan): number {
  const m = Math.min(12, loan.remainingMonths)
  if (loan.monthlyOverrideWon !== null) return loan.monthlyOverrideWon * m
  if (loan.repayment !== 'equal_principal') return autoMonthlyWon(loan) * m
  // 원금균등: 원금 P/n × m + Σ(잔액_i × 월이율), 잔액_i = P − i·P/n (i = 0..m−1)
  const principal = loan.balance * MAN
  const n = loan.remainingMonths
  const balanceSum = m * principal - (principal / n) * ((m * (m - 1)) / 2)
  const interest = (balanceSum * rateBp(loan)) / 10000 / 12
  return Math.round((principal / n) * m + interest)
}

// ---------------------------------------------------------------------------
// DSR 연 원리금(대출별)
// ---------------------------------------------------------------------------

/**
 * 대출 1건의 기존 연 원리금(DSR 반영분, 원 정수).
 * - 매수 전 상환: 0
 * - 주담대 원리금·원금균등: 앞으로 12개월 실제 상환액 합(직접 입력이면 그 값 × min(12, n))
 * - 주담대 만기일시, 기타: 월 상환액 × min(12, n) (기타는 상환방식과 관계없이, 원금균등이면 첫 달 기준)
 * - 신용대출: 잔액 ÷ N년 + 잔액 × 금리 (credit_method=actual 이면 12개월 실제 상환액)
 * - 마이너스통장: 약정 한도 ÷ N년 + 약정 한도 × 금리 (overdraft_basis=used 면 사용액)
 * - 전세대출: 0, "1주택·수도권·규제지역" 체크면 잔액 × 금리(이자만)
 */
export function loanAnnualDsrWon(rule: ExistingLoanRule, loan: Loan): number {
  if (loan.repayBeforePurchase) return 0
  const m = Math.min(12, loan.remainingMonths)
  const amortized = (base: number) => Math.round((base * MAN) / rule.amortizationYears) + base * rateBp(loan)
  switch (loan.kind) {
    case 'mortgage':
      return loan.repayment === 'bullet' ? monthlyWon(loan) * m : next12Won(loan)
    case 'other':
      return monthlyWon(loan) * m
    case 'credit':
      return rule.creditMethod === 'actual' ? next12Won(loan) : amortized(loan.balance)
    case 'overdraft':
      return amortized(rule.overdraftBasis === 'limit' ? (loan.creditLimit ?? loan.balance) : loan.balance)
    case 'jeonse':
      return rule.jeonseInterestIfFlagged && loan.jeonseRegulated ? loan.balance * rateBp(loan) : 0
  }
}

/**
 * 대출 시트 "DSR 반영 연 N만" 아래 계산 방식 한 줄(BANB-90 디자인 리뷰 경미 2 → BANB-93). loanAnnualDsrWon 과 같은 분기.
 * 월 상환액 문구의 개월 수는 min(12, 남은 개월)이다.
 */
export function dsrMethodText(rule: ExistingLoanRule, loan: Pick<Loan, 'kind' | 'repayment' | 'remainingMonths' | 'repayBeforePurchase' | 'jeonseRegulated'>): string {
  if (loan.repayBeforePurchase) return '매수 전에 갚는 대출이라 DSR에 넣지 않아요'
  const m = Math.min(12, loan.remainingMonths)
  const years = rule.amortizationYears
  switch (loan.kind) {
    case 'mortgage':
      return loan.repayment === 'bullet' ? `월 상환액 × ${m}개월` : `앞으로 ${m}개월 원리금 합`
    case 'other':
      return `월 상환액 × ${m}개월`
    case 'credit':
      return rule.creditMethod === 'actual' ? `앞으로 ${m}개월 원리금 합` : `잔액 ÷ ${years}년 + 1년 이자`
    case 'overdraft':
      return `${rule.overdraftBasis === 'limit' ? '한도' : '사용액'} ÷ ${years}년 + 1년 이자`
    case 'jeonse':
      return rule.jeonseInterestIfFlagged && loan.jeonseRegulated ? '잔액 × 금리(1년 이자만)' : '전세대출은 DSR에 넣지 않아요'
  }
}

/** 기존 연 원리금 합계(만원): 원 단위로 다 더한 뒤 만원 미만 올림(한도를 작게 잡는 보수적 방향). 엔진 existingAnnualDebt */
export function existingAnnualDebt(rule: ExistingLoanRule, loans: readonly Loan[]): number {
  let won = 0
  for (const l of loans) won += loanAnnualDsrWon(rule, l)
  return Math.ceil(won / MAN)
}

/** 대출이 하나라도 DSR 에 반영되는지(없으면 dsr.existing_loan 설정 없이도 0 으로 계산할 수 있다) */
export function needsLoanRule(loans: readonly Loan[]): boolean {
  return loans.some((l) => !l.repayBeforePurchase)
}

// ---------------------------------------------------------------------------
// 가용 현금 · 순자산
// ---------------------------------------------------------------------------

export interface CashResult {
  /** 가용 현금(만원, 0 이상). 엔진 seedMoney */
  cash: number
  /** 갚을 대출이 쓸 수 있는 자산보다 많아 0 으로 맞췄는지 */
  clamped: boolean
}

/** 가용 현금 = "매수에 사용" 자산 합 − "매수 전 상환" 대출 잔액 합(마이너스통장은 사용액). 0 미만이면 0. */
export function availableCash(assets: readonly Asset[], loans: readonly Loan[]): CashResult {
  let v = 0
  for (const a of assets) if (a.useForPurchase) v += a.amount
  for (const l of loans) if (l.repayBeforePurchase) v -= l.balance
  return v < 0 ? { cash: 0, clamped: true } : { cash: v, clamped: false }
}

/** 순자산(참고) = 모든 자산 − 모든 대출 잔액(마이너스통장은 사용액). 음수도 그대로. 계산에는 쓰지 않는다. */
export function netWorth(assets: readonly Asset[], loans: readonly Loan[]): number {
  let v = 0
  for (const a of assets) v += a.amount
  for (const l of loans) v -= l.balance
  return v
}

/** 대출 시트 안내: 주담대 만기일시 / 기타 → "월 원리금을 직접 넣어 주세요" */
export function needsManualMonthlyHint(loan: Pick<Loan, 'kind' | 'repayment'>): boolean {
  return loan.kind === 'other' || (loan.kind === 'mortgage' && loan.repayment === 'bullet')
}

/** 대출 시트 안내: 신용·마통·전세는 월 상환액을 고쳐도 DSR 반영액이 바뀌지 않는다 */
export function dsrIgnoresMonthly(kind: LoanKind): boolean {
  return kind === 'credit' || kind === 'overdraft' || kind === 'jeonse'
}
