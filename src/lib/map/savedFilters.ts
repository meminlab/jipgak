/**
 * 저장한 조건(BANB-84 S2, DB user_saved_filters) — 순수 함수. 화면·저장소와 무관하게 테스트한다(QA S2-S·R·B·F).
 * 이름 규칙·상한은 DB 제약(마이그레이션 20261207000000)과 같다: 앞뒤 공백 제거 후 1~20자, 사용자별 유니크, 사용자당 20개.
 */
import { isFilterOn, readMapFilter, type MapFilter, type ReadFilter } from './filter'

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

/**
 * 이름 칸 아래 안내 우선순위: 이름 오류 > (방금 저장한 직후 이름 칸이 비어 있으면) 완료 문구 > 막힘 문구.
 * 저장 후 이름 칸을 비우면 saveBlock 이 빈 이름을 "새 이름"으로 봐서 20개일 때 덮어쓰기 완료 대신
 * 상한 문구가 나오던 결함(BANB-89 QA 경미 → BANB-90). 이름을 다시 입력하면 막힘 문구가 돌아온다.
 */
export function saveHint(nameErr: string | null, block: SaveBlock, done: string | null, name: string): string | null {
  if (nameErr) return nameErr
  if (done && name.trim() === '') return done
  return block ? SAVE_BLOCK_MESSAGES[block] : done
}

/** 저장 결과 해석: 지금 필터 + 깨진 항목이 있었는지 + 떨어진 평형을 넓혀 읽었는지(BANB-93 F3) */
export function loadSaved(s: SavedFilter): ReadFilter {
  return readMapFilter(s.filter)
}

/**
 * 불러온 뒤 지도 위 안내(같은 자리). 깨짐과 평형 넓혀 읽기가 겹치면 두 문구를 모두 보여 준다(BANB-92 Q 답).
 * 저장된 원본은 다시 저장하기 전까지 고치지 않는다(불러오기는 읽기만 함).
 */
export function loadedNotice(r: Pick<ReadFilter, 'broken' | 'widened'>): string | null {
  const parts = [r.broken && '일부 조건을 불러오지 못했어요', r.widened && '평형 조건을 범위로 바꿔 불러왔어요'].filter(
    (v): v is string => typeof v === 'string',
  )
  return parts.length === 0 ? null : parts.join(' · ')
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
