/**
 * 추천 설정(명세 A2 v4 "저장", user_preferences) — 순수 함수. 화면·저장소와 무관하게 테스트한다.
 *
 * 저장 형태(DB 검사 제약과 같다)
 *   filters      {buckets: ['p20', …], budget: true, min_households: 300}  (min_households 0 = 제한 없음, 키 없는 옛 행 = 300)
 *   commuters    [{who: 'me'|'spouse', mode: 'transit'|'car', work: {station: 'KRIC 역번호'} | {sigungu: '11680', umd?: '10100'}}] 최대 2명
 *   preferences  {order: [켜진 선호, 중요한 순], off: [고른 뒤 끈 선호], regions: ['11680', …] 최대 5}
 *   excluded_complex_ids  최대 100
 * 주소·회사 이름·좌표는 받지 않는다(근무지는 역 ID 또는 구·동 코드뿐).
 */
import type { BucketKey } from '../map/filter'

export const BUCKET_KEYS: readonly BucketKey[] = ['u10', 'p20', 'p30', 'p40', 'o50']
export const PREF_KEYS = ['commute', 'station', 'school', 'region'] as const
export type PrefKey = (typeof PREF_KEYS)[number]
export type Who = 'me' | 'spouse'
export type Mode = 'transit' | 'car'
export type Work = { station: string } | { sigungu: string; umd?: string }

export interface Commuter {
  who: Who
  mode: Mode
  /** 근무지를 아직 안 골랐으면 null(저장할 때 뺀다) */
  work: Work | null
}

export interface RecommendSettings {
  buckets: BucketKey[]
  budget: boolean
  /** 최소 세대수(BANB-138). 0 = 제한 없음, 그 밖에는 HOUSEHOLD_MIN_OPTIONS 값 */
  minHouseholds: number
  commuters: Commuter[]
  /** 켜진 선호(중요한 순) */
  order: PrefKey[]
  /** 고른 뒤 끈 선호(칩에 취소선으로 남는다) */
  off: PrefKey[]
  regions: string[]
  excluded: number[]
}

/** 최소 세대수 선택지(지도 세대수 하한 눈금과 같은 값, 0 = 제한 없음). DB 검사 제약·RPC 허용 값과 같다 */
export const HOUSEHOLD_MIN_OPTIONS: readonly number[] = [0, 100, 300, 500, 1000, 2000]
/** 최소 세대수 기본값(BANB-137 클라이언트 요청). 키가 없는 옛 행·허용 밖 값도 이 값으로 읽는다. 기준은 이 상수 1곳 */
export const DEFAULT_MIN_HOUSEHOLDS = 300
/** 적은 결과 안내 줄을 띄우는 결과 수 상한(1~이 값) */
export const FEW_RESULTS_MAX = 9

export const MAX_COMMUTERS = 2
export const MAX_REGIONS = 5
export const MAX_EXCLUDED = 100

export const PREF_LABEL: Record<PrefKey, string> = {
  commute: '출퇴근',
  station: '역세권',
  school: '학군',
  region: '선호 지역',
}
export const WHO_LABEL: Record<Who, string> = { me: '나', spouse: '배우자' }

export function emptySettings(): RecommendSettings {
  return { buckets: [], budget: true, minHouseholds: DEFAULT_MIN_HOUSEHOLDS, commuters: [], order: [], off: [], regions: [], excluded: [] }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const STATION_ID = /^[A-Z0-9]{2,8}$/
const CODE5 = /^\d{5}$/

export function isWork(v: unknown): v is Work {
  if (!isObj(v)) return false
  const keys = Object.keys(v).sort().join(',')
  if (keys === 'station') return typeof v.station === 'string' && STATION_ID.test(v.station)
  if (keys === 'sigungu') return typeof v.sigungu === 'string' && CODE5.test(v.sigungu)
  if (keys === 'sigungu,umd') return typeof v.sigungu === 'string' && CODE5.test(v.sigungu) && typeof v.umd === 'string' && CODE5.test(v.umd)
  return false
}

const uniq = <T>(arr: readonly T[]) => [...new Set(arr)]

/**
 * DB 행 → 설정. 형식이 어긋난 값은 버리고 기본값으로(DB 제약이 막지만 오래된 행·수동 수정 대비).
 * 행이 없으면 null(= 아직 추천을 써 본 적 없음 → 시작 카드).
 */
export function parseSettings(
  row: { filters: unknown; commuters: unknown; preferences: unknown; excluded_complex_ids: unknown } | null,
): RecommendSettings | null {
  if (!row) return null
  const s = emptySettings()
  if (isObj(row.filters)) {
    const b = row.filters.buckets
    if (Array.isArray(b)) s.buckets = uniq(b.filter((k): k is BucketKey => BUCKET_KEYS.includes(k as BucketKey)))
    if (typeof row.filters.budget === 'boolean') s.budget = row.filters.budget
    const mh = row.filters.min_households
    if (typeof mh === 'number' && HOUSEHOLD_MIN_OPTIONS.includes(mh)) s.minHouseholds = mh
  }
  if (Array.isArray(row.commuters)) {
    const seen = new Set<Who>()
    for (const c of row.commuters) {
      if (!isObj(c) || (c.who !== 'me' && c.who !== 'spouse') || (c.mode !== 'transit' && c.mode !== 'car') || !isWork(c.work)) continue
      if (seen.has(c.who) || seen.size >= MAX_COMMUTERS) continue
      seen.add(c.who)
      s.commuters.push({ who: c.who, mode: c.mode, work: c.work })
    }
  }
  if (isObj(row.preferences)) {
    const p = row.preferences
    const keys = (v: unknown) => (Array.isArray(v) ? uniq(v.filter((k): k is PrefKey => PREF_KEYS.includes(k as PrefKey))) : [])
    s.order = keys(p.order)
    s.off = keys(p.off).filter((k) => !s.order.includes(k))
    if (Array.isArray(p.regions)) s.regions = uniq(p.regions.filter((c): c is string => typeof c === 'string' && CODE5.test(c))).slice(0, MAX_REGIONS)
  }
  if (Array.isArray(row.excluded_complex_ids)) {
    s.excluded = uniq(row.excluded_complex_ids.filter((n): n is number => Number.isInteger(n) && n > 0)).slice(0, MAX_EXCLUDED)
  }
  return s
}

/** 설정 → DB 행(근무지 없는 출퇴근 카드는 뺀다) */
export function serializeSettings(s: RecommendSettings) {
  return {
    filters: { buckets: BUCKET_KEYS.filter((k) => s.buckets.includes(k)), budget: s.budget, min_households: s.minHouseholds },
    commuters: s.commuters.filter((c) => c.work !== null).map((c) => ({ who: c.who, mode: c.mode, work: c.work })),
    preferences: { order: s.order, off: s.off.filter((k) => !s.order.includes(k)), regions: s.regions.slice(0, MAX_REGIONS) },
    excluded_complex_ids: s.excluded.slice(0, MAX_EXCLUDED),
  }
}

/** 근무지를 고른 출퇴근 사람 */
export function activeCommuters(s: RecommendSettings): Commuter[] {
  return s.commuters.filter((c) => c.work !== null)
}

/**
 * 계산에 실제로 쓰는 선호(켜진 순서 그대로). 출퇴근은 근무지가 하나라도 있어야, 선호 지역은 구를 하나라도 골라야 들어간다.
 * 가중치는 이 목록의 순서(1순위 4, 2순위 3, …).
 */
export function effectivePrefs(s: RecommendSettings): PrefKey[] {
  return s.order.filter((k) => (k === 'commute' ? activeCommuters(s).length > 0 : k === 'region' ? s.regions.length > 0 : true))
}

/** 칩 줄: 켜진 선호(번호) 다음에 끈 선호(취소선). 시장 지표는 화면이 늘 마지막에 붙인다 */
export function prefChips(s: RecommendSettings): { key: PrefKey; on: boolean; rank: number }[] {
  return [...s.order.map((key, i) => ({ key, on: true, rank: i + 1 })), ...s.off.map((key, i) => ({ key, on: false, rank: s.order.length + i + 1 }))]
}

/** 칩 누르기: 켜져 있으면 끄고(끈 목록 맨 앞), 꺼져 있으면 켠다(켜진 목록 맨 뒤) */
export function togglePref(s: RecommendSettings, key: PrefKey): RecommendSettings {
  if (s.order.includes(key)) return { ...s, order: s.order.filter((k) => k !== key), off: [key, ...s.off.filter((k) => k !== key)] }
  return { ...s, order: [...s.order, key], off: s.off.filter((k) => k !== key) }
}

/** 고르지 않은 선호까지 포함해 끄기/켜기(순서 시트). 고른 적 없는 것을 켜면 맨 뒤에 붙는다 */
export function setPrefOn(s: RecommendSettings, key: PrefKey, on: boolean): RecommendSettings {
  if (on) return s.order.includes(key) ? s : { ...s, order: [...s.order, key], off: s.off.filter((k) => k !== key) }
  return s.order.includes(key) ? togglePref(s, key) : s
}

/** 켜진 선호 순서 바꾸기(from → to 자리) */
export function movePref(s: RecommendSettings, from: number, to: number): RecommendSettings {
  if (from === to || from < 0 || to < 0 || from >= s.order.length || to >= s.order.length) return s
  const order = [...s.order]
  const [k] = order.splice(from, 1)
  order.splice(to, 0, k)
  return { ...s, order }
}

/** 질문 3단계: 카드 누르기 = 고르기(맨 뒤에 번호) / 다시 누르면 빼기 */
export function pickPref(s: RecommendSettings, key: PrefKey): RecommendSettings {
  if (s.order.includes(key)) return { ...s, order: s.order.filter((k) => k !== key), off: s.off.filter((k) => k !== key) }
  return { ...s, order: [...s.order, key], off: s.off.filter((k) => k !== key) }
}

export function toggleRegion(s: RecommendSettings, code: string): { next: RecommendSettings; full: boolean } {
  if (s.regions.includes(code)) return { next: { ...s, regions: s.regions.filter((c) => c !== code) }, full: false }
  if (s.regions.length >= MAX_REGIONS) return { next: s, full: true }
  return { next: { ...s, regions: [...s.regions, code] }, full: false }
}

/** 이 단지 빼기. 100곳이 차 있으면 full */
export function excludeComplex(s: RecommendSettings, complexId: number): { next: RecommendSettings; full: boolean } {
  if (s.excluded.includes(complexId)) return { next: s, full: false }
  if (s.excluded.length >= MAX_EXCLUDED) return { next: s, full: true }
  return { next: { ...s, excluded: [...s.excluded, complexId] }, full: false }
}

export function restoreComplex(s: RecommendSettings, complexId: number): RecommendSettings {
  return { ...s, excluded: s.excluded.filter((id) => id !== complexId) }
}

// ---------------------------------------------------------------------------
// RPC 인자
// ---------------------------------------------------------------------------

export interface StationOption {
  id: string
  name: string
  lines: string[]
  sigungu: string
}

/** 역 이름 비교용: 공백·끝 "역" 떼기 */
const stationKey = (s: string) => s.replace(/\s+/g, '').replace(/역$/, '')

/** 근무지 역 검색: 이름이 검색어로 시작하는 역 먼저, 그다음 포함하는 역(목록 순서 유지), 최대 limit 개 */
export function searchStations(list: readonly StationOption[], q: string, limit = 30): StationOption[] {
  const k = stationKey(q)
  if (!k) return []
  const starts: StationOption[] = []
  const contains: StationOption[] = []
  for (const s of list) {
    const n = stationKey(s.name)
    if (n.startsWith(k)) starts.push(s)
    else if (n.includes(k)) contains.push(s)
  }
  return [...starts, ...contains].slice(0, limit)
}

/** 근무지 → 시군구 코드(역은 역이 속한 구). 역 목록에 없는 역 ID 면 null */
export function workSigungu(work: Work, stations: ReadonlyMap<string, StationOption>): string | null {
  if ('station' in work) return stations.get(work.station)?.sigungu ?? null
  return work.sigungu
}

export interface BudgetParam {
  area_over: number
  limits: Record<string, [number, number]>
}

export interface RecommendParams {
  p_buckets: string[]
  p_budget: BudgetParam | null
  p_prefs: PrefKey[]
  p_regions: string[]
  p_commuters: { same: string; adjacent: string[] }[]
  p_excluded: number[]
  /** 0 = 거르기 없음 */
  p_min_households: number
}

/**
 * 설정 → recommend_complexes 인자. 서버는 인접 구 표를 들고 있지 않아 사람마다 "같은 구 / 옆 구"를 여기서 만든다.
 * 근무지 구를 못 찾은 사람(역 목록에서 사라진 역)은 빠지고, 그래서 아무도 안 남으면 출퇴근 선호도 빠진다.
 */
export function recommendParams(
  s: RecommendSettings,
  budget: BudgetParam | null,
  stations: ReadonlyMap<string, StationOption>,
  adjacency: Readonly<Record<string, readonly string[]>>,
): RecommendParams {
  const commuters: RecommendParams['p_commuters'] = []
  for (const c of activeCommuters(s)) {
    const same = workSigungu(c.work!, stations)
    if (same) commuters.push({ same, adjacent: [...(adjacency[same] ?? [])] })
  }
  const prefs = effectivePrefs(s).filter((k) => k !== 'commute' || commuters.length > 0)
  return {
    p_buckets: BUCKET_KEYS.filter((k) => s.buckets.includes(k)),
    p_budget: s.budget ? budget : null,
    p_prefs: prefs,
    p_regions: prefs.includes('region') ? s.regions : [],
    p_commuters: prefs.includes('commute') ? commuters : [],
    p_excluded: s.excluded,
    p_min_households: s.minHouseholds,
  }
}

/** 최소 세대수 칩 짧은 형식(지도 세대수 칩과 같은 문자열): "300세대+", 제한 없음이면 null */
export function householdShort(min: number): string | null {
  return min > 0 ? `${min.toLocaleString('ko-KR')}세대+` : null
}

/**
 * 적은 결과 안내 줄(BANB-138 8절): 최소 세대수가 켜져 있고 보이는 결과가 1~9개면 "300세대 이상 후보가 N곳이에요."
 * N = 화면에 실제로 보이는 결과 수(뺀 단지 반영, 결정 HQ1). 그 밖에는 null
 */
export function fewResultsLine(min: number, shown: number): string | null {
  if (min <= 0 || shown < 1 || shown > FEW_RESULTS_MAX) return null
  return `${min.toLocaleString('ko-KR')}세대 이상 후보가 ${shown.toLocaleString('ko-KR')}곳이에요.`
}

/** 결과 머리 요약: "20·30평대 · 예산 안 · 300세대+" (평형을 안 고르면 "전체 평형", 세대수 제한 없음이면 생략) */
export function filterSummary(s: RecommendSettings, budgetApplied: boolean): string {
  const picked = BUCKET_KEYS.filter((k) => s.buckets.includes(k))
  let size = '전체 평형'
  if (picked.length > 0 && picked.length < BUCKET_KEYS.length) {
    const nums = picked.map((k) => (k === 'u10' ? '10평대 이하' : k === 'o50' ? '50평대+' : `${k.slice(1)}`))
    const plain = nums.filter((n) => /^\d+$/.test(n))
    const others = nums.filter((n) => !/^\d+$/.test(n))
    size = [...(others[0] === '10평대 이하' ? ['10평대 이하'] : []), ...(plain.length ? [`${plain.join('·')}평대`] : []), ...(others.includes('50평대+') ? ['50평대+'] : [])].join(' · ')
  }
  return [size, ...(budgetApplied ? ['예산 안'] : []), ...(householdShort(s.minHouseholds) ? [householdShort(s.minHouseholds)!] : [])].join(' · ')
}
