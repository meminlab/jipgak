/**
 * 입지 묶음 표시(BANB-113 A1a · BANB-114 A1b) — 순수 함수. 단지 상세 `입지` 카드와 비교 표 `입지` 행이 같은 값을 쓴다.
 *
 * 상태(QA LN, 명세 보충 Q9)
 *   ready    = complex_location_metrics 행 있음
 *   noCoords = 행 없음 + 단지 좌표 없음 → `위치 정보가 없어 계산하지 못했어요`
 *   pending  = 행 없음 + 좌표 있음 → `입지 정보 준비 중`
 *   비교 표에서는 noCoords·pending 모두 `—`.
 * 묶음(source_dates 키)이 계산 전이면 그 줄을 숨긴다(A1b 전 학원·병원·마트, 기획 결정 12-03).
 * 계산한 묶음의 이름·거리 null = `3km 안에 없음`. 개수 0 = `0곳`.
 */
import { walkMinutes } from './geo'

export type SourceGroup = 'station' | 'school' | 'park' | 'store' | 'mart'

export interface LocationMetrics {
  stationName: string | null
  stationLines: string[] | null
  stationDistanceM: number | null
  stations1km: number | null
  elementaryName: string | null
  elementaryDistanceM: number | null
  middleName: string | null
  middleDistanceM: number | null
  parkName: string | null
  parkDistanceM: number | null
  academies1km: number | null
  hospitals1km: number | null
  martName: string | null
  martDistanceM: number | null
  /** 묶음별 원본 기준일. 키가 있으면 그 묶음은 계산함 */
  sourceDates: Partial<Record<SourceGroup, string>>
}

/** DB 행(complex_location_metrics) */
export interface LocationRowDb {
  station_name: string | null
  station_lines: string[] | null
  station_distance_m: number | null
  stations_1km: number | null
  elementary_name: string | null
  elementary_distance_m: number | null
  middle_name: string | null
  middle_distance_m: number | null
  park_name: string | null
  park_distance_m: number | null
  academies_1km: number | null
  hospitals_1km: number | null
  mart_name: string | null
  mart_distance_m: number | null
  source_dates: unknown
}

const GROUPS: readonly SourceGroup[] = ['station', 'school', 'park', 'store', 'mart']

/** DB 행 → 표시 값. source_dates 는 묶음 키의 문자열 값만 남긴다 */
export function parseLocationRow(r: LocationRowDb | null): LocationMetrics | null {
  if (!r) return null
  const dates: Partial<Record<SourceGroup, string>> = {}
  if (r.source_dates && typeof r.source_dates === 'object' && !Array.isArray(r.source_dates)) {
    const src = r.source_dates as Record<string, unknown>
    for (const g of GROUPS) if (typeof src[g] === 'string') dates[g] = src[g] as string
  }
  return {
    stationName: r.station_name,
    stationLines: r.station_lines,
    stationDistanceM: r.station_distance_m,
    stations1km: r.stations_1km,
    elementaryName: r.elementary_name,
    elementaryDistanceM: r.elementary_distance_m,
    middleName: r.middle_name,
    middleDistanceM: r.middle_distance_m,
    parkName: r.park_name,
    parkDistanceM: r.park_distance_m,
    academies1km: r.academies_1km,
    hospitals1km: r.hospitals_1km,
    martName: r.mart_name,
    martDistanceM: r.mart_distance_m,
    sourceDates: dates,
  }
}

export type LocationState = 'ready' | 'pending' | 'noCoords'

export function locationState(location: LocationMetrics | null, hasCoords: boolean): LocationState {
  if (location) return 'ready'
  return hasCoords ? 'pending' : 'noCoords'
}

export const PENDING_TEXT = '입지 정보 준비 중'
export const NO_COORDS_TEXT = '위치 정보가 없어 계산하지 못했어요'
export const NOT_WITHIN_TEXT = '3km 안에 없음'
export const ESTIMATE_NOTE = '직선거리 기준 추정이에요(도보 = 직선거리 × 1.3 ÷ 분당 67m). 배정 학교는 학구도안내서비스에서 확인하세요.'

/** 이보다 가까우면 `50m 이내`(BANB-129). 좌표가 주소 대표점이라 `0m`·"단지 안"으로 단정하지 않는다 */
export const NEAR_M = 50
export const NEAR_TEXT = `${NEAR_M}m 이내`

/**
 * 거리 표기(명세 보충 Q7 · BANB-129): m 정수 반올림, 50 미만 `50m 이내`, 1,000 미만 `620m`,
 * 이상 km 소수 첫째 반올림(`1.3km`, 3,000 → `3.0km`). 역·학교·공원·마트 모두 같은 규칙.
 */
export function formatDistance(m: number): string {
  const r = Math.round(m)
  if (r < NEAR_M) return NEAR_TEXT
  if (r < 1000) return `${r}m`
  return `${(Math.round(r / 100) / 10).toFixed(1)}km`
}

/** `620m · 도보 약 13분`. 도보는 최소 1분(`50m 이내 · 도보 약 1분`) */
export function distanceWalkText(m: number): string {
  return `${formatDistance(m)} · 도보 약 ${walkMinutes(Math.round(m))}분`
}

/**
 * 노선 표기(디자인 v1): 번호 노선이 이어지면 `2·5호선`, 섞이면 `1호선·경의중앙선`. 3개 이상이면 앞 2개 + ` 외 N`.
 */
export function linesText(lines: readonly string[] | null): string {
  if (!lines || lines.length === 0) return ''
  const head = lines.slice(0, 2)
  const nums = head.map((l) => /^(\d+)호선$/.exec(l)?.[1] ?? null)
  const joined = nums.every((n) => n !== null) ? `${nums.join('·')}호선` : head.join('·')
  return lines.length > 2 ? `${joined} 외 ${lines.length - 2}` : joined
}

/** 학교 이름 줄임(명세 예시 `○○초`): 끝 `초등학교` → `초`, `중학교` → `중` */
export function schoolShortName(name: string): string {
  return name.replace(/초등학교$/, '초').replace(/중학교$/, '중')
}

export type LocationIcon = 'station' | 'stations' | 'school' | 'park' | 'academy' | 'hospital' | 'mart'

export interface LocationRow {
  id: 'station' | 'stations1km' | 'elementary' | 'middle' | 'park' | 'academies' | 'hospitals' | 'mart'
  icon: LocationIcon
  label: string
  /** 큰 글씨 값. null = `3km 안에 없음`(회색) */
  value: string | null
  /** 값 옆 보조(노선) */
  tag?: string | null
  /** 아래 줄(거리·도보) */
  sub?: string | null
}

const has = (loc: LocationMetrics, g: SourceGroup) => typeof loc.sourceDates[g] === 'string'

const place = (
  id: LocationRow['id'],
  icon: LocationIcon,
  label: string,
  name: string | null,
  dist: number | null,
  walk = false,
): LocationRow =>
  name === null || dist === null
    ? { id, icon, label, value: null }
    : { id, icon, label, value: name, sub: walk ? distanceWalkText(dist) : formatDistance(dist) }

const count = (id: LocationRow['id'], icon: LocationIcon, label: string, n: number | null): LocationRow => ({
  id,
  icon,
  label,
  value: `${(n ?? 0).toLocaleString('ko-KR')}곳`,
})

/** 상세 `입지` 카드 줄(계산한 묶음만). 순서: 역 · 1km 안 역 · 초 · 중 · 공원 · (A1b) 학원 · 병원 · 마트 */
export function locationRows(loc: LocationMetrics): LocationRow[] {
  const rows: LocationRow[] = []
  if (has(loc, 'station')) {
    const st = place('station', 'station', '역', loc.stationName, loc.stationDistanceM, true)
    if (st.value !== null) st.tag = linesText(loc.stationLines)
    rows.push(st, count('stations1km', 'stations', '1km 안 역', loc.stations1km))
  }
  if (has(loc, 'school')) {
    rows.push(
      place('elementary', 'school', '초등학교', loc.elementaryName && schoolShortName(loc.elementaryName), loc.elementaryDistanceM),
      place('middle', 'school', '중학교', loc.middleName && schoolShortName(loc.middleName), loc.middleDistanceM),
    )
  }
  if (has(loc, 'park')) rows.push(place('park', 'park', '공원', loc.parkName, loc.parkDistanceM))
  if (has(loc, 'store')) {
    rows.push(count('academies', 'academy', '학원 1km 안', loc.academies1km), count('hospitals', 'hospital', '병원·의원 1km 안', loc.hospitals1km))
  }
  if (has(loc, 'mart')) rows.push(place('mart', 'mart', '대형마트', loc.martName, loc.martDistanceM))
  return rows
}

/** 출처 이름(묶음별). 기준일은 source_dates */
const SOURCE_NAMES: Record<SourceGroup, string> = {
  station: '도시철도역사정보(국가철도공단)',
  school: '전국초중등학교위치표준데이터',
  park: '전국도시공원정보표준데이터',
  store: '상가(상권)정보(소상공인시장진흥공단)',
  mart: '대규모점포 인허가(행정안전부)',
}

/**
 * 이용허락 문구(QA LU-03, BANB-114). 다섯 원본 모두 공공누리 유형이 붙지 않은 공공데이터다.
 * 역·상가정보·대규모점포는 포털 표기 `이용허락범위 제한 없음`, 학교·공원(표준데이터)은 포털에 표기가 없다
 * (포털 정책: 공공누리는 저작물이 포함된 데이터에만 붙임) — docs/ops-location.md.
 */
export const LICENSE_TEXT = '공공데이터포털(이용허락범위 제한 없음)'

/** 출처·기준일 줄: `도시철도역사정보(국가철도공단) 2026-06-18 · … · 공공데이터포털(이용허락범위 제한 없음)` */
export function locationSourceText(loc: LocationMetrics): string {
  const parts = GROUPS.filter((g) => has(loc, g)).map((g) => `${SOURCE_NAMES[g]} ${loc.sourceDates[g]}`)
  return `${parts.join(' · ')} · ${LICENSE_TEXT}`
}
