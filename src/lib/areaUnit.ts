/**
 * 평/㎡ 표시 단위(BANB-80 3절). 앱 전체 설정 1개, 기기 localStorage 에 저장한다.
 * 계산·정렬·입력 필드(공급면적은 항상 ㎡)는 단위와 무관하다 — 여기는 "표기"만.
 */

export type AreaUnit = 'pyeong' | 'm2'
export const DEFAULT_AREA_UNIT: AreaUnit = 'pyeong'
export const AREA_UNIT_KEY = 'jipgak.areaUnit'

/** 저장값 해석. 모르는 값·깨진 값은 기본값(평) — QA S-02·S-03 */
export function parseAreaUnit(raw: unknown): AreaUnit {
  return raw === 'pyeong' || raw === 'm2' ? raw : DEFAULT_AREA_UNIT
}

/**
 * 정수 ㎡ 표기는 버림(결정 기록 Q3: 84.80 → 84, 84.97 → 84). 시장에서 부르는 타입명(59㎡·84㎡)과 맞춘다.
 * 소수 둘째 자리로 먼저 맞춰 부동소수 오차(84.99999…)로 1이 덜 깎이지 않게 한다.
 */
export function floorM2(v: number): number {
  return Math.floor(Math.round(v * 100) / 100)
}
