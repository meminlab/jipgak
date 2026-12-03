import { describe, expect, it } from 'vitest'
import {
  buildKaptUrl,
  KAPT_LIST_PATH,
  kaptRunId,
  kaptRunStartUtc,
  normalizeKaptHeating,
  normalizeKaptInfo,
  normalizeKaptList,
  parseKaptJibun,
  parseKaptResponse,
  parseYmd,
  positiveInt,
  redactSecrets,
  remainingDailyCalls,
} from './kapt.ts'

// 실제 응답(2026-12-01)에서 줄인 표본
const LIST_JSON = JSON.stringify({
  response: {
    body: {
      items: [
        { kaptCode: 'A13583507', kaptName: '은마', bjdCode: '1168010600', as1: '서울특별시', as2: '강남구', as3: '대치동', as4: null },
        { kaptCode: 'A99999999', kaptName: '다른구', bjdCode: '1165010100', as1: '서울특별시', as2: '서초구', as3: '서초동', as4: null },
        { kaptCode: '', kaptName: '코드없음', bjdCode: '1168010600' },
      ],
      numOfRows: 1000,
      pageNo: 1,
      totalCount: 3,
    },
    header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
  },
})

const BASIC_ITEM = {
  kaptCode: 'A13583507',
  kaptName: '은마',
  kaptAddr: '서울특별시 강남구 대치동 316 은마',
  doroJuso: '서울특별시 강남구 삼성로 212',
  codeHallNm: '복도식',
  codeHeatNm: '지역난방',
  kaptUsedate: '19790830',
  kaptdaCnt: 4424.0,
  hoCnt: 4424,
  kaptDongCnt: '28',
  kaptBcompany: '한보',
  bjdCode: '1168010600',
}
const DETAIL_ITEM = { kaptCode: 'A13583507', kaptdPcnt: '3021', kaptdPcntu: '0' }

const GW_JSON = JSON.stringify({
  OpenAPI_ServiceResponse: {
    cmmMsgHeader: { errMsg: 'HTTP_ERROR', returnAuthMsg: 'HTTP 에러', returnReasonCode: '04' },
  },
})
const GW_XML = `<?xml version="1.0" encoding="UTF-8"?>
<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>NO_OPENAPI_SERVICE_ERROR</errMsg>
<returnAuthMsg>해당 오픈API 서비스가 없거나 폐기됨</returnAuthMsg><returnReasonCode>12</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`

describe('parseKaptResponse', () => {
  it('정상 JSON 의 body 를 돌려준다', () => {
    const e = parseKaptResponse(LIST_JSON)
    expect(e.ok).toBe(true)
    expect(e.body?.items).toHaveLength(3)
  })
  it('게이트웨이 04(HTTP_ERROR)는 다시 보내면 되는 오류', () => {
    const e = parseKaptResponse(GW_JSON)
    expect(e).toMatchObject({ ok: false, code: '04', errorKind: 'transient' })
  })
  it('XML 게이트웨이 오류 12(서비스 폐기)는 멈춤', () => {
    expect(parseKaptResponse(GW_XML)).toMatchObject({ ok: false, code: '12', errorKind: 'auth' })
  })
  it('한도 22·초당 23·키 30 을 구분한다', () => {
    const gw = (code: string, msg: string) =>
      JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: code, returnAuthMsg: msg } } })
    expect(parseKaptResponse(gw('22', 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR')).errorKind).toBe('limit')
    expect(parseKaptResponse(gw('23', 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR')).errorKind).toBe('rate')
    expect(parseKaptResponse(gw('30', 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR')).errorKind).toBe('auth')
  })
  it('header resultCode 가 0 이 아니면 오류', () => {
    const t = JSON.stringify({ response: { header: { resultCode: '03', resultMsg: 'NODATA_ERROR' } } })
    expect(parseKaptResponse(t)).toMatchObject({ ok: false, code: '03', errorKind: 'other' })
  })
  it('빈 응답·5xx HTML 은 transient', () => {
    expect(parseKaptResponse('', 502).errorKind).toBe('transient')
    expect(parseKaptResponse('Bad Gateway', 502).errorKind).toBe('transient')
  })
})

describe('normalizeKaptList', () => {
  it('bjdCode 뒤 5자리를 읍면동 코드로, 다른 시군구·코드 없는 행은 버린다', () => {
    const r = normalizeKaptList(parseKaptResponse(LIST_JSON).body, '11680')
    expect(r.rows).toEqual([{ kapt_code: 'A13583507', name: '은마', umd_code: '10600', umd_name: '대치동' }])
    expect(r).toMatchObject({ totalCount: 3, pageItems: 3, dropped: 2 })
  })
  it('items 가 없거나 객체 1개여도 처리한다', () => {
    expect(normalizeKaptList({ totalCount: 0 }, '11680').rows).toEqual([])
    const one = normalizeKaptList({ items: { kaptCode: 'A1', kaptName: 'x', bjdCode: '2872031021' }, totalCount: 1 }, '28720')
    expect(one.rows[0]).toMatchObject({ kapt_code: 'A1', umd_code: '31021' })
  })
})

describe('parseKaptJibun', () => {
  it.each([
    ['서울특별시 강남구 대치동 316 은마', { is_san: false, bonbun: 316, bubun: 0 }],
    ['서울특별시 종로구 내수동 73- 경희궁의아침4단지', { is_san: false, bonbun: 73, bubun: 0 }],
    ['서울특별시 종로구 숭인동 200-16 리마크빌종로', { is_san: false, bonbun: 200, bubun: 16 }],
    ['서울특별시 종로구 명륜2가 4 명륜아남1차', { is_san: false, bonbun: 4, bubun: 0 }],
    ['경기도 수원시 장안구 정자동 111 백설마을', { is_san: false, bonbun: 111, bubun: 0 }],
    ['경기도 양평군 양평읍 양근리 123-4 어떤아파트', { is_san: false, bonbun: 123, bubun: 4 }],
    ['서울특별시 성북구 정릉동 산 1-2 정릉아파트', { is_san: true, bonbun: 1, bubun: 2 }],
    ['서울특별시 성북구 정릉동 산87-1 정릉아파트', { is_san: true, bonbun: 87, bubun: 1 }],
  ])('%s', (addr, want) => {
    expect(parseKaptJibun(addr)).toEqual(want)
  })
  it('번지가 없거나 블록 지번이면 null', () => {
    expect(parseKaptJibun('인천광역시 서해구 가정동 가-1블록 루원시티')).toBeNull()
    expect(parseKaptJibun(null)).toBeNull()
    expect(parseKaptJibun('서울특별시 강남구')).toBeNull()
  })
})

describe('값 변환', () => {
  it('positiveInt: "93.0"·4424.0 → 정수, 0·빈값 → null', () => {
    expect(positiveInt('93.0')).toBe(93)
    expect(positiveInt(4424.0)).toBe(4424)
    expect(positiveInt('0')).toBeNull()
    expect(positiveInt(0)).toBeNull()
    expect(positiveInt(' ')).toBeNull()
    expect(positiveInt(null)).toBeNull()
    expect(positiveInt('abc')).toBeNull()
  })
  it('parseYmd', () => {
    expect(parseYmd('20051108')).toBe('2005-11-08')
    expect(parseYmd('20050230')).toBeNull()
    expect(parseYmd('')).toBeNull()
    expect(parseYmd(null)).toBeNull()
  })
})

describe('normalizeKaptInfo', () => {
  it('기본+상세 → 저장 행 (주차 = 지상 + 지하)', () => {
    expect(normalizeKaptInfo('A13583507', BASIC_ITEM, DETAIL_ITEM)).toEqual({
      kapt_code: 'A13583507',
      addr: '서울특별시 강남구 대치동 316 은마',
      road_addr: '서울특별시 강남구 삼성로 212',
      is_san: false,
      bonbun: 316,
      bubun: 0,
      approved_on: '1979-08-30',
      households: 4424,
      buildings: 28,
      hallway_type: '복도식',
      heating_type: '지역난방',
      parking_spaces: 3021,
      builder: '한보',
    })
  })
  it('지하만 있는 주차, 세대수 0 이면 hoCnt, 빈 문자열은 null', () => {
    const r = normalizeKaptInfo(
      'A1',
      { ...BASIC_ITEM, kaptdaCnt: 0.0, hoCnt: 120, codeHallNm: '', kaptBcompany: ' ' },
      { kaptdPcnt: '0', kaptdPcntu: '461' },
    )
    expect(r).toMatchObject({ households: 120, hallway_type: null, builder: null, parking_spaces: 461 })
  })
  it('주차 필드가 둘 다 비면 null, 상세가 없어도 기본값은 저장', () => {
    const r = normalizeKaptInfo('A1', BASIC_ITEM, { kaptdPcnt: null, kaptdPcntu: null })
    expect(r.parking_spaces).toBeNull()
    expect(normalizeKaptInfo('A1', BASIC_ITEM, null).households).toBe(4424)
  })
})

// BANB-94 D-03 / QA 공통 표본 T1~T8: 앞뒤 공백만 정리, 가운데 공백·괄호는 그대로, 빈 값·없음은 null
describe('난방 codeHeatNm (BANB-94)', () => {
  const cases: [unknown, string | null][] = [
    ['지역난방', '지역난방'], // T1
    [' 개별난방 ', '개별난방'], // T2
    ['중앙난방', '중앙난방'], // T3
    ['', null], // T4
    [undefined, null], // T5
    [null, null], // T5
    ['개별난방(도시가스)', '개별난방(도시가스)'], // T6
    ['지역', '지역'], // T7
    ['지역 난방', '지역 난방'], // T8
  ]
  it.each(cases)('기본+상세 저장 %j → %j', (raw, want) => {
    expect(normalizeKaptInfo('A1', { ...BASIC_ITEM, codeHeatNm: raw }, DETAIL_ITEM).heating_type).toBe(want)
  })
  it.each(cases)('재조회(기본만) %j → %j', (raw, want) => {
    expect(normalizeKaptHeating('A1', { ...BASIC_ITEM, codeHeatNm: raw })).toEqual({ kapt_code: 'A1', heating_type: want })
  })
  it('기본 응답 item 이 없으면 null', () => {
    expect(normalizeKaptHeating('A1', null)).toEqual({ kapt_code: 'A1', heating_type: null })
  })
})

describe('회차·URL', () => {
  it('회차는 서울 연-월, 시작 시각은 서울 1일 0시(UTC 전날 15시)', () => {
    expect(kaptRunId('2026-12-01')).toBe('2026-12')
    expect(kaptRunStartUtc('2026-12-17')).toBe('2026-11-30T15:00:00.000Z')
  })
  it('Encoding 키는 디코딩 후 한 번만 인코딩', () => {
    const u = buildKaptUrl(KAPT_LIST_PATH, 'ab%2Bc%3D%3D', { sigunguCode: '11680' })
    expect(u).toContain('serviceKey=ab%2Bc%3D%3D')
    expect(u).toContain('AptListService4/getSigunguAptList4?')
    expect(buildKaptUrl(KAPT_LIST_PATH, 'ab+c==', {})).toContain('serviceKey=ab%2Bc%3D%3D')
  })
})

describe('redactSecrets', () => {
  it('fetch 예외 메시지의 serviceKey·KakaoAK 값을 가린다', () => {
    const m = 'error sending request for url (https://apis.data.go.kr/x?serviceKey=abc%2B%3D&kaptCode=A1): timed out'
    expect(redactSecrets(m)).toBe('error sending request for url (https://apis.data.go.kr/x?serviceKey=***&kaptCode=A1): timed out')
    expect(redactSecrets('Authorization: KakaoAK abc123 rejected')).toBe('Authorization: KakaoAK *** rejected')
  })
})

describe('remainingDailyCalls', () => {
  it('오늘 기록의 calls_by_api 를 더해 API별 남은 수를 구한다(기본 상한 8,000)', () => {
    const details = [
      { calls_by_api: { list: 83, basis: 120 } },
      { calls_by_api: { list: 0, basis: 7_000 } },
      { run: '2026-12' }, // 예전 기록(calls_by_api 없음)
      null,
    ]
    expect(remainingDailyCalls(details)).toEqual({ list: 7_917, basis: 880 })
  })
  it('상한을 넘겨도 0 아래로 내려가지 않는다', () => {
    expect(remainingDailyCalls([{ calls_by_api: { basis: 9_000 } }], { list: 10, basis: 8_000 })).toEqual({
      list: 10,
      basis: 0,
    })
  })
})
