/** 저장한 조건(QA tc-map-filter-v2 S2-S·R·B·F 의 [U] 케이스). 케이스 ID 는 QA 표와 같다. 금액 단위 만원. */
import { describe, expect, it } from 'vitest'
import type { NeedResult } from '../calc/engine'
import {
  applyMapFilter,
  DEFAULT_FILTER,
  effectiveFilter,
  filterSummary,
  parseMapFilter,
  readMapFilter,
  type MapFilter,
} from './filter'
import {
  classifySavedError,
  findByName,
  loadSaved,
  nameError,
  nameLength,
  normalizeName,
  SAVED_LIMIT,
  SAVE_BLOCK_MESSAGES,
  saveBlock,
  saveHint,
  sortSaved,
  type SavedFilter,
} from './savedFilters'
import type { ComplexSummary, Judge } from './summary'

const f = (over: Partial<MapFilter>): MapFilter => ({ ...DEFAULT_FILTER, ...over })
/** DB jsonb 왕복 흉내(저장 → 불러오기) */
const roundTrip = (filter: MapFilter): unknown => JSON.parse(JSON.stringify(filter))
const saved = (id: number, name: string, filter: unknown = {}): SavedFilter => ({
  id,
  name,
  filter,
  updatedAt: '2026-12-03T00:00:00Z',
})
const FULL = f({
  priceMin: 70000,
  priceMax: 'budget',
  buckets: ['p30'],
  minHouseholds: 500,
  includeUnknownHouseholds: true,
  minParking: 1.2,
  includeUnknownParking: true,
  hallways: ['계단식', '혼합식'],
  includeUnknownHallway: false,
})

describe('S2-S. 이름 규칙', () => {
  it('S-02 1자·20자 통과', () => {
    expect(nameError('가')).toBeNull()
    expect(nameError('가'.repeat(20))).toBeNull()
  })
  it('S-03 0자·21자 거절', () => {
    expect(nameError('')).not.toBeNull()
    expect(nameError('a'.repeat(21))).not.toBeNull()
  })
  it('S-04 공백만 거절, 앞뒤 공백은 잘라서 저장', () => {
    expect(nameError('   ')).not.toBeNull()
    expect(normalizeName(' 강남 ')).toBe('강남')
    expect(nameError(' ' + 'a'.repeat(20) + ' ')).toBeNull() // 자른 뒤 20자
  })
  it('S-05 글자 수는 코드 포인트(DB char_length 와 같음) — 이모지 1개 = 1자', () => {
    const emoji20 = '😀' + 'a'.repeat(19)
    expect(emoji20.length).toBe(21) // JS .length 는 UTF-16 단위
    expect(nameLength(emoji20)).toBe(20)
    expect(nameError(emoji20)).toBeNull()
    expect(nameError('😀'.repeat(21))).not.toBeNull()
  })
  it('S-06 같은 이름 찾기(정규화 후 정확히 일치), 이름 변경 때는 자기 자신 제외', () => {
    const items = [saved(1, '강남'), saved(2, '분당')]
    expect(findByName(items, ' 강남 ')?.id).toBe(1)
    expect(findByName(items, '강남 2')).toBeNull()
    expect(findByName(items, '강남', 1)).toBeNull()
    expect(findByName(items, '분당', 1)?.id).toBe(2) // R-07 다른 항목과 같은 이름 → 중복
  })
})

describe('S2-S. 저장 가능 여부', () => {
  const twenty = Array.from({ length: SAVED_LIMIT }, (_, i) => saved(i + 1, `n${i + 1}`))
  it('S-12 조건이 하나도 없으면 저장 막음(토글만 켜진 것도 조건 없음)', () => {
    expect(saveBlock(DEFAULT_FILTER, [], '이름')).toBe('empty_filter')
    expect(saveBlock(f({ includeUnknownParking: true }), [], '이름')).toBe('empty_filter')
    expect(saveBlock(f({ minParking: 1.0 }), [], '이름')).toBeNull()
  })
  it('S-09 20개면 새 이름은 막음 / S-10 같은 이름 덮어쓰기는 허용', () => {
    expect(saveBlock(FULL, twenty, '새 이름')).toBe('limit')
    expect(saveBlock(FULL, twenty, 'n7')).toBeNull()
    expect(saveBlock(FULL, twenty.slice(1), '새 이름')).toBeNull()
  })
  it('BANB-89 경미 결함: 20개일 때 덮어쓴 직후(이름 칸 비움) 상한 대신 "덮어썼어요"', () => {
    const done = '‘n7’에 덮어썼어요'
    expect(saveHint(null, saveBlock(FULL, twenty, ''), done, '')).toBe(done)
    // 이름을 새로 입력하면 상한 문구가 돌아온다
    expect(saveHint(null, saveBlock(FULL, twenty, '새 이름'), null, '새 이름')).toBe(SAVE_BLOCK_MESSAGES.limit)
    // 완료 문구가 없으면 빈 이름이어도 상한 안내(미리 알림)
    expect(saveHint(null, saveBlock(FULL, twenty, ''), null, '')).toBe(SAVE_BLOCK_MESSAGES.limit)
    // 이름 오류가 가장 먼저
    expect(saveHint('이름을 입력해 주세요', 'limit', done, '')).toBe('이름을 입력해 주세요')
  })
  it('S-13 저장되는 filter 는 지도 필터 값 그대로(주차·복도·토글 포함, 평/㎡ 단위 없음)', () => {
    const json = roundTrip(FULL) as Record<string, unknown>
    expect(Object.keys(json).sort()).toEqual(Object.keys(DEFAULT_FILTER).sort())
    expect(json).not.toHaveProperty('unit')
    expect(loadSaved(saved(1, 'x', json))).toEqual({ filter: FULL, broken: false, widened: false })
  })
})

describe('S2-R. 불러오기', () => {
  it('R-01 필터를 통째로 바꿈(병합 아님) — 지금 필터와 무관하게 저장값 그대로', () => {
    const B = f({ minHouseholds: 500, hallways: ['계단식'], includeUnknownHallway: true })
    const r = loadSaved(saved(1, 'B', roundTrip(B)))
    expect(r.filter).toEqual(B)
    expect(r.filter.priceMin).toBeNull()
    expect(r.filter.buckets).toEqual([])
  })
  it('R-04 깨진 값은 항목 단위 기본값 + 문구', () => {
    const r = readMapFilter({ priceMin: 'x', buckets: ['p30'] })
    expect(r.broken).toBe(true)
    expect(r.filter).toEqual(f({ buckets: ['p30'] }))
  })
  it('R-04 모르는 키 → 문구(그 조건은 적용 못 함), 나머지 유지', () => {
    const r = readMapFilter({ ...roundTrip(f({ minParking: 1.2 })) as object, minFloor: 10 })
    expect(r.broken).toBe(true)
    expect(r.filter).toEqual(f({ minParking: 1.2 }))
  })
  it('R-04·Q7 옛 형식(주차·복도 필드 없음) → 빠진 필드는 조용히 기본값, 문구 없음', () => {
    const old = { priceMin: 70000, priceMax: 100000, buckets: ['p30'], minHouseholds: 500, includeUnknownHouseholds: true }
    const r = readMapFilter(old)
    expect(r.broken).toBe(false)
    expect(r.filter).toEqual(f(old as Partial<MapFilter>))
  })
  it('R-04 배열에 모르는 값(아는 값만 남김)·선택지 밖 값·타입 다른 토글 → 그 항목만 기본값 + 문구', () => {
    expect(readMapFilter({ buckets: ['p30', 'zzz'] })).toEqual({ filter: f({ buckets: ['p30'] }), broken: true, widened: false })
    expect(readMapFilter({ hallways: ['계단식', '기타'] })).toEqual({ filter: f({ hallways: ['계단식'] }), broken: true, widened: false })
    expect(readMapFilter({ hallways: '계단식' })).toEqual({ filter: DEFAULT_FILTER, broken: true, widened: false })
    expect(readMapFilter({ hallways: ['혼합식', '계단식', '계단식'] })).toEqual({ filter: f({ hallways: ['계단식', '혼합식'] }), broken: false, widened: false })
    expect(readMapFilter({ minParking: 1.3, minHouseholds: 500 })).toEqual({ filter: f({ minHouseholds: 500 }), broken: true, widened: false })
    expect(readMapFilter({ minParking: '1.2' }).broken).toBe(true)
    expect(readMapFilter({ includeUnknownParking: 'yes' }).broken).toBe(true)
  })
  it('R-04 하한 > 상한 → 금액 둘 다 기본값 + 문구', () => {
    expect(readMapFilter({ priceMin: 100000, priceMax: 70000, buckets: ['p20'] })).toEqual({
      filter: f({ buckets: ['p20'] }),
      broken: true,
      widened: false,
    })
  })
  it('R-05 객체가 아님(null·문자열·배열·숫자) → 전부 기본값 + 문구, 예외 없음', () => {
    for (const v of [null, 'abc', [], 3, undefined]) expect(readMapFilter(v)).toEqual({ filter: DEFAULT_FILTER, broken: true, widened: false })
  })
  it('R-06 정상 저장값(null 값 포함) → 문구 없음', () => {
    expect(readMapFilter(roundTrip(DEFAULT_FILTER)).broken).toBe(false)
    expect(readMapFilter(roundTrip(FULL)).broken).toBe(false)
    expect(readMapFilter({}).broken).toBe(false)
  })
  it('L 회귀: 기기 저장값(parseMapFilter)은 같은 해석을 쓰고 문구는 없다', () => {
    expect(parseMapFilter('{"priceMin":"x","buckets":["p30"]}')).toEqual(f({ buckets: ['p30'] }))
    expect(parseMapFilter('{')).toEqual(DEFAULT_FILTER)
    expect(parseMapFilter(null)).toEqual(DEFAULT_FILTER)
  })
  it('목록은 새로 만든 순', () => {
    expect(sortSaved([saved(1, 'a'), saved(3, 'c'), saved(2, 'b')]).map((s) => s.id)).toEqual([3, 2, 1])
  })
})

describe('S2-B. "내 예산까지" 저장 후 다시 판정', () => {
  const c: ComplexSummary = {
    id: 1,
    name: '단지',
    lat: 37.5,
    lng: 127,
    sigunguCode: '11680',
    umdName: '대치동',
    approvedOn: null,
    buildYear: 2010,
    households: 1000,
    hallwayType: '계단식',
    heatingType: '지역난방',
    parkingSpaces: 1200,
    areas: [{ id: 84, exclusiveArea: 84.8, supplyArea: null, latestPrice: 80000, latestDate: '2026-11-01' }],
  }
  /** 필요 자금 4억이라고 두고 종잣돈(억)으로 잔액을 만든다 */
  const judgeWithSeed = (seedEok: number): Judge => () => ({ balanceWon: (seedEok - 4) * 1e8 }) as NeedResult
  const stored = roundTrip(f({ priceMax: 'budget' }))

  it('B-01 jsonb 에 금액이 아니라 "budget"', () => {
    expect((stored as MapFilter).priceMax).toBe('budget')
  })
  it('B-02·B-03 불러올 때 그때의 내 조건으로 판정(3억 → 숨김, 5억 → 보임)', () => {
    const { filter } = loadSaved(saved(1, '예산', stored))
    const show = (seed: number) => applyMapFilter([c], effectiveFilter(filter, true), judgeWithSeed(seed)).views.length
    expect(show(3)).toBe(0)
    expect(show(5)).toBe(1)
  })
  it('B-04 내 조건 없음 → 예산 조건 미적용, 깨진 값 아님', () => {
    const r = loadSaved(saved(1, '예산', stored))
    expect(r.broken).toBe(false)
    expect(effectiveFilter(r.filter, false).priceMax).toBeNull()
  })
  it('B-05·S-01 목록 요약은 칩 요약과 같은 표기, 예산은 "예산 안"', () => {
    expect(filterSummary(FULL, 'pyeong')).toBe('7억~예산 안 · 30평대 · 500세대+ · 주차 1.2대+ · 계단식·혼합식')
    expect(filterSummary(FULL, 'm2')).toBe('7억~예산 안 · 전용 75~100㎡ · 500세대+ · 주차 1.2대+ · 계단식·혼합식')
    expect(filterSummary(f({ priceMax: 100000 }), 'pyeong')).toBe('~10억')
    expect(filterSummary(DEFAULT_FILTER, 'pyeong')).toBeNull()
  })
})

describe('S2-F. 실패 분류', () => {
  it('E-04 이름 중복(23505)·상한(트리거)은 일반 실패와 구분', () => {
    expect(classifySavedError({ code: '23505', message: 'duplicate key value violates unique constraint' })).toBe('duplicate')
    expect(classifySavedError({ code: '23514', message: 'user_saved_filters_limit: 저장한 조건은 20개까지예요' })).toBe('limit')
    expect(classifySavedError({ code: '23514', message: 'new row violates check constraint "user_saved_filters_name_check"' })).toBe('other')
    expect(classifySavedError({ message: 'Failed to fetch' })).toBe('other')
  })
})
