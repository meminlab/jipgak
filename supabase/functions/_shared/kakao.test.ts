import { describe, expect, it } from 'vitest'
import { buildKakaoUrl, geocodeQueries, type GeocodeTarget, kaptAddrWithoutName, parseKakaoResponse } from './kakao.ts'

const T: GeocodeTarget = {
  id: 1,
  sigungu_code: '11680',
  sido_name: '서울특별시',
  sigungu_name: '강남구',
  umd_name: '대치동',
  jibun: '316',
  bonbun: 316,
  road_addr: '서울특별시 강남구 삼성로 212',
  kapt_addr: '서울특별시 강남구 대치동 316 은마',
}

// 카카오 문서의 응답 형식(값은 예시)
const OK = JSON.stringify({
  meta: { total_count: 1, pageable_count: 1, is_end: true },
  documents: [
    {
      address_name: '서울 강남구 대치동 316',
      address_type: 'REGION_ADDR',
      x: '127.062',
      y: '37.4997',
      address: { address_name: '서울 강남구 대치동 316', b_code: '1168010600', main_address_no: '316', sub_address_no: '' },
      road_address: { address_name: '서울 강남구 삼성로 212', x: '127.062', y: '37.4997' },
    },
  ],
})

describe('geocodeQueries', () => {
  it('실거래 지번 → K-apt 도로명 → K-apt 지번(단지명 제거) 순서', () => {
    expect(geocodeQueries(T)).toEqual([
      '서울특별시 강남구 대치동 316',
      '서울특별시 강남구 삼성로 212',
    ])
  })
  it('일반구는 구를 뺀 주소도 넣는다(2026 신설 구 대비)', () => {
    const q = geocodeQueries({
      ...T,
      sido_name: '경기도',
      sigungu_name: '화성시 동탄구',
      umd_name: '오산동',
      jibun: '123-4',
      bonbun: 123,
      road_addr: null,
      kapt_addr: null,
    })
    expect(q).toEqual(['경기도 화성시 동탄구 오산동 123-4', '경기도 화성시 오산동 123-4'])
  })
  it('본번 0(블록 지번 "가-")이면 지번 주소를 만들지 않는다', () => {
    const q = geocodeQueries({ ...T, jibun: '가-', bonbun: 0, road_addr: null, kapt_addr: '인천광역시 서해구 가정동 552 루원시티' })
    expect(q).toEqual(['인천광역시 서해구 가정동 552'])
  })
  it('주소가 하나도 없으면 빈 목록', () => {
    expect(geocodeQueries({ ...T, jibun: null, bonbun: null, road_addr: null, kapt_addr: null })).toEqual([])
  })
})

describe('kaptAddrWithoutName', () => {
  it.each([
    ['서울특별시 종로구 내수동 73- 경희궁의아침4단지', '서울특별시 종로구 내수동 73'],
    ['서울특별시 종로구 숭인동 200-16 리마크빌종로', '서울특별시 종로구 숭인동 200-16'],
    ['서울특별시 성북구 정릉동 산 1-2 정릉아파트', '서울특별시 성북구 정릉동 산 1-2'],
  ])('%s', (a, want) => expect(kaptAddrWithoutName(a)).toBe(want))
  it('번지가 없으면 null', () => expect(kaptAddrWithoutName('서울특별시 강남구 어딘가')).toBeNull())
})

describe('parseKakaoResponse', () => {
  it('첫 결과의 y=위도, x=경도', () => {
    expect(parseKakaoResponse(200, OK, '11680')).toEqual({
      ok: true,
      errorKind: null,
      message: '',
      point: { lat: 37.4997, lng: 127.062 },
    })
  })
  it('결과 없음 → point null', () => {
    const r = parseKakaoResponse(200, JSON.stringify({ meta: { total_count: 0 }, documents: [] }), '11680')
    expect(r).toMatchObject({ ok: true, point: null })
  })
  it('다른 시·도 결과는 버린다', () => {
    expect(parseKakaoResponse(200, OK, '41135').point).toBeNull()
  })
  it('오류 상태: 401 인증 / 429 한도 / 5xx 일시', () => {
    const body = JSON.stringify({ errorType: 'AccessDeniedError', message: 'wrong appKey' })
    expect(parseKakaoResponse(401, body, '11680').errorKind).toBe('auth')
    expect(parseKakaoResponse(429, '{}', '11680').errorKind).toBe('limit')
    expect(parseKakaoResponse(502, 'bad gateway', '11680').errorKind).toBe('transient')
    expect(parseKakaoResponse(400, '{}', '11680').errorKind).toBe('other')
  })
  it('오류 메시지에 키 값을 남기지 않는다(카카오 401 은 키를 그대로 돌려줌)', () => {
    const body = JSON.stringify({ errorType: 'AccessDeniedError', message: 'wrong appKey(SECRET123) format' })
    const r = parseKakaoResponse(401, body, '11680')
    expect(r.message).toBe('HTTP 401 AccessDeniedError')
    expect(r.message).not.toContain('SECRET123')
  })
})

describe('buildKakaoUrl', () => {
  it('정확 일치 검색, 1건만', () => {
    const u = new URL(buildKakaoUrl('서울특별시 강남구 대치동 316'))
    expect(u.searchParams.get('query')).toBe('서울특별시 강남구 대치동 316')
    expect(u.searchParams.get('analyze_type')).toBe('exact')
    expect(u.searchParams.get('size')).toBe('1')
  })
})
