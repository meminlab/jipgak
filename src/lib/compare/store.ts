/**
 * 비교함(BANB-112 C1, BANB-109 명세 v1 B) — 순수 함수. 화면·저장소와 떼어 테스트한다.
 *   단위 = 단지의 평형 1개(같은 단지 다른 평형도 따로), 최대 4개, 담은 순서 유지.
 *   평형 = 평형 그룹(BANB-144): 저장 id 는 그룹 안 어느 타입 id 든 될 수 있다. 같은 그룹 타입은 이미 담긴 것으로 보고,
 *   기기 저장에 같은 그룹 타입이 2개면 1열로 합친다(먼저 담긴 쪽 위치, 명세 7절 AQ1). 저장 id 는 바꾸지 않는다.
 *   기기 저장 키 `jipgak.compare.v1`, 값 `[{"complexId": n, "areaTypeId": n}]`.
 * 읽기 규칙(명세 보충 Q4): JSON 이 아니거나 배열이 아니면 빈 비교함. 잘못된 원소는 그 원소만 뺀다.
 * 같은 평형이 두 번이면 앞의 것 1개만, 5개 이상이면 앞 4개만.
 */

export const COMPARE_KEY = 'jipgak.compare.v1'
export const COMPARE_MAX = 4

export interface CompareItem {
  complexId: number
  areaTypeId: number
}

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

/** 저장 원문 → 비교함. 어떤 값이 와도 예외 없이 배열을 돌려준다. */
export function parseCompare(raw: string | null): CompareItem[] {
  if (raw === null) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const out: CompareItem[] = []
  const seen = new Set<number>()
  for (const v of data) {
    if (out.length >= COMPARE_MAX) break
    if (typeof v !== 'object' || v === null) continue
    const { complexId, areaTypeId } = v as Record<string, unknown>
    // 문자열 숫자("1")·소수·음수·0 은 잘못된 원소로 본다(그 원소로 조회하지 않음, QA CS-05)
    if (!isId(complexId) || !isId(areaTypeId) || seen.has(areaTypeId)) continue
    seen.add(areaTypeId)
    out.push({ complexId, areaTypeId })
  }
  return out
}

export function serializeCompare(items: readonly CompareItem[]): string {
  return JSON.stringify(items.map(({ complexId, areaTypeId }) => ({ complexId, areaTypeId })))
}

/** 담겨 있는지. ids = 평형 그룹 구성 타입 id(그중 하나라도 담겨 있으면 담김) 또는 타입 id 1개 */
export const inCompare = (items: readonly CompareItem[], ids: number | readonly number[]): boolean => {
  const set = typeof ids === 'number' ? [ids] : ids
  return items.some((i) => set.includes(i.areaTypeId))
}

export type ToggleResult = 'added' | 'removed' | 'full'

/**
 * 담기 버튼 동작. 담겨 있으면 뺀다(상한 안내 없이), 없으면 맨 뒤에 담는다.
 * 이미 4개면 그대로 두고 'full'(화면이 `비교는 4개까지예요` 안내).
 */
export function toggleCompare(
  items: readonly CompareItem[],
  item: CompareItem,
  /** 평형 그룹 구성 타입 id. 그룹 안 어느 타입이든 담겨 있으면 그 열(들)을 뺀다 */
  typeIds: readonly number[] = [item.areaTypeId],
): { items: CompareItem[]; result: ToggleResult } {
  const ids = typeIds.includes(item.areaTypeId) ? typeIds : [...typeIds, item.areaTypeId]
  if (inCompare(items, ids)) return { items: items.filter((i) => !ids.includes(i.areaTypeId)), result: 'removed' }
  if (items.length >= COMPARE_MAX) return { items: [...items], result: 'full' }
  return { items: [...items, { complexId: item.complexId, areaTypeId: item.areaTypeId }], result: 'added' }
}

export function removeCompare(items: readonly CompareItem[], areaTypeId: number): CompareItem[] {
  return items.filter((i) => i.areaTypeId !== areaTypeId)
}

/**
 * 평형 바꾸기: 그 자리(같은 순서)의 평형만 바꾼다. 다른 열에 이미 담긴 평형(그룹)이면 바꾸지 않는다(명세 Q6 — 중복 열 금지).
 * toTypeIds = 바꿀 평형 그룹의 구성 타입 id.
 */
export function replaceCompareArea(
  items: readonly CompareItem[],
  fromAreaTypeId: number,
  toAreaTypeId: number,
  toTypeIds: readonly number[] = [toAreaTypeId],
): CompareItem[] {
  const others = items.filter((i) => i.areaTypeId !== fromAreaTypeId)
  if (fromAreaTypeId === toAreaTypeId || toTypeIds.includes(fromAreaTypeId) || inCompare(others, [...toTypeIds, toAreaTypeId])) return [...items]
  return items.map((i) => (i.areaTypeId === fromAreaTypeId ? { complexId: i.complexId, areaTypeId: toAreaTypeId } : i))
}

/**
 * 없어진 단지·평형 빼기. exists(item) 가 false 인 원소만 뺀다(조회 실패는 호출하는 쪽이 exists=true 로 넘겨 빼지 않는다, QA CR-04).
 * removed = 뺀 열(평형) 수 — 안내 `없어진 단지·평형 N개를 뺐어요`의 N(명세 Q5).
 */
export function pruneCompare(items: readonly CompareItem[], exists: (item: CompareItem) => boolean): { items: CompareItem[]; removed: number } {
  const kept = items.filter(exists)
  return { items: kept, removed: items.length - kept.length }
}

/**
 * 같은 평형 그룹 열 합치기(BANB-144 명세 7절): groupOf(저장 id) 가 같은 원소는 먼저 담긴 1개만 남긴다(위치·저장 id 그대로).
 * groupOf 가 undefined(아직 모름·조회 실패)인 원소는 그대로 둔다.
 */
export function mergeSameGroup(items: readonly CompareItem[], groupOf: (areaTypeId: number) => number | undefined): { items: CompareItem[]; merged: number } {
  const seen = new Set<number>()
  const kept: CompareItem[] = []
  for (const it of items) {
    const g = groupOf(it.areaTypeId)
    if (g !== undefined) {
      if (seen.has(g)) continue
      seen.add(g)
    }
    kept.push(it)
  }
  return { items: kept, merged: items.length - kept.length }
}

export const prunedText = (n: number) => `없어진 단지·평형 ${n}개를 뺐어요`
export const addedText = (n: number) => `비교에 담았어요 (${n}/${COMPARE_MAX})`
export const FULL_TEXT = `비교는 ${COMPARE_MAX}개까지예요`

/** 열 번호(1~4, 담은 순서) → 열 색 토큰. 구분용일 뿐 좋고 나쁨을 뜻하지 않는다(시안 BANB-110) */
export const cmpColor = (n: number) => `var(--cmp-${n})`
