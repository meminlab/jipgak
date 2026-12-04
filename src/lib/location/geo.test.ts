import { describe, expect, it } from 'vitest'
import {
  countWithin,
  distanceM,
  groupStations,
  lineDisplayName,
  nearestWithin,
  sortLines,
  stationDisplayName,
  stationKey,
  stationMetrics,
  STATION_GROUP_M,
  validPoint,
  walkMinutes,
  type RawStation,
} from './geo'

// QA tc-compare-location-v1 공통 전제: 단지 S = (37.5000, 127.0000)
const S = { lat: 37.5, lng: 127.0 }
const north = (dLat: number) => ({ lat: 37.5 + dLat, lng: 127.0 })
const within = (actual: number, expected: number) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(0.005)

describe('distanceM 하버사인 (QA 표본 ±0.5%)', () => {
  it.each([
    [0.0009, 100.1],
    [0.00899, 999.6],
    [0.009, 1000.8],
    [0.02697, 2998.9],
    [0.02698, 3000.0],
    [0.027, 3002.3],
  ])('위도 +%s → %sm', (d, m) => within(distanceM(S, north(d)), m))
  it('경도 +0.01(위도 37.5) → 882.2m', () => within(distanceM(S, { lat: 37.5, lng: 127.01 }), 882.2))
  it('같은 점은 0', () => expect(distanceM(S, S)).toBe(0))
})

describe('walkMinutes = ceil(거리 × 1.3 ÷ 67), 최소 1분 (QA LW)', () => {
  it.each([
    [51, 1],
    [52, 2],
    [103, 2],
    [104, 3],
    [620, 13],
    [670, 13],
    [1340, 26],
    [2010, 39],
    [2680, 52],
    [3000, 59],
    [0, 1],
  ])('%sm → %s분', (m, min) => expect(walkMinutes(m)).toBe(min))
  it('0~3,000m 정수 거리에서 부동소수 오차로 1분 더 나오지 않음', () => {
    for (let m = 1; m <= 3000; m++) {
      const exact = (m * 13) / 670 // 정수 연산으로 같은 값
      expect(walkMinutes(m)).toBe(Math.ceil(exact))
    }
  })
})

describe('반경 경계 (QA LD, 경계 포함)', () => {
  const at = (d: number) => ({ ...north(d), id: d })
  it('3km 안 가장 가까운 것: 2,998.9m 는 나오고 3,002.3m 는 없음', () => {
    expect(nearestWithin(S, [at(0.02697)])?.item.id).toBe(0.02697)
    expect(nearestWithin(S, [at(0.027)])).toBeNull()
  })
  it('반경과 거리가 정확히 같으면 포함', () => {
    const p = { ...north(0.02), id: 1 }
    const d = distanceM(S, p)
    expect(nearestWithin(S, [p], d)).not.toBeNull()
    expect(countWithin(S, [p], d)).toBe(1)
  })
  it('가장 가까운 것을 고름(같은 거리면 먼저 나온 것)', () => {
    const r = nearestWithin(S, [at(0.01), at(0.002), { lat: 37.5 - 0.002, lng: 127.0, id: -1 }])
    expect(r?.item.id).toBe(0.002)
  })
  it('1km 안 개수: 999.6m 1곳 + 1,000.8m 1곳 → 1곳', () => {
    expect(countWithin(S, [north(0.00899), north(0.009)])).toBe(1)
  })
})

describe('validPoint (QA LF-09)', () => {
  it('정상 좌표(숫자·문자열)', () => {
    expect(validPoint('37.5', '127.0')).toEqual({ lat: 37.5, lng: 127 })
    expect(validPoint(37.5, 127)).toEqual({ lat: 37.5, lng: 127 })
  })
  it.each([
    [0, 0],
    ['', '127'],
    [null, 127],
    [127.0, 37.5],
    [40.1, 127],
    ['abc', '127'],
  ])('건너뜀: %s, %s', (la, ln) => expect(validPoint(la, ln)).toBeNull())
})

describe('역 이름·노선', () => {
  it('끝 역·괄호 부역명을 떼고 비교 (명세 보충 Q11)', () => {
    expect(stationKey('서울역')).toBe(stationKey('서울'))
    expect(stationKey('서울대입구(관악구청)')).toBe('서울대입구')
    expect(stationKey('북구청\n(대구iM뱅크파크)')).toBe('북구청')
    expect(stationKey('역삼')).toBe('역삼')
    expect(stationDisplayName('양재(서초구청)')).toBe('양재역')
    expect(stationDisplayName('서울역')).toBe('서울역')
  })
  it('운영기관 노선명 → 화면 이름', () => {
    expect(lineDisplayName('경부선')).toBe('1호선')
    expect(lineDisplayName('분당선')).toBe('수인분당선')
    expect(lineDisplayName('수도권  도시철도 9호선')).toBe('9호선')
    expect(lineDisplayName('신분당선')).toBe('신분당선')
  })
  it('경원선은 역마다 다름: 용산~왕십리 = 경의중앙선, 그 밖 = 1호선 (QA 결함 1)', () => {
    for (const n of ['용산역', '이촌역', '서빙고역', '한남역', '옥수역', '응봉역', '왕십리역']) expect(lineDisplayName('경원선', n)).toBe('경의중앙선')
    for (const n of ['청량리역', '회기역', '광운대역', '창동역', '소요산역', '연천역']) expect(lineDisplayName('경원선', n)).toBe('1호선')
    expect(lineDisplayName('경원선')).toBe('1호선')
    expect(lineDisplayName('경부선', '용산역')).toBe('1호선')
  })
  it('묶으면: 옥수 = 3호선·경의중앙선, 용산 = 1호선·경의중앙선, 청량리 = 1호선·경의중앙선', () => {
    const at = (name: string, line: string, dLat: number): RawStation => ({ name, line, lat: 37.5 + dLat, lng: 127 })
    expect(groupStations([at('옥수', '3호선', 0), at('옥수역', '경원선', 0.001)])[0].lines).toEqual(['3호선', '경의중앙선'])
    expect(groupStations([at('용산역', '경부선', 0), at('용산역', '경원선', 0)])[0].lines).toEqual(['1호선', '경의중앙선'])
    expect(groupStations([at('청량리(서울시립대입구)', '1호선', 0), at('청량리역', '경원선', 0.001), at('청량리역', '경의중앙선', 0.002)])[0].lines).toEqual([
      '1호선',
      '경의중앙선',
    ])
  })
  it('노선 정렬: 번호순 → 가나다순, 중복 제거', () => {
    expect(sortLines(['신분당선', '9호선', '2호선', '경의중앙선', '2호선'])).toEqual(['2호선', '9호선', '경의중앙선', '신분당선'])
  })
})

describe('groupStations 같은 역 다른 노선 (QA LS)', () => {
  const st = (name: string, line: string, dLat: number, dLng = 0): RawStation => ({ name, line, lat: 37.5 + dLat, lng: 127 + dLng })
  it('LS-01 같은 이름 80m → 1개 역, 노선 모두', () => {
    const g = groupStations([st('강남', '2호선', 0), st('강남', '신분당선', 0.00072)])
    expect(g).toHaveLength(1)
    expect(g[0].name).toBe('강남역')
    expect(g[0].lines).toEqual(['2호선', '신분당선'])
  })
  it('묶기 거리 500m(12-04 기획 확정): 같은 이름 450m 는 묶고 500.4m 는 2개 역', () => {
    expect(STATION_GROUP_M).toBe(500)
    expect(groupStations([st('잠실', '2호선', 0), st('잠실', '8호선', 0.00405)])).toHaveLength(1)
    expect(groupStations([st('신촌', '2호선', 0), st('신촌', '경의중앙선', 0.0045)])).toHaveLength(2)
  })
  it('LS-02 묶기 거리를 100m 로 주면 100.1m 는 2개 역, 경계(=)는 묶음', () => {
    expect(groupStations([st('강남', '2호선', 0), st('강남', '신분당선', 0.0009)], 100)).toHaveLength(2)
    const d = distanceM(st('강남', '', 0), st('강남', '', 0.0009))
    expect(groupStations([st('강남', '2호선', 0), st('강남', '신분당선', 0.0009)], d)).toHaveLength(1)
  })
  it('LS-03 이름 표기 차이 30m → 묶음', () => {
    const g = groupStations([st('서울역', '1호선', 0), st('서울', '공항철도', 0.00027), st('서울대입구(관악구청)', '2호선', 0.05), st('서울대입구', '경전철', 0.05027)])
    expect(g).toHaveLength(2)
  })
  it('LS-04 같은 이름 다른 곳(수 km) → 2개 역', () => {
    expect(groupStations([st('양평', '경의중앙선', 0), st('양평', '5호선', 0.3)])).toHaveLength(2)
  })
  it('이어진 것은 한 역(단일 연결) — 같은 노선명은 한 번', () => {
    const g = groupStations([st('구로', '경부선', 0), st('구로', '경인선', 0.0008), st('구로', '1호선', 0.0016)])
    expect(g).toHaveLength(1)
    expect(g[0].lines).toEqual(['1호선'])
  })
  it('LS-05 1km 안 역 수는 묶은 뒤 개수, 거리는 묶인 역 중 가장 가까운 곳', () => {
    const g = groupStations([st('강남', '2호선', 0.005), st('강남', '신분당선', 0.00572), st('역삼', '2호선', 0.02)])
    const m = stationMetrics(S, g)
    expect(m.within1km).toBe(1)
    expect(m.nearest?.station.name).toBe('강남역')
    within(m.nearest!.distance, distanceM(S, north(0.005)))
  })
  it('3km 안에 역이 없으면 nearest null, 0곳', () => {
    const m = stationMetrics(S, groupStations([st('먼역', '1호선', 0.05)]))
    expect(m).toEqual({ nearest: null, within1km: 0 })
  })
})
