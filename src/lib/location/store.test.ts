/** 상가정보·대규모점포 규칙 (BANB-114, QA LF-04~07) */
import { describe, expect, it } from 'vitest'
import { countWithin, distanceM } from './geo'
import { applyMartAlias, dropStaleNearCurrent, isBrandMart, isOpenMart, MART_ALIASES, isStaleMart, martDisplayName, medianOf, roadAddressKey, storeDedupKey, storeKind } from './store'

describe('storeKind 학원·병원 업종 (QA LF-04·05)', () => {
  it('학원 = 입시·교과학원(P10501) + 외국어학원(P10615)', () => {
    expect(storeKind('교육', '일반 교육', 'P10501')).toBe('academy')
    expect(storeKind('교육', '기타 교육', 'P10615')).toBe('academy')
  })
  it('예체능·컴퓨터·자격 학원은 빠짐', () => {
    for (const code of ['P10609', 'P10611', 'P10601', 'P10603', 'P10627', 'P10617', 'P10625']) expect(storeKind('교육', '기타 교육', code)).toBeNull()
  })
  it('병원·의원 = 보건의료 중분류 병원·의원(치과·한의원 포함), 유사 의료업은 빠짐', () => {
    expect(storeKind('보건의료', '병원', 'Q10101')).toBe('hospital')
    expect(storeKind('보건의료', '의원', 'Q10210')).toBe('hospital')
    expect(storeKind('보건의료', '의원', 'Q10211')).toBe('hospital')
    expect(storeKind('보건의료', '기타 보건', 'Q10402')).toBeNull()
    expect(storeKind('소매', '의약·화장품 소매', 'G21501')).toBeNull()
  })
})

describe('storeDedupKey 중복 (QA LF-06)', () => {
  it('상호명 공백만 다르고 소분류·좌표(소수 6자리)가 같으면 같은 키', () => {
    expect(storeDedupKey('코드 수학학원', 'P10501', 38.2076961, 128.5751459)).toBe(storeDedupKey('코드수학학원', 'P10501', 38.2076964, 128.5751461))
  })
  it('좌표나 소분류가 다르면 다른 업소', () => {
    expect(storeDedupKey('코드수학학원', 'P10501', 38.207696, 128.575146)).not.toBe(storeDedupKey('코드수학학원', 'P10501', 38.207706, 128.575146))
    expect(storeDedupKey('코드수학학원', 'P10501', 38.207696, 128.575146)).not.toBe(storeDedupKey('코드수학학원', 'P10615', 38.207696, 128.575146))
  })
})

describe('1km 경계 (경계 포함)', () => {
  const S = { lat: 37.5, lng: 127 }
  // 위도 차 0.00899° ≈ 999.6m, 0.009° ≈ 1,000.8m
  it('999.6m 학원은 셈, 1,000.8m 학원은 안 셈', () => {
    expect(countWithin(S, [{ lat: 37.5 + 0.00899, lng: 127 }])).toBe(1)
    expect(countWithin(S, [{ lat: 37.5 + 0.009, lng: 127 }])).toBe(0)
  })
  it('정확히 1,000m(경계)도 셈', () => {
    const p = { lat: 37.5 + 0.00899, lng: 127 }
    expect(countWithin(S, [p], distanceM(S, p))).toBe(1)
  })
})

describe('isOpenMart 대형마트 (QA LF-07)', () => {
  const base = { 사업장명: '홈플러스 월곡점', 업태구분명: '대형마트', 영업상태명: '영업/정상', 상세영업상태명: '정상영업', 점포구분명: '대규모점포' }
  it('영업 중 대형마트', () => {
    expect(isOpenMart(base)).toBe(true)
    expect(isOpenMart({ ...base, 점포구분명: '' })).toBe(true)
  })
  it('폐업·휴업·직권취소·영업개시전 제외', () => {
    expect(isOpenMart({ ...base, 영업상태명: '폐업', 상세영업상태명: '폐업처리' })).toBe(false)
    expect(isOpenMart({ ...base, 영업상태명: '휴업', 상세영업상태명: '휴업처리' })).toBe(false)
    expect(isOpenMart({ ...base, 영업상태명: '취소/말소/만료/정지/중지' })).toBe(false)
    expect(isOpenMart({ ...base, 상세영업상태명: '영업개시전' })).toBe(false)
  })
  it('다른 업태라도 이름에 대형마트 브랜드가 있으면 넣는다 (BANB-129)', () => {
    expect(isOpenMart({ ...base, 사업장명: '롯데쇼핑(주)롯데마트 청량리점', 업태구분명: '백화점' })).toBe(true)
    expect(isOpenMart({ ...base, 사업장명: '홈플러스(주) 서울 상봉점', 업태구분명: '복합쇼핑몰' })).toBe(true)
    expect(isOpenMart({ ...base, 사업장명: '이마트타운 월계점', 업태구분명: '쇼핑센터' })).toBe(true)
    expect(isOpenMart({ ...base, 사업장명: '롯데쇼핑(주) 롯데마트맥스 영등포점', 업태구분명: '구분없음' })).toBe(true)
    expect(isOpenMart({ ...base, 사업장명: '코스트코홀세일', 업태구분명: '그 밖의 대규모점포' })).toBe(true)
    expect(isOpenMart({ ...base, 사업장명: '트레이더스 홀세일 클럽 비산점', 업태구분명: '복합쇼핑몰' })).toBe(true)
    expect(isOpenMart({ ...base, 사업장명: '(주)농협유통 하나로클럽 부산점', 업태구분명: '복합쇼핑몰' })).toBe(true)
  })
  it('백화점 자체·아울렛·브랜드 없는 쇼핑센터는 다른 업태면 빠진다', () => {
    for (const 사업장명 of ['뉴코아백화점', 'NC백화점 야탑점', '뉴코아아울렛 평촌점', '(주)이랜드리테일 강서점', '(주)지에스리테일 GS스퀘어 구리점', '롯데하이마트잠실점', '울산원예농업협동조합 하나로마트', '서원유통(탑마트)'])
      for (const 업태구분명 of ['백화점', '복합쇼핑몰', '쇼핑센터', '그 밖의 대규모점포', '구분없음', '전문점'])
        expect(isOpenMart({ ...base, 사업장명, 업태구분명 })).toBe(false)
    // 원래 테스트 이름(브랜드 있음)이라도 백화점·아울렛 이름이면 빠짐
    expect(isOpenMart({ ...base, 사업장명: '뉴코아순천아울렛킴스클럽', 업태구분명: '전문점' })).toBe(false)
  })
  it('다른 업태의 SSM 이름(익스프레스·에브리데이)·준대규모점포는 빠진다', () => {
    expect(isOpenMart({ ...base, 사업장명: '주식회사 홈플러스익스프레스 광화문점', 업태구분명: '복합쇼핑몰', 점포구분명: '' })).toBe(false)
    expect(isOpenMart({ ...base, 사업장명: '이마트에브리데이 이태원점', 업태구분명: '구분없음', 점포구분명: '' })).toBe(false)
    expect(isOpenMart({ ...base, 사업장명: '롯데마트 어딘가점', 업태구분명: '복합쇼핑몰', 점포구분명: '준대규모점포' })).toBe(false)
    expect(isBrandMart('홈플러스(주) 익프스레스 금호2점')).toBe(false)
  })
  it('다른 업태의 브랜드 점포도 폐업·영업개시전·옛 행 규칙은 같다', () => {
    const b = { ...base, 사업장명: '롯데마트 청량리점', 업태구분명: '백화점' }
    expect(isOpenMart({ ...b, 영업상태명: '폐업', 상세영업상태명: '폐업처리' })).toBe(false)
    expect(isOpenMart({ ...b, 상세영업상태명: '영업개시전' })).toBe(false)
    expect(isStaleMart({ ...b, 상세영업상태명: '' })).toBe(true)
  })
  it('준대규모점포(SSM)·이름이 시장·상가인 옛 등록 제외', () => {
    expect(isOpenMart({ ...base, 사업장명: '노브랜드 삼척중앙시장점', 점포구분명: '준대규모점포' })).toBe(false)
    expect(isOpenMart({ ...base, 사업장명: '해동시장' })).toBe(false)
    expect(isOpenMart({ ...base, 사업장명: '현대상가' })).toBe(false)
  })
  it('철수한 브랜드(월마트·까르푸)는 영업/정상이어도 제외 (QA 결함 1)', () => {
    expect(isOpenMart({ ...base, 사업장명: '월마트슈퍼센타 중동점', 상세영업상태명: '' })).toBe(false)
    expect(isOpenMart({ ...base, 사업장명: '까르푸일산점', 상세영업상태명: '' })).toBe(false)
  })
  it('상세영업상태가 빈 행은 옛 행', () => {
    expect(isStaleMart({ ...base, 상세영업상태명: '' })).toBe(true)
    expect(isStaleMart(base)).toBe(false)
  })
})

describe('dropStaleNearCurrent 옛 행 정리 (QA 결함 1)', () => {
  const at = (name: string, dLat: number, stale: boolean) => ({ name, lat: 37.5 + dLat, lng: 127, stale })
  const run = (xs: ReturnType<typeof at>[]) => dropStaleNearCurrent(xs, distanceM).map((m) => m.name)
  it('같은 자리(0m)에 지금 행이 있으면 옛 행을 빼서 지금 이름이 나온다', () => {
    expect(run([at('옛 금천점', 0, true), at('홈플러스 금천점', 0, false)])).toEqual(['홈플러스 금천점'])
  })
  it('100m 경계 포함, 100m 넘으면 남김', () => {
    expect(run([at('옛', 0.00089, true), at('지금', 0, false)])).toEqual(['지금']) // 약 99m
    expect(run([at('옛', 0.00091, true), at('지금', 0, false)])).toEqual(['옛', '지금']) // 약 101m
  })
  it('주변에 지금 행이 없는 옛 행(이마트 명일점·여수점)은 남김', () => {
    expect(run([at('이마트 명일점', 0, true), at('다른 마트', 0.05, false)])).toEqual(['이마트 명일점', '다른 마트'])
  })
  it('옛 행끼리는 서로 빼지 않음', () => {
    expect(run([at('옛1', 0, true), at('옛2', 0, true)])).toEqual(['옛1', '옛2'])
  })
})

describe('martDisplayName', () => {
  it.each([
    ['롯데쇼핑(주)롯데마트 제타플렉스 서울역점', '롯데마트 제타플렉스 서울역점'],
    ['(주)이마트 마포점', '이마트 마포점'],
    ['주식회사 이마트 묵동점', '이마트 묵동점'],
    ['신세계 이마트 창원점', '이마트 창원점'],
    ['홈플러스(주)월드컵점', '홈플러스 월드컵점'],
    ['홈플러스 주식회사(계룡점)', '홈플러스 계룡점'],
    ['코스트코홀세일 상봉점', '코스트코홀세일 상봉점'],
    ['주)이마트평택점', '이마트 평택점'],
    ['(주)이마트천호점', '이마트 천호점'],
    ['롯데쇼핑(주)롯데마트화명점', '롯데마트 화명점'],
    ['롯데쇼핑(주) 롯데마트맥스 금천점', '롯데마트맥스 금천점'],
    // BANB-129 옛 법인명
    ['홈플러스테스코 일산점', '홈플러스 일산점'],
    ['삼성테스코 홈플러스 금천점', '홈플러스 금천점'],
    ['삼성테스코(주)홈플러스 광주하남점', '홈플러스 광주하남점'],
    ['(주)농협유통하나로클럽 용인점', '하나로클럽 용인점'],
    ['(주)농협유통 하나로클럽 부산점', '하나로클럽 부산점'],
    ['신세계마트 이마트 마산점', '이마트 마산점'],
    ['롯데쇼핑(주)롯데마트 청량리점', '롯데마트 청량리점'],
  ])('%s → %s', (raw, want) => {
    expect(martDisplayName(raw)).toBe(want)
  })
})

describe('applyMartAlias 법인명 → 상호 (BANB-129)', () => {
  it('이름과 도로명주소가 모두 맞을 때만 바꾼다', () => {
    expect(applyMartAlias('이랜드리테일 강남점', '서울특별시서초구잠원로51')).toBe('킴스클럽 강남점')
    expect(applyMartAlias('부방유통', '경기도안양시동안구관악대로104')).toBe('이마트 안양점')
    expect(applyMartAlias('홈플러스', '서울특별시금천구시흥대로201')).toBe('홈플러스 시흥점')
    expect(applyMartAlias('홈플러스', '경기도포천시소흘읍솔모루로9')).toBe('홈플러스 송우점')
  })
  it('주소가 다르거나 없으면 원본 그대로(추측하지 않음)', () => {
    expect(applyMartAlias('부방유통', '경기도안양시동안구관악대로999')).toBe('부방유통')
    expect(applyMartAlias('홈플러스', null)).toBe('홈플러스')
    expect(applyMartAlias('엠에스리테일', '강원특별자치도춘천시건일길79')).toBe('엠에스리테일')
  })
  it('모든 별칭에 근거가 있고, 주소 키 형식이 roadAddressKey 와 같다', () => {
    for (const a of MART_ALIASES) {
      expect(a.evidence.length).toBeGreaterThan(10)
      expect(roadAddressKey(a.addr)).toBe(a.addr)
    }
    expect(new Set(MART_ALIASES.map((a) => `${a.name}|${a.addr}`)).size).toBe(MART_ALIASES.length)
  })
})

describe('roadAddressKey · medianOf (좌표 없는 마트 채우기)', () => {
  it('괄호·쉼표 뒤를 떼고 공백 제거', () => {
    expect(roadAddressKey('서울특별시 마포구 양화로 45 (서교동, 메세나폴리스)')).toBe('서울특별시마포구양화로45')
    expect(roadAddressKey('인천광역시 검단구 원당대로 581, 롯데마트 (마전동)')).toBe('인천광역시검단구원당대로581')
  })
  it('시도 없는 주소·건물번호 없는 주소는 null', () => {
    expect(roadAddressKey('효행로  278')).toBeNull()
    expect(roadAddressKey('')).toBeNull()
    expect(roadAddressKey('대구광역시 동구 각산동 호')).toBeNull()
  })
  it('중앙값', () => {
    expect(medianOf([3, 1, 2])).toBe(2)
    expect(medianOf([1, 2, 3, 4])).toBe(2.5)
    expect(medianOf([])).toBeNull()
  })
})
