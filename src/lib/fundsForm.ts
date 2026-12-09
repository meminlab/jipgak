/**
 * 내 자금 자산·대출 시트 폼 ↔ DB 값 변환과 검증(BANB-84 S3, QA V-01~V-06). 순수 함수.
 * 금액은 만원 입력(숫자 키패드, 천 단위 쉼표). 월 상환액 직접 입력도 만원으로 받고 원으로 저장한다.
 */
import { autoMonthlyWon, type AssetKind, type HomePlan, type LoanKind, type Repayment } from './calc/funds'
import type { AssetRow, AssetValues, LoanRow, LoanValues } from './myFunds'
import { MAX_MANWON, MAX_RATE_PCT, parseManwon } from './profileForm'

const MAN = 10000

export interface AssetForm {
  kind: AssetKind
  /** 보유 주택은 시세 */
  amount: string
  useForPurchase: boolean
  /** 보유 주택 전용(BANB-148). 새 주택 기본 = 팔고 갈아타기(12-09 클라이언트 답) */
  homePlan: HomePlan
  /** 기타 매도 비용(만원, 비우면 0) */
  sellExtraCost: string
  /** 매도 대금 받는 때: true = 잔금 전에 판다(기본) */
  saleBeforeClosing: boolean
}

export interface LoanForm {
  kind: LoanKind
  /** 잔액(마이너스통장은 사용액) */
  balance: string
  creditLimit: string
  rate: string
  months: string
  repayment: Repayment
  /** 월 상환액을 직접 고쳤는지("직접 입력" 표시) */
  monthlyManual: boolean
  /** 직접 입력 값(만원) */
  monthly: string
  /** 불러온 직접 입력 값(원). 만원 칸을 고치지 않았으면 원 단위 그대로 둔다(이관한 값 보존) */
  loadedMonthlyWon: number | null
  repayBeforePurchase: boolean
  jeonseRegulated: boolean
  /** 연결한 보유 주택(BANB-148). null = 연결 없음 */
  assetId: number | null
}

export type AssetErrors = Partial<Record<'amount' | 'sellExtraCost', string>>
export type LoanErrors = Partial<Record<'balance' | 'creditLimit' | 'rate' | 'months' | 'monthly', string>>

const money = (v: number) => v.toLocaleString('ko-KR')
const ceilManwon = (won: number) => Math.ceil(won / MAN)

export const NEW_ASSET: AssetForm = {
  kind: 'cash',
  amount: '',
  useForPurchase: true,
  homePlan: 'sell',
  sellExtraCost: '',
  saleBeforeClosing: true,
}

export const NEW_LOAN: LoanForm = {
  kind: 'mortgage',
  balance: '',
  creditLimit: '',
  rate: '',
  months: '',
  repayment: 'annuity',
  monthlyManual: false,
  monthly: '',
  loadedMonthlyWon: null,
  repayBeforePurchase: false,
  jeonseRegulated: false,
  assetId: null,
}

export function assetFormFromRow(r: AssetRow): AssetForm {
  const extra = r.sell_extra_cost ?? 0
  return {
    kind: (['cash', 'investment', 'jeonse_deposit', 'other', 'home'] as const).find((k) => k === r.kind) ?? 'other',
    amount: money(r.amount),
    useForPurchase: r.use_for_purchase,
    homePlan: r.home_plan === 'keep' ? 'keep' : 'sell',
    sellExtraCost: extra === 0 ? '' : money(extra),
    saleBeforeClosing: r.sale_before_closing !== false,
  }
}

export function loanFormFromRow(r: LoanRow): LoanForm {
  const manual = r.monthly_payment_won !== null
  return {
    kind: (['mortgage', 'credit', 'overdraft', 'jeonse', 'other'] as const).find((k) => k === r.kind) ?? 'other',
    balance: money(r.balance),
    creditLimit: r.credit_limit === null ? '' : money(r.credit_limit),
    rate: String(Number(r.interest_rate)),
    months: String(r.remaining_months),
    repayment: (['annuity', 'equal_principal', 'bullet'] as const).find((k) => k === r.repayment) ?? 'annuity',
    monthlyManual: manual,
    monthly: manual ? money(ceilManwon(Number(r.monthly_payment_won))) : '',
    loadedMonthlyWon: manual ? Number(r.monthly_payment_won) : null,
    repayBeforePurchase: r.repay_before_purchase,
    jeonseRegulated: r.kind === 'jeonse' && r.jeonse_regulated,
    assetId: r.asset_id ?? null,
  }
}

function moneyValue(text: string, required: boolean): { v: number | null; error?: string } {
  const v = parseManwon(text)
  if (v === null) return required ? { v: null, error: '금액을 입력해 주세요' } : { v: null }
  if (Number.isNaN(v)) return { v: null, error: '만원 단위 0 이상 정수로 입력해 주세요' }
  if (v > MAX_MANWON) return { v: null, error: '999억 이하로 입력해 주세요' }
  return { v }
}

export type AssetResult = { ok: true; values: AssetValues } | { ok: false; errors: AssetErrors }

/**
 * 보유 주택(BANB-148)은 "매수에 사용" 대신 계획: sell = true, keep = false 로 저장(DB 검사 제약과 같음, H-63).
 * 다른 종류는 home 전용 값을 기본값으로 보낸다(종류를 home 에서 바꾼 경우 포함, H-61).
 * keep 으로 바꿔도 기타 매도 비용·매도 대금 받는 때는 남겨 둔다(계산에 쓰지 않음, H-83).
 */
export function validateAsset(form: AssetForm): AssetResult {
  const a = moneyValue(form.amount, true)
  const home = form.kind === 'home'
  const extra = home ? moneyValue(form.sellExtraCost, false) : { v: 0 }
  const errors: AssetErrors = {}
  if (a.error) errors.amount = a.error
  if (extra.error) errors.sellExtraCost = extra.error
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    values: home
      ? {
          kind: 'home',
          amount: a.v!,
          use_for_purchase: form.homePlan === 'sell',
          home_plan: form.homePlan,
          sell_extra_cost: extra.v ?? 0,
          sale_before_closing: form.saleBeforeClosing,
        }
      : {
          kind: form.kind,
          amount: a.v!,
          use_for_purchase: form.useForPurchase,
          home_plan: null,
          sell_extra_cost: 0,
          sale_before_closing: true,
        },
  }
}

/** 금리 0~20%, 소수 둘째 자리까지(V-01). null = 형식 오류 */
export function parseRate(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null
  const v = Number(t)
  return v >= 0 && v <= MAX_RATE_PCT ? v : null
}

/** 남은 기간 1~600개월 정수(V-02). null = 형식 오류 */
export function parseMonths(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,3}$/.test(t)) return null
  const v = Number(t)
  return v >= 1 && v <= 600 ? v : null
}

/** 시트에 보여 줄 자동 계산 월 상환액(원). 칸이 아직 비었거나 틀리면 null */
export function previewAutoMonthlyWon(form: LoanForm): number | null {
  const balance = parseManwon(form.balance)
  const rate = parseRate(form.rate)
  const months = parseMonths(form.months)
  if (balance === null || Number.isNaN(balance) || rate === null || months === null) return null
  return autoMonthlyWon({ balance, ratePct: rate, remainingMonths: months, repayment: form.repayment })
}

export type LoanResult = { ok: true; values: LoanValues } | { ok: false; errors: LoanErrors }

export function validateLoan(form: LoanForm): LoanResult {
  const errors: LoanErrors = {}
  const b = moneyValue(form.balance, true)
  if (b.error) errors.balance = b.error

  let creditLimit: number | null = null
  if (form.kind === 'overdraft') {
    const c = moneyValue(form.creditLimit, true)
    if (c.error) errors.creditLimit = c.error === '금액을 입력해 주세요' ? '마이너스통장은 약정 한도가 필요해요' : c.error
    else creditLimit = c.v
    if (creditLimit !== null && b.v !== null && b.v > creditLimit) errors.balance = '사용액이 약정 한도보다 커요'
  }

  const rate = parseRate(form.rate)
  if (rate === null) errors.rate = form.rate.trim() === '' ? '금리를 입력해 주세요' : '0~20%, 소수 둘째 자리까지'
  const months = parseMonths(form.months)
  if (months === null) errors.months = form.months.trim() === '' ? '남은 기간을 입력해 주세요' : '1~600개월'

  let monthlyWon: number | null = null
  if (form.monthlyManual) {
    const m = moneyValue(form.monthly, true)
    if (m.error) errors.monthly = m.error === '금액을 입력해 주세요' ? '월 상환액을 넣거나 자동값으로 되돌려 주세요' : m.error
    else {
      // 만원 칸을 그대로 두면 불러온 원 단위 값을 지킨다(이관한 기존 연 원리금이 1만원 넘게 달라지지 않게)
      const loaded = form.loadedMonthlyWon
      monthlyWon = loaded !== null && ceilManwon(loaded) === m.v ? loaded : m.v! * MAN
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    values: {
      kind: form.kind,
      balance: b.v!,
      credit_limit: form.kind === 'overdraft' ? creditLimit : null,
      interest_rate: rate!,
      remaining_months: months!,
      repayment: form.repayment,
      monthly_payment_won: monthlyWon,
      repay_before_purchase: form.repayBeforePurchase,
      jeonse_regulated: form.kind === 'jeonse' && form.jeonseRegulated,
      asset_id: form.assetId,
    },
  }
}
