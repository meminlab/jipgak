/**
 * 스크랩·내 단지 목록 계산(순수 함수, BANB-70). 화면·저장소와 무관하게 테스트한다.
 *
 * 확정 규칙 (BANB-64 Q13·Q14, 명세 v0.4 2·5·6절, BANB-70 본문)
 *   - 목록은 평형별 한 줄. 필요 자금 "구간" = 최근 6개월 최저~최고가로 각각 계산(없으면 최근 1건 1개 값).
 *   - 대출 가능액·예산 안/부족은 지도와 같은 기준: 최근 1건(현재가, 해제 제외)으로 계산.
 *   - 정렬 방향 고정(토글 없음)
 *       필요 자금: 구간 최저값 작은 순 → 같으면 최고값 작은 순
 *       대출 가능액·세대수: 큰 순 / 전고점(2013~) 대비 하락률: 큰 순(대비 %가 작은 순) / 연식: 새 것 순
 *       값이 없는 행은 그 뒤, 거래 없는 평형은 모든 정렬에서 맨 뒤.
 *   - 스크랩 기본 평형: 거래(7년, 해제 제외)가 가장 많은 평형. 같으면 전용면적이 작은 평형.
 *   - 공급면적: 자동값(건축물대장)이 있으면 자동값, 없을 때만 직접 입력값을 쓴다.
 */
import { computeNeed, computeNeedRange, displayBalance, displayNeed, type Balance, type BuyerProfile, type LoanBinding, type NeedResult } from '../calc/engine'
import { regionOf, type Policy } from '../calc/policy'
import { changeTenths } from '../detail/stats'
import type { AreaUnit } from '../areaUnit'
import { m2SupplySub } from '../detail/area'
import { ageYears, pyeongOf } from '../map/summary'

/** 스크랩한 평형 1개(area_types 요약값 + 단지 정보) */
export interface ListItem {
  areaTypeId: number
  complexId: number
  complexName: string
  sigunguCode: string
  isCapitalArea: boolean
  approvedOn: string | null
  buildYear: number | null
  households: number | null
  exclusiveArea: number
  /** 건축물대장 공급면적(자동값) */
  supplyArea: number | null
  latestPrice: number | null
  latestDate: string | null
  minPrice6m: number | null
  maxPrice6m: number | null
  peakPrice: number | null // 전고점(2013~)
  earlyPeakPrice: number | null // 전전고점(2006~2012)
}

/** 평형별 직접 입력(user_area_notes) */
export interface AreaNote {
  rooms: number | null
  bathrooms: number | null
  supplyArea: number | null
  memo: string | null
}

export interface CalcContext {
  policy: Policy
  profile: BuyerProfile
}

export interface ListRow {
  item: ListItem
  note: AreaNote | null
  traded: boolean
  /** 화면에 쓰는 공급면적과 출처. 자동값이 우선 */
  supply: { value: number; source: 'ledger' | 'manual' } | null
  /** "34평" 또는 "전용 84.97㎡" */
  title: string
  /** "전용 84.80 / 공급 111.52㎡" 또는 "전용 84.97㎡(전용 26평)" */
  areaText: string
  age: number | null
  /** 6개월 구간으로 계산했는지(false 면 최근 1건 기준) */
  rangeBased: boolean
  /** 필요 자금 표시값(만원, 올림). 계산 못 하면 null */
  needLow: number | null
  needHigh: number | null
  /** 현재가(최근 1건) 기준 계산 */
  current: NeedResult | null
  loan: number | null
  loanBinding: LoanBinding | null
  balance: Balance | null
  /** 지도와 같은 예산 안 판정. 내 조건이 없거나 거래가 없으면 null */
  inBudget: boolean | null
  /** 대비 %의 10배(정수). 고점이 없으면 null */
  peakTenths: number | null
  earlyPeakTenths: number | null
  /** 계산 중 설정값 오류가 났는지 */
  calcFailed: boolean
}

const m2 = (v: number) => v.toFixed(2)

export function effectiveSupply(item: Pick<ListItem, 'supplyArea'>, note: AreaNote | null): ListRow['supply'] {
  if (item.supplyArea !== null) return { value: item.supplyArea, source: 'ledger' }
  if (note?.supplyArea != null) return { value: note.supplyArea, source: 'manual' }
  return null
}

export function areaTexts(
  exclusiveArea: number,
  supply: ListRow['supply'],
  unit: AreaUnit = 'pyeong',
): { title: string; areaText: string } {
  // ㎡ 모드(BANB-80 3절): 제목 "84.80㎡", 부제 "공급 111.52㎡ · 34평" / "공급 미확인"
  if (unit === 'm2') return { title: `${m2(exclusiveArea)}㎡`, areaText: supply ? m2SupplySub(supply.value) : '공급 미확인' }
  if (supply) {
    return { title: `${pyeongOf(supply.value)}평`, areaText: `전용 ${m2(exclusiveArea)} / 공급 ${m2(supply.value)}㎡` }
  }
  return { title: `전용 ${m2(exclusiveArea)}㎡`, areaText: `전용 ${m2(exclusiveArea)}㎡(전용 ${pyeongOf(exclusiveArea)}평)` }
}

export function buildRow(
  item: ListItem,
  note: AreaNote | null,
  ctx: CalcContext | null,
  todayYear: number,
  unit: AreaUnit = 'pyeong',
): ListRow {
  const supply = effectiveSupply(item, note)
  const { title, areaText } = areaTexts(item.exclusiveArea, supply, unit)
  const traded = item.latestPrice !== null && item.latestDate !== null
  const row: ListRow = {
    item,
    note,
    traded,
    supply,
    title,
    areaText,
    age: ageYears(item.approvedOn, item.buildYear, todayYear),
    rangeBased: item.minPrice6m !== null && item.maxPrice6m !== null,
    needLow: null,
    needHigh: null,
    current: null,
    loan: null,
    loanBinding: null,
    balance: null,
    inBudget: null,
    peakTenths: changeTenths(item.latestPrice, item.peakPrice),
    earlyPeakTenths: changeTenths(item.latestPrice, item.earlyPeakPrice),
    calcFailed: false,
  }
  if (!traded || ctx === null) return row
  try {
    const region = regionOf(ctx.policy, item.sigunguCode, item.isCapitalArea)
    const current = computeNeed(ctx.policy, ctx.profile, region, item.latestPrice!, item.exclusiveArea)
    row.current = current
    row.loan = current.loan.available
    row.loanBinding = current.loan.binding
    if (current.balanceWon !== null) {
      row.balance = displayBalance(current.balanceWon)
      row.inBudget = current.balanceWon >= 0
    }
    if (row.rangeBased) {
      const { low, high } = computeNeedRange(ctx.policy, ctx.profile, region, item.minPrice6m!, item.maxPrice6m!, item.exclusiveArea)
      row.needLow = displayNeed(low.needWon)
      row.needHigh = displayNeed(high.needWon)
    } else {
      row.needLow = row.needHigh = displayNeed(current.needWon)
    }
  } catch {
    row.current = null
    row.loan = row.loanBinding = row.balance = row.inBudget = row.needLow = row.needHigh = null
    row.calcFailed = true
  }
  return row
}

// ---------------------------------------------------------------------------
// 정렬
// ---------------------------------------------------------------------------

export type SortKey = 'need' | 'loan' | 'drop' | 'age' | 'households'

export const SORTS: readonly { key: SortKey; label: string }[] = [
  { key: 'need', label: '필요 자금 낮은 순' },
  { key: 'loan', label: '대출 많은 순' },
  { key: 'drop', label: '전고점 대비 하락' },
  { key: 'age', label: '연식 새 것 순' },
  { key: 'households', label: '세대수 많은 순' },
]

export function isSortKey(v: unknown): v is SortKey {
  return SORTS.some((s) => s.key === v)
}

function dateNum(iso: string): number {
  return Number(iso.replaceAll('-', ''))
}

/** 오름차순으로 비교할 값 벡터. null = 값 없음(맨 뒤 그룹) */
function sortValue(row: ListRow, key: SortKey): number[] | null {
  switch (key) {
    case 'need':
      return row.needLow === null || row.needHigh === null ? null : [row.needLow, row.needHigh]
    case 'loan':
      return row.loan === null ? null : [-row.loan]
    case 'drop':
      return row.peakTenths === null ? null : [row.peakTenths]
    case 'age': {
      if (row.age === null) return null
      const d = row.item.approvedOn ? dateNum(row.item.approvedOn) : (row.item.buildYear ?? 0) * 10000
      return [row.age, -d]
    }
    case 'households':
      return row.item.households === null ? null : [-row.item.households]
  }
}

function cmpVec(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

const collator = new Intl.Collator('ko-KR')

export function sortRows(rows: readonly ListRow[], key: SortKey): ListRow[] {
  const keyed = rows.map((row) => {
    const v = row.traded ? sortValue(row, key) : null
    return { row, v, group: !row.traded ? 2 : v === null ? 1 : 0 }
  })
  keyed.sort(
    (a, b) =>
      a.group - b.group ||
      (a.v && b.v ? cmpVec(a.v, b.v) : 0) ||
      collator.compare(a.row.item.complexName, b.row.item.complexName) ||
      a.row.item.exclusiveArea - b.row.item.exclusiveArea ||
      a.row.item.areaTypeId - b.row.item.areaTypeId,
  )
  return keyed.map((k) => k.row)
}

/** "예산 안만" 필터(지도 토글과 같은 기준) */
export function budgetRows(rows: readonly ListRow[], budgetOnly: boolean): ListRow[] {
  return budgetOnly ? rows.filter((r) => r.inBudget === true) : [...rows]
}

// ---------------------------------------------------------------------------
// 스크랩 기본 평형 (Q14)
// ---------------------------------------------------------------------------

/** 거래가 가장 많은 평형. 같으면 전용면적이 작은 평형, 그다음 id(결정적으로). 평형이 없으면 null */
export function defaultScrapArea(
  areas: readonly { id: number; exclusiveArea: number }[],
  tradeCounts: ReadonlyMap<number, number>,
): number | null {
  let best: { id: number; exclusiveArea: number; n: number } | null = null
  for (const a of areas) {
    const n = tradeCounts.get(a.id) ?? 0
    if (
      best === null ||
      n > best.n ||
      (n === best.n && (a.exclusiveArea < best.exclusiveArea || (a.exclusiveArea === best.exclusiveArea && a.id < best.id)))
    ) {
      best = { id: a.id, exclusiveArea: a.exclusiveArea, n }
    }
  }
  return best?.id ?? null
}

/** 저장할 때 넣을 평형 / 뺄 평형 */
export function scrapDiff(complexAreaIds: readonly number[], selected: ReadonlySet<number>): { add: number[]; remove: number[] } {
  return {
    add: complexAreaIds.filter((id) => selected.has(id)),
    remove: complexAreaIds.filter((id) => !selected.has(id)),
  }
}

// ---------------------------------------------------------------------------
// 직접 입력 폼 (스키마: 방·화장실 0~20, 공급 numeric(6,2) > 0, 메모 1,000자)
// ---------------------------------------------------------------------------

export interface NoteForm {
  rooms: string
  bathrooms: string
  supplyArea: string
  memo: string
}

export type NoteErrors = Partial<Record<keyof NoteForm, string>>

export const MEMO_MAX = 1000
export const COUNT_MAX = 20
export const SUPPLY_MAX = 9999.99

/** DB char_length 와 같은 글자 수(코드 포인트). 이모지 1개 = 1자(UTF-16 length 는 2) */
export function charLength(text: string): number {
  let n = 0
  for (const _ of text) n++
  return n
}

export function noteForm(note: AreaNote | null): NoteForm {
  return {
    rooms: note?.rooms != null ? String(note.rooms) : '',
    bathrooms: note?.bathrooms != null ? String(note.bathrooms) : '',
    supplyArea: note?.supplyArea != null ? String(note.supplyArea) : '',
    memo: note?.memo ?? '',
  }
}

function parseCount(text: string): number | null | 'invalid' {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d{1,3}$/.test(t)) return 'invalid'
  const n = Number(t)
  return n <= COUNT_MAX ? n : 'invalid'
}

function parseSupply(text: string): number | null | 'invalid' {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return 'invalid'
  const n = Number(t)
  return n > 0 && n <= SUPPLY_MAX ? n : 'invalid'
}

export type NoteValidation = { ok: true; values: AreaNote } | { ok: false; errors: NoteErrors }

/**
 * 직접 입력 검증. 공급면적은 자동값이 없을 때만 받는다(allowSupply=false 면 기존 입력값을 그대로 둔다).
 * 빈 칸은 null 로 저장한다.
 */
export function validateNote(form: NoteForm, allowSupply: boolean, keepSupply: number | null): NoteValidation {
  const errors: NoteErrors = {}
  const rooms = parseCount(form.rooms)
  if (rooms === 'invalid') errors.rooms = `0~${COUNT_MAX} 사이 정수로 넣어 주세요`
  const bathrooms = parseCount(form.bathrooms)
  if (bathrooms === 'invalid') errors.bathrooms = `0~${COUNT_MAX} 사이 정수로 넣어 주세요`
  let supply: number | null | 'invalid' = keepSupply
  if (allowSupply) {
    supply = parseSupply(form.supplyArea)
    if (supply === 'invalid') errors.supplyArea = '0보다 큰 ㎡ 값(소수 둘째 자리까지)으로 넣어 주세요'
  }
  const memo = form.memo.trim()
  const memoLen = charLength(memo)
  if (memoLen > MEMO_MAX) errors.memo = `메모는 ${MEMO_MAX.toLocaleString('ko-KR')}자까지 쓸 수 있어요 (지금 ${memoLen.toLocaleString('ko-KR')}자)`
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    values: {
      rooms: rooms as number | null,
      bathrooms: bathrooms as number | null,
      supplyArea: supply as number | null,
      memo: memo === '' ? null : memo,
    },
  }
}
