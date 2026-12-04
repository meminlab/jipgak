/**
 * 세대수·주차 합치기(BANB-123) — 순수 함수. 저장소 모듈(repo.ts)이 조회 직후 한 번 부르고, 화면·필터는 합친 값만 쓴다.
 *
 * DB 에는 두 칸이 따로 있다: K-apt(households·parking_spaces, K-apt 동기화가 씀) / 건축물대장(ledger_*, collect-ratios 가 씀).
 * 규칙: K-apt 값이 있으면 K-apt, 없으면 건축물대장. 세대수·주차를 **항목마다 따로** 고른다.
 * K-apt 값이 0 이면 없는 것으로 보고 대장 값을 쓴다(QA K-06, 기획 Q4). 대장 값도 없으면 K-apt 0 을 그대로 둔다(지도 필터의 "확인된 0" 규칙 유지).
 * K-apt 미연결이어도 대장 값이 있으면 쓴다(K-apt 동기화는 미연결 단지의 K-apt 칸을 null 로 쓰지만 대장 칸은 건드리지 않음).
 */

/** 값을 가져온 곳. null = 둘 다 없음 */
export type CountOrigin = 'kapt' | 'ledger' | null

export interface CountColumns {
  households: number | null
  parking_spaces: number | null
  ledger_households: number | null
  ledger_parking_spaces: number | null
}

export interface MergedCounts {
  households: number | null
  parkingSpaces: number | null
  householdsFrom: CountOrigin
  parkingFrom: CountOrigin
}

function pick(kapt: number | null, ledger: number | null): [number | null, CountOrigin] {
  if (kapt !== null && kapt > 0) return [kapt, 'kapt']
  if (ledger !== null) return [ledger, 'ledger']
  if (kapt !== null) return [kapt, 'kapt']
  return [null, null]
}

export function mergeCounts(r: CountColumns): MergedCounts {
  const [households, householdsFrom] = pick(r.households, r.ledger_households)
  const [parkingSpaces, parkingFrom] = pick(r.parking_spaces, r.ledger_parking_spaces)
  return { households, parkingSpaces, householdsFrom, parkingFrom }
}

/** 화면 출처용으로 고른 곳만 */
export interface CountOrigins {
  householdsFrom: CountOrigin
  parkingFrom: CountOrigin
}

/** 건축물대장 값을 하나라도 쓰는지 */
export function usesLedger(c: CountOrigins): boolean {
  return c.householdsFrom === 'ledger' || c.parkingFrom === 'ledger'
}

/** 단지 정보 출처 줄의 대장 항목: `세대수·주차 건축물대장` / `세대수 건축물대장` / `주차 건축물대장` / 안 쓰면 null */
export function ledgerSourceLabel(c: CountOrigins): string | null {
  const items = [c.householdsFrom === 'ledger' ? '세대수' : null, c.parkingFrom === 'ledger' ? '주차' : null].filter(Boolean)
  return items.length > 0 ? `${items.join('·')} 건축물대장` : null
}
