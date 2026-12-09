// 평형 그룹(BANB-143) 화면 쪽 순수 함수 — QA docs/qa/tc-area-group-v1.md AD·AX·AS
import { describe, expect, it } from 'vitest'
import { allTypeIds, groupOfType, groupScrapDiff, scrappedGroupIds, sumByGroup, tradeTypeLabels } from './areaGroup'
import { areaLabel, groupRangeText, sheetAreaLabel } from './detail/area'
import { markerAreaLabel } from './map/summary'

// 4147 형: 59㎡ {114630 59.99, 37135 60.00} 대표 114630 / 84㎡ {6603 84.98, 59587 84.99} 대표 59587 / 105㎡ {86996}
const groups = [
  { id: 114630, typeIds: [114630, 37135] },
  { id: 59587, typeIds: [6603, 59587] },
  { id: 86996, typeIds: [86996] },
]

describe('그룹 해석 (AX-05·06, AS-01)', () => {
  it('대표가 아닌 타입 id 도 그 그룹', () => {
    expect(groupOfType(groups, 37135)?.id).toBe(114630)
    expect(groupOfType(groups, 6603)?.id).toBe(59587)
    expect(groupOfType(groups, 86996)?.id).toBe(86996)
  })
  it('없는 id·다른 단지 id·null 이면 null(첫 탭은 화면이 정함)', () => {
    expect(groupOfType(groups, 999)).toBeNull()
    expect(groupOfType(groups, null)).toBeNull()
    expect(groupOfType(groups, undefined)).toBeNull()
  })
  it('구성 타입 전부', () => {
    expect(allTypeIds(groups)).toEqual([114630, 37135, 6603, 59587, 86996])
  })
})

describe('거래 수 합 (AV-11, 기본 평형)', () => {
  it('그룹 = 타입별 수의 합, 없는 타입은 0', () => {
    const m = sumByGroup(groups, new Map([[114630, 75], [37135, 44], [59587, 29]]))
    expect(m.get(114630)).toBe(119)
    expect(m.get(59587)).toBe(29)
    expect(m.get(86996)).toBe(0)
  })
})

describe('스크랩 (AS-01~03·07)', () => {
  it('그룹 안 어느 타입이든 저장돼 있으면 저장됨', () => {
    expect(scrappedGroupIds(groups, [37135])).toEqual([114630])
    expect(scrappedGroupIds(groups, [])).toEqual([])
  })
  it('AS-02 저장 안 된 그룹을 담으면 대표 타입 id 1행', () => {
    expect(groupScrapDiff(groups, [], new Set([59587]))).toEqual({ add: [59587], remove: [], after: [59587] })
  })
  it('AS-07 대표 아닌 id(37135)로 저장된 그룹은 그대로 두고 새로 넣지 않음', () => {
    expect(groupScrapDiff(groups, [37135], new Set([114630]))).toEqual({ add: [], remove: [], after: [37135] })
  })
  it('AS-03 해제 = 그룹 안 모든 타입 행 삭제, 다른 그룹은 그대로', () => {
    const d = groupScrapDiff(groups, [37135, 114630, 6603], new Set([59587]))
    expect(d.add).toEqual([])
    expect(d.remove).toEqual([114630, 37135])
    expect(d.after).toEqual([6603])
  })
  it('모두 빼기', () => {
    expect(groupScrapDiff(groups, [37135, 86996], new Set())).toEqual({ add: [], remove: [114630, 37135, 86996], after: [] })
  })
})

describe('표기 (AD-01~04·07~09, AX-03)', () => {
  const g59 = { exclusiveArea: 59.99, exclusiveMax: 60.0, supplyArea: 81.3, supplyMin: 81.3, supplyMax: 81.8, supplySource: 'ledger' as const, typeCount: 2 }

  it('AD-07 범위: 전용 59.99~60.00㎡ · 공급 81.30~81.80㎡ · 타입 2개', () => {
    expect(groupRangeText(g59)).toBe('전용 59.99~60.00㎡ · 공급 81.30~81.80㎡ · 타입 2개')
  })
  it('AD-09 공급 일부만 → 있는 값만(1개면 단일 값), 모두 없으면 공급 미확인', () => {
    expect(groupRangeText({ exclusiveArea: 84.29, exclusiveMax: 84.98, supplyMin: 107.24, supplyMax: 107.24, typeCount: 2 })).toBe(
      '전용 84.29~84.98㎡ · 공급 107.24㎡ · 타입 2개',
    )
    expect(groupRangeText({ exclusiveArea: 74.5, exclusiveMax: 74.9, supplyMin: null, supplyMax: null, typeCount: 2 })).toBe(
      '전용 74.50~74.90㎡ · 공급 미확인 · 타입 2개',
    )
    expect(groupRangeText({ exclusiveArea: 74.5, exclusiveMax: 74.9, supplyMin: null, supplyMax: null, typeCount: 2 }, true)).toContain('공급 확인 중')
  })
  it('AD-08 타입 1개면 범위 없음(지금 표기 그대로)', () => {
    expect(groupRangeText({ exclusiveArea: 84.97, exclusiveMax: 84.97, supplyMin: 112.4, supplyMax: 112.4, typeCount: 1 })).toBeNull()
    const one = { exclusiveArea: 84.8, supplyArea: 112.4, supplySource: 'ledger' as const, typeCount: 1, exclusiveMax: 84.8, supplyMin: 112.4, supplyMax: 112.4 }
    expect(areaLabel(one)).toEqual(areaLabel({ exclusiveArea: 84.8, supplyArea: 112.4, supplySource: 'ledger' }))
    expect(areaLabel(one, false, 'm2')).toEqual(areaLabel({ exclusiveArea: 84.8, supplyArea: 112.4, supplySource: 'ledger' }, false, 'm2'))
  })
  it('AD-02 평 탭 제목 = 대표 공급 81.30 → 25평, 설명 = 범위', () => {
    const l = areaLabel(g59)
    expect(l.title).toBe('25평')
    expect(l.sub).toBe('전용 59.99~60.00㎡ · 공급 81.30~81.80㎡ · 타입 2개')
  })
  it('AD-01 ㎡ 탭 제목 = 최소 전용 버림 59㎡, 공급 없으면 평 모드도 "전용 74㎡"', () => {
    expect(areaLabel(g59, false, 'm2').title).toBe('59㎡')
    expect(areaLabel({ exclusiveArea: 74.5, exclusiveMax: 74.9, supplyArea: null, supplyMin: null, supplyMax: null, supplySource: 'not_found', typeCount: 2 }).title).toBe(
      '전용 74㎡',
    )
  })
  it('AD-01·04 마커: 59.99 → 59㎡ / 25평, 공급 없음 → 전용 74㎡', () => {
    expect(markerAreaLabel({ exclusiveArea: 59.99, supplyArea: 81.3 }, 'm2')).toBe('59㎡')
    expect(markerAreaLabel({ exclusiveArea: 59.99, supplyArea: 81.3 })).toBe('25평')
    expect(markerAreaLabel({ exclusiveArea: 74.5, supplyArea: null })).toBe('전용 74㎡')
  })
  it('요약 시트: 그룹이면 전용 범위, 타입 1개면 지금 표기', () => {
    expect(sheetAreaLabel({ exclusiveArea: 59.99, exclusiveMax: 60.0, supplyArea: 81.3 })).toBe('25평 · 전용 59.99~60.00㎡')
    expect(sheetAreaLabel({ exclusiveArea: 59.99, exclusiveMax: 60.0, supplyArea: 81.3 }, 'm2')).toBe('59.99~60.00㎡ · 공급 81.30㎡ · 25평')
    expect(sheetAreaLabel({ exclusiveArea: 84.8, exclusiveMax: 84.8, supplyArea: 112.4 })).toBe('34평 · 전용 84.80㎡')
  })
  it('AX-03 실거래 표 타입 표기: 타입 2개 이상만, 소수 2자리', () => {
    const types = [
      { id: 114630, exclusiveArea: 59.99 },
      { id: 37135, exclusiveArea: 60 },
      { id: 86996, exclusiveArea: 105.82 },
    ]
    const m = tradeTypeLabels(types, [114630, 37135])
    expect(m?.get(37135)).toBe('전용 60.00')
    expect(m?.get(114630)).toBe('전용 59.99')
    expect(m?.has(86996)).toBe(false)
    expect(tradeTypeLabels(types, [86996])).toBeNull()
  })
})
