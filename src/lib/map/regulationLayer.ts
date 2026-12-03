/**
 * 지도 규제 레이어(BANB-102 명세 G1, 시안 BANB-103 v1) — BANB-106(R2). 순수 함수.
 *   - 켜짐 저장값 `jipgak.mapLayers.v1` = {"regulation": true|false}. 깨진 값은 꺼짐.
 *   - 경계 파일(public/geo, 시군구 코드 1개 속성) → 시군구별 경로 목록.
 *   - 시군구별 면 모양: 규제지역 = 면 채움, 토허 지정 중 = 실선 테두리, 토허 확인 중 = 점선 테두리. 둘 다 아니면 그리지 않음.
 * 판정은 lib/regulation(R1)의 함수만 쓴다.
 */
import { hasCheckingZone, isRegulatedCode, landPermitOf, type Regulation } from '../regulation'

// ---------------------------------------------------------------------------
// 켜짐 저장값
// ---------------------------------------------------------------------------

export const MAP_LAYERS_KEY = 'jipgak.mapLayers.v1'

export interface MapLayers {
  regulation: boolean
}

export const DEFAULT_LAYERS: MapLayers = { regulation: false }

/** 저장 문자열 → 레이어 상태. `regulation` 이 boolean true 일 때만 켜짐(QA L-B09). */
export function parseMapLayers(raw: string | null): MapLayers {
  if (!raw) return DEFAULT_LAYERS
  try {
    const v: unknown = JSON.parse(raw)
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && (v as { regulation?: unknown }).regulation === true) {
      return { regulation: true }
    }
  } catch {
    // 깨진 값은 꺼짐
  }
  return DEFAULT_LAYERS
}

export const serializeMapLayers = (l: MapLayers): string => JSON.stringify({ regulation: l.regulation === true })

// ---------------------------------------------------------------------------
// 경계 파일
// ---------------------------------------------------------------------------

/** 경계 파일 경로(파일 이름 = 경계 기준일). 바꾸면 docs/spec-mvp.md 지도 규제 레이어 절도 고친다. */
export const BOUNDARY_URL = '/geo/sigungu-boundary-20261001.json'

/** [위도, 경도] */
export type LatLngTuple = readonly [number, number]
/** 한 시군구의 경로 목록(바깥 고리·구멍·떨어진 섬 모두). 카카오 Polygon 은 evenodd 로 채워 구멍이 뚫린다. */
export type Rings = LatLngTuple[][]

export interface BoundaryInfo {
  basisDate: string | null
  attribution: string | null
}

export interface Boundaries {
  info: BoundaryInfo
  byCode: ReadonlyMap<string, Rings>
}

function ringOf(raw: unknown): LatLngTuple[] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null
  const out: LatLngTuple[] = []
  for (const p of raw) {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') return null
    out.push([p[1], p[0]]) // GeoJSON 은 [경도, 위도]
  }
  return out
}

/** GeoJSON FeatureCollection(Polygon/MultiPolygon, properties.code) → 코드별 경로. 형식이 틀린 피처는 건너뛴다. */
export function parseBoundaries(json: unknown): Boundaries {
  const o = (json ?? {}) as Record<string, unknown>
  if (o.type !== 'FeatureCollection' || !Array.isArray(o.features)) throw new Error('경계 파일 형식이 아니에요')
  const byCode = new Map<string, Rings>()
  for (const f of o.features as unknown[]) {
    const feat = (f ?? {}) as { properties?: { code?: unknown }; geometry?: { type?: unknown; coordinates?: unknown } }
    const code = feat.properties?.code
    const g = feat.geometry
    if (typeof code !== 'string' || !g || !Array.isArray(g.coordinates)) continue
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? (g.coordinates as unknown[]) : []
    const rings: Rings = byCode.get(code) ?? []
    for (const poly of polys) {
      if (!Array.isArray(poly)) continue
      for (const r of poly) {
        const ring = ringOf(r)
        if (ring) rings.push(ring)
      }
    }
    if (rings.length > 0) byCode.set(code, rings)
  }
  return {
    info: {
      basisDate: typeof o.basis_date === 'string' ? o.basis_date : null,
      attribution: typeof o.attribution === 'string' ? o.attribution : null,
    },
    byCode,
  }
}

// ---------------------------------------------------------------------------
// 면 모양(시안 v1 값 표 — docs/design.md)
// ---------------------------------------------------------------------------

export const REG_FILL_COLOR = '#6741D9' // reg-600
export const REG_STROKE_COLOR = '#5F3DC4' // reg-700
/** 채움 투명도. 디자인 리뷰에서 0.10~0.20 안으로 조정 가능(BANB-106) */
export const REG_FILL_OPACITY = 0.12
export const REG_STROKE_WEIGHT = 2
export const REG_STROKE_OPACITY = 0.9

export type StrokeStyle = 'solid' | 'shortdash'

export interface ShapeStyle {
  fillColor: string
  fillOpacity: number
  strokeColor: string
  strokeWeight: number
  strokeOpacity: number
  strokeStyle: StrokeStyle
}

/** 시군구 하나의 면 모양. 규제지역도 토허(지정 중·확인 중)도 아니면 null(그리지 않음 — 토허 시작 전 포함). */
export function shapeStyleOf(reg: Regulation | null, code: string, today: string): ShapeStyle | null {
  const regulated = isRegulatedCode(reg, code)
  const lp = landPermitOf(reg, code, today).status
  if (!regulated && lp === 'none') return null
  const stroke = lp !== 'none'
  return {
    fillColor: REG_FILL_COLOR,
    fillOpacity: regulated ? REG_FILL_OPACITY : 0,
    strokeColor: REG_STROKE_COLOR,
    strokeWeight: stroke ? REG_STROKE_WEIGHT : 0,
    strokeOpacity: stroke ? REG_STROKE_OPACITY : 0,
    strokeStyle: lp === 'checking' ? 'shortdash' : 'solid',
  }
}

export interface RegulationShape {
  code: string
  style: ShapeStyle
  rings: Rings
}

/**
 * 그릴 면 목록(규제지역 ∪ 토허 목록의 코드, 코드 순). 목록에 있는데 경계가 없는 코드는 빼고 경고(QA L-E01).
 * warn 은 코드마다 한 번만 부르도록 호출하는 쪽이 넘긴다(warnOnce).
 */
export function regulationShapes(
  reg: Regulation | null,
  boundaries: Boundaries,
  today: string,
  warn: (msg: string) => void = console.warn,
): RegulationShape[] {
  if (!reg) return []
  const codes = new Set<string>([...reg.regulatedCodes, ...reg.zones.flatMap((z) => z.codes)])
  const out: RegulationShape[] = []
  for (const code of [...codes].sort()) {
    const style = shapeStyleOf(reg, code, today)
    if (!style) continue
    const rings = boundaries.byCode.get(code)
    if (!rings) {
      warn(`규제 레이어: 시군구 ${code} 경계가 경계 파일에 없어 그리지 않습니다`)
      continue
    }
    out.push({ code, style, rings })
  }
  return out
}

/** 같은 메시지는 한 번만 넘기는 경고 함수(줌·이동·다시 그리기마다 같은 경고가 쌓이지 않게). */
export function warnOnce(sink: (msg: string) => void = console.warn): (msg: string) => void {
  const seen = new Set<string>()
  return (msg) => {
    if (seen.has(msg)) return
    seen.add(msg)
    sink(msg)
  }
}

// ---------------------------------------------------------------------------
// 범례
// ---------------------------------------------------------------------------

export type LegendKind = 'fill' | 'line' | 'dash'

export interface LegendItem {
  kind: LegendKind
  label: string
}

/** 범례 항목. "확인 중" 줄은 전체 목록에 확인 중 묶음이 있을 때만(QA Q2 — 화면에 보이는 면 기준 아님). */
export function legendItems(reg: Regulation | null, today: string): LegendItem[] {
  const items: LegendItem[] = [
    { kind: 'fill', label: '규제지역(투기과열·조정)' },
    { kind: 'line', label: '토지거래허가구역' },
  ]
  if (hasCheckingZone(reg, today)) items.push({ kind: 'dash', label: '토허 기한 지남·확인 중' })
  return items
}
