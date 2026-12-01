/** 지역 선택(시·도 > 시·군·구 > 동) 도우미. 순수 함수. */

export interface SigunguRow {
  code: string
  sido_name: string
  sigungu_name: string
  is_capital_area: boolean
  is_active: boolean
  is_collected: boolean
}

export interface SigunguOption {
  code: string
  name: string
}

export interface SidoGroup {
  name: string // 원래 이름(예: 경기도)
  short: string // 표시용(예: 경기)
  sigungus: SigunguOption[]
}

export interface UmdOption {
  code: string
  name: string
}

export interface LatLng {
  lat: number
  lng: number
}

export interface Bounds {
  sw: LatLng
  ne: LatLng
}

const SIDO_SHORT: Record<string, string> = {
  서울특별시: '서울',
  인천광역시: '인천',
  경기도: '경기',
}

/** 시·도 표시 이름: 서울특별시 → 서울. 표에 없으면 "특별시·광역시·특별자치시·도"를 뗀다. */
export function shortSido(name: string): string {
  return SIDO_SHORT[name] ?? name.replace(/(특별자치시|특별자치도|특별시|광역시|도)$/, '')
}

/**
 * 시·도별로 시·군·구를 묶는다. 수집 대상이면서 현행(폐지 안 됨)인 코드만.
 * 시·도 순서는 코드 순(서울 11 → 인천 28 → 경기 41), 시·군·구는 가나다순.
 */
export function groupRegions(rows: readonly SigunguRow[]): SidoGroup[] {
  const groups = new Map<string, { minCode: string; sigungus: SigunguOption[] }>()
  for (const r of rows) {
    if (!r.is_active || !r.is_collected) continue
    const g = groups.get(r.sido_name)
    if (g) {
      g.sigungus.push({ code: r.code, name: r.sigungu_name })
      if (r.code < g.minCode) g.minCode = r.code
    } else {
      groups.set(r.sido_name, { minCode: r.code, sigungus: [{ code: r.code, name: r.sigungu_name }] })
    }
  }
  return [...groups.entries()]
    .sort((a, b) => a[1].minCode.localeCompare(b[1].minCode))
    .map(([name, g]) => ({
      name,
      short: shortSido(name),
      sigungus: [...g.sigungus].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    }))
}

/** 단지 행의 법정동 → 중복 없는 동 목록(가나다순) */
export function uniqueUmds(rows: readonly { umd_code: string | null; umd_name: string | null }[]): UmdOption[] {
  const seen = new Map<string, string>()
  for (const r of rows) {
    if (!r.umd_code || !r.umd_name || seen.has(r.umd_code)) continue
    seen.set(r.umd_code, r.umd_name)
  }
  return [...seen.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name, 'ko'))
}

/** 좌표가 있는 점들의 경계. 하나도 없으면 null */
export function boundsOf(points: readonly { lat: number | null; lng: number | null }[]): Bounds | null {
  let b: Bounds | null = null
  for (const p of points) {
    if (p.lat === null || p.lng === null) continue
    if (b === null) {
      b = { sw: { lat: p.lat, lng: p.lng }, ne: { lat: p.lat, lng: p.lng } }
      continue
    }
    b.sw.lat = Math.min(b.sw.lat, p.lat)
    b.sw.lng = Math.min(b.sw.lng, p.lng)
    b.ne.lat = Math.max(b.ne.lat, p.lat)
    b.ne.lng = Math.max(b.ne.lng, p.lng)
  }
  return b
}

/** 좌표가 없어 지도에 못 올리는 단지 수 */
export function countMissingCoords(points: readonly { lat: number | null; lng: number | null }[]): number {
  return points.filter((p) => p.lat === null || p.lng === null).length
}

/** 지오코더에 넘길 주소: "경기도 성남시 분당구 정자동" */
export function regionAddress(sidoName: string, sigunguName?: string, umdName?: string): string {
  return [sidoName, sigunguName, umdName].filter(Boolean).join(' ')
}
