/** 지도 예산 판정·대표 평형(QA tc-screens-v1.1 C절). 케이스 ID 는 QA 표와 같다. */
import { describe, expect, it } from 'vitest'
import { seedPolicy } from '../calc/__fixtures__/seedPolicy'
import { computeNeed, type BuyerProfile, type NeedResult } from '../calc/engine'
import type { Region } from '../calc/policy'
import {
  ageYears,
  formatTradeDate,
  markerAreaLabel,
  pyeongOf,
  viewComplex,
  visibleViews,
  type AreaSummary,
  type ComplexSummary,
  type Judge,
} from './summary'

const MAN = 10000

function area(over: Partial<AreaSummary> & { id: number }): AreaSummary {
  return { exclusiveArea: 84.97, supplyArea: null, latestPrice: 87000, latestDate: '2026-10-24', ...over }
}

function complex(areas: AreaSummary[], over: Partial<ComplexSummary> = {}): ComplexSummary {
  return {
    id: 1,
    name: '테스트단지',
    lat: 37.5,
    lng: 127.0,
    sigunguCode: '11680',
    umdName: '대치동',
    approvedOn: '2008-03-01',
    buildYear: 2008,
    households: 1286,
    hallwayType: '계단식',
    areas,
    ...over,
  }
}

/** 평형 id → 잔액(원). 잔액 = 종잣돈 − 필요 자금 */
function fakeJudge(balanceById: Record<number, number>): Judge {
  return (_c, a) => ({ balanceWon: balanceById[a.id] }) as NeedResult
}

describe('viewComplex — 예산 안 판정', () => {
  it('C-05 필요 자금 6억 4,300만, 종잣돈 7억 → 예산 안', () => {
    const v = viewComplex(complex([area({ id: 1 })]), fakeJudge({ 1: (70000 - 64300) * MAN }))
    expect(v.inBudget).toBe(true)
  })

  it('C-06 필요 자금 = 종잣돈 → 예산 안(≤)', () => {
    expect(viewComplex(complex([area({ id: 1 })]), fakeJudge({ 1: 0 })).inBudget).toBe(true)
  })

  it('C-07 필요 자금 = 종잣돈 + 1원 → 예산 밖', () => {
    expect(viewComplex(complex([area({ id: 1 })]), fakeJudge({ 1: -1 })).inBudget).toBe(false)
  })

  it('C-08 평형 2개 중 하나만 예산 안 → 단지 예산 안, 대표 평형은 예산 안 평형', () => {
    const c = complex([
      area({ id: 1, latestDate: '2026-11-01', latestPrice: 120000 }),
      area({ id: 2, latestDate: '2026-09-01', latestPrice: 60000, exclusiveArea: 59.9 }),
    ])
    const v = viewComplex(c, fakeJudge({ 1: -5 * MAN, 2: 3 * MAN }))
    expect(v.inBudget).toBe(true)
    expect(v.rep?.id).toBe(2) // 더 최근 거래(1)보다 예산 안 평형을 대표로
  })

  it('C-10 거래 0건 평형만 있는 단지 → 판정에서 제외(예산 밖, 대표 없음)', () => {
    const c = complex([area({ id: 1, latestPrice: null, latestDate: null })])
    const v = viewComplex(c, fakeJudge({}))
    expect(v.inBudget).toBe(false)
    expect(v.rep).toBeNull()
    expect(v.tradedCount).toBe(0)
  })

  it('거래 없는 평형은 계산하지 않는다', () => {
    const calls: number[] = []
    const judge: Judge = (_c, a) => {
      calls.push(a.id)
      return { balanceWon: 1 } as NeedResult
    }
    viewComplex(complex([area({ id: 1 }), area({ id: 2, latestPrice: null, latestDate: null })]), judge)
    expect(calls).toEqual([1])
  })

  it('C-11 내 조건 미입력(judge 없음) → 판정 안 함(null), 대표는 가장 최근 거래', () => {
    const c = complex([
      area({ id: 1, latestDate: '2026-08-01' }),
      area({ id: 2, latestDate: '2026-10-01', exclusiveArea: 114.5 }),
    ])
    const v = viewComplex(c, null)
    expect(v.inBudget).toBeNull()
    expect(v.need).toBeNull()
    expect(v.rep?.id).toBe(2)
  })

  it('대표 평형: 같은 날이면 전용이 작은 평형', () => {
    const c = complex([
      area({ id: 1, latestDate: '2026-10-01', exclusiveArea: 114.5 }),
      area({ id: 2, latestDate: '2026-10-01', exclusiveArea: 59.9 }),
    ])
    expect(viewComplex(c, null).rep?.id).toBe(2)
  })

  it('모두 예산 밖이면 대표는 가장 최근 거래 평형, need 는 그 평형 값', () => {
    const c = complex([area({ id: 1, latestDate: '2026-08-01' }), area({ id: 2, latestDate: '2026-10-01' })])
    const v = viewComplex(c, fakeJudge({ 1: -1, 2: -2 }))
    expect(v.inBudget).toBe(false)
    expect(v.rep?.id).toBe(2)
    expect(v.need?.balanceWon).toBe(-2)
  })
})

describe('viewComplex — 실제 계산 엔진(시드 설정값)', () => {
  const policy = seedPolicy()
  const GANGNAM: Region = { isCapital: true, isRegulated: true }
  const base: BuyerProfile = {
    seedMoney: 0,
    annualIncome: 10000,
    existingAnnualDebt: 0,
    houseCount: 0,
    isFirstTimeBuyer: false,
    interestRatePct: 4,
    loanTermYears: 30,
    lenderType: 'bank',
    includeMovingCost: false,
    movingCost: 0,
  }
  const judgeFor =
    (p: BuyerProfile): Judge =>
    (_c, a) =>
      computeNeed(policy, p, GANGNAM, a.latestPrice, a.exclusiveArea)

  it('C-12 2주택+(대출 0) → 필요 자금 = 가격 + 부대비용으로 판정', () => {
    const multi = { ...base, houseCount: 2 as const }
    const need = computeNeed(policy, multi, GANGNAM, 87000, 84.97)
    expect(need.loan.available).toBe(0)
    const seedEnough = Math.ceil(need.needWon / MAN)
    const c = complex([area({ id: 1 })])
    expect(viewComplex(c, judgeFor({ ...multi, seedMoney: seedEnough })).inBudget).toBe(true)
    expect(viewComplex(c, judgeFor({ ...multi, seedMoney: 87000 })).inBudget).toBe(false) // 가격만큼으로는 부족
  })

  it('판정 숫자 = 최근 1건 가격으로 계산한 필요 자금(시트와 같은 값)', () => {
    const p = { ...base, seedMoney: 50000 }
    const v = viewComplex(complex([area({ id: 1, latestPrice: 87000 })]), judgeFor(p))
    expect(v.need?.price).toBe(87000)
    expect(v.need?.needWon).toBe(computeNeed(policy, p, GANGNAM, 87000, 84.97).needWon)
  })
})

describe('visibleViews', () => {
  const views = [
    viewComplex(complex([area({ id: 1 })], { id: 1 }), fakeJudge({ 1: 0 })),
    viewComplex(complex([area({ id: 2 })], { id: 2 }), fakeJudge({ 2: -1 })),
    viewComplex(complex([area({ id: 3, latestPrice: null, latestDate: null })], { id: 3 }), fakeJudge({})),
  ]
  it('토글 ON → 예산 안 단지만', () => {
    expect(visibleViews(views, true).map((v) => v.complex.id)).toEqual([1])
  })
  it('토글 OFF → 전체(거래 없음 포함)', () => {
    expect(visibleViews(views, false).map((v) => v.complex.id)).toEqual([1, 2, 3])
  })
  it('조건 미입력(inBudget null)은 토글 ON 이면 모두 숨김', () => {
    const v = viewComplex(complex([area({ id: 1 })]), null)
    expect(visibleViews([v], true)).toEqual([])
  })
})

describe('표시 도우미', () => {
  it('pyeongOf: 공급 112.4㎡ → 34평', () => expect(pyeongOf(112.4)).toBe(34))
  it('markerAreaLabel: 공급 있으면 평, 없으면 전용㎡', () => {
    expect(markerAreaLabel(area({ id: 1, supplyArea: 112.4 }))).toBe('34평')
    expect(markerAreaLabel(area({ id: 1, exclusiveArea: 84.97 }))).toBe('전용 85㎡')
  })
  it.each([
    ['2020-05-01', null, 2026, 7], // Q12: 2020년 승인 → 2026년 7년차
    [null, 2008, 2026, 19],
    ['2026-01-10', null, 2026, 1],
    [null, null, 2026, null],
    ['2027-01-01', null, 2026, null], // 미래 연도는 표시 안 함
  ])('ageYears(%s, %s, %i) → %s', (approved, build, year, expected) => {
    expect(ageYears(approved, build, year)).toBe(expected)
  })
  it('formatTradeDate: 올해는 월.일, 지난해는 연.월.일', () => {
    expect(formatTradeDate('2026-10-24', 2026)).toBe('10.24')
    expect(formatTradeDate('2025-03-12', 2026)).toBe('2025.03.12')
  })
})
