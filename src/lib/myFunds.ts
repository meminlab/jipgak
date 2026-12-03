/**
 * 내 자금(BANB-84 S3·S4) 화면·지도·목록·상세가 함께 쓰는 조립 함수. 순수 함수(저장소·화면과 분리).
 * - DB 행(user_assets·user_loans) ↔ 계산 입력(Asset·Loan)
 * - user_profile(소득·대출 조건) + 자산 + 대출 → 엔진 입력(BuyerProfile)
 *   seedMoney = 가용 현금, existingAnnualDebt = 대출 목록의 DSR 연 원리금 합(만원 올림).
 *   옛 seed_money·existing_annual_debt 컬럼은 읽지 않는다(이관 후 계산에 다시 쓰이지 않게, QA G-07).
 * - 요약 카드 값(가용 현금·순자산·기존 연 원리금·최대 금액 규제/비규제)
 */
import type { BuyerProfile, HouseCount } from './calc/engine'
import {
  availableCash,
  existingAnnualDebt,
  existingLoanRule,
  needsLoanRule,
  netWorth,
  type Asset,
  type AssetKind,
  type Loan,
  type LoanKind,
  type Repayment,
} from './calc/funds'
import { basisLabel, maxAffordablePrice, REGULATED_CAPITAL, UNREGULATED_CAPITAL, type MaxPriceResult } from './calc/maxPrice'
import type { Policy } from './calc/policy'
import { formatManwon } from './money'
import type { ProfileRow } from './profileForm'

export interface AssetRow {
  id: number
  kind: string
  amount: number
  use_for_purchase: boolean
}

export interface LoanRow {
  id: number
  kind: string
  balance: number
  credit_limit: number | null
  interest_rate: number
  remaining_months: number
  repayment: string
  monthly_payment_won: number | null
  repay_before_purchase: boolean
  jeonse_regulated: boolean
}

export type AssetValues = Omit<AssetRow, 'id'>
export type LoanValues = Omit<LoanRow, 'id'>

/** 저장소에서 읽은 내 자금 전체. profile = 소득·대출 조건(없으면 null) */
export interface FundsData {
  profile: ProfileRow | null
  assets: AssetRow[]
  loans: LoanRow[]
}

const ASSET_KINDS: readonly AssetKind[] = ['cash', 'investment', 'jeonse_deposit', 'other']
const LOAN_KINDS: readonly LoanKind[] = ['mortgage', 'credit', 'overdraft', 'jeonse', 'other']
const REPAYMENTS: readonly Repayment[] = ['annuity', 'equal_principal', 'bullet']

export function assetFromRow(r: AssetRow): Asset {
  return {
    kind: (ASSET_KINDS as readonly string[]).includes(r.kind) ? (r.kind as AssetKind) : 'other',
    amount: r.amount,
    useForPurchase: r.use_for_purchase,
  }
}

export function loanFromRow(r: LoanRow): Loan {
  const kind = (LOAN_KINDS as readonly string[]).includes(r.kind) ? (r.kind as LoanKind) : 'other'
  return {
    kind,
    balance: r.balance,
    creditLimit: kind === 'overdraft' ? r.credit_limit : null,
    // numeric 은 드라이버에 따라 문자열로 올 수 있어 숫자로 맞춘다
    ratePct: Number(r.interest_rate),
    remainingMonths: r.remaining_months,
    repayment: (REPAYMENTS as readonly string[]).includes(r.repayment) ? (r.repayment as Repayment) : 'annuity',
    monthlyOverrideWon: r.monthly_payment_won === null ? null : Number(r.monthly_payment_won),
    repayBeforePurchase: r.repay_before_purchase,
    jeonseRegulated: kind === 'jeonse' && r.jeonse_regulated,
  }
}

/** 소득·대출 조건 기본값(user_profile 행이 아직 없을 때). EMPTY_FORM 과 같은 값 */
const DEFAULT_CONDITIONS: Omit<BuyerProfile, 'seedMoney' | 'existingAnnualDebt'> = {
  annualIncome: null,
  houseCount: 0,
  isFirstTimeBuyer: false,
  interestRatePct: null,
  loanTermYears: 30,
  lenderType: 'bank',
  includeMovingCost: false,
  movingCost: 0,
}

function conditionsFromRow(row: ProfileRow | null): Omit<BuyerProfile, 'seedMoney' | 'existingAnnualDebt'> {
  if (!row) return DEFAULT_CONDITIONS
  return {
    annualIncome: row.annual_income,
    houseCount: Math.min(Math.max(row.house_count, 0), 2) as HouseCount,
    isFirstTimeBuyer: row.is_first_time_buyer,
    interestRatePct: row.interest_rate === null ? null : Number(row.interest_rate),
    loanTermYears: row.loan_term_years,
    lenderType: row.lender_type === 'non_bank' ? 'non_bank' : 'bank',
    includeMovingCost: row.include_moving_cost,
    movingCost: row.moving_cost,
  }
}

/**
 * 엔진 입력. 자산이 0건이면 seedMoney = null("자산을 입력하세요").
 * DSR 에 반영할 대출이 있으면 policy(dsr.existing_loan)가 필요하다 — 없으면 PolicyError.
 */
export function buyerProfileFromFunds(data: FundsData, policy: Policy | null): BuyerProfile {
  const assets = data.assets.map(assetFromRow)
  const loans = data.loans.map(loanFromRow)
  let debt = 0
  if (needsLoanRule(loans)) {
    if (!policy) throw new RangeError('기존 대출 환산 설정값을 불러오지 못했어요')
    debt = existingAnnualDebt(existingLoanRule(policy), loans)
  }
  return {
    ...conditionsFromRow(data.profile),
    seedMoney: assets.length === 0 ? null : availableCash(assets, loans).cash,
    existingAnnualDebt: debt,
  }
}

/**
 * 화면용: 불러오는 중(undefined)·실패(null)를 그대로 넘기고, 계산할 수 있으면 BuyerProfile.
 * DSR 반영 대출이 있는데 설정값이 아직이면 undefined(불러오는 중), 설정값이 실패면 null.
 */
export function buyerProfileOf(
  data: FundsData | null | undefined,
  policy: Policy | null | undefined,
): BuyerProfile | null | undefined {
  if (data === undefined) return undefined
  if (data === null) return null
  const loans = data.loans.map(loanFromRow)
  if (needsLoanRule(loans) && !policy) return policy === undefined ? undefined : null
  try {
    return buyerProfileFromFunds(data, policy ?? null)
  } catch {
    return null
  }
}

export interface FundsSummary {
  /** 자산이 1건 이상인지(0건 = "자산을 입력하세요") */
  hasAssets: boolean
  cash: number
  /** 갚을 대출이 쓸 수 있는 자산보다 많아 가용 현금을 0 으로 맞춤 */
  cashClamped: boolean
  netWorth: number
  existingAnnualDebt: number
  /** 가용 현금이 0 이거나 자산이 없으면 null(최대 금액 "—") */
  regulated: MaxPriceResult | null
  unregulated: MaxPriceResult | null
}

/** 요약 카드·지도 "규제 N · 비규제 M" 값. 계산이 실패하면(설정값 누락) 예외 */
export function fundsSummary(data: FundsData, policy: Policy): FundsSummary {
  const assets = data.assets.map(assetFromRow)
  const loans = data.loans.map(loanFromRow)
  const profile = buyerProfileFromFunds(data, policy)
  const { cash, clamped } = availableCash(assets, loans)
  const canSearch = assets.length > 0 && cash > 0
  return {
    hasAssets: assets.length > 0,
    cash,
    cashClamped: clamped,
    netWorth: netWorth(assets, loans),
    existingAnnualDebt: profile.existingAnnualDebt,
    regulated: canSearch ? maxAffordablePrice(policy, profile, REGULATED_CAPITAL) : null,
    unregulated: canSearch ? maxAffordablePrice(policy, profile, UNREGULATED_CAPITAL) : null,
  }
}

export type MaxNote = 'noAssets' | 'noCash' | 'none' | null

/** 최대 금액 한 칸 표시(요약 카드·지도 공통) */
export interface MaxPriceView {
  amount: string
  /** 적용 기준(LTV / 가격 구간 한도 / DSR / 대출 없음 · 2주택 이상). "—"면 null */
  basis: string | null
}

/**
 * 최대 금액 표시 규칙(BANB-90 보완 3·4, BANB-84 S3·S4 보완)
 * - 가용 현금 0 → "—"(카드에 주황 안내)
 * - 가용 현금은 있는데 최대 0 → "—" + "살 수 있는 금액이 없어요", 기준 생략
 * - 100억으로도 남으면 "100억 이상"
 */
export function maxPriceView(r: MaxPriceResult | null): MaxPriceView {
  if (r === null || r.price === 0 || r.need === null) return { amount: '—', basis: null }
  return { amount: r.capped ? `${formatManwon(r.price)} 이상` : formatManwon(r.price), basis: basisLabel(r.need) }
}

/** 요약 카드 아래 안내 종류: 자산 없음 / 가용 현금 0 / 살 수 있는 금액 없음 */
export function maxNote(s: FundsSummary): MaxNote {
  if (!s.hasAssets) return 'noAssets'
  if (s.cash === 0) return 'noCash'
  if (s.regulated?.price === 0 && s.unregulated?.price === 0) return 'none'
  return null
}

/** 지도 금액 시트 "내 예산까지" 아래 줄. 자산이 없으면 null(선택지 자체가 꺼짐) */
export function budgetLine(s: FundsSummary | null): string | null {
  if (s === null || !s.hasAssets) return null
  if (s.cash === 0) return '가용 현금 없음'
  return `규제 ${maxPriceView(s.regulated).amount} · 비규제 ${maxPriceView(s.unregulated).amount}`
}
