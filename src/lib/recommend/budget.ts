/**
 * 추천 "예산 안 단지만"의 시군구별 최대 매수가(만원) — 순수 함수.
 *
 * 지도 "내 예산까지"와 같은 판정이어야 한다: 평형 최근 1건 가격으로 computeNeed(…).balanceWon ≥ 0.
 * 서버는 계산 엔진이 없으니, 판정이 "가격 ≤ 최대 매수가"와 같아지도록 최대 매수가를 만원 단위로 정확히 찾아 넘긴다.
 *   - 필요 자금은 가격이 오를 때 줄지 않는다(maxPrice.ts 와 같은 근거, 단위 테스트로 확인) → 이분 탐색
 *   - 지역 차이는 (수도권, 규제지역) 두 값뿐이라 시군구 수와 무관하게 많아야 4 × 2번 탐색
 *   - 면적 차이는 농특세 비과세 상한(전용 85㎡) 하나뿐 → [85㎡ 이하, 초과] 두 값
 * 100억에서도 돈이 남으면 상한값(1,000,000)을 넘긴다(그 위 가격 단지는 없다고 본다).
 */
import { computeNeed, type BuyerProfile } from '../calc/engine'
import { assumedArea, SEARCH_MAX } from '../calc/maxPrice'
import { regionOf, type Policy, type Region } from '../calc/policy'
import type { BudgetParam } from './settings'

/** 이 가격(만원)을 살 수 있나(지도와 같은 판정) */
function fits(policy: Policy, profile: BuyerProfile, region: Region, price: number, area: number): boolean {
  const b = computeNeed(policy, profile, region, price, area).balanceWon
  return b !== null && b >= 0
}

/** 살 수 있는 최대 가격(만원, 1만원 단위). 1만원도 못 사면 0 */
export function exactMaxPrice(policy: Policy, profile: BuyerProfile, region: Region, area: number): number {
  if (!fits(policy, profile, region, 1, area)) return 0
  if (fits(policy, profile, region, SEARCH_MAX, area)) return SEARCH_MAX
  let lo = 1
  let hi = SEARCH_MAX
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(policy, profile, region, mid, area)) lo = mid
    else hi = mid
  }
  return lo
}

/**
 * 시군구별 [85㎡ 이하 최대가, 85㎡ 초과 최대가]. sigungus = 수집 시군구(수도권 여부 포함).
 * profile.seedMoney 가 없으면 호출하지 않는다(화면이 예산 거르기를 끈다).
 */
export function budgetLimits(
  policy: Policy,
  profile: BuyerProfile,
  sigungus: readonly { code: string; isCapital: boolean }[],
): BudgetParam {
  const cache = new Map<string, [number, number]>()
  const limits: Record<string, [number, number]> = {}
  let areaOver = 85
  for (const s of sigungus) {
    const region = regionOf(policy, s.code, s.isCapital)
    const key = `${region.isCapital}:${region.isRegulated}`
    let pair = cache.get(key)
    if (!pair) {
      areaOver = assumedArea(policy, region)
      pair = [exactMaxPrice(policy, profile, region, areaOver), exactMaxPrice(policy, profile, region, areaOver + 1)]
      cache.set(key, pair)
    }
    limits[s.code] = pair
  }
  return { area_over: areaOver, limits }
}
