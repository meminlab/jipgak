/**
 * 규제지역·토허 판정(QA docs/qa/tc-regulation-layer-v1.md P·B·D 케이스, BANB-105 R1).
 * 실제 데이터 케이스는 마이그레이션 JSON(20261210000000_regulation_lists.sql)을 그대로 읽는다.
 */
import { describe, expect, it, vi } from 'vitest'
import { currentPolicy, currentRows, seedPolicy } from './calc/__fixtures__/seedPolicy'
import { computeLoan, type BuyerProfile } from './calc/engine'
import { buildPolicy, regionOf, type PolicyRuleRow } from './calc/policy'
import type { SidoGroup } from './map/regions'
import {
  describeCodes,
  hasCheckingZone,
  isRegulatedCode,
  kstToday,
  landPermitOf,
  parseZones,
  regionSummary,
  regulationBadges,
  regulationOf,
  type Regulation,
} from './regulation'

const silent = () => undefined
const REG = regulationOf(currentPolicy(), silent)!

function fake(regulated: string[], zones: { codes: string[]; from: string; to: string; name?: string }[]): Regulation {
  return {
    regulatedCodes: new Set(regulated),
    zones: zones.map((z) => ({ name: z.name ?? '', designator: null, sourceUrl: null, ...z })),
    regulatedSourceUrl: null,
    landPermitSourceUrl: null,
    checkedOn: null,
  }
}

const SEOUL = Array.from({ length: 25 }, (_, i) => i) // 개수만 확인용
const GYEONGGI_12 = ['41290', '41210', '41131', '41133', '41135', '41111', '41115', '41117', '41173', '41430', '41450', '41465']

describe('P-D 데이터(마이그레이션 JSON)', () => {
  it('P-D01 규제지역 40곳, 41597 포함, pending 비움', () => {
    expect(REG.regulatedCodes.size).toBe(40)
    expect(REG.regulatedCodes.has('41597')).toBe(true)
    const row = currentRows().find((r) => r.key === 'region.regulated_sigungu')!
    expect((row.value as { pending: unknown[] }).pending).toEqual([])
    expect(row.verified).toBe(false)
    expect(row.checked_on).toBe('2026-12-03')
  })

  it('P-D02 토허 2묶음: A 37곳(서울 25 + 경기 12) ~2026-12-31, B 3곳 2026-07-05~2027-12-31', () => {
    const [a, b] = REG.zones
    expect(REG.zones).toHaveLength(2)
    expect(a.codes).toHaveLength(37)
    expect(a.codes.filter((c) => c.startsWith('11'))).toHaveLength(SEOUL.length)
    expect(a.codes.filter((c) => c.startsWith('41')).sort()).toEqual([...GYEONGGI_12].sort())
    expect([a.from, a.to, a.designator]).toEqual(['2025-10-20', '2026-12-31', '국토교통부'])
    expect([...b.codes].sort()).toEqual(['41310', '41463', '41597'])
    expect([b.from, b.to, b.designator]).toEqual(['2026-07-05', '2027-12-31', '경기도'])
    expect(REG.zones.every((z) => z.sourceUrl?.startsWith('https://'))).toBe(true)
  })

  it('P-D03 2026-12-03 기준 규제 40곳 = 토허(A∪B) 40곳', () => {
    const permit = new Set(REG.zones.flatMap((z) => z.codes))
    expect(permit.size).toBe(40)
    expect([...permit].sort()).toEqual([...REG.regulatedCodes].sort())
  })

  it('P-D06 확인일 = 두 키 checked_on 중 늦은 날, 한쪽 null 이면 다른 쪽, 둘 다 null 이면 null', () => {
    expect(REG.checkedOn).toBe('2026-12-03')
    const patch = (reg: string | null, land: string | null) =>
      currentRows().map((r) =>
        r.key === 'region.regulated_sigungu' ? { ...r, checked_on: reg } : r.key === 'region.land_permit_sigungu' ? { ...r, checked_on: land } : r,
      )
    const of = (rows: PolicyRuleRow[]) => regulationOf(buildPolicy(rows, '2026-12-03'), silent)!.checkedOn
    expect(of(patch('2026-11-19', '2026-12-05'))).toBe('2026-12-05')
    expect(of(patch('2026-12-07', '2026-12-05'))).toBe('2026-12-07')
    expect(of(patch(null, '2026-12-05'))).toBe('2026-12-05')
    expect(of(patch('2026-11-19', null))).toBe('2026-11-19')
    expect(of(patch(null, null))).toBeNull()
  })

  it('출처 URL: 규제지역·토허 행 source_url 을 읽는다', () => {
    expect(REG.regulatedSourceUrl).toMatch(/^https:\/\//)
    expect(REG.landPermitSourceUrl).toMatch(/^https:\/\//)
  })
})

describe('P-R 규제지역 판정', () => {
  it.each([
    ['P-R01 강남구', '11680', true],
    ['P-R02 화성 동탄구', '41597', true],
    ['P-R03 용인 기흥', '41463', true],
    ['P-R03 구리', '41310', true],
    ['P-R04 수원 권선', '41113', false],
    ['P-R05 화성시 옛 코드', '41590', false],
  ])('%s', (_id, code, expected) => {
    expect(isRegulatedCode(REG, code)).toBe(expected)
  })

  it('P-R06 빈 문자열·null·없는 코드·설정값 없음 → 아님, 오류 없음', () => {
    expect(isRegulatedCode(REG, '')).toBe(false)
    expect(isRegulatedCode(REG, null)).toBe(false)
    expect(isRegulatedCode(REG, undefined)).toBe(false)
    expect(isRegulatedCode(REG, '99999')).toBe(false)
    expect(isRegulatedCode(null, '11680')).toBe(false)
  })
})

describe('P-L 토허 상태 판정(오늘 주입)', () => {
  it.each([
    ['P-L01', '11680', '2026-12-03', 'active'],
    ['P-L02 from 당일', '11680', '2025-10-20', 'active'],
    ['P-L03 시작 전', '11680', '2025-10-19', 'none'],
    ['P-L04 to 당일', '11680', '2026-12-31', 'active'],
    ['P-L05 기한 지남', '11680', '2027-01-01', 'checking'],
    ['P-L06 B 시작 전날', '41597', '2026-07-04', 'none'],
    ['P-L07 B from 당일', '41597', '2026-07-05', 'active'],
    ['P-L08 B to 당일', '41597', '2027-12-31', 'active'],
    ['P-L08 B 기한 지남', '41597', '2028-01-01', 'checking'],
    ['P-L09 목록에 없음', '41113', '2026-12-03', 'none'],
  ])('%s', (_id, code, today, expected) => {
    expect(landPermitOf(REG, code, today).status).toBe(expected)
  })

  it('가짜 묶음 X 로도 같은 경계', () => {
    const x = fake([], [{ codes: ['99999'], from: '2026-07-05', to: '2027-12-31' }])
    expect(landPermitOf(x, '99999', '2026-07-04').status).toBe('none')
    expect(landPermitOf(x, '99999', '2026-07-05').status).toBe('active')
    expect(landPermitOf(x, '99999', '2027-12-31').status).toBe('active')
    expect(landPermitOf(x, '99999', '2028-01-01').status).toBe('checking')
  })

  it('P-L10 지난 묶음 + 지정 중 묶음 → 지정 중', () => {
    const x = fake([], [
      { codes: ['99999'], from: '2025-10-20', to: '2026-12-31' },
      { codes: ['99999'], from: '2026-07-05', to: '2027-12-31' },
    ])
    const r = landPermitOf(x, '99999', '2027-01-01')
    expect(r.status).toBe('active')
    expect(r.zones.map((z) => z.to)).toEqual(['2027-12-31'])
  })

  it('P-L11 지난 묶음 + 시작 전 묶음만 → 확인 중(Q3)', () => {
    const x = fake([], [
      { codes: ['99999'], from: '2025-10-20', to: '2026-12-31' },
      { codes: ['99999'], from: '2027-03-01', to: '2027-12-31' },
    ])
    expect(landPermitOf(x, '99999', '2027-01-15').status).toBe('checking')
  })

  it('P-L12 두 묶음 모두 지정 중 → 배지 한 번', () => {
    const x = fake([], [
      { codes: ['99999'], from: '2026-01-01', to: '2026-12-31' },
      { codes: ['99999'], from: '2026-07-05', to: '2027-12-31' },
    ])
    expect(landPermitOf(x, '99999', '2026-12-03').status).toBe('active')
    expect(regulationBadges(x, '99999', '2026-12-03')).toEqual([{ kind: 'landPermit', label: '토지거래허가' }])
  })

  it('P-L13 zones 빈 배열·키 없음·깨진 형태 → 빈 목록, 오류 없음', () => {
    expect(parseZones({ zones: [] })).toEqual([])
    expect(parseZones(undefined)).toEqual([])
    expect(parseZones(null)).toEqual([])
    expect(parseZones('abc')).toEqual([])
    expect(parseZones({ zones: 'x' })).toEqual([])
    expect(regulationOf(seedPolicy('2026-12-03'), silent)!.zones).toEqual([]) // 토허 키가 없는 DB(마이그레이션 전)
  })

  it('P-L14 from·to 가 없거나 형식이 틀린 묶음은 무시 + 경고(Q4)', () => {
    const warn = vi.fn()
    const zones = parseZones(
      {
        zones: [
          { codes: ['1'], to: '2026-12-31' },
          { codes: ['2'], from: '2026/01/01', to: '2026-12-31' },
          { codes: ['3'], from: '2026-02-30', to: '2026-12-31' },
          { codes: ['4'], from: '2027-01-01', to: '2026-12-31' },
          { codes: 'x', from: '2026-01-01', to: '2026-12-31' },
          null,
          { codes: ['ok'], from: '2026-01-01', to: '2026-12-31', name: '정상' },
        ],
      },
      warn,
    )
    expect(zones.map((z) => z.codes[0])).toEqual(['ok'])
    expect(warn).toHaveBeenCalledTimes(6)
  })
})

describe('P-T 오늘 = KST(기기 시간대 무관)', () => {
  it('P-T01·T02', () => {
    const t1 = kstToday(new Date('2026-12-31T14:59:59Z'))
    const t2 = kstToday(new Date('2026-12-31T15:00:00Z'))
    expect(t1).toBe('2026-12-31')
    expect(t2).toBe('2027-01-01')
    expect(landPermitOf(REG, '11680', t1).status).toBe('active')
    expect(landPermitOf(REG, '11680', t2).status).toBe('checking')
  })
  // P-T03: kstToday 는 getTime()(UTC 기준 epoch)만 쓰므로 기기 시간대 설정과 무관하다.
})

describe('P-C 동탄 대출 계산 회귀', () => {
  const policy = currentPolicy()
  const profile: BuyerProfile = {
    seedMoney: null,
    annualIncome: 20000,
    existingAnnualDebt: 0,
    houseCount: 0,
    isFirstTimeBuyer: false,
    interestRatePct: 4.0,
    loanTermYears: 30,
    lenderType: 'bank',
    includeMovingCost: false,
    movingCost: 0,
  }

  it('P-C01 regionOf(41597) = 수도권·규제', () => {
    expect(regionOf(policy, '41597', true)).toEqual({ isCapital: true, isRegulated: true })
    expect(regionOf(seedPolicy('2026-12-03'), '41597', true).isRegulated).toBe(false) // 수정 전 값
  })

  it('P-C02 LTV 40% → 20,000만(수정 전 70% → 35,000만)', () => {
    expect(computeLoan(policy, profile, regionOf(policy, '41597', true), 50000).ltv).toBe(20000)
    const before = seedPolicy('2026-12-03')
    expect(computeLoan(before, profile, regionOf(before, '41597', true), 50000).ltv).toBe(35000)
  })

  it('P-C03 생애최초 70% → 35,000만', () => {
    expect(computeLoan(policy, { ...profile, isFirstTimeBuyer: true }, regionOf(policy, '41597', true), 50000).ltv).toBe(35000)
  })
})

describe('B 배지', () => {
  it.each([
    ['B-01 강남 규제+토허', '11680', '2026-12-03', ['투기과열·조정', '토지거래허가']],
    ['B-04 서울 2027-01-01 목록 미갱신', '11680', '2027-01-01', ['투기과열·조정', '토지거래허가 확인 중']],
    ['B-05 수원 권선', '41113', '2026-12-03', []],
    ['B-06 동탄', '41597', '2026-12-03', ['투기과열·조정', '토지거래허가']],
  ])('%s', (_id, code, today, labels) => {
    expect(regulationBadges(REG, code, today).map((b) => b.label)).toEqual(labels)
  })

  it('B-02 규제만 / B-03 토허만(가짜 데이터)', () => {
    const x = fake(['10001'], [{ codes: ['10002'], from: '2026-01-01', to: '2026-12-31' }])
    expect(regulationBadges(x, '10001', '2026-12-03').map((b) => b.kind)).toEqual(['regulated'])
    expect(regulationBadges(x, '10002', '2026-12-03').map((b) => b.kind)).toEqual(['landPermit'])
  })

  it('B-12 설정값을 못 읽음 → 배지 없음', () => {
    expect(regulationOf(null)).toBeNull()
    expect(regulationBadges(null, '11680', '2026-12-03')).toEqual([])
  })
})

describe('D 날짜 경계(A 묶음 목록을 안 바꿨을 때)', () => {
  it('D-01 2026-12-31: 40곳 모두 지정 중, 확인 중 없음', () => {
    const codes = new Set(REG.zones.flatMap((z) => z.codes))
    expect([...codes].every((c) => landPermitOf(REG, c, '2026-12-31').status === 'active')).toBe(true)
    expect(hasCheckingZone(REG, '2026-12-31')).toBe(false)
  })

  it('D-02·D-03 2027-01-01: A 37곳 확인 중, B 3곳 지정 중, 규제지역은 그대로', () => {
    const [a, b] = REG.zones
    expect(a.codes.every((c) => landPermitOf(REG, c, '2027-01-01').status === 'checking')).toBe(true)
    expect(b.codes.every((c) => landPermitOf(REG, c, '2027-01-01').status === 'active')).toBe(true)
    expect(hasCheckingZone(REG, '2027-01-01')).toBe(true)
    expect([...a.codes, ...b.codes].every((c) => isRegulatedCode(REG, c))).toBe(true)
  })
})

describe('지도 ⓘ 지역 카드(데이터로 만든 설명)', () => {
  const groups: SidoGroup[] = [
    { name: '서울특별시', short: '서울', sigungus: [{ code: '11110', name: '종로구' }, { code: '11140', name: '중구' }] },
    {
      name: '경기도',
      short: '경기',
      sigungus: [
        { code: '41290', name: '과천시' },
        { code: '41210', name: '광명시' },
        { code: '41310', name: '구리시' },
        { code: '41113', name: '수원시 권선구' },
        { code: '41597', name: '화성시 동탄구' },
      ],
    },
  ]

  it('시·도를 다 덮으면 전역, 아니면 이름 3개 + 외 N곳, 모르는 코드는 기타', () => {
    expect(describeCodes(['11110', '11140', '41290', '41210', '41310', '41597'], groups)).toBe(
      '서울 전역 2곳 · 경기 4곳(과천시·광명시·구리시 외 1곳)',
    )
    expect(describeCodes(['41290', '41597', '99999'], groups)).toBe('경기 2곳(과천시·화성시 동탄구) · 기타 1곳')
  })

  it('Q6 묶음별 기간 요약: 시작 전 묶음은 빼고, 지난 묶음은 확인 중', () => {
    const s = regionSummary(REG, '2026-12-03', groups)
    expect(s.regulated?.count).toBe(40)
    expect(s.landPermit?.count).toBe(40)
    expect(s.landPermit?.zones.map((z) => [z.count, z.to, z.status])).toEqual([
      [37, '2026-12-31', 'active'],
      [3, '2027-12-31', 'active'],
    ])
    expect(regionSummary(REG, '2027-01-01', groups).landPermit?.zones.map((z) => z.status)).toEqual(['checking', 'active'])
    expect(regionSummary(REG, '2026-07-04', groups).landPermit?.zones).toHaveLength(1) // B 시작 전
    expect(regionSummary(null, '2026-12-03', groups)).toEqual({ regulated: null, landPermit: null })
  })
})
