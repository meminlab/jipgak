/**
 * 추천 출퇴근 지역 기준용 지리 계산(BANB-128, 명세 BANB-109 A2 + 보충 RQ11) — 순수 함수.
 * 정적 파일 생성 스크립트(scripts/recommend/build-geo.mjs)가 Node 로 바로 불러오므로 import 없이, 지울 수 있는 TS 문법만 쓴다.
 *
 * - 인접 구: 시군구 경계 파일(public/geo/sigungu-boundary-*.json)에서 경계를 **선으로 공유**하면 인접(강 건너 포함).
 *   공유 길이 = 두 구 경계에 똑같이 들어 있는 변(이웃한 꼭짓점 두 개, 방향 무관)의 길이 합.
 *   꼭짓점 하나만 닿거나(길이 0) 공유 길이가 minSharedM(200m) 미만이면 인접이 아니다(단순화 오차 방지).
 *   경계 파일은 mapshaper 로 위상을 지키며 단순화해 이웃 구가 같은 꼭짓점을 쓴다(공유 꼭짓점 3,295개 / 5,985개 확인).
 * - 점이 속한 구: 짝수-홀수 규칙(ray casting). 구멍(안쪽 고리) 안이면 밖.
 */

export type Position = [number, number] // [lng, lat]
export type Ring = Position[]
export type PolygonCoords = Ring[]

export interface BoundaryFeature {
  properties: { code: string }
  geometry: { type: 'Polygon'; coordinates: PolygonCoords } | { type: 'MultiPolygon'; coordinates: PolygonCoords[] }
}

export const MIN_SHARED_M = 200
const EARTH_RADIUS_M = 6_371_008.8

const rad = (d: number) => (d * Math.PI) / 180

/** 하버사인 직선거리(m), [lng, lat] 두 점 */
export function segmentLengthM(a: Position, b: Position): number {
  const dLat = rad(b[1] - a[1])
  const dLng = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function polygonsOf(f: BoundaryFeature): PolygonCoords[] {
  return f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
}

const pointKey = (p: Position) => `${p[0]},${p[1]}`
/** 방향 없는 변 키 */
const edgeKey = (a: Position, b: Position) => {
  const ka = pointKey(a)
  const kb = pointKey(b)
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

/** 구마다 변 키 → 길이(m). 같은 구 안에서 같은 변이 두 번이면 한 번만 */
function edgesOf(f: BoundaryFeature): Map<string, number> {
  const out = new Map<string, number>()
  for (const poly of polygonsOf(f)) {
    for (const ring of poly) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i]
        const b = ring[i + 1]
        if (a[0] === b[0] && a[1] === b[1]) continue
        out.set(edgeKey(a, b), segmentLengthM(a, b))
      }
    }
  }
  return out
}

/** 두 구 쌍마다 공유 경계 길이(m). 키 = "작은코드|큰코드" */
export function sharedBorderLengths(features: readonly BoundaryFeature[]): Map<string, number> {
  const owners = new Map<string, { codes: string[]; len: number }>()
  for (const f of features) {
    const code = f.properties.code
    for (const [k, len] of edgesOf(f)) {
      const o = owners.get(k)
      if (o) {
        if (!o.codes.includes(code)) o.codes.push(code)
      } else owners.set(k, { codes: [code], len })
    }
  }
  const out = new Map<string, number>()
  for (const { codes, len } of owners.values()) {
    if (codes.length < 2) continue
    const sorted = [...codes].sort()
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const key = `${sorted[i]}|${sorted[j]}`
        out.set(key, (out.get(key) ?? 0) + len)
      }
    }
  }
  return out
}

/** 인접 구 표: 코드 → 인접 코드(오름차순). 모든 구가 키로 들어간다(인접이 없으면 빈 배열). 대칭·자기 자신 없음 */
export function adjacencyOf(features: readonly BoundaryFeature[], minSharedM = MIN_SHARED_M): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const f of features) out[f.properties.code] = []
  for (const [key, len] of sharedBorderLengths(features)) {
    if (len < minSharedM) continue
    const [a, b] = key.split('|')
    out[a].push(b)
    out[b].push(a)
  }
  for (const k of Object.keys(out)) out[k].sort()
  return out
}

function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 점(경도·위도)이 그 구 안인지(구멍 안이면 밖) */
export function featureContains(f: BoundaryFeature, lng: number, lat: number): boolean {
  for (const poly of polygonsOf(f)) {
    if (poly.length === 0 || !inRing(lng, lat, poly[0])) continue
    let hole = false
    for (let h = 1; h < poly.length; h++) if (inRing(lng, lat, poly[h])) hole = true
    if (!hole) return true
  }
  return false
}

/** 점이 속한 구 코드(없으면 null). 경계 위 점처럼 둘 이상이면 코드가 작은 쪽 */
export function sigunguAt(features: readonly BoundaryFeature[], lng: number, lat: number): string | null {
  const hits = features.filter((f) => featureContains(f, lng, lat)).map((f) => f.properties.code)
  hits.sort()
  return hits[0] ?? null
}

/**
 * 대표 좌표 = 점들의 단순 평균(소수 6자리 반올림). 출퇴근 시간 조회(BANB-134)의 도착지에 쓴다.
 *   - 역: 같은 역으로 묶은 원본 좌표들(이름 + 500m, BANB-113)의 평균
 *   - 동: 그 동 단지 좌표의 평균(Edge Function 이 같은 규칙으로 계산 — supabase/functions/_shared/commute.ts averagePoint)
 * 좌표가 없는(null·숫자 아님) 점은 뺀다. 남는 점이 없으면 null.
 */
export function centerOf(points: readonly { lat: number | null; lng: number | null }[]): { lat: number; lng: number } | null {
  let lat = 0
  let lng = 0
  let n = 0
  for (const p of points) {
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue
    lat += p.lat
    lng += p.lng
    n++
  }
  if (n === 0) return null
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6
  return { lat: r6(lat / n), lng: r6(lng / n) }
}
