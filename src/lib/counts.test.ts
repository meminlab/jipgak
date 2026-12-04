import { describe, expect, it } from 'vitest'
import { ledgerSourceLabel, mergeCounts, usesLedger } from './counts'

const row = (households: number | null, parking: number | null, lh: number | null, lp: number | null) => ({
  households,
  parking_spaces: parking,
  ledger_households: lh,
  ledger_parking_spaces: lp,
})

describe('세대수·주차 합치기 (BANB-123)', () => {
  it('K-apt 가 있으면 K-apt(대장 값이 있어도)', () => {
    expect(mergeCounts(row(1230, 1476, 1200, 1400))).toEqual({ households: 1230, parkingSpaces: 1476, householdsFrom: 'kapt', parkingFrom: 'kapt' })
  })
  it('K-apt 가 없으면 건축물대장', () => {
    expect(mergeCounts(row(null, null, 90, 38))).toEqual({ households: 90, parkingSpaces: 38, householdsFrom: 'ledger', parkingFrom: 'ledger' })
  })
  it('항목마다 따로 고름(세대수 K-apt, 주차 대장)', () => {
    expect(mergeCounts(row(500, null, 480, 410))).toEqual({ households: 500, parkingSpaces: 410, householdsFrom: 'kapt', parkingFrom: 'ledger' })
  })
  it('K-04 세대수 대장, 주차 K-apt', () => {
    expect(mergeCounts(row(null, 1400, 1200, null))).toEqual({ households: 1200, parkingSpaces: 1400, householdsFrom: 'ledger', parkingFrom: 'kapt' })
  })
  it('K-06 K-apt 0 은 없는 것으로 보고 대장 값, 대장도 없으면 K-apt 0 그대로', () => {
    expect(mergeCounts(row(0, 0, 1200, 1300))).toEqual({ households: 1200, parkingSpaces: 1300, householdsFrom: 'ledger', parkingFrom: 'ledger' })
    expect(mergeCounts(row(0, 0, null, null))).toEqual({ households: 0, parkingSpaces: 0, householdsFrom: 'kapt', parkingFrom: 'kapt' })
  })
  it('둘 다 없으면 null', () => {
    expect(mergeCounts(row(null, null, null, null))).toEqual({ households: null, parkingSpaces: null, householdsFrom: null, parkingFrom: null })
  })
  it('K-apt 동기화가 K-apt 칸을 null 로 써도 대장 값이 남아 있으면 그대로 보임', () => {
    // 동기화 전: K-apt 값 / 동기화 뒤(미연결 → K-apt 칸 null): 대장 값
    expect(mergeCounts(row(999, 999, 90, 38)).households).toBe(999)
    expect(mergeCounts(row(null, null, 90, 38)).households).toBe(90)
  })
  it('출처 줄 항목·대장 사용 여부', () => {
    expect(ledgerSourceLabel({ householdsFrom: 'ledger', parkingFrom: 'ledger' })).toBe('세대수·주차 건축물대장')
    expect(ledgerSourceLabel({ householdsFrom: 'ledger', parkingFrom: 'kapt' })).toBe('세대수 건축물대장')
    expect(ledgerSourceLabel({ householdsFrom: null, parkingFrom: 'ledger' })).toBe('주차 건축물대장')
    expect(ledgerSourceLabel({ householdsFrom: 'kapt', parkingFrom: null })).toBeNull()
    expect(usesLedger({ householdsFrom: 'kapt', parkingFrom: 'ledger' })).toBe(true)
    expect(usesLedger({ householdsFrom: 'kapt', parkingFrom: null })).toBe(false)
  })
})
