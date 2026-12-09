/**
 * 살 수 있는 최대 금액(BANB-84 S4). 순수 함수.
 *
 * 정의: 화면에 표시되는 필요 자금(만원 올림) ≤ 가용 현금인 최대 매수가, 100만원 단위 내림.
 * 탐색: 필요 자금은 가격이 오를 때 줄지 않는다(대출은 가격 증가분의 LTV(<100%)만큼만 늘고 한도 경계에서는 오히려 줄며,
 *   부대비용은 늘기만 한다). 그래서 0~100억 범위에서 100만원 단위로 이분 탐색한다. 단조성은 단위 테스트로 확인한다.
 * 면적: 전용 85㎡ 이하 가정(농특세 비과세 상한 = policy_rules tax.rural_special.exempt_max_area_m2).
 */
import { computeNeed, displayNeed, type BuyerProfile, type NeedResult } from './engine'
import { num, requireRule, type Policy, type Region } from './policy'

/** 탐색 단위(만원) = 100만원 */
export const SEARCH_STEP = 100
/** 탐색 상한(만원) = 100억 */
export const SEARCH_MAX = 1_000_000

/** 최대 금액 표시용 두 지역(수도권 규제 / 수도권 비규제) */
export const REGULATED_CAPITAL: Region = { isCapital: true, isRegulated: true }
export const UNREGULATED_CAPITAL: Region = { isCapital: true, isRegulated: false }

export interface MaxPriceResult {
  /** 최대 매수가(만원). 100만원짜리도 못 사면 0 */
  price: number
  /** 탐색 상한(100억)에서도 돈이 남음 → "100억 이상" */
  capped: boolean
  /** 최대 금액에서의 계산(0 이면 null) */
  need: NeedResult | null
}

/** 전용 85㎡ 이하 가정 면적(농특세 비과세 상한) */
export function assumedArea(policy: Policy, region: Region): number {
  return num(requireRule(policy, 'tax.rural_special', region), 'exempt_max_area_m2', 'tax.rural_special')
}

/** seedMoney(가용 현금)가 있는 profile 로 최대 금액을 찾는다. area 를 주면 그 면적으로(테스트·85㎡ 초과 비교용). */
export function maxAffordablePrice(policy: Policy, profile: BuyerProfile, region: Region, area?: number): MaxPriceResult {
  const cash = profile.seedMoney
  if (cash === null) throw new RangeError('가용 현금이 없습니다(자산 미입력)')
  const a = area ?? assumedArea(policy, region)
  const at = (k: number) => computeNeed(policy, profile, region, k * SEARCH_STEP, a)
  const fits = (n: NeedResult) => displayNeed(n.needWon) <= cash

  const top = SEARCH_MAX / SEARCH_STEP
  const first = at(1)
  if (!fits(first)) return { price: 0, capped: false, need: null }
  const last = at(top)
  if (fits(last)) return { price: SEARCH_MAX, capped: true, need: last }

  // 불변식: lo 는 들어감, hi 는 안 들어감
  let lo = 1
  let loNeed = first
  let hi = top
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    const n = at(mid)
    if (fits(n)) {
      lo = mid
      loNeed = n
    } else {
      hi = mid
    }
  }
  return { price: lo * SEARCH_STEP, capped: false, need: loNeed }
}

/** 최대 금액 옆 "적용 기준" 짧은 문구. LTV·한도 동률은 엔진 규칙대로 LTV(Q7) */
export function basisLabel(need: NeedResult): string {
  const loan = need.loan
  if (loan.binding === 'banned') return loan.notices.includes('addOnBanned') ? '대출 없음 · 추가 구입' : '대출 없음 · 2주택 이상'
  const base = loan.binding === 'ltv' ? 'LTV 기준' : loan.binding === 'cap' ? '가격 구간 한도 기준' : 'DSR 기준'
  return loan.dsr === null ? `${base} · DSR 계산 불가` : base
}
