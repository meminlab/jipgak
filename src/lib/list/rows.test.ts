/** 스크랩·내 단지 목록(QA tc-screens-v1.1 E절). 케이스 ID 는 QA 표와 같다. */
import { describe, expect, it } from 'vitest'
import { seedPolicy } from '../calc/__fixtures__/seedPolicy'
import { computeNeed, displayNeed, type BuyerProfile } from '../calc/engine'
import { formatChange } from '../detail/stats'
import {
  budgetRows,
  buildRow,
  charLength,
  areaTexts,
  defaultScrapArea,
  groupSavedRows,
  noteForm,
  pickGroupNote,
  sortRows,
  validateNote,
  type AreaNote,
  type CalcContext,
  type ListItem,
  type ListRow,
  type SortKey,
} from './rows'

const policy = seedPolicy()
const YEAR = 2026

function profile(over: Partial<BuyerProfile> = {}): BuyerProfile {
  return {
    seedMoney: 70000,
    annualIncome: 10000,
    existingAnnualDebt: 0,
    houseCount: 0,
    isFirstTimeBuyer: false,
    interestRatePct: 4.0,
    loanTermYears: 30,
    lenderType: 'bank',
    includeMovingCost: true,
    movingCost: 300,
    ...over,
  }
}

const ctx: CalcContext = { policy, profile: profile() }

let nextId = 1
function item(over: Partial<ListItem> = {}): ListItem {
  const id = nextId++
  return {
    areaTypeId: id,
    typeIds: [id],
    savedAt: '2026-12-01T00:00:00+00:00',
    complexId: 100 + id,
    complexName: `단지${String(id).padStart(2, '0')}`,
    sigunguCode: '11680', // 강남구(규제·수도권)
    isCapitalArea: true,
    approvedOn: '2008-03-01',
    buildYear: 2008,
    households: 1000,
    exclusiveArea: 84.9,
    supplyArea: 112.4,
    latestPrice: 100000,
    latestDate: '2026-10-24',
    minPrice6m: 100000,
    maxPrice6m: 100000,
    peakPrice: 120000,
    earlyPeakPrice: 90000,
    ...over,
  }
}

const row = (over: Partial<ListItem> = {}, note: AreaNote | null = null, c: CalcContext | null = ctx) => buildRow(item(over), note, c, YEAR)
const ids = (rows: ListRow[]) => rows.map((r) => r.item.areaTypeId)

describe('buildRow — 목록 항목(E-07, E-20)', () => {
  it('NEED-01 조건: 10억·강남·무주택 → 필요 자금 6억 4,300만, 대출 4억, 여유 → 예산 안', () => {
    const r = row()
    expect(r.needLow).toBe(64300)
    expect(r.needHigh).toBe(64300)
    expect(r.loan).toBe(40000)
    expect(r.loanBinding).toBe('ltv')
    expect(r.balance).toEqual({ kind: 'enough', manwon: 5700 })
    expect(r.inBudget).toBe(true)
  })

  it('6개월 구간이 있으면 최저·최고가로 각각 계산(필요 자금 구간)', () => {
    const r = row({ minPrice6m: 95000, maxPrice6m: 105000 })
    const region = { isCapital: true, isRegulated: true }
    expect(r.rangeBased).toBe(true)
    expect(r.needLow).toBe(displayNeed(computeNeed(policy, ctx.profile, region, 95000, 84.9).needWon))
    expect(r.needHigh).toBe(displayNeed(computeNeed(policy, ctx.profile, region, 105000, 84.9).needWon))
    expect(r.needLow!).toBeLessThan(r.needHigh!)
  })

  it('6개월 거래 없음 → 최근 1건 1개 값', () => {
    const r = row({ minPrice6m: null, maxPrice6m: null, latestDate: '2026-03-10' })
    expect(r.rangeBased).toBe(false)
    expect(r.needLow).toBe(64300)
    expect(r.needHigh).toBe(64300)
  })

  it('예산 안/부족은 6개월 구간이 아니라 최근 1건 기준(지도와 같음)', () => {
    // 구간 최고가로는 부족이지만 최근 1건(10억)으로는 여유
    const r = row({ minPrice6m: 100000, maxPrice6m: 115000 })
    expect(r.needHigh!).toBeGreaterThan(70000)
    expect(r.inBudget).toBe(true)
  })

  it('E-20 현재가 대비 %는 상세와 같은 함수: 전고점 12억 → −16.7%, 전전고점 9억 → +11.1%', () => {
    const r = row()
    expect(formatChange(r.peakTenths)).toBe('−16.7%')
    expect(formatChange(r.earlyPeakTenths)).toBe('+11.1%')
  })

  it('E-22 전전고점 없음 → "–", 다른 값은 정상', () => {
    const r = row({ earlyPeakPrice: null })
    expect(formatChange(r.earlyPeakTenths)).toBe('–')
    expect(formatChange(r.peakTenths)).toBe('−16.7%')
    expect(r.needLow).toBe(64300)
  })

  it('내 조건 없음 → 계산 값 없음, 판정 안 함', () => {
    const r = row({}, null, null)
    expect(r.needLow).toBeNull()
    expect(r.loan).toBeNull()
    expect(r.inBudget).toBeNull()
    expect(r.peakTenths).not.toBeNull()
  })

  it('거래 없음 → traded=false, 계산하지 않음', () => {
    const r = row({ latestPrice: null, latestDate: null, minPrice6m: null, maxPrice6m: null })
    expect(r.traded).toBe(false)
    expect(r.needLow).toBeNull()
    expect(r.inBudget).toBeNull()
  })

  it('2주택+ 강남 → 대출 0(banned), 부족', () => {
    const r = row({}, null, { policy, profile: profile({ houseCount: 2 }) })
    expect(r.loan).toBe(0)
    expect(r.loanBinding).toBe('banned')
    expect(r.inBudget).toBe(false)
  })

  it('연식 = 올해 − 사용승인 연도 + 1', () => {
    expect(row({ approvedOn: '2020-05-01' }).age).toBe(7)
  })
})

describe('공급면적 표기·출처(E-09, E-10)', () => {
  const note = (supplyArea: number | null): AreaNote => ({ rooms: null, bathrooms: null, supplyArea, memo: null })

  it('E-10 자동값 없음 + 직접 입력 110.5 → "33평", 출처 직접 입력', () => {
    const r = row({ supplyArea: null, exclusiveArea: 84.97 }, note(110.5))
    expect(r.title).toBe('33평')
    expect(r.supply).toEqual({ value: 110.5, source: 'manual' })
    expect(r.areaText).toBe('전용 84.97 / 공급 110.50㎡')
  })

  it('E-09 자동값이 있으면 직접 입력값보다 자동값', () => {
    const r = row({ supplyArea: 112.4 }, note(100))
    expect(r.supply).toEqual({ value: 112.4, source: 'ledger' })
    expect(r.title).toBe('34평')
  })

  it('공급 없음 → "전용 NN㎡(전용 NN평)"', () => {
    const r = row({ supplyArea: null, exclusiveArea: 102.35 })
    expect(r.supply).toBeNull()
    expect(r.title).toBe('전용 102.35㎡')
    expect(r.areaText).toBe('전용 102.35㎡(전용 31평)')
  })
})

describe('sortRows — 정렬 5종(E-12~E-15, E-21)', () => {
  it('E-12 필요 자금: 구간 최저 작은 순, 같으면 최고 작은 순', () => {
    const a = row({ minPrice6m: 90000, maxPrice6m: 110000 })
    const b = row({ minPrice6m: 90000, maxPrice6m: 95000 })
    const c = row({ minPrice6m: 80000, maxPrice6m: 120000 })
    expect(ids(sortRows([a, b, c], 'need'))).toEqual(ids([c, b, a]))
  })

  it('E-13 대출 가능액 큰 순', () => {
    const a = row({ latestPrice: 50000 }) // 비규제 아님(강남 40%) → 2억
    const b = row({ latestPrice: 100000 }) // 4억
    const c = row({ latestPrice: 80000 }) // 3.2억
    expect(ids(sortRows([a, b, c], 'loan'))).toEqual(ids([b, c, a]))
  })

  it('E-21 전고점 대비 하락률 큰 순(전고점 기준, 전전고점 무관): A → B → C', () => {
    // 현재가 7억: A 전고점 10억(−30%)·전전고점 6.36억(+10%), B 7.78억(−10%)·11.67억(−40%), C 6.67억(+5%)·없음
    const a = row({ latestPrice: 70000, peakPrice: 100000, earlyPeakPrice: 63637 })
    const b = row({ latestPrice: 70000, peakPrice: 77778, earlyPeakPrice: 116667 })
    const c = row({ latestPrice: 70000, peakPrice: 66667, earlyPeakPrice: null })
    expect(formatChange(a.peakTenths)).toBe('−30.0%')
    expect(formatChange(b.peakTenths)).toBe('−10.0%')
    expect(formatChange(c.peakTenths)).toBe('+5.0%')
    expect(ids(sortRows([c, b, a], 'drop'))).toEqual(ids([a, b, c]))
  })

  it('E-13 연식 새 것 순(같은 해면 사용승인일이 늦은 쪽 먼저)', () => {
    const a = row({ approvedOn: '2008-03-01' })
    const b = row({ approvedOn: '2020-01-10' })
    const c = row({ approvedOn: '2020-11-30' })
    const d = row({ approvedOn: null, buildYear: 2015 })
    expect(ids(sortRows([a, b, c, d], 'age'))).toEqual(ids([c, b, d, a]))
  })

  it('E-13 세대수 많은 순 / E-15 세대수 없음(unmatched)은 맨 뒤', () => {
    const a = row({ households: 500 })
    const b = row({ households: null })
    const c = row({ households: 2000 })
    expect(ids(sortRows([a, b, c], 'households'))).toEqual(ids([c, a, b]))
  })

  it('E-14 거래 없는 평형은 모든 정렬에서 맨 뒤(값 없는 행보다도 뒤)', () => {
    const none = row({ latestPrice: null, latestDate: null, minPrice6m: null, maxPrice6m: null, households: 9999, approvedOn: '2025-01-01' })
    const noHh = row({ households: null })
    const ok = row({ households: 100, approvedOn: '2000-01-01' })
    const keys: SortKey[] = ['need', 'loan', 'drop', 'age', 'households']
    for (const k of keys) {
      const sorted = ids(sortRows([none, noHh, ok], k))
      expect(sorted[sorted.length - 1], k).toBe(none.item.areaTypeId)
    }
    expect(ids(sortRows([none, noHh, ok], 'households'))).toEqual(ids([ok, noHh, none]))
  })

  it('전고점 없음(그 기간 거래 없음)은 하락률 정렬에서 거래 있는 행 뒤', () => {
    const a = row({ peakPrice: null })
    const b = row({ peakPrice: 110000 })
    expect(ids(sortRows([a, b], 'drop'))).toEqual(ids([b, a]))
  })

  it('E-16 내 조건 변경 → 정렬 재계산: 소득 0이면 DSR 계산 불가지만 LTV로 정렬', () => {
    const c0: CalcContext = { policy, profile: profile({ annualIncome: 0 }) }
    const a = row({ latestPrice: 50000 }, null, c0)
    const b = row({ latestPrice: 100000 }, null, c0)
    expect(a.current?.loan.dsr).toBeNull()
    expect(ids(sortRows([a, b], 'loan'))).toEqual(ids([b, a]))
  })

  it('내 조건 없음 → 필요 자금 정렬 값 없음, 이름순으로 안정', () => {
    const a = row({ complexName: '나단지' }, null, null)
    const b = row({ complexName: '가단지' }, null, null)
    expect(ids(sortRows([a, b], 'need'))).toEqual(ids([b, a]))
  })

  it('"예산 안만" 필터: 최근 1건 기준 예산 안만 남김', () => {
    const inB = row()
    const out = row({ latestPrice: 150000, minPrice6m: 150000, maxPrice6m: 150000 })
    const none = row({ latestPrice: null, latestDate: null })
    expect(ids(budgetRows([inB, out, none], true))).toEqual(ids([inB]))
    expect(budgetRows([inB, out, none], false)).toHaveLength(3)
  })
})

describe('defaultScrapArea — 스크랩 기본 평형(E-01, E-02)', () => {
  const areas = [
    { id: 1, exclusiveArea: 59.9 },
    { id: 2, exclusiveArea: 84.97 },
    { id: 3, exclusiveArea: 84.79 },
  ]

  it('E-01 거래가 가장 많은 평형', () => {
    expect(defaultScrapArea(areas, new Map([[1, 10], [2, 40], [3, 5]]))).toBe(2)
  })

  it('E-02 거래 수가 같으면 전용면적이 작은 평형 하나만', () => {
    expect(defaultScrapArea(areas, new Map([[1, 3], [2, 40], [3, 40]]))).toBe(3)
  })

  it('거래 수를 모르면(0건) 전용면적이 가장 작은 평형', () => {
    expect(defaultScrapArea(areas, new Map())).toBe(1)
  })

  it('평형 없음 → null', () => {
    expect(defaultScrapArea([], new Map())).toBeNull()
  })
})

describe('charLength', () => {
  it('코드 포인트로 센다', () => {
    expect(charLength('🏠a한')).toBe(3)
  })
})

describe('validateNote — 직접 입력(E-08, E-10, E-11)', () => {
  const form = (over: Partial<ReturnType<typeof noteForm>> = {}) => ({ ...noteForm(null), ...over })

  it('E-08 방 3·화장실 2·메모 → 저장 값', () => {
    expect(validateNote(form({ rooms: '3', bathrooms: '2', memo: ' 남향 동만 ' }), false, null)).toEqual({
      ok: true,
      values: { rooms: 3, bathrooms: 2, supplyArea: null, memo: '남향 동만' },
    })
  })

  it('빈 칸은 null', () => {
    expect(validateNote(form(), true, null)).toEqual({ ok: true, values: { rooms: null, bathrooms: null, supplyArea: null, memo: null } })
  })

  it('E-10 공급면적 110.5 (자동값 없을 때만 받음)', () => {
    const r = validateNote(form({ supplyArea: '110.5' }), true, null)
    expect(r.ok && r.values.supplyArea).toBe(110.5)
  })

  it('E-09 자동값이 있으면 공급면적 칸을 받지 않고 기존 입력값을 유지', () => {
    const r = validateNote(form({ supplyArea: '50' }), false, 101.2)
    expect(r.ok && r.values.supplyArea).toBe(101.2)
  })

  it('E-11 방 21 / 음수 / 소수 → 거부 + 문구', () => {
    for (const bad of ['21', '-1', '2.5', 'abc']) {
      const r = validateNote(form({ rooms: bad }), false, null)
      expect(r.ok, bad).toBe(false)
      if (!r.ok) expect(r.errors.rooms).toBe('0~20 사이 정수로 넣어 주세요')
    }
    expect(validateNote(form({ bathrooms: '20', rooms: '0' }), false, null).ok).toBe(true)
  })

  it('E-11 메모 1,001자 거부, 1,000자 허용', () => {
    const r = validateNote(form({ memo: 'a'.repeat(1001) }), false, null)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.memo).toBe('메모는 1,000자까지 쓸 수 있어요 (지금 1,001자)')
    expect(validateNote(form({ memo: 'a'.repeat(1000) }), false, null).ok).toBe(true)
  })

  it('메모 글자 수는 DB char_length 기준: 이모지 600개(UTF-16 1,200) 허용, 1,001개 거부 (QA 경미 결함)', () => {
    expect(validateNote(form({ memo: '🏠'.repeat(600) }), false, null).ok).toBe(true)
    expect(validateNote(form({ memo: '🏠'.repeat(1000) }), false, null).ok).toBe(true)
    const r = validateNote(form({ memo: '🏠'.repeat(1001) }), false, null)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.memo).toContain('지금 1,001자')
  })

  it('공급면적 0·음수·소수 셋째 자리·10000 → 거부', () => {
    for (const bad of ['0', '-3', '110.555', '10000']) {
      expect(validateNote(form({ supplyArea: bad }), true, null).ok, bad).toBe(false)
    }
  })

  it('noteForm: 저장된 값으로 폼 채우기(☆ 해제 후 재스크랩 시 복원되는 값)', () => {
    expect(noteForm({ rooms: 3, bathrooms: 2, supplyArea: 110.5, memo: '메모' })).toEqual({
      rooms: '3',
      bathrooms: '2',
      supplyArea: '110.5',
      memo: '메모',
    })
  })
})

describe('U-05 평/㎡ 단위는 표기만 바꾼다(BANB-80)', () => {
  it('필요 자금·정렬 결과 불변', () => {
    const items = [item({ latestPrice: 120000, minPrice6m: 110000, maxPrice6m: 120000 }), item({ latestPrice: 90000, minPrice6m: 90000, maxPrice6m: 95000, supplyArea: null })]
    const p = items.map((it) => buildRow(it, null, ctx, YEAR, 'pyeong'))
    const m = items.map((it) => buildRow(it, null, ctx, YEAR, 'm2'))
    const strip = (r: ListRow) => ({ ...r, title: '', areaText: '' })
    expect(m.map(strip)).toEqual(p.map(strip))
    expect(sortRows(m, 'need').map((r) => r.item.areaTypeId)).toEqual(sortRows(p, 'need').map((r) => r.item.areaTypeId))
    expect(m[0].title).toBe('84.90㎡')
  })
})

// ---------------------------------------------------------------------------
// 평형 그룹 1줄 (BANB-144, QA tc-area-group-v1 AS-09·AL·AS-04~06)
// ---------------------------------------------------------------------------
describe('groupSavedRows — 내 단지 그룹 1줄', () => {
  const g = (rep: number, typeIds: number[]) => ({ item: { ...item({ areaTypeId: rep, typeIds }), savedAt: undefined } })
  const gA = g(11, [10, 11]) // 59.99(10)·60.00(11), 대표 11
  const gB = g(20, [20])

  it('AS-09 같은 그룹 타입 2개 저장 → 1줄, 저장일 = 이른 것', () => {
    const items = groupSavedRows(
      [
        { areaTypeId: 10, createdAt: '2026-12-05T00:00:00+00:00' },
        { areaTypeId: 11, createdAt: '2026-12-01T00:00:00+00:00' },
        { areaTypeId: 20, createdAt: '2026-12-03T00:00:00+00:00' },
      ],
      [gA, gB],
    )
    expect(items.map((i) => i.areaTypeId)).toEqual([20, 11]) // 저장일 최근 순: gB(12-03) → gA(12-01)
    expect(items[1].savedAt).toBe('2026-12-01T00:00:00+00:00')
    expect(items[1].typeIds).toEqual([10, 11])
  })

  it('대표가 아닌 id 로만 저장돼 있어도 그 그룹 1줄(키 = 대표 id)', () => {
    const items = groupSavedRows([{ areaTypeId: 10, createdAt: '2026-12-05T00:00:00+00:00' }], [gA, gB])
    expect(items.map((i) => i.areaTypeId)).toEqual([11])
  })

  it('그룹을 못 찾은 저장 행은 뺀다(옮기거나 지우지 않음)', () => {
    expect(groupSavedRows([{ areaTypeId: 99, createdAt: '2026-12-05T00:00:00+00:00' }], [gA])).toEqual([])
  })
})

describe('pickGroupNote — 그룹 메모 = 가장 최근에 고친 1개', () => {
  const n = (areaTypeId: number, updatedAt: string, memo: string) => ({ areaTypeId, updatedAt, rooms: null, bathrooms: null, supplyArea: null, memo })

  it('AS-04 A(12-01)·B(12-05) → B, 저장할 행 = B', () => {
    const r = pickGroupNote([10, 11], [n(10, '2026-12-01T00:00:00+00:00', 'A'), n(11, '2026-12-05T00:00:00+00:00', 'B'), n(20, '2026-12-09T00:00:00+00:00', 'X')])
    expect(r?.memo).toBe('B')
    expect(r?.areaTypeId).toBe(11)
  })

  it('AS-06 그룹에 메모 없음 → null(새로 쓰면 대표 id 로)', () => {
    expect(pickGroupNote([10, 11], [n(20, '2026-12-09T00:00:00+00:00', 'X')])).toBeNull()
  })
})

describe('areaTexts — 평형 그룹 범위 표기', () => {
  it('타입 2개 이상: 평 제목 = 공급 평, 전용 범위', () => {
    expect(areaTexts(59.99, { value: 81.3, source: 'ledger' }, 'pyeong', 60)).toEqual({ title: '25평', areaText: '전용 59.99~60.00 / 공급 81.30㎡' })
  })
  it('㎡ 모드 그룹 제목 = 최소 전용 버림(상세 탭과 같음)', () => {
    expect(areaTexts(59.99, { value: 81.3, source: 'ledger' }, 'm2', 60)).toEqual({ title: '59㎡', areaText: '전용 59.99~60.00㎡ · 공급 81.30㎡ · 25평' })
  })
  it('AL-04 타입 1개는 지금 표기 그대로', () => {
    expect(areaTexts(84.8, { value: 111.52, source: 'ledger' }, 'm2', 84.8)).toEqual(areaTexts(84.8, { value: 111.52, source: 'ledger' }, 'm2'))
    expect(areaTexts(84.97, null, 'pyeong')).toEqual({ title: '전용 84.97㎡', areaText: '전용 84.97㎡(전용 26평)' })
  })
})
