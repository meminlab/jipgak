/**
 * 용적률·건폐율 표시(BANB-107, 명세 BANB-92 F7). 단지 상세와 지도 필터(BANB-108)가 같은 내림 함수를 쓴다(QA S7-08).
 * 값은 complexes 에 원값 numeric 으로 있고, 화면 표시와 필터 판정은 둘 다 정수 % 내림이다.
 */

/**
 * 원값 → 정수 % 내림. 199.99 → 199, 0.5 → 0. 숫자가 아니면 null.
 * numeric 이 문자열("245.37")로 와도 같은 결과가 나오게 정수 부분을 문자열로 자른다(부동소수 오차 없음).
 */
export function ratioPercent(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : v.trim()
  const m = /^(\d+)(\.\d+)?$/.exec(s)
  if (m) return Number(m[1])
  const n = Number(s)
  return s !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}

export interface RatioInput {
  floorAreaRatio: number | string | null
  buildingCoverageRatio: number | string | null
  /** 확인한 시각. null = 아직 조회 전 → 줄을 숨긴다(Q22) */
  ratioCheckedAt: string | null
}

/**
 * 단지 정보의 용적률·건폐율 값 글자.
 *   조회 전 → null(줄 숨김) / 둘 다 있음 `용적률 245% · 건폐율 18%` / 하나만 있으면 그것만 /
 *   확인했는데 둘 다 없음 → `미확인(건축물대장에 값 없음)` (known = false)
 */
export function ratioText(c: RatioInput): { text: string; known: boolean } | null {
  if (!c.ratioCheckedAt) return null
  const far = ratioPercent(c.floorAreaRatio)
  const bcr = ratioPercent(c.buildingCoverageRatio)
  const parts = [far !== null ? `용적률 ${far}%` : null, bcr !== null ? `건폐율 ${bcr}%` : null].filter(Boolean)
  if (parts.length === 0) return { text: '미확인(건축물대장에 값 없음)', known: false }
  return { text: parts.join(' · '), known: true }
}
