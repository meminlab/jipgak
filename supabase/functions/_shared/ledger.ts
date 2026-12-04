/**
 * 건축HUB 건축물대장 전유공용면적 → 평형별 공급면적(명세 3절, BANB-69). 순수 함수만 둔다(단위 테스트 대상).
 *
 * API: BldRgstHubService/getBrExposPubuseAreaInfo (2026-12-01 실제 응답으로 확인)
 *   - 응답은 XML 만 온다(_type=json 은 빈 본문). 한 쪽 최대 100행(numOfRows 를 더 줘도 100).
 *   - 행 = 호실 × 면적 항목. 호실 하나에 전유 1행 + 공용 여러 행(주건축물 계단실·벽체, 부속건축물 주차장·관리동 …).
 *   - 행 순서는 동·호 순이 아니다(쪽마다 여러 동의 호실이 섞여 나옴). 그래서 몇 쪽만 받아도 단지 전체의 표본이 된다.
 *   - 큰 단지는 행이 많다(잠실엘스 39,746행 = 398쪽). 전부 받지 않고 쪽을 고르게 골라 표본으로 계산한다.
 *   - 빨리 부르면 빈 본문·503 이 자주 온다(0.3초 간격에서 약 40%). 간격을 두고 다시 보내면 대개 성공한다.
 *
 * 공급면적 규칙 (확정 2026-12-01, 샘플 6단지 대조 → docs/ops-supply-area.md)
 *   공급 = 전유면적 + 주거공용면적
 *   주거공용 = 공용 행 중 "주건축물"에 속한 것(계단실·승강기·홀·복도·벽체 등).
 *             부속건축물(지하주차장·관리동·주민공동시설 …)은 기타공용이라 뺀다.
 *             주건축물 행은 기타용도(etcPurps)로 가른다. 계단·복도·승강기·홀·벽체 같은 주거공용 낱말이 있으면 넣고
 *             (도시형생활주택은 "계단,복도,승강기홀,주민공동시설"처럼 한 줄에 섞여 온다), 없으면 주차·기계·전기·관리 같은
 *             기타공용 낱말이 있을 때 뺀다. 주용도가 "부대시설"로 적힌 주건축물 계단실도 있다(성원5, 그래서 주용도로는 거르지 않음).
 *             근린생활시설 같은 비주거 호실은 전유 판정에서 빠진다.
 *   같은 전용면적(0.01㎡)끼리 묶어 공급면적 최빈값을 쓴다(쪽 경계에서 잘린 호실 같은 이상값을 버리려고).
 *   평형(area_types)과는 전용 ±0.5㎡ 안에서 가장 가까운 묶음으로 연결한다.
 */

export const LEDGER_BASE = 'https://apis.data.go.kr/1613000/BldRgstHubService'
export const LEDGER_AREA_PATH = 'getBrExposPubuseAreaInfo'
export const LEDGER_PAGE_SIZE = 100
/** 단지 1곳에서 받을 최대 쪽 수(= 최대 호출 수, 재시도 제외). 약 140호실 표본. */
export const LEDGER_MAX_PAGES = 10
/** 하루 호출 상한(개발계정 10,000건의 80%). 실패 호출도 센다. */
export const LEDGER_DAILY_CAP = 8_000
/** 전용면적이 이 범위 안이면 같은 평형으로 본다(명세 3절). 단위 0.01㎡ */
export const MATCH_TOLERANCE_CM2 = 50

export interface LedgerTarget {
  sigunguCd: string // 5자리
  bjdongCd: string // 5자리
  platGbCd: '0' | '1' // 0 대지 / 1 산
  bun: string // 4자리
  ji: string // 4자리
}

export type TargetFailure = 'no_address' | 'block_jibun'

/**
 * 단지 주소 → 대장 조회 키. 실거래 지번(complexes.bonbun·bubun·jibun)을 쓴다.
 * 본번이 없거나 0이면(신도시 블록 지번 "가-1" 등) 조회할 수 없다 → block_jibun.
 */
export function ledgerTarget(c: {
  sigungu_code: string
  umd_code: string | null
  jibun: string | null
  bonbun: number | null
  bubun: number | null
}): LedgerTarget | TargetFailure {
  if (!c.umd_code || !/^[0-9]{5}$/.test(c.umd_code) || !/^[0-9]{5}$/.test(c.sigungu_code)) return 'no_address'
  if (c.bonbun === null || c.bonbun <= 0) return 'block_jibun'
  const san = /^\s*산/.test(c.jibun ?? '')
  return {
    sigunguCd: c.sigungu_code,
    bjdongCd: c.umd_code,
    platGbCd: san ? '1' : '0',
    bun: String(c.bonbun).padStart(4, '0'),
    ji: String(Math.max(c.bubun ?? 0, 0)).padStart(4, '0'),
  }
}

export function buildLedgerUrl(serviceKey: string, t: LedgerTarget, pageNo: number, path: string = LEDGER_AREA_PATH): string {
  // 공공데이터포털 Decoding 키를 받는다고 보고 한 번만 인코딩한다(Encoding 키면 먼저 디코딩). rtms·kapt 와 같은 규칙.
  const key = /%[0-9A-Fa-f]{2}/.test(serviceKey) ? decodeURIComponent(serviceKey) : serviceKey
  const q = new URLSearchParams({
    serviceKey: key,
    sigunguCd: t.sigunguCd,
    bjdongCd: t.bjdongCd,
    platGbCd: t.platGbCd,
    bun: t.bun,
    ji: t.ji,
    numOfRows: String(LEDGER_PAGE_SIZE),
    pageNo: String(pageNo),
  })
  return `${LEDGER_BASE}/${path}?${q.toString()}`
}

export interface LedgerRow {
  pk: string // mgmBldrgstPk (호실)
  exclusive: boolean // exposPubuseGbCd 1 = 전유, 2 = 공용
  main: boolean // mainAtchGbCd 0 = 주건축물, 1 = 부속건축물
  purpose: string // mainPurpsCdNm
  etc: string // etcPurps
  areaCm2: number // area × 100 (정수, 부동소수 오차 방지)
}

export type LedgerErrorKind = 'transient' | 'quota' | 'auth' | 'fatal'

export type LedgerPage =
  | { ok: true; total: number; rows: LedgerRow[] }
  | { ok: false; kind: LedgerErrorKind; code: string; message: string }

function unescapeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)
  return m ? unescapeXml(m[1]) : null
}

/** "84.8" → 8480. 숫자가 아니면 null */
export function toCm2(area: string | null): number | null {
  if (area === null || !/^\s*\d+(\.\d+)?\s*$/.test(area)) return null
  const [i, f = ''] = area.trim().split('.')
  return Number(i) * 100 + Number((f + '00').slice(0, 2)) + (Number(f[2] ?? '0') >= 5 ? 1 : 0)
}

/** 본문에서 태그 값 하나(첫 번째). 없으면 null */
export function xmlTag(xml: string, name: string): string | null {
  return tag(xml, name)
}

export type LedgerEnvelope = { ok: true; total: number; items: string[] } | { ok: false; kind: LedgerErrorKind; code: string; message: string }

/**
 * 응답 본문의 공통 부분 해석(전유공용면적·총괄표제부·표제부 공통). 공공데이터포털 게이트웨이 오류(OpenAPI_ServiceResponse)와
 * 빈 본문도 분류한다.
 *   빈 본문·HTML·04/05/01 → transient(다시 보내면 됨) / 22·429 → quota(오늘 멈춤) / 20·30·31·32 → auth / 그 밖 → fatal
 */
export function parseLedgerEnvelope(body: string, httpStatus = 200): LedgerEnvelope {
  const text = body.trim()
  if (httpStatus >= 500 || text === '' || !text.startsWith('<')) {
    return { ok: false, kind: 'transient', code: `http_${httpStatus}`, message: text === '' ? 'empty body' : 'not xml' }
  }
  if (httpStatus === 429) return { ok: false, kind: 'quota', code: 'http_429', message: 'too many requests' }
  const code = tag(text, 'resultCode') ?? tag(text, 'returnReasonCode')
  const msg = tag(text, 'resultMsg') ?? tag(text, 'returnAuthMsg') ?? tag(text, 'errMsg') ?? ''
  if (code === null) return { ok: false, kind: 'transient', code: 'no_code', message: 'unexpected xml' }
  if (code !== '00' && code !== '0' && code !== '000') {
    const kind: LedgerErrorKind =
      code === '22'
        ? 'quota'
        : ['20', '30', '31', '32'].includes(code)
          ? 'auth'
          : ['01', '04', '05'].includes(code)
            ? 'transient'
            : 'fatal'
    return { ok: false, kind, code, message: msg }
  }
  const total = Number(tag(text, 'totalCount') ?? '0') || 0
  const items: string[] = []
  const itemRe = /<item>([\s\S]*?)<\/item>/g
  for (let m = itemRe.exec(text); m !== null; m = itemRe.exec(text)) items.push(m[1])
  return { ok: true, total, items }
}

/** 전유공용면적 응답 해석 */
export function parseLedgerXml(body: string, httpStatus = 200): LedgerPage {
  const env = parseLedgerEnvelope(body, httpStatus)
  if (!env.ok) return env
  const rows: LedgerRow[] = []
  for (const it of env.items) {
    const area = toCm2(tag(it, 'area'))
    const pk = tag(it, 'mgmBldrgstPk')
    if (area === null || !pk) continue
    rows.push({
      pk,
      exclusive: tag(it, 'exposPubuseGbCd') === '1',
      main: tag(it, 'mainAtchGbCd') === '0',
      purpose: tag(it, 'mainPurpsCdNm') ?? '',
      etc: tag(it, 'etcPurps') ?? '',
      areaCm2: area,
    })
  }
  return { ok: true, total: env.total, rows }
}

/** 주거용 전유 판정(근린생활시설 호실 등은 뺀다) */
const RESIDENTIAL = /아파트|공동주택|연립|다세대/
/** 주건축물 공용이라도 기타공용으로 보는 낱말 */
const OTHER_COMMON = /주차|기계|전기|발전|펌프|관리|경비|주민|복리|커뮤니티|휘트니스|경로|노인|보육|어린이|문고|도서|창고|MDF|엠디에프|방재|저수|정화조|근린/

/** 주거공용 낱말(있으면 기타공용 낱말보다 먼저 본다) */
const RESIDENTIAL_COMMON = /계단|복도|승강기|엘리베이터|홀|벽체|현관|코어|주거공용/

export function isResidentialCommon(r: LedgerRow): boolean {
  if (r.exclusive || !r.main || /근린/.test(r.purpose)) return false
  return RESIDENTIAL_COMMON.test(r.etc) || !OTHER_COMMON.test(r.etc)
}

/** 호실별 (전용, 공급) 0.01㎡ 정수. 주거용 전유가 없는 호실은 뺀다. */
export function unitAreas(rows: readonly LedgerRow[]): Map<string, { exclusive: number; supply: number }> {
  const byPk = new Map<string, LedgerRow[]>()
  for (const r of rows) {
    const list = byPk.get(r.pk)
    if (list) list.push(r)
    else byPk.set(r.pk, [r])
  }
  const out = new Map<string, { exclusive: number; supply: number }>()
  for (const [pk, list] of byPk) {
    const ex = list.filter((r) => r.exclusive)
    if (ex.length === 0 || !ex.every((r) => RESIDENTIAL.test(`${r.purpose} ${r.etc}`))) continue
    const exclusive = ex.reduce((s, r) => s + r.areaCm2, 0)
    const common = list.filter(isResidentialCommon).reduce((s, r) => s + r.areaCm2, 0)
    if (exclusive <= 0) continue
    out.set(pk, { exclusive, supply: exclusive + common })
  }
  return out
}

export interface SupplyGroup {
  exclusive: number // 0.01㎡
  supply: number // 최빈 공급 0.01㎡
  units: number // 이 전용면적 호실 수
  votes: number // 최빈값을 낸 호실 수
}

/** 같은 전용면적끼리 묶어 공급면적 최빈값. 동률이면 큰 값(잘린 호실은 작게 나오므로). */
export function supplyGroups(units: Iterable<{ exclusive: number; supply: number }>): SupplyGroup[] {
  const counts = new Map<number, Map<number, number>>()
  for (const u of units) {
    let c = counts.get(u.exclusive)
    if (!c) counts.set(u.exclusive, (c = new Map()))
    c.set(u.supply, (c.get(u.supply) ?? 0) + 1)
  }
  const groups: SupplyGroup[] = []
  for (const [exclusive, c] of counts) {
    let best = -1
    let votes = 0
    let units = 0
    for (const [supply, n] of c) {
      units += n
      if (n > votes || (n === votes && supply > best)) {
        best = supply
        votes = n
      }
    }
    groups.push({ exclusive, supply: best, units, votes })
  }
  return groups.sort((a, b) => a.exclusive - b.exclusive)
}

/**
 * 평형 하나에 맞는 묶음: 전용 차이가 ±0.5㎡ 안에서 가장 작은 묶음(같으면 호실이 많은 묶음).
 * 공급이 전용보다 작거나 같으면(주거공용이 0) 믿을 수 없어 쓰지 않는다.
 */
export function matchGroup(exclusiveCm2: number, groups: readonly SupplyGroup[]): SupplyGroup | null {
  let best: SupplyGroup | null = null
  for (const g of groups) {
    if (g.supply <= g.exclusive) continue
    const d = Math.abs(g.exclusive - exclusiveCm2)
    if (d > MATCH_TOLERANCE_CM2) continue
    const bd = best === null ? Infinity : Math.abs(best.exclusive - exclusiveCm2)
    if (d < bd || (d === bd && best !== null && g.units > best.units)) best = g
  }
  return best
}

/**
 * 모든 평형에 전용면적이 정확히 같은 묶음이 있고, 그 최빈값을 호실 2개 이상이 냈으면 더 받을 필요가 없다.
 * (호실 1개짜리 값은 쪽 경계에서 잘린 호실일 수 있어 다음 쪽을 더 본다)
 */
export function allExactlyCovered(exclusivesCm2: readonly number[], groups: readonly SupplyGroup[]): boolean {
  const have = new Set(groups.filter((g) => g.supply > g.exclusive && g.votes >= 2).map((g) => g.exclusive))
  return exclusivesCm2.every((e) => have.has(e))
}

/**
 * 받을 쪽 순서: 1쪽(전체 건수 확인)을 받은 뒤 나머지 쪽을 고르게 펼친다.
 * 전체가 maxPages 이하이면 전부(정확한 최빈값), 넘으면 maxPages 개를 고르게.
 */
export function pagePlan(totalRows: number, maxPages = LEDGER_MAX_PAGES): number[] {
  const pages = Math.ceil(totalRows / LEDGER_PAGE_SIZE)
  if (pages <= 1) return [1]
  if (pages <= maxPages) return Array.from({ length: pages }, (_, i) => i + 1)
  const out = new Set<number>([1])
  for (let i = 1; i < maxPages; i++) out.add(1 + Math.round((i * (pages - 1)) / (maxPages - 1)))
  return [...out]
}

export interface AreaTypeInput {
  id: number
  exclusiveCm2: number
}

export interface SupplyResult {
  id: number
  /** 공급면적 0.01㎡. 못 찾으면 null(not_found) */
  supplyCm2: number | null
}

export function assignSupply(areas: readonly AreaTypeInput[], groups: readonly SupplyGroup[]): SupplyResult[] {
  return areas.map((a) => ({ id: a.id, supplyCm2: matchGroup(a.exclusiveCm2, groups)?.supply ?? null }))
}

/** 오늘(서울) supply_area 기록들의 calls 합 → 남은 호출 수 */
export function remainingLedgerCalls(todayDetails: readonly unknown[], cap = LEDGER_DAILY_CAP): number {
  let used = 0
  for (const d of todayDetails) used += Number((d as { calls?: unknown } | null)?.calls) || 0
  return Math.max(cap - used, 0)
}
