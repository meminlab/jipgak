import { describe, expect, it } from 'vitest'
import { contractKindOf, normalizeRent, parseManwon, RENT_ENDPOINT, rentMonths } from './rent.ts'
import { buildRtmsUrl, parseRtmsResponse } from './rtms.ts'

// 2026-12-03 표본 호출(마포구 11440, 2026-11) 응답 형식 그대로. 값은 바꿨다.
const RENT_XML = `<?xml version="1.0" encoding="utf-8" standalone="yes"?><response><header><resultCode>000</resultCode><resultMsg>OK</resultMsg></header><body><items>
<item><aptNm>표본아파트</aptNm><aptSeq>11440-149</aptSeq><buildYear>2003</buildYear><contractTerm> </contractTerm><contractType> </contractType><dealDay>27</dealDay><dealMonth>11</dealMonth><dealYear>2026</dealYear><deposit>25,000</deposit><excluUseAr>84</excluUseAr><floor>4</floor><jibun>439</jibun><monthlyRent>200</monthlyRent><preDeposit> </preDeposit><preMonthlyRent> </preMonthlyRent><roadnm>서강로9길 45</roadnm><sggCd>11440</sggCd><umdNm>창전동</umdNm><useRRRight> </useRRRight></item>
<item><aptNm>표본아파트</aptNm><aptSeq>11440-149</aptSeq><buildYear>2003</buildYear><contractTerm>26.12~28.12</contractTerm><contractType>갱신</contractType><dealDay>3</dealDay><dealMonth>11</dealMonth><dealYear>2026</dealYear><deposit>140,000</deposit><excluUseAr>59.9600</excluUseAr><floor>12</floor><jibun>439</jibun><monthlyRent>0</monthlyRent><preDeposit>130,000</preDeposit><preMonthlyRent>0</preMonthlyRent><sggCd>11440</sggCd><umdNm>창전동</umdNm><useRRRight>사용</useRRRight></item>
</items><numOfRows>1000</numOfRows><pageNo>1</pageNo><totalCount>2</totalCount></body></response>`

describe('RTMSDataSvcAptRent 응답', () => {
  it('매매와 같은 파서로 읽힌다(빈 값은 공백 1칸)', () => {
    const p = parseRtmsResponse(RENT_XML)
    expect(p.ok).toBe(true)
    expect(p.totalCount).toBe(2)
    expect(p.items[0].contractType).toBe(' ')
    expect(p.items[1].deposit).toBe('140,000')
  })

  it('전월세 주소로 URL 을 만든다', () => {
    const url = buildRtmsUrl('k', '11440', '202611', 1, 1000, RENT_ENDPOINT)
    expect(url.startsWith('https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent?')).toBe(true)
    expect(url).toContain('LAWD_CD=11440')
    expect(url).toContain('DEAL_YMD=202611')
  })
})

describe('parseManwon', () => {
  it('쉼표·공백을 지우고 0 도 받는다', () => {
    expect(parseManwon('140,000')).toBe(140000)
    expect(parseManwon(' 0 ')).toBe(0)
    expect(parseManwon('1,250')).toBe(1250)
  })
  it('숫자가 아니면 null', () => {
    expect(parseManwon('')).toBeNull()
    expect(parseManwon(' ')).toBeNull()
    expect(parseManwon('-100')).toBeNull()
    expect(parseManwon(undefined)).toBeNull()
  })
})

describe('contractKindOf (Q11: 앞뒤 공백 정리 후 판정)', () => {
  it.each([
    [' ', 0],
    ['', 0],
    [undefined, 0],
    ['신규', 1],
    ['갱신', 2],
    [' 갱신 ', 2],
    ['갱신(묵시)', 9],
  ] as const)('%j → %i', (raw, kind) => {
    expect(contractKindOf(raw)).toBe(kind)
  })
})

describe('normalizeRent', () => {
  const [wolse, jeonse] = parseRtmsResponse(RENT_XML).items

  it('월세 거래: 보증금 쉼표 제거, 계약구분 빈 값 = 0', () => {
    expect(normalizeRent(wolse)).toEqual({
      apt_seq: '11440-149',
      exclusive_area: 84,
      contract_date: '2026-11-27',
      deposit: 25000,
      monthly_rent: 200,
      contract_kind: 0,
      contract_type_raw: '',
    })
  })

  it('전세 갱신 거래: 월세 0, 계약구분 2, 전용면적 0.01㎡ 반올림', () => {
    expect(normalizeRent(jeonse)).toMatchObject({
      exclusive_area: 59.96,
      contract_date: '2026-11-03',
      deposit: 140000,
      monthly_rent: 0,
      contract_kind: 2,
      contract_type_raw: '갱신',
    })
  })

  it('필수값이 없거나 보증금·월세가 모두 0 이면 버린다', () => {
    expect(normalizeRent({ ...wolse, aptSeq: ' ' })).toBeNull()
    expect(normalizeRent({ ...wolse, excluUseAr: '' })).toBeNull()
    expect(normalizeRent({ ...wolse, dealDay: '31', dealMonth: '11' })).toBeNull() // 11/31 없음
    expect(normalizeRent({ ...wolse, deposit: ' ' })).toBeNull()
    expect(normalizeRent({ ...wolse, monthlyRent: undefined as unknown as string })).toBeNull()
    expect(normalizeRent({ ...wolse, deposit: '0', monthlyRent: '0' })).toBeNull()
  })

  it('보증금 0 월세는 받는다', () => {
    expect(normalizeRent({ ...wolse, deposit: '0', monthlyRent: '150' })).toMatchObject({ deposit: 0, monthly_rent: 150 })
  })
})

describe('rentMonths', () => {
  it('최초 적재 = 이번 달 포함 7개월, 일일 갱신 = 3개월', () => {
    expect(rentMonths('2026-12-03', 'rent_backfill')).toEqual([
      '202612', '202611', '202610', '202609', '202608', '202607', '202606',
    ])
    expect(rentMonths('2027-01-01', 'rent_daily')).toEqual(['202701', '202612', '202611'])
  })
})
