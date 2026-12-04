import { describe, expect, it } from 'vitest'
import { ratioPercent, ratioText } from './ratio'

describe('ratioPercent 정수 % 내림 (QA S7-02·S7-08)', () => {
  it('내림(반올림 아님)', () => {
    expect(ratioPercent(199.99)).toBe(199)
    expect(ratioPercent('199.99')).toBe(199)
    expect(ratioPercent(245.37)).toBe(245)
    expect(ratioPercent(18.9)).toBe(18)
    expect(ratioPercent(200)).toBe(200)
    expect(ratioPercent('200.0')).toBe(200)
  })
  it('경계값에서 부동소수 오차 없음', () => {
    for (const v of ['200.99', '1500', '100', '1', '57.99999']) expect(ratioPercent(v)).toBe(Number(v.split('.')[0]))
    expect(ratioPercent(0.1 + 0.2 + 199.7)).toBe(200) // 200.00000000000003
  })
  it('없음·숫자 아님 → null', () => {
    expect(ratioPercent(null)).toBeNull()
    expect(ratioPercent(undefined)).toBeNull()
    expect(ratioPercent('')).toBeNull()
    expect(ratioPercent('abc')).toBeNull()
    expect(ratioPercent(Number.NaN)).toBeNull()
  })
})

describe('ratioText 단지 정보 글자 (QA F7-S)', () => {
  const at = '2026-12-03T00:00:00Z'
  it('S7-01 둘 다', () => {
    expect(ratioText({ floorAreaRatio: 245.37, buildingCoverageRatio: 18.9, ratioCheckedAt: at })).toEqual({
      text: '용적률 245% · 건폐율 18%',
      known: true,
    })
  })
  it('S7-03·S7-04 하나만', () => {
    expect(ratioText({ floorAreaRatio: 245, buildingCoverageRatio: null, ratioCheckedAt: at })?.text).toBe('용적률 245%')
    expect(ratioText({ floorAreaRatio: null, buildingCoverageRatio: 18, ratioCheckedAt: at })?.text).toBe('건폐율 18%')
  })
  it('S7-05 확인했는데 둘 다 없음', () => {
    expect(ratioText({ floorAreaRatio: null, buildingCoverageRatio: null, ratioCheckedAt: at })).toEqual({
      text: '미확인(건축물대장에 값 없음)',
      known: false,
    })
  })
  it('S7-06 조회 전 → null(줄 숨김)', () => {
    expect(ratioText({ floorAreaRatio: null, buildingCoverageRatio: null, ratioCheckedAt: null })).toBeNull()
  })
})
