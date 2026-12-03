// 국토교통부_공동주택 단지 목록제공 서비스(AptListService4) / 기본 정보제공 서비스(AptBasisInfoServiceV5) 응답 처리.
// 순수 함수만 둔다. Edge Function(Deno)과 vitest(Node) 양쪽에서 import 한다.
//
// 실제 응답으로 확인한 것 (2026-12-01)
//   * 살아 있는 엔드포인트: AptListService4/getSigunguAptList4, AptBasisInfoServiceV5/getAphusBassInfoV5·getAphusDtlInfoV5.
//     V2·V3·V4 는 "해당 오픈API 서비스가 없거나 폐기됨"(12).
//   * 기본 응답은 JSON. 게이트웨이 오류는 {"OpenAPI_ServiceResponse":{"cmmMsgHeader":{…returnReasonCode}}} (JSON 또는 XML).
//   * 게이트웨이가 "HTTP_ERROR"(04)를 자주 돌려준다(시간대에 따라 호출의 절반 이상, 한동안 전부). 같은 요청을 다시 보내면 대개 성공한다.
//   * 주차: 상세 kaptdPcnt(지상) + kaptdPcntu(지하), 문자열 숫자. 방·화장실 수 필드는 기본·상세 어디에도 없다.
//   * 시군구 목록은 신설 코드(화성 41591~41597, 부천 41192~, 인천 28125·28155·28275·28290)로만 나오고 구 코드는 0건.

import { classifyError, type RtmsErrorKind } from './rtms.ts'

export const KAPT_BASE = 'https://apis.data.go.kr/1613000'
export const KAPT_LIST_PATH = 'AptListService4/getSigunguAptList4'
export const KAPT_BASIC_PATH = 'AptBasisInfoServiceV5/getAphusBassInfoV5'
export const KAPT_DETAIL_PATH = 'AptBasisInfoServiceV5/getAphusDtlInfoV5'
export const KAPT_PAGE_SIZE = 1000

/** rtms 오류 분류 + transient(게이트웨이 04·5xx 등 다시 보내면 되는 오류) */
export type KaptErrorKind = RtmsErrorKind | 'transient'

export interface KaptEnvelope {
  ok: boolean
  code: string
  message: string
  errorKind: KaptErrorKind | null
  /** response.body (목록: items·totalCount / 기본·상세: item) */
  body: Record<string, unknown> | null
}

/** 목록 → upsert_kapt_list() 행 */
export interface KaptListRow {
  kapt_code: string
  name: string
  umd_code: string | null
  umd_name: string | null
}

/** 기본+상세 → upsert_kapt_info() 행 */
export interface KaptInfoRow {
  kapt_code: string
  addr: string | null
  road_addr: string | null
  is_san: boolean | null
  bonbun: number | null
  bubun: number | null
  approved_on: string | null
  households: number | null
  buildings: number | null
  hallway_type: string | null
  /** 난방 방식 codeHeatNm 원문(앞뒤 공백만 정리). BANB-94 */
  heating_type: string | null
  parking_spaces: number | null
  builder: string | null
}

/** 난방 재조회(기본정보만) → save_kapt_heating() 행. BANB-94 */
export interface KaptHeatingRow {
  kapt_code: string
  heating_type: string | null
}

/** 오류 메시지에서 serviceKey 값을 가린다. Deno fetch 예외 메시지는 요청 URL(키 포함)을 담고, ops_metrics 는 로그인 사용자가 읽는다. */
export function redactSecrets(msg: string): string {
  return msg.replace(/(serviceKey=)[^&\s)"']+/gi, '$1***').replace(/(KakaoAK\s+)\S+/g, '$1***')
}

export function buildKaptUrl(path: string, serviceKey: string, params: Record<string, string>): string {
  // 공공데이터포털 Decoding 키를 받는다고 보고 한 번만 인코딩한다(Encoding 키면 먼저 디코딩). rtms 와 같은 규칙.
  const key = /%[0-9A-Fa-f]{2}/.test(serviceKey) ? decodeURIComponent(serviceKey) : serviceKey
  const q = new URLSearchParams({ serviceKey: key, ...params })
  return `${KAPT_BASE}/${path}?${q.toString()}`
}

function gatewayError(code: string, message: string): KaptEnvelope {
  // 04 HTTP_ERROR·01 APPLICATION_ERROR·05 SERVICETIMEOUT: 다시 보내면 되는 오류 / 12 서비스 없음(엔드포인트 폐기): 설정 오류로 멈춤
  const kind: KaptErrorKind =
    code === '04' || code === '01' || code === '05' ? 'transient' : code === '12' ? 'auth' : classifyError(code, message)
  return { ok: false, code, message, errorKind: kind, body: null }
}

/** K-apt 응답 본문(JSON, 게이트웨이 오류는 JSON 또는 XML)을 읽는다. */
export function parseKaptResponse(text: string, httpStatus = 200): KaptEnvelope {
  const t = text.trim()
  if (t.startsWith('<')) {
    const reason = t.match(/<returnReasonCode>([\s\S]*?)<\/returnReasonCode>/)?.[1]?.trim() ?? ''
    const msg =
      t.match(/<returnAuthMsg>([\s\S]*?)<\/returnAuthMsg>/)?.[1]?.trim() ??
      t.match(/<errMsg>([\s\S]*?)<\/errMsg>/)?.[1]?.trim() ??
      ''
    const resultCode = t.match(/<resultCode>([\s\S]*?)<\/resultCode>/)?.[1]?.trim()
    if (reason || msg) return gatewayError(reason, msg)
    if (resultCode !== undefined) {
      const m = t.match(/<resultMsg>([\s\S]*?)<\/resultMsg>/)?.[1]?.trim() ?? ''
      return gatewayError(resultCode, m)
    }
    return { ok: false, code: '', message: 'unexpected xml: ' + t.slice(0, 200), errorKind: 'other', body: null }
  }

  let j: Record<string, unknown>
  try {
    j = JSON.parse(t) as Record<string, unknown>
  } catch {
    const kind: KaptErrorKind = httpStatus >= 500 || t === '' ? 'transient' : 'other'
    return { ok: false, code: '', message: `unexpected response (HTTP ${httpStatus}): ${t.slice(0, 200)}`, errorKind: kind, body: null }
  }

  const gw = (j.OpenAPI_ServiceResponse as { cmmMsgHeader?: Record<string, string> } | undefined)?.cmmMsgHeader
  if (gw) {
    return gatewayError(String(gw.returnReasonCode ?? '').trim(), String(gw.returnAuthMsg ?? gw.errMsg ?? '').trim())
  }

  const res = j.response as { header?: Record<string, string>; body?: Record<string, unknown> } | undefined
  const code = String(res?.header?.resultCode ?? '').trim()
  const message = String(res?.header?.resultMsg ?? '').trim()
  if (!res || code === '') {
    return { ok: false, code: '', message: 'unexpected response: ' + t.slice(0, 200), errorKind: 'other', body: null }
  }
  if (!/^0+$/.test(code)) return gatewayError(code, message)
  return { ok: true, code, message, errorKind: null, body: res.body ?? {} }
}

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

/** "93.0" / 93 / "3021" → 정수. 0 이하·숫자 아님 → null (K-apt 는 모르면 0 을 넣는 경우가 있다) */
export function positiveInt(v: unknown): number | null {
  const s = str(v)
  if (s === null) return null
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  const i = Math.round(n)
  return i > 0 ? i : null
}

/** 목록 응답 → 행. bjdCode 앞 5자리가 조회한 시군구와 다르면 버린다(시군구 FK·법정동 비교가 어긋나므로). */
export function normalizeKaptList(body: Record<string, unknown> | null, sigunguCode: string): {
  rows: KaptListRow[]
  totalCount: number
  pageItems: number
  dropped: number
} {
  const raw = body?.items
  const items = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Record<string, unknown>[]
  const rows: KaptListRow[] = []
  let dropped = 0
  for (const it of items) {
    const code = str(it.kaptCode)
    const name = str(it.kaptName)
    const bjd = str(it.bjdCode)
    if (code === null || name === null || (bjd !== null && !bjd.startsWith(sigunguCode))) {
      dropped++
      continue
    }
    const umd = bjd !== null && /^\d{10}$/.test(bjd) ? bjd.slice(5) : null
    rows.push({ kapt_code: code, name, umd_code: umd, umd_name: str(it.as3) })
  }
  return { rows, totalCount: Number(body?.totalCount ?? items.length) || 0, pageItems: items.length, dropped }
}

/**
 * kaptAddr 에서 지번을 읽는다. 예) "서울특별시 강남구 대치동 316 은마" → 316-0
 *   "… 내수동 73- 경희궁의아침4단지" → 73-0 / "… 숭인동 200-16 …" → 200-16 / "… 산 12-3 …", "산12-3" → 산 번지
 * 시·도와 시군구 다음(3번째 토큰부터) 처음 나오는 번지 모양 토큰을 쓴다. 못 읽으면 null.
 */
export function parseKaptJibun(addr: string | null | undefined): { is_san: boolean; bonbun: number; bubun: number } | null {
  if (!addr) return null
  const toks = addr.trim().split(/\s+/)
  for (let i = 2; i < toks.length; i++) {
    let tok = toks[i]
    let san = false
    if (tok === '산' && i + 1 < toks.length) {
      san = true
      tok = toks[i + 1]
    } else if (tok.startsWith('산')) {
      san = true
      tok = tok.slice(1)
    }
    const m = tok.match(/^(\d{1,5})(?:-(\d{0,5}))?$/)
    if (m) {
      const bon = Number(m[1])
      const bu = m[2] ? Number(m[2]) : 0
      if (bon > 32767 || bu > 32767) return null
      return { is_san: san, bonbun: bon, bubun: bu }
    }
  }
  return null
}

/** "20051108" → "2005-11-08" (잘못된 날짜는 null) */
export function parseYmd(v: unknown): string | null {
  const s = str(v)
  const m = s?.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (y < 1900 || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${m[1]}-${m[2]}-${m[3]}`
}

/** 기본(getAphusBassInfoV5 item) + 상세(getAphusDtlInfoV5 item, 없으면 null) → upsert_kapt_info 행 */
export function normalizeKaptInfo(
  kaptCode: string,
  basic: Record<string, unknown> | null,
  detail: Record<string, unknown> | null,
): KaptInfoRow {
  const b = basic ?? {}
  const addr = str(b.kaptAddr)
  const jib = parseKaptJibun(addr)
  const ground = positiveInt(detail?.kaptdPcnt)
  const under = positiveInt(detail?.kaptdPcntu)
  return {
    kapt_code: kaptCode,
    addr,
    road_addr: str(b.doroJuso),
    is_san: jib?.is_san ?? null,
    bonbun: jib?.bonbun ?? null,
    bubun: jib?.bubun ?? null,
    approved_on: parseYmd(b.kaptUsedate),
    households: positiveInt(b.kaptdaCnt) ?? positiveInt(b.hoCnt),
    buildings: positiveInt(b.kaptDongCnt),
    hallway_type: str(b.codeHallNm),
    heating_type: str(b.codeHeatNm),
    parking_spaces: ground === null && under === null ? null : (ground ?? 0) + (under ?? 0),
    builder: str(b.kaptBcompany),
  }
}

/** 기본(getAphusBassInfoV5 item) → 난방 재조회 행. 원문의 앞뒤 공백만 정리한다(가운데 공백·괄호는 그대로). */
export function normalizeKaptHeating(kaptCode: string, basic: Record<string, unknown> | null): KaptHeatingRow {
  return { kapt_code: kaptCode, heating_type: str(basic?.codeHeatNm) }
}

/** 공공데이터포털 API 단위 일일 호출 수. list = AptListService4, basis = AptBasisInfoServiceV5(기본+상세를 한 API 로 본다). */
export type KaptApi = 'list' | 'basis'
export type KaptCalls = Record<KaptApi, number>

/**
 * 개발계정 한도는 API별 하루 10,000건이고 실패 호출도 세어진다고 본다(클라이언트 지시 2026-12-01).
 * 80%(8,000건)를 하루 상한으로 두고, 넘으면 그날은 멈추고 다음 날 이어 받는다.
 */
export const KAPT_DAILY_CAP: KaptCalls = { list: 8_000, basis: 8_000 }

/** 오늘 기록(ops_metrics.detail 목록)의 calls_by_api 를 더해 API별 남은 호출 수를 구한다. */
export function remainingDailyCalls(todayDetails: unknown[], cap: KaptCalls = KAPT_DAILY_CAP): KaptCalls {
  const used: KaptCalls = { list: 0, basis: 0 }
  for (const d of todayDetails) {
    const c = (d as { calls_by_api?: Partial<KaptCalls> } | null)?.calls_by_api
    if (!c) continue
    used.list += Number(c.list) || 0
    used.basis += Number(c.basis) || 0
  }
  return { list: Math.max(cap.list - used.list, 0), basis: Math.max(cap.basis - used.basis, 0) }
}

/** K-apt 동기화 회차 = 서울 기준 연-월. 매월 새 회차가 시작된다. */
export function kaptRunId(seoulToday: string): string {
  return seoulToday.slice(0, 7)
}

/** 회차 시작 시각(서울 1일 00:00)의 UTC ISO 문자열. 이보다 오래된 info_synced_at 은 이번 달에 다시 받는다. */
export function kaptRunStartUtc(seoulToday: string): string {
  const [y, m] = seoulToday.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1) - 9 * 3600 * 1000).toISOString()
}
