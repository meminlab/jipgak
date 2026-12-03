/**
 * 저장한 조건(BANB-84 S2, DB user_saved_filters) — 순수 함수. 화면·저장소와 무관하게 테스트한다(QA S2-S·R·B·F).
 * 이름 규칙·상한은 DB 제약(마이그레이션 20261207000000)과 같다: 앞뒤 공백 제거 후 1~20자, 사용자별 유니크, 사용자당 20개.
 */
import { isFilterOn, readMapFilter, type MapFilter } from './filter'

export const SAVED_NAME_MAX = 20
export const SAVED_LIMIT = 20

export interface SavedFilter {
  id: number
  name: string
  /** jsonb 원본. 불러올 때 readMapFilter 로 항목 단위 해석 */
  filter: unknown
  updatedAt: string
}

/**
 * 글자 수 = 코드 포인트 수. DB char_length 와 같은 단위(JS .length 는 UTF-16 단위라 이모지가 2로 셈 — QA S-05).
 */
export function nameLength(name: string): number {
  return [...name].length
}

/** 저장할 이름: 앞뒤 공백 제거(기획 결정 12-03) */
export function normalizeName(raw: string): string {
  return raw.trim()
}

/** 이름 오류 문구. 문제 없으면 null. raw 는 입력 그대로 */
export function nameError(raw: string): string | null {
  const name = normalizeName(raw)
  if (name === '') return '이름을 입력해 주세요.'
  if (nameLength(name) > SAVED_NAME_MAX) return `이름은 ${SAVED_NAME_MAX}자까지예요.`
  return null
}

/** 같은 이름(정규화 후 정확히 일치) 항목. exceptId 는 이름 변경 때 자기 자신 제외 */
export function findByName(items: readonly SavedFilter[], raw: string, exceptId?: number): SavedFilter | null {
  const name = normalizeName(raw)
  return items.find((s) => s.name === name && s.id !== exceptId) ?? null
}

export type SaveBlock = 'empty_filter' | 'limit' | null

/**
 * "지금 조건 저장"을 막는 이유. 조건이 하나도 없으면 막고(기획 결정 12-03),
 * 20개가 차 있으면 새 이름은 막는다(같은 이름 덮어쓰기는 개수가 늘지 않아 허용 — QA S-10).
 */
export function saveBlock(f: MapFilter, items: readonly SavedFilter[], raw: string): SaveBlock {
  if (!isFilterOn(f)) return 'empty_filter'
  if (items.length >= SAVED_LIMIT && findByName(items, raw) === null) return 'limit'
  return null
}

export const SAVE_BLOCK_MESSAGES: Record<Exclude<SaveBlock, null>, string> = {
  empty_filter: '조건을 하나 이상 고르면 저장할 수 있어요.',
  limit: `${SAVED_LIMIT}개까지 저장할 수 있어요. 하나를 지운 뒤 저장해 주세요.`,
}

/** 저장 결과 해석: 지금 필터 + 깨진 항목이 있었는지 */
export function loadSaved(s: SavedFilter): { filter: MapFilter; broken: boolean } {
  return readMapFilter(s.filter)
}

// ---------------------------------------------------------------------------
// 실패 분류(QA E-04: 상한·중복은 재시도 대신 안내)
// ---------------------------------------------------------------------------

export type SavedErrorKind = 'duplicate' | 'limit' | 'not_found' | 'other'

/** PostgREST 오류 → 종류. 23505 = 이름 중복, 상한 트리거는 메시지 user_saved_filters_limit */
export function classifySavedError(e: { code?: string | null; message?: string | null }): SavedErrorKind {
  if (e.code === '23505') return 'duplicate'
  if ((e.message ?? '').includes('user_saved_filters_limit')) return 'limit'
  return 'other'
}

export const SAVED_ERROR_MESSAGES: Record<SavedErrorKind, string> = {
  duplicate: '같은 이름의 조건이 이미 있어요. 다른 이름을 써 주세요.',
  limit: SAVE_BLOCK_MESSAGES.limit,
  not_found: '이미 지워진 조건이에요. 목록을 새로 불러왔어요.',
  other: '저장하지 못했어요. 연결을 확인해 주세요.',
}

/** 목록 정렬: 새로 만든 순(id 내림차순). 이름 변경·덮어쓰기로는 순서가 바뀌지 않는다 */
export function sortSaved(items: readonly SavedFilter[]): SavedFilter[] {
  return [...items].sort((a, b) => b.id - a.id)
}
