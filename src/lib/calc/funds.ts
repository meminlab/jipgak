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
import { brokerageWon, type HouseCount } from './engine'
import { num, pctToBp, requireRule, type Policy } from './policy'

const MAN = 10000
/** 정책값은 지역과 무관(all) */
const ANY_REGION = { isCapital: false, isRegulated: false }

export type AssetKind = 'cash' | 'investment' | 'jeonse_deposit' | 'other' | 'home'
/** 보유 주택 계획(BANB-148): sell 팔고 갈아타기(처분조건부) / keep 계속 보유(추가 구입) */
export type HomePlan = 'sell' | 'keep'
export type LoanKind = 'mortgage' | 'credit' | 'overdraft' | 'jeonse' | 'other'
export type Repayment = 'annuity' | 'equal_principal' | 'bullet'

export const ASSET_KIND_LABEL: Record<AssetKind, string> = {
  cash: '현금·예적금',
  investment: '투자자산',
  jeonse_deposit: '돌려받을 전세보증금',
  other: '기타',
  home: '보유 주택',
}
export const HOME_PLAN_LABEL: Record<HomePlan, string> = {
  sell: '팔고 갈아타기 (처분조건부)',
  keep: '계속 보유 (추가 구입)',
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

/** 보유 주택 전용 값(BANB-148). 금액은 만원 */
export interface HomeInfo {
  plan: HomePlan
  /** 기타 매도 비용(양도세 등 직접 입력) */
  sellExtraCost: number
  /** 매도 대금 받는 때: true = 잔금 전에 판다 / false = 먼저 사고 6개월 안에 판다 */
  saleBeforeClosing: boolean
}

export interface Asset {
  /** DB id. 보유 주택과 대출 연결(Loan.assetId)에 쓴다 */
  id?: number
  kind: AssetKind
  /** 만원. 보유 주택은 시세 */
  amount: number
  /** "매수에 사용". 보유 주택은 쓰지 않는다(계획으로 대신) */
  useForPurchase: boolean
  /** kind = home 일 때만 */
  home?: HomeInfo | null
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
  /** 이 대출이 담보로 잡힌 보유 주택(Asset.id). 없으면 null(BANB-148) */
  assetId?: number | null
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

// ---------------------------------------------------------------------------
// 보유 주택(BANB-148): 대출 연결 · 매도 순수령액 · 주택 수 판정
// ---------------------------------------------------------------------------

/** 보유 주택 계획. kind = home 인데 값이 없으면(방어) 계속 보유로 본다 — 가용 현금에 넣지 않는 보수적 방향 */
function homeOf(a: Asset): HomeInfo | null {
  if (a.kind !== 'home') return null
  return a.home ?? { plan: 'keep', sellExtraCost: 0, saleBeforeClosing: true }
}

/**
 * 대출과 보유 주택의 관계
 * - none: 연결 없음(또는 연결 대상이 없음) → 지금까지 규칙
 * - keep: 계속 보유 주택 → 지금까지 규칙("매수 전 상환" 체크대로)
 * - sellNow: 잔금 전에 파는 주택 → 매도 대금으로 갚음: 가용 현금에서 따로 빼지 않고(순수령액에서 뺌) DSR 0
 * - sellLater: 먼저 사고 나중에 파는 주택 → 가용 현금에서 빼지 않고(매도 대금으로 갚음) DSR 반영(잔금 때 아직 있음)
 * 팔 집에 연결된 대출은 "매수 전 상환" 체크와 관계없이 위 규칙을 따른다(H-11 중복 차감 방지).
 */
export type LoanLink = 'none' | 'keep' | 'sellNow' | 'sellLater'

function homesById(assets: readonly Asset[]): Map<number, HomeInfo> {
  const m = new Map<number, HomeInfo>()
  for (const a of assets) {
    const h = homeOf(a)
    if (h && a.id !== undefined) m.set(a.id, h)
  }
  return m
}

function linkOf(homes: ReadonlyMap<number, HomeInfo>, loan: Loan): LoanLink {
  const h = loan.assetId == null ? undefined : homes.get(loan.assetId)
  if (!h) return 'none'
  if (h.plan === 'keep') return 'keep'
  return h.saleBeforeClosing ? 'sellNow' : 'sellLater'
}

export function loanLink(assets: readonly Asset[], loan: Loan): LoanLink {
  return linkOf(homesById(assets), loan)
}

/** DSR 계산용 대출 목록: 팔 집 연결 대출은 잔금 전 매도면 0(매수 전 상환과 같게), 먼저 사면 반영 */
export function dsrLoans(assets: readonly Asset[], loans: readonly Loan[]): Loan[] {
  const homes = homesById(assets)
  return loans.map((l) => {
    const link = linkOf(homes, l)
    if (link === 'sellNow') return { ...l, repayBeforePurchase: true }
    if (link === 'sellLater') return { ...l, repayBeforePurchase: false }
    return l
  })
}

/** 매도 순수령액(만원) 내역. 음수 허용(깡통) — 0 맞춤은 가용 현금 최종에서만 */
export interface HomeSale {
  assetId: number | undefined
  /** 시세 */
  price: number
  /** 연결 대출 잔액 합(마통은 사용액) */
  loans: number
  /** 매도 중개보수(fee.brokerage 구간을 시세에 적용, 원 미만 절사 → 만원 미만 올림) */
  brokerage: number
  /** 기타 매도 비용 */
  extra: number
  /** = 시세 − 대출 − 중개보수 − 기타 */
  net: number
  saleBeforeClosing: boolean
}

/** 정책값은 지역과 무관(fee.brokerage 는 all) */
export function sellBrokerage(policy: Policy, price: number): number {
  if (price <= 0) return 0
  return Math.ceil(brokerageWon(policy, ANY_REGION, price) / MAN)
}

/** "팔고 갈아타기" 주택마다 매도 순수령액. 순서는 자산 순서 그대로 */
export function homeSales(policy: Policy, assets: readonly Asset[], loans: readonly Loan[]): HomeSale[] {
  const out: HomeSale[] = []
  for (const a of assets) {
    const h = homeOf(a)
    if (!h || h.plan !== 'sell') continue
    let linked = 0
    if (a.id !== undefined) for (const l of loans) if (l.assetId === a.id) linked += l.balance
    const brokerage = sellBrokerage(policy, a.amount)
    out.push({
      assetId: a.id,
      price: a.amount,
      loans: linked,
      brokerage,
      extra: h.sellExtraCost,
      net: a.amount - linked - brokerage - h.sellExtraCost,
      saleBeforeClosing: h.saleBeforeClosing,
    })
  }
  return out
}

/** 잔금 전에 파는 주택이 있으면 매도 중개보수 계산에 정책값(fee.brokerage)이 필요하다 */
export function needsSalePolicy(assets: readonly Asset[]): boolean {
  return assets.some((a) => {
    const h = homeOf(a)
    return h !== null && h.plan === 'sell' && h.saleBeforeClosing
  })
}

/** 보유 주택으로 정한 주택 수(엔진 입력). 보유 주택이 없으면 null(내 조건의 수동 값) */
export interface HouseState {
  houseCount: HouseCount
  /** 1주택 보유하며 추가 구입 */
  addOnPurchase: boolean
}

/**
 * 주택 수 판정(BANB-148 명세): keep 0채·sell ≥1채 → 1주택 처분조건부 / keep 1채 → 1주택 보유하며 추가 구입 /
 * keep ≥2채 → 2주택 이상. sell 은 keep 이 있으면 판정에 쓰지 않는다(H-23).
 */
export function houseStateFromHomes(assets: readonly Asset[]): HouseState | null {
  let keep = 0
  let sell = 0
  for (const a of assets) {
    const h = homeOf(a)
    if (!h) continue
    if (h.plan === 'keep') keep++
    else sell++
  }
  if (keep === 0 && sell === 0) return null
  if (keep >= 2) return { houseCount: 2, addOnPurchase: false }
  if (keep === 1) return { houseCount: 1, addOnPurchase: true }
  return { houseCount: 1, addOnPurchase: false }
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

/**
 * 가용 현금 = "매수에 사용" 자산 합(보유 주택 제외) + 잔금 전에 파는 주택의 매도 순수령액 합
 *           − "매수 전 상환" 대출 잔액 합(마이너스통장은 사용액, 팔 집에 연결된 대출 제외 — 순수령액에서 이미 뺌).
 * 0 미만이면 0(순수령액 음수도 합산한 뒤 여기서만 맞춤).
 * 잔금 전에 파는 주택이 있으면 policy(fee.brokerage)가 필요하다 — 없으면 RangeError.
 */
export function availableCash(assets: readonly Asset[], loans: readonly Loan[], policy: Policy | null = null): CashResult {
  const homes = homesById(assets)
  let v = 0
  for (const a of assets) if (a.kind !== 'home' && a.useForPurchase) v += a.amount
  if (needsSalePolicy(assets)) {
    if (!policy) throw new RangeError('매도 중개보수 설정값을 불러오지 못했어요')
    for (const s of homeSales(policy, assets, loans)) if (s.saleBeforeClosing) v += s.net
  }
  for (const l of loans) {
    const link = linkOf(homes, l)
    if (l.repayBeforePurchase && link !== 'sellNow' && link !== 'sellLater') v -= l.balance
  }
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
