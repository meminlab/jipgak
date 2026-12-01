// 카카오 로컬 주소검색(REST, 서버 전용 KAKAO_REST_KEY) — 순수 함수만 둔다.
// 문서: https://developers.kakao.com/docs/latest/ko/local/dev-guide#address-coord
//   GET https://dapi.kakao.com/v2/local/search/address.json?query=…  헤더 Authorization: KakaoAK {REST 키}
//   documents[].x = 경도, y = 위도(문자열), address.b_code = 법정동코드 10자리

export const KAKAO_ADDRESS_URL = 'https://dapi.kakao.com/v2/local/search/address.json'

export type KakaoErrorKind = 'auth' | 'limit' | 'transient' | 'other'

/** complexes_to_geocode() 반환 행 */
export interface GeocodeTarget {
  id: number
  sigungu_code: string
  sido_name: string
  sigungu_name: string
  umd_name: string | null
  jibun: string | null
  bonbun: number | null
  road_addr: string | null
  kapt_addr: string | null
}

export function buildKakaoUrl(query: string): string {
  // analyze_type=exact: 비슷한 주소로 바꿔 찾지 않는다(엉뚱한 단지에 좌표가 붙는 것을 막음)
  const q = new URLSearchParams({ query, analyze_type: 'exact', size: '1' })
  return `${KAKAO_ADDRESS_URL}?${q.toString()}`
}

/** "서울특별시 강남구 대치동 316 은마" → "서울특별시 강남구 대치동 316" (지번 뒤 단지명을 뗀다). 지번이 없으면 null */
export function kaptAddrWithoutName(addr: string | null): string | null {
  if (!addr) return null
  const toks = addr.trim().split(/\s+/)
  for (let i = 2; i < toks.length; i++) {
    if (/^산?\d{1,5}(-\d{0,5})?$/.test(toks[i])) {
      const end = toks[i].replace(/-$/, '')
      return [...toks.slice(0, i), end].join(' ')
    }
    if (toks[i] === '산' && i + 1 < toks.length && /^\d{1,5}(-\d{0,5})?$/.test(toks[i + 1])) {
      return [...toks.slice(0, i), '산', toks[i + 1].replace(/-$/, '')].join(' ')
    }
  }
  return null
}

/**
 * 주소 후보를 정확도 순서로 만든다(중복 제거).
 *   1) 실거래 지번 주소 "시도 시군구 읍면동 지번" — 본번 0(블록 지번 "가-" 등)은 건너뜀
 *   2) 일반구가 있으면 구를 뺀 주소 "경기도 화성시 오산동 123" (2026 신설 구를 카카오가 아직 모를 때 대비)
 *   3) K-apt 도로명 주소, 4) K-apt 지번 주소(단지명 제거)
 */
export function geocodeQueries(t: GeocodeTarget): string[] {
  const out: string[] = []
  const jibun = t.jibun?.trim() ?? ''
  if (t.umd_name && t.bonbun !== null && t.bonbun > 0 && /^산?\d/.test(jibun)) {
    out.push(`${t.sido_name} ${t.sigungu_name} ${t.umd_name} ${jibun}`)
    const city = t.sigungu_name.split(' ')
    if (city.length > 1) out.push(`${t.sido_name} ${city[0]} ${t.umd_name} ${jibun}`)
  }
  if (t.road_addr?.trim()) out.push(t.road_addr.trim().replace(/\s+/g, ' '))
  const k = kaptAddrWithoutName(t.kapt_addr)
  if (k) out.push(k)
  return [...new Set(out)]
}

export interface KakaoResult {
  ok: boolean
  errorKind: KakaoErrorKind | null
  message: string
  /** ok 인데 결과가 없으면 null */
  point: { lat: number; lng: number } | null
}

/**
 * 응답을 읽는다. 결과가 있어도 법정동코드 시·도(앞 2자리)가 단지와 다르면 버린다(다른 지역 같은 이름 주소 방지).
 * 카카오 오류 본문: {"errorType":"…","message":"…"}
 */
export function parseKakaoResponse(status: number, text: string, sigunguCode: string): KakaoResult {
  let j: Record<string, unknown> | null = null
  try {
    j = JSON.parse(text) as Record<string, unknown>
  } catch {
    j = null
  }
  if (status !== 200) {
    // message 는 넣지 않는다: 401 응답이 "wrong appKey(<키 값>)"처럼 키를 그대로 돌려주고, ops_metrics 는 로그인 사용자가 읽을 수 있다.
    const msg = `HTTP ${status} ${String(j?.errorType ?? '').replace(/[^A-Za-z]/g, '')}`.trim()
    const kind: KakaoErrorKind =
      status === 401 || status === 403 ? 'auth' : status === 429 ? 'limit' : status >= 500 ? 'transient' : 'other'
    return { ok: false, errorKind: kind, message: msg, point: null }
  }
  const docs = j?.documents
  if (!Array.isArray(docs)) {
    return { ok: false, errorKind: 'other', message: 'unexpected response: ' + text.slice(0, 120), point: null }
  }
  for (const d of docs as Record<string, unknown>[]) {
    const lng = Number(d.x)
    const lat = Number(d.y)
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 33 || lat > 39 || lng < 124 || lng > 132) continue
    const addr = (d.address ?? d.road_address) as Record<string, unknown> | null
    const bcode = String(addr?.b_code ?? (d.road_address as Record<string, unknown> | null)?.b_code ?? '')
    if (bcode && bcode.slice(0, 2) !== sigunguCode.slice(0, 2)) continue
    return { ok: true, errorKind: null, message: '', point: { lat, lng } }
  }
  return { ok: true, errorKind: null, message: '', point: null }
}
