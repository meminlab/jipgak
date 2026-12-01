import { describe, expect, it } from 'vitest'
import {
  buildRtmsUrl,
  completedHalves,
  halfOfYm,
  HISTORY_TOTAL_CALL_CAP,
  historyMonths,
  monthsOfHalf,
  normalizeTrade,
  seoulDayStartIso,
  taskKey,
  toHistoryRow,
} from './rtms.ts'

describe('백필 월·반기 (BANB-71)', () => {
  it('2019-12 → 2006-01, 168개월', () => {
    const m = historyMonths()
    expect(m).toHaveLength(168)
    expect(m[0]).toBe('201912')
    expect(m.at(-1)).toBe('200601')
  })

  it('83개 시군구 × 168개월 = 13,944건이 전체 호출 상한(14,000) 안', () => {
    expect(83 * historyMonths().length).toBe(13_944)
    expect(83 * historyMonths().length).toBeLessThanOrEqual(HISTORY_TOTAL_CALL_CAP)
  })

  it('반기 번호는 DB half_of 와 같은 규칙 (D-53·D-59)', () => {
    expect(halfOfYm('200601')).toBe(0)
    expect(halfOfYm('201306')).toBe(14)
    expect(halfOfYm('201307')).toBe(15)
    expect(halfOfYm('201912')).toBe(27)
    expect(monthsOfHalf(27)).toEqual(['201907', '201908', '201909', '201910', '201911', '201912'])
    expect(monthsOfHalf(0)[0]).toBe('200601')
  })

  it('모든 시군구 × 6개월이 끝난 반기만 마감 대상, 이미 마감한 반기는 제외', () => {
    const codes = ['11680', '11650']
    const done = new Set<string>()
    for (const ym of monthsOfHalf(27)) for (const c of codes) done.add(taskKey(c, ym))
    for (const ym of monthsOfHalf(26).slice(0, 5)) for (const c of codes) done.add(taskKey(c, ym))
    expect(completedHalves(codes, done, new Set())).toEqual([27])
    expect(completedHalves(codes, done, new Set([27]))).toEqual([])
    done.add(taskKey('11680', '201906'))
    expect(completedHalves(codes, done, new Set([27]))).toEqual([])
    done.add(taskKey('11650', '201906'))
    expect(completedHalves(codes, done, new Set([27]))).toEqual([26])
  })
})

describe('백필 행 변환', () => {
  it('해제 표시는 is_cancelled, 요약에 필요한 값만 보낸다', () => {
    const row = normalizeTrade({
      aptSeq: '11680-1', excluUseAr: '84.97', dealAmount: '120,000', dealYear: '2007', dealMonth: '5', dealDay: '3',
      buildYear: '1979', floor: '3', aptDong: '', cdealType: 'O', cdealDay: '07.06.01',
    })
    expect(row).not.toBeNull()
    expect(toHistoryRow(row!)).toEqual({
      apt_seq: '11680-1', exclusive_area: 84.97, build_year: 1979, contract_date: '2007-05-03',
      price: 120000, floor: 3, dong: null, is_cancelled: true,
    })
  })
})

describe('보조', () => {
  it('서울 0시 = UTC 전날 15시', () => {
    expect(seoulDayStartIso('2026-12-02')).toBe('2026-12-01T15:00:00.000Z')
  })
  it('페이지 크기·주소를 바꿀 수 있다(기본값은 기존과 같음)', () => {
    expect(buildRtmsUrl('k', '11680', '200601', 1)).toContain('numOfRows=1000')
    expect(buildRtmsUrl('k', '11680', '200601', 2, 5000, 'http://mock/x')).toMatch(/^http:\/\/mock\/x\?.*numOfRows=5000/)
  })
})
