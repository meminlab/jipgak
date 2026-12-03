/**
 * 지도 규제 레이어(QA docs/qa/tc-regulation-layer-v1.md L-B08~10·L-X·L-E·L-G, BANB-106 R2).
 * 실제 경계 파일(public/geo)과 수집 대상 시군구(마이그레이션 SQL)를 그대로 읽어 확인한다.
 */
import boundaryJson from '../../../public/geo/sigungu-boundary-20261001.json?raw'
import collectSql from '../../../supabase/migrations/20261201000000_trades_collect.sql?raw'
import { describe, expect, it, vi } from 'vitest'
import { currentPolicy } from '../calc/__fixtures__/seedPolicy'
import { regulationOf, type Regulation } from '../regulation'
import {
  BOUNDARY_URL,
  legendItems,
  MAP_LAYERS_KEY,
  parseBoundaries,
  parseMapLayers,
  REG_FILL_OPACITY,
  regulationShapes,
  serializeMapLayers,
  shapeStyleOf,
  warnOnce,
  type Boundaries,
} from './regulationLayer'

const silent = () => undefined
const REG = regulationOf(currentPolicy(), silent)!
const FILE = JSON.parse(boundaryJson) as unknown
const REAL = parseBoundaries(FILE)

function collectedCodes(): string[] {
  return [...collectSql.matchAll(/\('(\d{5})', '[^']+', '[^']+', true, true, true\)/g)].map((m) => m[1])
}

function fake(regulated: string[], zones: { codes: string[]; from: string; to: string }[]): Regulation {
  return {
    regulatedCodes: new Set(regulated),
    zones: zones.map((z) => ({ name: '', designator: null, sourceUrl: null, ...z })),
    regulatedSourceUrl: null,
    landPermitSourceUrl: null,
    checkedOn: null,
  }
}

const square = (x: number, y: number) => [
  [x, y],
  [x + 1, y],
  [x + 1, y + 1],
  [x, y + 1],
  [x, y],
]
function boundaries(codes: string[]): Boundaries {
  return parseBoundaries({
    type: 'FeatureCollection',
    features: codes.map((code, i) => ({ type: 'Feature', properties: { code }, geometry: { type: 'Polygon', coordinates: [square(i, 0)] } })),
  })
}

describe('L-B 켜짐 저장값', () => {
  it('L-B08 키와 값', () => {
    expect(MAP_LAYERS_KEY).toBe('jipgak.mapLayers.v1')
    expect(serializeMapLayers({ regulation: true })).toBe('{"regulation":true}')
    expect(serializeMapLayers({ regulation: false })).toBe('{"regulation":false}')
    expect(parseMapLayers('{"regulation":true}')).toEqual({ regulation: true })
    expect(parseMapLayers('{"regulation":false}')).toEqual({ regulation: false })
  })

  it('L-B01 저장값 없음 → 꺼짐', () => {
    expect(parseMapLayers(null)).toEqual({ regulation: false })
  })

  it.each(['abc', '', 'null', '[]', '{}', '{"regulation":"true"}', '{"regulation":1}', '[true]', 'true'])('L-B09 깨진 값 %j → 꺼짐', (raw) => {
    expect(parseMapLayers(raw)).toEqual({ regulation: false })
  })
})

describe('L-X 면 모양(고정 날짜·가짜 데이터)', () => {
  const today = '2026-12-03'
  const reg = fake(['A', 'D'], [
    { codes: ['B', 'D2'], from: '2026-01-01', to: '2026-12-31' }, // 지정 중
    { codes: ['C', 'D'], from: '2025-01-01', to: '2025-12-31' }, // 기한 지남 → 확인 중
    { codes: ['E'], from: '2027-01-01', to: '2027-12-31' }, // 시작 전
  ])

  it('L-X01 규제만 → 채움만, 테두리 없음', () => {
    expect(shapeStyleOf(reg, 'A', today)).toMatchObject({ fillOpacity: REG_FILL_OPACITY, strokeWeight: 0, strokeOpacity: 0 })
  })
  it('L-X02 토허 지정 중만 → 실선 테두리만', () => {
    expect(shapeStyleOf(reg, 'B', today)).toMatchObject({ fillOpacity: 0, strokeWeight: 2, strokeOpacity: 0.9, strokeStyle: 'solid' })
  })
  it('L-X03 토허 확인 중만 → 점선 테두리만', () => {
    expect(shapeStyleOf(reg, 'C', today)).toMatchObject({ fillOpacity: 0, strokeWeight: 2, strokeStyle: 'shortdash' })
  })
  it('L-X04 규제 + 확인 중 → 채움 + 점선', () => {
    expect(shapeStyleOf(reg, 'D', today)).toMatchObject({ fillOpacity: REG_FILL_OPACITY, strokeWeight: 2, strokeStyle: 'shortdash' })
  })
  it('L-X05 토허 시작 전만 → 그리지 않음', () => {
    expect(shapeStyleOf(reg, 'E', today)).toBeNull()
  })
  it('L-X06 둘 다 없음 → 그리지 않음', () => {
    expect(shapeStyleOf(reg, 'Z', today)).toBeNull()
    expect(shapeStyleOf(null, 'A', today)).toBeNull()
  })
  it('시안 값: 채움 #6741D9, 테두리 #5F3DC4', () => {
    expect(shapeStyleOf(reg, 'D', today)).toMatchObject({ fillColor: '#6741D9', strokeColor: '#5F3DC4' })
  })

  it('regulationShapes: 그릴 코드만, 코드 순', () => {
    const shapes = regulationShapes(reg, boundaries(['A', 'B', 'C', 'D', 'D2', 'E', 'Z']), today, silent)
    expect(shapes.map((s) => s.code)).toEqual(['A', 'B', 'C', 'D', 'D2'])
  })
})

describe('L-E 경계 데이터', () => {
  it('L-E01 목록에 있는데 경계에 없는 코드 → 그 코드만 빼고 경고(코드마다 1회)', () => {
    const reg = fake(['A', 'X'], [{ codes: ['X'], from: '2026-01-01', to: '2026-12-31' }])
    const sink = vi.fn()
    const warn = warnOnce(sink)
    const b = boundaries(['A'])
    expect(regulationShapes(reg, b, '2026-12-03', warn).map((s) => s.code)).toEqual(['A'])
    regulationShapes(reg, b, '2026-12-03', warn) // 다시 그려도
    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink.mock.calls[0][0]).toContain('X')
  })

  it('L-E02 경계 파일: public/geo 아래, 이름에 기준일, 기준일·출처 표기 포함', () => {
    expect(BOUNDARY_URL).toBe('/geo/sigungu-boundary-20261001.json') // 테스트가 읽는 파일과 같은 파일
    expect(REAL.info.basisDate).toBe('2026-10-01')
    expect(BOUNDARY_URL).toContain(REAL.info.basisDate!.replaceAll('-', ''))
    expect(REAL.info.attribution).toContain('SGIS')
    expect(REAL.info.attribution).toContain('vuski/admdongkor')
  })

  it('L-E03 수집 대상 83곳 전부(41597 포함), 그 밖의 코드 없음, 속성은 시군구 코드만', () => {
    const codes = collectedCodes()
    expect(codes).toHaveLength(83)
    expect([...REAL.byCode.keys()].sort()).toEqual([...codes].sort())
    expect(REAL.byCode.has('41597')).toBe(true)
    expect(REAL.byCode.has('41590')).toBe(false) // 폐지된 옛 화성시 코드
    const props = (FILE as { features: { properties: object }[] }).features.map((f) => Object.keys(f.properties))
    expect(props.every((k) => k.length === 1 && k[0] === 'code')).toBe(true)
  })

  it('L-P01 실제 데이터(2026-12-03): 40곳 모두 채움 + 실선, 경고 없음', () => {
    const sink = vi.fn()
    const shapes = regulationShapes(REG, REAL, '2026-12-03', sink)
    expect(sink).not.toHaveBeenCalled()
    expect(shapes).toHaveLength(40)
    expect(shapes.every((s) => s.style.fillOpacity > 0 && s.style.strokeWeight === 2 && s.style.strokeStyle === 'solid')).toBe(true)
  })

  it('L-P02·P03 비규제(수원 권선·인천)와 화성 나머지 구는 그리지 않음', () => {
    const codes = regulationShapes(REG, REAL, '2026-12-03', silent).map((s) => s.code)
    for (const c of ['41113', '28177', '41591', '41593', '41595']) expect(codes).not.toContain(c)
    expect(codes).toContain('41597')
  })

  it('D-02 2027-01-01(A 목록 안 바꿈): A 37곳 채움 + 점선, 동탄·기흥·구리 채움 + 실선', () => {
    const shapes = regulationShapes(REG, REAL, '2027-01-01', silent)
    const dash = shapes.filter((s) => s.style.strokeStyle === 'shortdash').map((s) => s.code)
    const solid = shapes.filter((s) => s.style.strokeStyle === 'solid').map((s) => s.code)
    expect(dash).toHaveLength(37)
    expect(solid.sort()).toEqual(['41310', '41463', '41597'])
  })

  it('경계 좌표는 [위도, 경도]로 뒤집어 읽고 수도권 범위 안', () => {
    for (const rings of REAL.byCode.values()) {
      for (const ring of rings) {
        for (const [lat, lng] of ring) {
          expect(lat).toBeGreaterThan(36.5)
          expect(lat).toBeLessThan(38.5)
          expect(lng).toBeGreaterThan(124)
          expect(lng).toBeLessThan(128)
        }
      }
    }
  })

  it('MultiPolygon(섬·구멍) 경로를 모두 읽고, 형식이 틀린 피처는 건너뜀', () => {
    const b = parseBoundaries({
      type: 'FeatureCollection',
      features: [
        { properties: { code: 'M' }, geometry: { type: 'MultiPolygon', coordinates: [[square(0, 0), square(0.2, 0.2)], [square(5, 5)]] } },
        { properties: { code: 'BAD' }, geometry: { type: 'Point', coordinates: [0, 0] } },
        { properties: {}, geometry: { type: 'Polygon', coordinates: [square(0, 0)] } },
        null,
      ],
    })
    expect(b.byCode.get('M')).toHaveLength(3)
    expect(b.byCode.get('M')![0][1]).toEqual([0, 1]) // [경도 1, 위도 0] → [위도 0, 경도 1]
    expect(b.byCode.has('BAD')).toBe(false)
    expect(b.byCode.size).toBe(1)
  })

  it('FeatureCollection 이 아니면 오류(불러오기 실패로 처리)', () => {
    expect(() => parseBoundaries({ type: 'Feature' })).toThrow()
    expect(() => parseBoundaries(null)).toThrow()
  })
})

describe('L-G 범례', () => {
  it('L-G01 2026-12-03: 규제지역·토허 두 줄, 확인 중 줄 없음', () => {
    expect(legendItems(REG, '2026-12-03').map((i) => i.label)).toEqual(['규제지역(투기과열·조정)', '토지거래허가구역'])
  })
  it('L-G02 2027-01-01(목록 미갱신): 확인 중 줄 추가', () => {
    expect(legendItems(REG, '2027-01-01').map((i) => i.kind)).toEqual(['fill', 'line', 'dash'])
    expect(legendItems(REG, '2027-01-01')[2].label).toBe('토허 기한 지남·확인 중')
  })
  it('설정값을 못 읽었으면 기본 두 줄', () => {
    expect(legendItems(null, '2027-01-01')).toHaveLength(2)
  })
})
