/**
 * 평형 그룹(같은 평형 1줄, BANB-143) — 화면 쪽 순수 함수.
 * 묶기·대표 타입·합친 값은 DB(area_groups, supabase/migrations/20261222000000_area_groups.sql)가 계산한다.
 * 여기서는 저장된 area_type_id(대표가 아닌 타입 포함)를 그룹으로 해석하고 스크랩 저장 차이를 만든다(표기는 detail/area).
 *
 * 화면에서 그룹의 id 는 대표 타입 id(rep_area_type_id)다 — 새로 스크랩하면 이 id 로 저장한다(명세 5절).
 */
export interface GroupRef {
  /** 대표 타입 id */
  id: number
  /** 그룹 구성 타입 id(전용 오름차순) */
  typeIds: readonly number[]
}

/** 타입 id → 그 타입이 든 그룹. 없거나 다른 단지 id 면 null */
export function groupOfType<T extends GroupRef>(groups: readonly T[], typeId: number | null | undefined): T | null {
  if (typeId === null || typeId === undefined) return null
  return groups.find((g) => g.typeIds.includes(typeId)) ?? null
}

/** 타입별 수(거래 수 등) → 그룹별 합(키 = 그룹 id) */
export function sumByGroup(groups: readonly GroupRef[], byType: ReadonlyMap<number, number>): Map<number, number> {
  const out = new Map<number, number>()
  for (const g of groups) {
    let n = 0
    for (const id of g.typeIds) n += byType.get(id) ?? 0
    out.set(g.id, n)
  }
  return out
}

/** 그룹의 모든 타입 id */
export function allTypeIds(groups: readonly GroupRef[]): number[] {
  return groups.flatMap((g) => [...g.typeIds])
}

/** 스크랩된 그룹(그룹 안 어느 타입이든 저장돼 있으면 저장됨) */
export function scrappedGroupIds(groups: readonly GroupRef[], scrappedTypeIds: readonly number[]): number[] {
  const s = new Set(scrappedTypeIds)
  return groups.filter((g) => g.typeIds.some((id) => s.has(id))).map((g) => g.id)
}

/**
 * 스크랩 저장(명세 5절): 고른 그룹 중 아직 저장된 타입이 없으면 대표 타입 id 를 넣고,
 * 고르지 않은 그룹은 그 사용자의 그룹 안 모든 타입 행을 지운다. 이미 저장된 타입 행은 옮기지 않는다.
 * after = 저장 뒤 스크랩된 타입 id(화면 상태).
 */
export function groupScrapDiff(
  groups: readonly GroupRef[],
  scrappedTypeIds: readonly number[],
  selectedGroupIds: ReadonlySet<number>,
): { add: number[]; remove: number[]; after: number[] } {
  const s = new Set(scrappedTypeIds)
  const add: number[] = []
  const remove: number[] = []
  const after: number[] = []
  for (const g of groups) {
    const saved = g.typeIds.filter((id) => s.has(id))
    if (selectedGroupIds.has(g.id)) {
      if (saved.length === 0) {
        add.push(g.id)
        after.push(g.id)
      } else {
        after.push(...saved)
      }
    } else if (saved.length > 0) {
      remove.push(...g.typeIds)
    }
  }
  return { add, remove, after }
}

/** 실거래 표 행의 타입 표기(타입 2개 이상 그룹만): 타입 id → `전용 60.00` */
export function tradeTypeLabels(types: readonly { id: number; exclusiveArea: number }[], typeIds: readonly number[]): Map<number, string> | null {
  if (typeIds.length < 2) return null
  const out = new Map<number, string>()
  for (const t of types) if (typeIds.includes(t.id)) out.set(t.id, `전용 ${t.exclusiveArea.toFixed(2)}`)
  return out
}
