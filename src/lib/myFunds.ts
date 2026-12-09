/**
 * 내 자금(BANB-84 S3·S4) 화면·지도·목록·상세가 함께 쓰는 조립 함수. 순수 함수(저장소·화면과 분리).
 * - DB 행(user_assets·user_loans) ↔ 계산 입력(Asset·Loan)
 * - user_profile(소득·대출 조건) + 자산 + 대출 → 엔진 입력(BuyerProfile)
 *   seedMoney = 가용 현금, existingAnnualDebt = 대출 목록의 DSR 연 원리금 합(만원 올림).
 *   옛 seed_money·existing_annual_debt 컬럼은 읽지 않는다(이관 후 계산에 다시 쓰이지 않게, QA G-07).
 * - 요약 카드 값(가용 현금·순자산·기존 연 원리금·최대 금액 규제/비규제)
 * - 부부합산 소득(BANB-147): DSR 소득 = 본인 + (합산 체크 + 배우자 값 있으면) 배우자. 프로필 만드는 곳은 여기 1곳.
 * - 계산 과정 카드(BANB-147): 순자산 → 가용 현금(①~④), 최대 금액에서의 대출·부대비용(⑤~⑦)
 * - 보유 주택(BANB-148): 매도 순수령액·연결 대출(DSR)·주택 수 판정을 여기서 프로필에 넣는다(지도·상세·추천 공통).
 */
import { stressAddPct, type BuyerProfile, type HouseCount, type LoanBinding } from './calc/engine'
import {
  availableCash,
  dsrLoans,
  existingAnnualDebt,
  existingLoanRule,
  homeSales,
  houseStateFromHomes,
  loanLink,
  needsLoanRule,
  needsSalePolicy,
  netWorth,
  type Asset,
  type AssetKind,
  type HomePlan,
  type HomeSale,
  type HouseState,
  type Loan,
  type LoanKind,
  type Repayment,
} from './calc/funds'
import { basisLabel, maxAffordablePrice, REGULATED_CAPITAL, UNREGULATED_CAPITAL, type MaxPriceResult } from './calc/maxPrice'
import type { Policy, Region } from './calc/policy'
import { formatManwon } from './money'
import type { ProfileRow } from './profileForm'

export interface AssetRow {
  id: number
  kind: string
  amount: number
  use_for_purchase: boolean
  /** home 전용(BANB-148). 옛 행·다른 종류는 null/기본값 */
  home_plan?: string | null
  sell_extra_cost?: number
  sale_before_closing?: boolean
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
  /** 연결한 보유 주택(user_assets.id, BANB-148) */
  asset_id?: number | null
}

export type AssetValues = Omit<AssetRow, 'id'>
export type LoanValues = Omit<LoanRow, 'id'>

/** 저장소에서 읽은 내 자금 전체. profile = 소득·대출 조건(없으면 null) */
export interface FundsData {
  profile: ProfileRow | null
  assets: AssetRow[]
  loans: LoanRow[]
}

const ASSET_KINDS: readonly AssetKind[] = ['cash', 'investment', 'jeonse_deposit', 'other', 'home']
const LOAN_KINDS: readonly LoanKind[] = ['mortgage', 'credit', 'overdraft', 'jeonse', 'other']
const REPAYMENTS: readonly Repayment[] = ['annuity', 'equal_principal', 'bullet']

export function assetFromRow(r: AssetRow): Asset {
  const kind = (ASSET_KINDS as readonly string[]).includes(r.kind) ? (r.kind as AssetKind) : 'other'
  return {
    id: r.id,
    kind,
    amount: r.amount,
    useForPurchase: r.use_for_purchase,
    home:
      kind === 'home'
        ? {
            // 값이 깨졌으면 계속 보유(가용 현금에 넣지 않는 쪽)
            plan: r.home_plan === 'sell' ? 'sell' : ('keep' as HomePlan),
            sellExtraCost: r.sell_extra_cost ?? 0,
            saleBeforeClosing: r.sale_before_closing !== false,
          }
        : null,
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
    assetId: r.asset_id ?? null,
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

/** DSR 소득 내역(만원). spouse = 합산에 실제로 넣은 배우자 소득(체크 끔·미입력이면 null) */
export interface HouseholdIncome {
  /** 본인 + 배우자(합산할 때). 둘 다 없으면 null(DSR 계산 불가) */
  total: number | null
  self: number | null
  spouse: number | null
}

/**
 * 부부합산 소득(BANB-147 명세 1절, QA I-01~08).
 * - 배우자는 합산 체크가 켜져 있고 값이 있을 때만 더한다.
 * - 본인이 비어도 배우자만으로 계산(BANB-146 Q3, I-07).
 * - 둘 다 없으면 null. 0 + 0 = 0 은 엔진이 계산 불가로 본다(I-06).
 */
export function householdIncome(row: Pick<ProfileRow, 'annual_income' | 'spouse_income' | 'include_spouse_income'> | null): HouseholdIncome {
  if (!row) return { total: null, self: null, spouse: null }
  const self = row.annual_income
  // 옛 행 방어: 컬럼이 아직 없으면(undefined) 미입력으로 본다
  const spouse = row.include_spouse_income !== false && row.spouse_income != null ? row.spouse_income : null
  const total = self === null && spouse === null ? null : (self ?? 0) + (spouse ?? 0)
  return { total, self, spouse }
}

/**
 * 옛 사용자 1회 안내(BANB-147, QA I-15·I-16): 본인 소득은 있는데 배우자 칸이 비어 있는 행.
 * 예전에는 한 칸에 부부 합산을 넣었을 수 있다. 자동으로 나누지 않는다. 닫은 기록은 기기에 저장(prefs).
 */
export function needsIncomeSplitNotice(row: Pick<ProfileRow, 'annual_income' | 'spouse_income'> | null): boolean {
  return row !== null && row.annual_income !== null && row.spouse_income == null
}

function conditionsFromRow(row: ProfileRow | null): Omit<BuyerProfile, 'seedMoney' | 'existingAnnualDebt'> {
  if (!row) return DEFAULT_CONDITIONS
  return {
    annualIncome: householdIncome(row).total,
    houseCount: Math.min(Math.max(row.house_count, 0), 2) as HouseCount,
    isFirstTimeBuyer: row.is_first_time_buyer,
    interestRatePct: row.interest_rate === null ? null : Number(row.interest_rate),
    loanTermYears: row.loan_term_years,
    lenderType: row.lender_type === 'non_bank' ? 'non_bank' : 'bank',
    includeMovingCost: row.include_moving_cost,
    movingCost: row.moving_cost,
  }
}

/** 보유 주택으로 정한 주택 수. 보유 주택이 없으면 null → 내 조건의 수동 값(H-25·H-51) */
export function houseStateOf(data: Pick<FundsData, 'assets'>): HouseState | null {
  return houseStateFromHomes(data.assets.map(assetFromRow))
}

/** 계산에 정책값이 필요한지: DSR 에 넣을 대출(dsr.existing_loan) 또는 잔금 전에 파는 주택(fee.brokerage) */
function needsPolicy(assets: readonly Asset[], loans: readonly Loan[]): boolean {
  return needsLoanRule(dsrLoans(assets, loans)) || needsSalePolicy(assets)
}

/**
 * 엔진 입력. 자산이 0건이면 seedMoney = null("자산을 입력하세요").
 * DSR 에 반영할 대출이 있으면 policy(dsr.existing_loan)가 필요하다 — 없으면 PolicyError.
 * 보유 주택(BANB-148): 팔 집 연결 대출은 DSR 규칙이 바뀌고(dsrLoans), 주택 수는 보유 주택에서 정한다(수동 값보다 우선).
 */
export function buyerProfileFromFunds(data: FundsData, policy: Policy | null): BuyerProfile {
  const assets = data.assets.map(assetFromRow)
  const loans = data.loans.map(loanFromRow)
  const forDsr = dsrLoans(assets, loans)
  let debt = 0
  if (needsLoanRule(forDsr)) {
    if (!policy) throw new RangeError('기존 대출 환산 설정값을 불러오지 못했어요')
    debt = existingAnnualDebt(existingLoanRule(policy), forDsr)
  }
  const house = houseStateFromHomes(assets)
  return {
    ...conditionsFromRow(data.profile),
    ...(house ?? {}),
    seedMoney: assets.length === 0 ? null : availableCash(assets, loans, policy).cash,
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
  if (needsPolicy(data.assets.map(assetFromRow), loans) && !policy) return policy === undefined ? undefined : null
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
  const { cash, clamped } = availableCash(assets, loans, policy)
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

// ---------------------------------------------------------------------------
// 계산 과정 카드(BANB-147 명세 2절, QA tc-my-funds-v2 P)
// ---------------------------------------------------------------------------

/**
 * ①~④ 순자산 → 가용 현금. 금액은 만원, ②·③ 은 양수(화면에서 −/+ 를 붙임).
 * 보유 주택(BANB-148, QA Q5 A안): 모든 보유 주택 시세는 ②, 팔 집에 연결된 대출은 ③(되돌림)에 넣고,
 * 잔금 전에 파는 주택은 순수령액 줄을 더한다 → 보이는 줄의 합 = ④(clamp 전).
 * 먼저 사고 나중에 파는 주택의 순수령액은 회색 줄(laterNet)로만 보이고 합에 넣지 않는다.
 */
export interface CashSteps {
  /** ① 순자산 = 모든 자산 − 모든 대출 잔액(마통은 사용액) */
  netWorth: number
  /** ② 매수에 안 쓰는 자산("매수에 사용" 해제 + 보유 주택 시세) 합. 0 이면 줄 숨김 */
  unusedAssets: number
  /** ②에 든 보유 주택 시세 합(줄 이름 보조) */
  homeValue: number
  /** ③ 가용 현금에서 빼지 않는 대출(매수 전 상환 아님 + 팔 집 연결 대출) 잔액 합. 0 이면 줄 숨김 */
  keptLoans: number
  /** 잔금 전에 파는 주택마다 매도 순수령액 줄(+, 음수면 −) */
  sales: HomeSale[]
  /** 먼저 사고 나중에 파는 주택 순수령액 합(회색 줄, 합에 안 들어감). 없으면 null. 음수도 그대로(Q7) */
  laterNet: number | null
  /** 팔고 갈아타기 주택이 1채 이상(6개월 처분 약정 공통 안내, H-79) */
  hasSell: boolean
  /** ① − ② + ③ + Σ순수령액 (0 맞춤 전) */
  cashBeforeClamp: number
  /** ④ 가용 현금(0 미만이면 0) = availableCash */
  cash: number
  clamped: boolean
}

export function cashSteps(data: FundsData, policy: Policy | null = null): CashSteps {
  const assets = data.assets.map(assetFromRow)
  const loans = data.loans.map(loanFromRow)
  let unusedAssets = 0
  let homeValue = 0
  for (const a of assets) {
    if (a.kind === 'home') homeValue += a.amount
    else if (!a.useForPurchase) unusedAssets += a.amount
  }
  unusedAssets += homeValue
  let keptLoans = 0
  for (const l of loans) {
    const link = loanLink(assets, l)
    if (!l.repayBeforePurchase || link === 'sellNow' || link === 'sellLater') keptLoans += l.balance
  }
  const all = assets.some((a) => a.kind === 'home' && a.home?.plan === 'sell')
    ? (() => {
        if (!policy) throw new RangeError('매도 중개보수 설정값을 불러오지 못했어요')
        return homeSales(policy, assets, loans)
      })()
    : []
  const sales = all.filter((x) => x.saleBeforeClosing)
  const later = all.filter((x) => !x.saleBeforeClosing)
  const nw = netWorth(assets, loans)
  const { cash, clamped } = availableCash(assets, loans, policy)
  let salesNet = 0
  for (const x of sales) salesNet += x.net
  return {
    netWorth: nw,
    unusedAssets,
    homeValue,
    keptLoans,
    sales,
    laterNet: later.length === 0 ? null : later.reduce((t, x) => t + x.net, 0),
    hasSell: all.length > 0,
    cashBeforeClamp: nw - unusedAssets + keptLoans + salesNet,
    cash,
    clamped,
  }
}

/** 순수령액 줄 세부: "시세 10억 − 대출 4억 − 중개보수 500만 − 기타 0원" */
export function saleDetailText(x: HomeSale): string {
  return `시세 ${formatManwon(x.price)} − 대출 ${formatManwon(x.loans)} − 중개보수 ${formatManwon(x.brokerage)} − 기타 ${formatManwon(x.extra)}`
}

/** 기타 자산이 있으면 "보유 주택으로 바꾸세요" 1회 안내(H-53). 닫은 기록은 기기 저장(prefs) */
export function needsOtherAssetNotice(data: Pick<FundsData, 'assets'>): boolean {
  return data.assets.some((a) => a.kind === 'other')
}

/** ⑤~⑦ 최대 금액에서의 대출·부대비용. 금액은 만원(부대비용만 원) */
export interface LoanSteps {
  ltv: number
  /** 가격 구간 한도. 그 지역에 없으면 null */
  cap: number | null
  /** DSR 기준액. 계산 불가면 null */
  dsr: number | null
  /** 적용 대출 = min(LTV, 한도, DSR) */
  available: number
  binding: LoanBinding
  /** basisLabel 그대로 */
  basis: string
  /** 그 지역 스트레스 가산 금리(%) = 스트레스 금리 × 반영 비율 */
  stressPct: number
  /** 부대비용 합(원) */
  costsWon: number
  /** ⑦ 최대 금액(만원, 100만원 내림) */
  price: number
  capped: boolean
}

/** 최대 금액이 없으면(가용 현금 0 · 살 수 있는 금액 없음) null → 화면에 "—" */
export function loanSteps(policy: Policy, region: Region, max: MaxPriceResult | null): LoanSteps | null {
  if (max === null || max.price === 0 || max.need === null) return null
  const { loan, costs } = max.need
  return {
    ltv: loan.ltv,
    cap: loan.cap,
    dsr: loan.dsr,
    available: loan.available,
    binding: loan.binding,
    basis: basisLabel(max.need),
    stressPct: stressAddPct(policy, region),
    costsWon: costs.total,
    price: max.price,
    capped: max.capped,
  }
}

/** DSR 줄 옆 소득 내역: "10,000(본인 6,000 + 배우자 4,000)". 금액 쉼표는 만원 정수 그대로 */
export function incomeDetailText(income: HouseholdIncome): string {
  if (income.total === null || income.total <= 0) return '소득 없음(DSR 계산 불가)'
  const parts: string[] = []
  if (income.self !== null) parts.push(`본인 ${formatManwon(income.self)}`)
  if (income.spouse !== null) parts.push(`배우자 ${formatManwon(income.spouse)}`)
  return `소득 ${formatManwon(income.total)}(${parts.join(' + ')})`
}
