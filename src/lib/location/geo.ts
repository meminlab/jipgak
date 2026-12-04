/**
 * 입지 지표 계산(BANB-113 A1a, 명세 BANB-109 A1) — 순수 함수. 앱과 계산 스크립트(scripts/location/compute.mjs)가 같이 쓴다.
 * 스크립트가 Node 로 이 파일을 바로 불러오므로 import 없이, 지울 수 있는 TS 문법만 쓴다.
 *
 * - 거리 = 하버사인 직선거리(지구 반지름 6,371,008.8m). QA 표본(37.5° 위도 차 0.0009 → 100.1m)과 ±0.5% 안.
 * - 반경: 3km 안(≤ 3,000m)에서만 가장 가까운 시설을 찾고, 1km 안(≤ 1,000m) 개수를 센다. 경계는 포함(QA Q8).
 * - 도보 추정 = ceil(거리 × 1.3 ÷ 67)분, 최소 1분(QA Q10). 화면은 정수 m 로 저장된 거리로 계산한다.
 * - 역 묶기: 이름(끝 `역`·괄호 부역명 뗌)이 같고 서로 STATION_GROUP_M 이내면 1곳(QA Q11). 노선은 묶인 노선을 모두 보인다.
 *   명세는 100m 였지만 원본(노선별 승강장 좌표)에서 같은 이름 환승역이 대부분 100~400m 떨어져 있어(교대 114m·시청 253m·잠실 394m)
 *   500m(경계 포함)로 둔다 — 2026-12-04 기획 확정(BANB-113). 500m 안 같은 이름 쌍은 모두 실제 환승역이었고, 다른 역(신촌 2호선/경의중앙 701m)은 밖이다.
 */

export const EARTH_RADIUS_M = 6_371_008.8
export const SEARCH_RADIUS_M = 3000
export const COUNT_RADIUS_M = 1000
export const STATION_GROUP_M = 500
/** 길 우회 30% 가정, 분당 67m(시속 약 4km) [추정 공식] */
export const DETOUR = 1.3
export const WALK_M_PER_MIN = 67

export interface Point {
  lat: number
  lng: number
}

const rad = (d: number) => (d * Math.PI) / 180

/** 하버사인 직선거리(m) */
export function distanceM(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 도보 추정(분) = ceil(거리 × 1.3 ÷ 67), 최소 1분 */
export function walkMinutes(distanceMeters: number): number {
  return Math.max(1, Math.ceil((distanceMeters * DETOUR) / WALK_M_PER_MIN))
}

/** 대한민국 대략 범위 안의 좌표인지(원본 좌표 0·빈 값·뒤바뀐 값은 그 시설만 건너뛴다, QA LF-09) */
export function validPoint(lat: unknown, lng: unknown): Point | null {
  const la = typeof lat === 'number' ? lat : typeof lat === 'string' && lat.trim() !== '' ? Number(lat) : NaN
  const ln = typeof lng === 'number' ? lng : typeof lng === 'string' && lng.trim() !== '' ? Number(lng) : NaN
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null
  if (la < 33 || la > 39 || ln < 124 || ln > 132) return null
  return { lat: la, lng: ln }
}

export interface Nearest<T> {
  item: T
  distance: number
}

/**
 * 가장 가까운 것(반경 안, 경계 포함). 없으면 null.
 * 같은 거리면 먼저 나온 것(원본 순서) — 결과가 실행마다 바뀌지 않게.
 */
export function nearestWithin<T extends Point>(from: Point, items: readonly T[], radius = SEARCH_RADIUS_M): Nearest<T> | null {
  let best: Nearest<T> | null = null
  const latPad = radius / 111_000 + 0.001
  for (const it of items) {
    if (Math.abs(it.lat - from.lat) > latPad) continue
    const d = distanceM(from, it)
    if (d <= radius && (best === null || d < best.distance)) best = { item: it, distance: d }
  }
  return best
}

/** 반경 안(경계 포함) 개수 */
export function countWithin(from: Point, items: readonly Point[], radius = COUNT_RADIUS_M): number {
  const latPad = radius / 111_000 + 0.001
  let n = 0
  for (const it of items) {
    if (Math.abs(it.lat - from.lat) > latPad) continue
    if (distanceM(from, it) <= radius) n++
  }
  return n
}

/** 역 이름 비교용: 공백·줄바꿈 제거, 괄호 부역명 제거, 끝 `역` 제거 (`서울역` = `서울`, `서울대입구(관악구청)` = `서울대입구`) */
export function stationKey(name: string): string {
  const s = name.replace(/\s+/g, '').replace(/\([^)]*\)/g, '')
  return s.length > 1 && s.endsWith('역') ? s.slice(0, -1) : s
}

/** 화면용 역 이름: 괄호 부역명을 떼고 끝에 `역` (`서울대입구(관악구청)` → `서울대입구역`, `서울역` → `서울역`) */
export function stationDisplayName(name: string): string {
  return `${stationKey(name)}역`
}

/**
 * 원본 노선명 → 화면 노선 이름. 원본은 운영기관 노선명(경부선·분당선…)이라 이용자가 아는 이름으로 바꾼다.
 * 표에 없으면 원본 그대로.
 */
const LINE_NAMES: Record<string, string> = {
  경부선: '1호선',
  경인선: '1호선',
  경원선: '1호선',
  장항선: '1호선',
  일산선: '3호선',
  안산과천선: '4호선',
  진접선: '4호선',
  분당선: '수인분당선',
  수인선: '수인분당선',
  '수도권 광역철도 8호선': '8호선',
  '서울 도시철도 9호선': '9호선',
  '수도권 도시철도 9호선': '9호선',
  '수도권 경량도시철도 신림선': '신림선',
  '도시철도 7호선': '7호선',
  '인천지하철 1호선': '인천 1호선',
  '인천지하철 2호선': '인천 2호선',
  인천국제공항선: '공항철도',
  김포도시철도: '김포골드라인',
  의정부: '의정부경전철',
  에버라인: '용인경전철',
}

/**
 * 역에 따라 이름이 다른 원본 노선(QA BANB-113 결함 1). 경원선은 용산~왕십리 구간이 경의중앙선이고 1호선은 서지 않는다.
 * 용산(경부선 행 = 1호선)·청량리·회기·광운대(경의중앙선 행이 따로 있음)는 다른 행과 묶여 두 노선이 모두 보인다.
 */
const LINE_BY_STATION: Record<string, Record<string, string>> = {
  경원선: { 용산: '경의중앙선', 이촌: '경의중앙선', 서빙고: '경의중앙선', 한남: '경의중앙선', 옥수: '경의중앙선', 응봉: '경의중앙선', 왕십리: '경의중앙선' },
}

/** 원본 노선명(+ 역 이름) → 화면 노선 이름. 표에 없으면 원본 그대로 */
export function lineDisplayName(raw: string, stationName?: string): string {
  const s = raw.replace(/\s+/g, ' ').trim()
  const byStation = stationName !== undefined ? LINE_BY_STATION[s]?.[stationKey(stationName)] : undefined
  return byStation ?? LINE_NAMES[s] ?? s
}

/** 노선 정렬: `N호선`(번호순) → 그 밖(가나다순) */
export function sortLines(lines: readonly string[]): string[] {
  const num = (l: string) => {
    const m = /^(\d+)호선$/.exec(l)
    return m ? Number(m[1]) : null
  }
  return [...new Set(lines)].sort((a, b) => {
    const na = num(a)
    const nb = num(b)
    if (na !== null && nb !== null) return na - nb
    if (na !== null) return -1
    if (nb !== null) return 1
    return a.localeCompare(b, 'ko')
  })
}

export interface RawStation extends Point {
  name: string
  line: string
}

export interface Station extends Point {
  /** 화면 이름(`강남역`) */
  name: string
  /** 화면 노선(정렬·중복 제거) */
  lines: string[]
  /** 묶인 원본 역 좌표(거리는 그중 가장 가까운 곳) */
  members: Point[]
}

/**
 * 같은 역 다른 노선 묶기: 이름 키가 같고 서로 STATION_GROUP_M(500m) 이내(경계 포함)면 같은 역. 이어진 것은 모두 한 역(단일 연결).
 * 대표 좌표는 첫 원본 역. 거리 계산은 members 중 가장 가까운 곳을 쓴다(stationDistance).
 */
export function groupStations(raw: readonly RawStation[], groupM = STATION_GROUP_M): Station[] {
  const byKey = new Map<string, RawStation[]>()
  for (const s of raw) {
    const k = stationKey(s.name)
    const arr = byKey.get(k)
    if (arr) arr.push(s)
    else byKey.set(k, [s])
  }
  const out: Station[] = []
  for (const list of byKey.values()) {
    const seen = new Array<boolean>(list.length).fill(false)
    for (let i = 0; i < list.length; i++) {
      if (seen[i]) continue
      seen[i] = true
      const group = [list[i]]
      for (let g = 0; g < group.length; g++) {
        for (let j = 0; j < list.length; j++) {
          if (!seen[j] && distanceM(group[g], list[j]) <= groupM) {
            seen[j] = true
            group.push(list[j])
          }
        }
      }
      out.push({
        name: stationDisplayName(group[0].name),
        lines: sortLines(group.map((s) => lineDisplayName(s.line, s.name))),
        lat: group[0].lat,
        lng: group[0].lng,
        members: group.map((s) => ({ lat: s.lat, lng: s.lng })),
      })
    }
  }
  return out
}

/** 묶은 역까지 거리 = 원본 역 중 가장 가까운 곳 */
export function stationDistance(from: Point, st: Station): number {
  let best = Infinity
  for (const m of st.members) best = Math.min(best, distanceM(from, m))
  return best
}

export interface StationResult {
  station: Station
  distance: number
}

/** 가장 가까운 역(3km 안)과 1km 안 역 수(묶은 뒤 개수) */
export function stationMetrics(from: Point, stations: readonly Station[]): { nearest: StationResult | null; within1km: number } {
  let nearest: StationResult | null = null
  let within1km = 0
  const latPad = SEARCH_RADIUS_M / 111_000 + 0.01
  for (const st of stations) {
    if (Math.abs(st.lat - from.lat) > latPad) continue
    const d = stationDistance(from, st)
    if (d <= COUNT_RADIUS_M) within1km++
    if (d <= SEARCH_RADIUS_M && (nearest === null || d < nearest.distance)) nearest = { station: st, distance: d }
  }
  return { nearest, within1km }
}
