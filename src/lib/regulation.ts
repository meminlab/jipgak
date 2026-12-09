/**
 * 규제지역(투기과열·조정)·토지거래허가구역 판정 — BANB-102 명세 G2, BANB-105(R1). 순수 함수.
 * 단지 배지·규제 안내 시트(R1), 지도 규제 레이어(R2), 갭 옆 안내(BANB-98)가 같이 쓴다.
 *
 * 데이터: policy_rules 의 두 키(region_scope all)
 *   - region.regulated_sigungu   { codes: string[] }                       — 정해진 끝 날짜 없음
 *   - region.land_permit_sigungu { zones: [{ name, codes, from, to, designator, source_url }] }
 * 토허 판정(오늘 = KST 날짜):
 *   from ≤ 오늘 ≤ to → 지정 중(active) / 오늘 > to → 확인 중(checking, 기한 지남·목록 미갱신) / 오늘 < from → 없음
 *   한 코드가 여러 묶음에 있으면 지정 중이 하나라도 있으면 지정 중, 없고 지난 묶음이 있으면 확인 중(QA Q3).
 * from·to 가 없거나 형식이 틀린 묶음은 무시하고 콘솔 경고만 남긴다(QA Q4, 형식은 DB 테스트가 막는다).
 * 단지 판정은 complexes.sigungu_code(현재 코드)로만 한다.
 */
import { lookup, type Policy, type Region } from './calc/policy'
import type { SidoGroup } from './map/regions'

export const REGULATED_KEY = 'region.regulated_sigungu'
export const LAND_PERMIT_KEY = 'region.land_permit_sigungu'

const ANY_REGION: Region = { isCapital: false, isRegulated: false }

export type LandPermitStatus = 'active' | 'checking' | 'none'

export interface LandPermitZone {
  name: string
  codes: readonly string[]
  from: string // YYYY-MM-DD(포함)
  to: string // YYYY-MM-DD(포함)
  designator: string | null
  sourceUrl: string | null
}

export interface Regulation {
  regulatedCodes: ReadonlySet<string>
  zones: readonly LandPermitZone[]
  regulatedSourceUrl: string | null
  landPermitSourceUrl: string | null
  /** 화면의 "확인일": 두 키 checked_on 중 늦은 날. 둘 다 없으면 null(확인일 줄 숨김, QA Q5) */
  checkedOn: string | null
  /** 1주택 보유하며 규제지역 추가 구입 취득세 %(tax.acquisition.second_house regulated, BANB-148). 행이 없으면 null/없음 */
  secondHouseTaxPct?: number | null
}

/** 오늘(한국 시간) YYYY-MM-DD. 기기 시간대와 무관하게 UTC+9 로 계산한다. */
export function kstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10)
}

function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null
}

/** region.land_permit_sigungu 값 → 묶음 목록. 깨진 값은 빈 목록, 형식이 틀린 묶음은 무시 + 경고. */
export function parseZones(value: unknown, warn: (msg: string) => void = console.warn): LandPermitZone[] {
  const zones = (value as { zones?: unknown } | null | undefined)?.zones
  if (!Array.isArray(zones)) return []
  const out: LandPermitZone[] = []
  zones.forEach((z: unknown, i) => {
    const o = (z ?? {}) as Record<string, unknown>
    const codes = Array.isArray(o.codes) ? o.codes.filter((c): c is string => typeof c === 'string') : null
    if (typeof z !== 'object' || z === null || !codes || !isIsoDate(o.from) || !isIsoDate(o.to) || o.from > o.to) {
      warn(`${LAND_PERMIT_KEY} zones[${i}] 형식이 틀려 무시합니다(codes 배열, from·to YYYY-MM-DD, from ≤ to)`)
      return
    }
    out.push({
      name: str(o.name) ?? '',
      codes,
      from: o.from,
      to: o.to,
      designator: str(o.designator),
      sourceUrl: str(o.source_url),
    })
  })
  return out
}

/** Policy → 규제 판정 데이터. 설정값을 못 읽었으면 null(배지 없이 화면은 정상, QA B-12). */
export function regulationOf(policy: Policy | null | undefined, warn?: (msg: string) => void): Regulation | null {
  if (!policy) return null
  const codes = (lookup(policy, REGULATED_KEY, ANY_REGION) as { codes?: unknown } | undefined)?.codes
  const regMeta = policy.meta.get(REGULATED_KEY)
  const landMeta = policy.meta.get(LAND_PERMIT_KEY)
  const dates = [regMeta?.checkedOn, landMeta?.checkedOn].filter((d): d is string => typeof d === 'string')
  return {
    regulatedCodes: new Set(Array.isArray(codes) ? codes.filter((c): c is string => typeof c === 'string') : []),
    zones: parseZones(lookup(policy, LAND_PERMIT_KEY, ANY_REGION), warn),
    regulatedSourceUrl: regMeta?.sourceUrl ?? null,
    landPermitSourceUrl: landMeta?.sourceUrl ?? null,
    checkedOn: dates.length > 0 ? dates.reduce((a, b) => (a > b ? a : b)) : null,
    secondHouseTaxPct: secondHouseTaxPct(policy),
  }
}

/** 규제지역 추가 구입(1주택 보유, 팔지 않음) 취득세 %. 일반세율 행이거나 없으면 null */
function secondHouseTaxPct(policy: Policy): number | null {
  const v = lookup(policy, 'tax.acquisition.second_house', { isCapital: false, isRegulated: true }) as { rate_pct?: unknown } | undefined
  return typeof v?.rate_pct === 'number' ? v.rate_pct : null
}

/** 규제지역(투기과열·조정) 여부 */
export function isRegulatedCode(reg: Regulation | null, code: string | null | undefined): boolean {
  return !!reg && !!code && reg.regulatedCodes.has(code)
}

export interface LandPermitResult {
  status: LandPermitStatus
  /** 상태를 만든 묶음: 지정 중이면 지정 중인 묶음, 확인 중이면 기한이 지난 묶음(끝난 날이 늦은 순) */
  zones: LandPermitZone[]
}

/** 토지거래허가 상태(today = KST YYYY-MM-DD) */
export function landPermitOf(reg: Regulation | null, code: string | null | undefined, today: string): LandPermitResult {
  if (!reg || !code) return { status: 'none', zones: [] }
  const mine = reg.zones.filter((z) => z.codes.includes(code))
  const active = mine.filter((z) => z.from <= today && today <= z.to)
  if (active.length > 0) return { status: 'active', zones: active }
  const expired = mine.filter((z) => z.to < today).sort((a, b) => b.to.localeCompare(a.to))
  if (expired.length > 0) return { status: 'checking', zones: expired }
  return { status: 'none', zones: [] }
}

export type BadgeKind = 'regulated' | 'landPermit' | 'landPermitChecking'

export interface RegulationBadge {
  kind: BadgeKind
  label: string
}

export const BADGE_LABEL: Record<BadgeKind, string> = {
  regulated: '투기과열·조정',
  landPermit: '토지거래허가',
  landPermitChecking: '토지거래허가 확인 중',
}

/** 단지 배지(시안 순서: 투기과열·조정 → 토지거래허가). 해당 없으면 빈 배열("비규제" 배지 없음). */
export function regulationBadges(reg: Regulation | null, code: string | null | undefined, today: string): RegulationBadge[] {
  const out: RegulationBadge[] = []
  if (isRegulatedCode(reg, code)) out.push({ kind: 'regulated', label: BADGE_LABEL.regulated })
  const lp = landPermitOf(reg, code, today).status
  if (lp === 'active') out.push({ kind: 'landPermit', label: BADGE_LABEL.landPermit })
  if (lp === 'checking') out.push({ kind: 'landPermitChecking', label: BADGE_LABEL.landPermitChecking })
  return out
}

/** 전체 목록에 "확인 중"(기한 지남) 묶음이 하나라도 있는지 — 지도 범례 기준(QA Q2) */
export function hasCheckingZone(reg: Regulation | null, today: string): boolean {
  if (!reg) return false
  const codes = new Set(reg.zones.flatMap((z) => z.codes))
  return [...codes].some((c) => landPermitOf(reg, c, today).status === 'checking')
}

// ---------------------------------------------------------------------------
// 지도 ⓘ 안내 시트 "지금 지도에 표시하는 지역" 카드(QA Q6). 문구는 데이터로 만든다(코드에 지역 이름을 고정하지 않음).
// ---------------------------------------------------------------------------

export interface ZoneSummary {
  name: string
  count: number
  from: string
  to: string
  designator: string | null
  status: 'active' | 'checking'
}

export interface RegionSummary {
  regulated: { count: number; description: string } | null
  landPermit: { count: number; zones: ZoneSummary[] } | null
}

/**
 * 시·도별 개수 + 이름: "서울 전역 25곳 · 경기 15곳(과천시·광명시·구리시 외 12곳)".
 * 수집 대상 시·군·구를 모두 덮는 시·도는 "전역", 그 외는 가나다순 이름 앞 3개 + 외 N곳.
 */
export function describeCodes(codes: Iterable<string>, groups: readonly SidoGroup[]): string {
  const set = new Set(codes)
  const parts: string[] = []
  let known = 0
  for (const g of groups) {
    const hit = g.sigungus.filter((s) => set.has(s.code))
    if (hit.length === 0) continue
    known += hit.length
    if (hit.length === g.sigungus.length) {
      parts.push(`${g.short} 전역 ${hit.length}곳`)
    } else {
      const names = hit.slice(0, 3).map((s) => s.name).join('·')
      parts.push(`${g.short} ${hit.length}곳(${names}${hit.length > 3 ? ` 외 ${hit.length - 3}곳` : ''})`)
    }
  }
  if (set.size > known) parts.push(`기타 ${set.size - known}곳`)
  return parts.join(' · ')
}

/** 지도 ⓘ 카드: 규제지역 개수·설명, 지금 표시하는 토허 묶음(시작 전 묶음은 빼고, 지난 묶음은 확인 중). */
export function regionSummary(reg: Regulation | null, today: string, groups: readonly SidoGroup[]): RegionSummary {
  if (!reg) return { regulated: null, landPermit: null }
  const regulated =
    reg.regulatedCodes.size > 0 ? { count: reg.regulatedCodes.size, description: describeCodes(reg.regulatedCodes, groups) } : null
  const shown = reg.zones.filter((z) => z.from <= today)
  const zones: ZoneSummary[] = shown.map((z) => ({
    name: z.name,
    count: new Set(z.codes).size,
    from: z.from,
    to: z.to,
    designator: z.designator,
    status: today <= z.to ? 'active' : 'checking',
  }))
  const count = new Set(shown.flatMap((z) => z.codes)).size
  return { regulated, landPermit: zones.length > 0 ? { count, zones } : null }
}

/**
 * 안내 시트 출처 링크. 단지는 그 단지에 해당하는 규제지역·토허 묶음의 출처, 지역(ⓘ)은 규제지역 + 표시 중인 묶음 출처.
 * 서로 다른 URL 이 하나면 "고시 출처 보기", 여럿이면 종류별 이름.
 */
export function regulationSources(
  reg: Regulation,
  target: { kind: 'complex'; code: string } | { kind: 'region' },
  today: string,
): { label: string; url: string }[] {
  const list: { label: string; url: string }[] = []
  const push = (label: string, url: string | null) => {
    if (url && !list.some((s) => s.url === url)) list.push({ label, url })
  }
  if (target.kind === 'complex') {
    if (isRegulatedCode(reg, target.code)) push('규제지역 출처', reg.regulatedSourceUrl)
    for (const z of landPermitOf(reg, target.code, today).zones) push('토지거래허가 출처', z.sourceUrl ?? reg.landPermitSourceUrl)
  } else {
    push('규제지역 출처', reg.regulatedSourceUrl)
    for (const z of reg.zones.filter((z) => z.from <= today)) push(`${z.name || '토지거래허가'} 출처`, z.sourceUrl)
  }
  return list.length === 1 ? [{ label: '고시 출처 보기', url: list[0].url }] : list
}
