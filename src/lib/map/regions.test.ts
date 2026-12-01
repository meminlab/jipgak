import { describe, expect, it } from 'vitest'
import { boundsOf, countMissingCoords, groupRegions, regionAddress, shortSido, uniqueUmds, type SigunguRow } from './regions'

function row(code: string, sido: string, sigungu: string, over: Partial<SigunguRow> = {}): SigunguRow {
  return { code, sido_name: sido, sigungu_name: sigungu, is_capital_area: true, is_active: true, is_collected: true, ...over }
}

describe('groupRegions', () => {
  it('시·도는 코드 순, 시·군·구는 가나다순, 폐지·비수집 코드는 뺀다', () => {
    const r = groupRegions([
      row('41135', '경기도', '성남시 분당구'),
      row('11680', '서울특별시', '강남구'),
      row('28185', '인천광역시', '연수구'),
      row('11110', '서울특별시', '종로구'),
      row('41590', '경기도', '화성시(2026-01-31 폐지)', { is_active: false, is_collected: false }),
      row('41111', '경기도', '수원시 장안구'),
    ])
    expect(r.map((g) => g.short)).toEqual(['서울', '인천', '경기'])
    expect(r[0].sigungus.map((s) => s.name)).toEqual(['강남구', '종로구'])
    expect(r[2].sigungus.map((s) => s.code)).toEqual(['41135', '41111'])
  })
})

describe('shortSido', () => {
  it.each([
    ['서울특별시', '서울'],
    ['인천광역시', '인천'],
    ['경기도', '경기'],
    ['세종특별자치시', '세종'],
  ])('%s → %s', (input, expected) => expect(shortSido(input)).toBe(expected))
})

describe('uniqueUmds', () => {
  it('중복·빈 값을 빼고 가나다순', () => {
    expect(
      uniqueUmds([
        { umd_code: '10300', umd_name: '정자동' },
        { umd_code: '10100', umd_name: '구미동' },
        { umd_code: '10300', umd_name: '정자동' },
        { umd_code: null, umd_name: null },
      ]),
    ).toEqual([
      { code: '10100', name: '구미동' },
      { code: '10300', name: '정자동' },
    ])
  })
})

describe('boundsOf / countMissingCoords', () => {
  const pts = [
    { lat: 37.5, lng: 127.0 },
    { lat: null, lng: null },
    { lat: 37.4, lng: 127.2 },
  ]
  it('좌표 있는 점만으로 경계', () => {
    expect(boundsOf(pts)).toEqual({ sw: { lat: 37.4, lng: 127.0 }, ne: { lat: 37.5, lng: 127.2 } })
  })
  it('좌표가 하나도 없으면 null', () => {
    expect(boundsOf([{ lat: null, lng: null }])).toBeNull()
  })
  it('좌표 없는 단지 수', () => {
    expect(countMissingCoords(pts)).toBe(1)
  })
})

describe('regionAddress', () => {
  it('비어 있는 단계는 뺀다', () => {
    expect(regionAddress('경기도', '성남시 분당구', '정자동')).toBe('경기도 성남시 분당구 정자동')
    expect(regionAddress('서울특별시', '강남구')).toBe('서울특별시 강남구')
  })
})
