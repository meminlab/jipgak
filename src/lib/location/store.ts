/**
 * 상가정보·대규모점포 원본 규칙(BANB-114 A1b) — 순수 함수. 계산 스크립트(scripts/location/compute.mjs)가 Node 로 바로 불러오므로 import 없이, 지울 수 있는 TS 문법만 쓴다.
 *
 * 학원(1km 안 수): 소상공인시장진흥공단 상가(상권)정보 업종 소분류
 *   P10501 `입시·교과학원`, P10615 `외국어학원` — 명세 "입시·교과·외국어". 예체능(음악·미술·태권도 등)·컴퓨터·자격·직업 훈련 학원은 뺀다.
 * 병원·의원(1km 안 수): 대분류 `보건의료` 중 중분류 `병원`(Q101xx 종합·일반·치과·한방·요양병원)·`의원`(Q102xx 내과·치과·한의원 등).
 *   `유사 의료업`(Q10402)은 빼고, 약국은 상가정보에서 소매 업종이라 들어오지 않는다.
 * 중복: 상가업소번호는 겹치지 않지만, 같은 업소가 번호만 달리해 두 번 이상 있는 경우가 있다(2026-09 파일 학원·병원 126,052행 중 약 1,000행).
 *   상호명(공백 제거) + 소분류 코드 + 좌표(소수 6자리, 약 0.1m)가 같으면 1곳으로 센다.
 * 대형마트: 행정안전부 지방행정 인허가 `생활_대규모점포` 중 업태 `대형마트` + 영업상태 `영업/정상`(상세 `영업개시전` 제외) + 점포구분 `준대규모점포` 제외.
 *   준대규모점포는 기업형 슈퍼마켓(SSM: 노브랜드·이마트에브리데이·홈플러스익스프레스 등)이라 법상 대형마트가 아니다.
 *   업태가 `대형마트`로 잘못 등록된 옛 시장·상가(1976~1999 인허가, `해동시장`·`현대상가`·`영풍문고`·`○○휴게소` 등 25곳)는
 *   이름 끝(NOT_MART_NAME)으로 뺀다 — 화면에 `대형마트 해동시장`으로 보이지 않게.
 * 옛 행(QA BANB-114 결함 1): `영업/정상`인데 상세영업상태가 빈 행(2026-12 파일 19행)은 모두 최종수정 2007년으로 그 뒤 갱신되지 않았다.
 *   - 철수한 브랜드(월마트·까르푸, 2006 철수)는 이름으로 뺀다(WITHDRAWN_BRAND).
 *   - 100m 안에 상세 `정상영업` 대형마트 행이 있으면 같은 점포의 옛 행으로 보고 뺀다(dropStaleNearCurrent) — 이름이 바뀐 점포(월마트 중동점 → 이마트 중동점)가 지금 이름으로 나온다.
 *   - 그 밖의 옛 행(이마트 명일점·여수점 등)은 남긴다. 상세 `정상영업` 행이 없어서 빼면 실제 영업 중인 점포가 사라진다.
 */

export type StoreKind = 'academy' | 'hospital'

export const ACADEMY_CODES: readonly string[] = ['P10501', 'P10615']
export const HOSPITAL_MID_NAMES: readonly string[] = ['병원', '의원']

/** 상가정보 행 → 학원 / 병원·의원 / 해당 없음(null) */
export function storeKind(largeName: string, midName: string, smallCode: string): StoreKind | null {
  if (ACADEMY_CODES.includes(smallCode.trim())) return 'academy'
  if (largeName.trim() === '보건의료' && HOSPITAL_MID_NAMES.includes(midName.trim())) return 'hospital'
  return null
}

/** 중복 판정 키: 상호명(공백 제거) + 소분류 코드 + 좌표(소수 6자리) */
export function storeDedupKey(name: string, smallCode: string, lat: number, lng: number): string {
  return `${name.replace(/\s+/g, '')}|${smallCode.trim()}|${lat.toFixed(6)}|${lng.toFixed(6)}`
}

export interface MartRow {
  사업장명: string
  업태구분명: string
  영업상태명: string
  상세영업상태명: string
  점포구분명: string
}

/** 업태가 `대형마트`로 잘못 등록된 시장·상가 등(이름 끝) */
export const NOT_MART_NAME = /(시장|상가|프라자|문고|가구|휴게소)$/

/** 한국에서 철수한 대형마트 브랜드(월마트·까르푸 2006) */
export const WITHDRAWN_BRAND = /월마트|까르푸/

/** 영업 중인 대형마트인지(준대규모점포·영업개시전·폐업·휴업·백화점·쇼핑센터·시장·상가·철수 브랜드 제외) */
export function isOpenMart(r: MartRow): boolean {
  return (
    !NOT_MART_NAME.test(r.사업장명.trim()) &&
    !WITHDRAWN_BRAND.test(r.사업장명) &&
    r.업태구분명.trim() === '대형마트' &&
    r.영업상태명.trim() === '영업/정상' &&
    r.상세영업상태명.trim() !== '영업개시전' &&
    r.점포구분명.trim() !== '준대규모점포'
  )
}

/** 상세영업상태가 빈 옛 행인지(isOpenMart 를 통과한 행 중) */
export function isStaleMart(r: MartRow): boolean {
  return r.상세영업상태명.trim() === ''
}

export const STALE_SAME_STORE_M = 100

/**
 * 옛 행 중 STALE_SAME_STORE_M(경계 포함) 안에 지금 행(옛 행 아님)이 있는 것을 뺀다. 지금 행·나머지 옛 행은 순서대로 남긴다.
 * dist 는 거리 함수(geo.distanceM) — 이 파일은 import 없이 둔다.
 */
export function dropStaleNearCurrent<T extends { lat: number; lng: number; stale: boolean }>(
  items: readonly T[],
  dist: (a: T, b: T) => number,
): T[] {
  const current = items.filter((m) => !m.stale)
  return items.filter((m) => !m.stale || !current.some((c) => dist(m, c) <= STALE_SAME_STORE_M))
}

/** 법인 표기(화면에 필요 없는 부분) */
const CORP_TOKENS = [/롯데쇼핑\s*(\(주\)|㈜|주식회사)?/g, /신세계(?=\s*이마트)/g, /\(\s*주\s*\)|㈜|주식회사|\(\s*유\s*\)/g, /^\s*주\s*\)/]
/** 브랜드와 지점명이 붙은 이름(`이마트평택점`) → `이마트 평택점` */
const BRAND_BRANCH = /^(이마트|홈플러스|롯데마트|메가마트|킴스클럽)([가-힣0-9]+점)$/

/**
 * 화면용 마트 이름: 법인 표기를 떼고 `(○○점)`은 ` ○○점`으로.
 * `롯데쇼핑(주)롯데마트 제타플렉스 서울역점` → `롯데마트 제타플렉스 서울역점`, `홈플러스 주식회사(계룡점)` → `홈플러스 계룡점`,
 * `(주)이마트 마포점` → `이마트 마포점`, `신세계 이마트 창원점` → `이마트 창원점`, `주)이마트평택점` → `이마트 평택점`. 다 지워지면 원래 이름.
 */
export function martDisplayName(raw: string): string {
  let s = raw
  for (const re of CORP_TOKENS) s = s.replace(re, ' ')
  s = s.replace(/\(\s*([^()]*점)\s*\)\s*$/, ' $1')
  s = s.replace(/\s+/g, ' ').trim()
  s = s.replace(BRAND_BRANCH, '$1 $2')
  return s || raw.trim()
}

/** 도로명주소 비교 키: 괄호(동 이름)·쉼표 뒤(상세)를 떼고 공백 제거. 시도로 시작하지 않으면(도로명만 있는 행) null */
export function roadAddressKey(addr: string): string | null {
  const s = addr.replace(/\(.*$/, '').replace(/,.*$/, '').replace(/\s+/g, '')
  if (!/^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청|충북|충남|전라|전북|전남|경상|경북|경남|제주)/.test(s)) return null
  // 도로명 + 건물번호까지 있어야 같은 건물로 본다
  return /\d$/.test(s) ? s : null
}

/** 숫자 중앙값(좌표 채우기용). 빈 배열이면 null */
export function medianOf(xs: readonly number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
