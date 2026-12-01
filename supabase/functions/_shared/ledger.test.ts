import { describe, expect, it } from 'vitest'
import { LEDGER_JAMSIL_ELS_XML } from './__fixtures__/ledger-jamsil-els.ts'
import {
  allExactlyCovered,
  assignSupply,
  buildLedgerUrl,
  isResidentialCommon,
  type LedgerRow,
  ledgerTarget,
  matchGroup,
  pagePlan,
  parseLedgerXml,
  remainingLedgerCalls,
  supplyGroups,
  toCm2,
  unitAreas,
} from './ledger.ts'

const row = (pk: string, exclusive: boolean, main: boolean, etc: string, area: number, purpose = '아파트'): LedgerRow => ({
  pk,
  exclusive,
  main,
  purpose,
  etc,
  areaCm2: area,
})

describe('조회 키', () => {
  const base = { sigungu_code: '11710', umd_code: '10100', jibun: '19', bonbun: 19, bubun: 0 }
  it('본번·부번 4자리', () => {
    expect(ledgerTarget(base)).toEqual({ sigunguCd: '11710', bjdongCd: '10100', platGbCd: '0', bun: '0019', ji: '0000' })
    expect(ledgerTarget({ ...base, jibun: '20-43', bonbun: 20, bubun: 43 })).toMatchObject({ bun: '0020', ji: '0043' })
  })
  it('산 번지', () => {
    expect(ledgerTarget({ ...base, jibun: '산 12', bonbun: 12 })).toMatchObject({ platGbCd: '1', bun: '0012' })
  })
  it('D-19 블록 지번(본번 0·없음) → 조회 안 함', () => {
    expect(ledgerTarget({ ...base, jibun: '가-1', bonbun: 0 })).toBe('block_jibun')
    expect(ledgerTarget({ ...base, bonbun: null })).toBe('block_jibun')
    expect(ledgerTarget({ ...base, umd_code: null })).toBe('no_address')
  })
  it('URL: 키는 한 번만 인코딩, 100행', () => {
    const t = ledgerTarget(base)
    if (typeof t === 'string') throw new Error('target')
    const u = new URL(buildLedgerUrl('a%2Bb', t, 3))
    expect(u.searchParams.get('serviceKey')).toBe('a+b')
    expect(u.searchParams.get('numOfRows')).toBe('100')
    expect(u.searchParams.get('pageNo')).toBe('3')
  })
})

describe('응답 해석', () => {
  it('실제 응답(잠실엘스 1쪽 앞 35행)', () => {
    const p = parseLedgerXml(LEDGER_JAMSIL_ELS_XML)
    if (!p.ok) throw new Error('parse')
    expect(p.total).toBe(39746)
    expect(p.rows).toHaveLength(35)
    expect(p.rows[3]).toEqual(row('10251100213745', true, true, '아파트', 5996))
  })

  it('오류 분류: 빈 본문·503 → transient, 22 → quota, 30 → auth', () => {
    expect(parseLedgerXml('', 200)).toMatchObject({ ok: false, kind: 'transient' })
    expect(parseLedgerXml('<html/>', 503)).toMatchObject({ ok: false, kind: 'transient' })
    const gw = (c: string) =>
      `<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>X</returnAuthMsg><returnReasonCode>${c}</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`
    expect(parseLedgerXml(gw('22'))).toMatchObject({ ok: false, kind: 'quota' })
    expect(parseLedgerXml(gw('30'))).toMatchObject({ ok: false, kind: 'auth' })
    expect(parseLedgerXml(gw('04'))).toMatchObject({ ok: false, kind: 'transient' })
    expect(parseLedgerXml(gw('99'))).toMatchObject({ ok: false, kind: 'fatal' })
  })

  it('면적 → 0.01㎡ 정수', () => {
    expect(toCm2('84.8')).toBe(8480)
    expect(toCm2('0.06')).toBe(6)
    expect(toCm2('119.93')).toBe(11993)
    expect(toCm2('84.975')).toBe(8498)
    expect(toCm2('')).toBeNull()
  })
})

describe('공급면적 = 전유 + 주거공용 (확정 규칙)', () => {
  it('주건축물 공용(계단실·승강기·벽체)만 더하고, 부속건축물(주차장·관리동)은 뺀다', () => {
    const p = parseLedgerXml(LEDGER_JAMSIL_ELS_XML)
    if (!p.ok) throw new Error('parse')
    const units = unitAreas(p.rows)
    expect(units.size).toBe(5)
    // 102동 301호: 59.96 + 19.46(계단실,승강기) + 5.35(벽체) = 84.77
    expect(units.get('10251100213745')).toEqual({ exclusive: 5996, supply: 8477 })
    // 130동 2401호: 84.80 + 20.36 + 6.36 = 111.52 (공개 단지 정보의 공급 111.52㎡와 같음)
    expect(units.get('10251100214040')).toEqual({ exclusive: 8480, supply: 11152 })
    // 162동 1904호: 84.97 + 18.02 + 6.48 = 109.47
    expect(units.get('10251100214548')).toEqual({ exclusive: 8497, supply: 10947 })
  })

  it('주건축물이라도 주차·기계·관리 같은 기타공용 낱말이면 뺀다', () => {
    expect(isResidentialCommon(row('a', false, true, '계단실,승강기,홀,벽체', 1))).toBe(true)
    expect(isResidentialCommon(row('a', false, true, '벽체,발코니초과', 1))).toBe(true)
    expect(isResidentialCommon(row('a', false, true, '지하주차장', 1))).toBe(false)
    expect(isResidentialCommon(row('a', false, true, '관리사무소,MDF실', 1))).toBe(false)
    expect(isResidentialCommon(row('a', false, false, '계단실', 1))).toBe(false)
  })

  it('주거공용 낱말이 섞인 줄은 넣는다(도시형생활주택), 주용도가 부대시설인 주건축물 계단실도 넣는다(성원5)', () => {
    expect(isResidentialCommon(row('a', false, true, '아파트(도시형생활주택)(계단,복도,승강기홀,주민공동시설)', 1))).toBe(true)
    expect(isResidentialCommon(row('a', false, true, '아파트(도시형생활주택)(펌프실,저수조,전기실,MDF실)', 1))).toBe(false)
    expect(isResidentialCommon(row('a', false, true, '계단실', 1, '부대시설'))).toBe(true)
    expect(isResidentialCommon(row('a', false, true, '계단실,승강기,홀', 1, '기타제2종근린생활시설'))).toBe(false)
  })

  it('주거용 전유가 없는 호실(근린생활시설)은 뺀다', () => {
    const u = unitAreas([row('s', true, true, '소매점', 3000, '제2종근린생활시설'), row('s', false, true, '계단실', 500)])
    expect(u.size).toBe(0)
  })

  it('같은 전용끼리 최빈값(쪽 경계에서 잘린 호실 무시), 동률이면 큰 값', () => {
    const g = supplyGroups([
      { exclusive: 8480, supply: 11152 },
      { exclusive: 8480, supply: 11152 },
      { exclusive: 8480, supply: 10516 }, // 벽체 행이 다음 쪽으로 잘린 호실
      { exclusive: 5996, supply: 8475 },
      { exclusive: 5996, supply: 8477 },
    ])
    expect(g).toEqual([
      { exclusive: 5996, supply: 8477, units: 2, votes: 1 },
      { exclusive: 8480, supply: 11152, units: 3, votes: 2 },
    ])
  })
})

describe('평형 연결 (±0.5㎡)', () => {
  const groups = [
    { exclusive: 8480, supply: 11152, units: 30, votes: 30 },
    { exclusive: 8488, supply: 10929, units: 6, votes: 6 },
    { exclusive: 8497, supply: 10947, units: 8, votes: 8 },
  ]
  it('가장 가까운 묶음', () => {
    expect(matchGroup(8480, groups)?.supply).toBe(11152)
    expect(matchGroup(8498, groups)?.supply).toBe(10947)
    expect(matchGroup(8530, groups)?.supply).toBe(10947) // 0.33 차이
    expect(matchGroup(8548, groups)).toBeNull() // 0.51 차이
  })
  it('공급 ≤ 전용(주거공용 0)은 믿지 않는다', () => {
    expect(matchGroup(6000, [{ exclusive: 6000, supply: 6000, units: 1, votes: 1 }])).toBeNull()
  })
  it('assignSupply: 못 찾은 평형은 null(not_found)', () => {
    expect(
      assignSupply(
        [
          { id: 1, exclusiveCm2: 8480 },
          { id: 2, exclusiveCm2: 11993 },
        ],
        groups,
      ),
    ).toEqual([
      { id: 1, supplyCm2: 11152 },
      { id: 2, supplyCm2: null },
    ])
  })
  it('모든 평형에 정확한 묶음(호실 2개 이상)이 있으면 더 안 받는다', () => {
    expect(allExactlyCovered([8480, 8497], groups)).toBe(true)
    expect(allExactlyCovered([8480, 8498], groups)).toBe(false)
    expect(allExactlyCovered([8480], [{ exclusive: 8480, supply: 11152, units: 1, votes: 1 }])).toBe(false)
  })
})

describe('쪽 고르기·하루 상한', () => {
  it('10쪽 이하는 전부, 넘으면 고르게 10쪽', () => {
    expect(pagePlan(0)).toEqual([1])
    expect(pagePlan(350)).toEqual([1, 2, 3, 4])
    const p = pagePlan(39746)
    expect(p).toHaveLength(10)
    expect(p[0]).toBe(1)
    expect(p[9]).toBe(398)
    expect(new Set(p).size).toBe(10)
  })
  it('오늘 쓴 호출 합으로 남은 수', () => {
    expect(remainingLedgerCalls([{ calls: 10 }, { calls: 5 }, null, {}], 100)).toBe(85)
    expect(remainingLedgerCalls([{ calls: 120 }], 100)).toBe(0)
  })
})
