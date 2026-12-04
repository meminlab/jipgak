import { describe, expect, it } from 'vitest'
import {
  distanceWalkText,
  formatDistance,
  linesText,
  locationRows,
  locationSourceText,
  locationState,
  schoolShortName,
  type LocationMetrics,
} from './view'

const A1A: LocationMetrics = {
  stationName: '금호역',
  stationLines: ['3호선'],
  stationDistanceM: 620,
  stations1km: 2,
  elementaryName: '금호초등학교',
  elementaryDistanceM: 350,
  middleName: '금호중학교',
  middleDistanceM: 1250,
  parkName: '응봉근린공원',
  parkDistanceM: 400,
  academies1km: null,
  hospitals1km: null,
  martName: null,
  martDistanceM: null,
  sourceDates: { station: '2026-06-18', school: '2026-10-01', park: '2026-11-29' },
}

describe('formatDistance (명세 보충 Q7, QA LD-06)', () => {
  it.each([
    [620, '620m'],
    [623.4, '623m'],
    [999.4, '999m'],
    [999.6, '1.0km'],
    [1000.8, '1.0km'],
    [1250, '1.3km'],
    [2998.9, '3.0km'],
    [3000, '3.0km'],
    [0, '50m 이내'],
  ])('%s → %s', (m, t) => expect(formatDistance(m)).toBe(t))
  it('도보 같이: 620m · 도보 약 13분 / 아주 가까우면 50m 이내 · 최소 1분', () => {
    expect(distanceWalkText(620)).toBe('620m · 도보 약 13분')
    expect(distanceWalkText(0)).toBe('50m 이내 · 도보 약 1분')
    expect(distanceWalkText(49)).toBe('50m 이내 · 도보 약 1분')
    expect(distanceWalkText(50)).toBe('50m · 도보 약 1분')
  })
  // BANB-129: 50m 경계(반올림한 m 기준)
  it.each([
    [0, '50m 이내'],
    [49, '50m 이내'],
    [49.4, '50m 이내'],
    [49.5, '50m'],
    [50, '50m'],
    [51, '51m'],
  ])('50m 경계 %s → %s', (m, t) => expect(formatDistance(m)).toBe(t))
})

describe('linesText (디자인 v1)', () => {
  it.each([
    [['3호선'], '3호선'],
    [['2호선', '5호선'], '2·5호선'],
    [['1호선', '경의중앙선'], '1호선·경의중앙선'],
    [['2호선', '5호선', '9호선', '신분당선'], '2·5호선 외 2'],
    [null, ''],
  ])('%j → %s', (l, t) => expect(linesText(l)).toBe(t))
})

it('학교 이름 줄임', () => {
  expect(schoolShortName('금호초등학교')).toBe('금호초')
  expect(schoolShortName('금호중학교')).toBe('금호중')
  expect(schoolShortName('서울대학교사범대학부설중학교')).toBe('서울대학교사범대학부설중')
})

describe('locationState (QA LN-01·02·04)', () => {
  it('행 있음 = ready, 행 없음 + 좌표 있음 = pending, 좌표 없음 = noCoords', () => {
    expect(locationState(A1A, true)).toBe('ready')
    expect(locationState(null, true)).toBe('pending')
    expect(locationState(null, false)).toBe('noCoords')
  })
})

describe('locationRows', () => {
  it('A1a 묶음만 계산됨: 역·1km 안 역·초·중·공원, 학원·병원·마트 줄은 숨김 (QA LN-03)', () => {
    const rows = locationRows(A1A)
    expect(rows.map((r) => r.id)).toEqual(['station', 'stations1km', 'elementary', 'middle', 'park'])
    expect(rows[0]).toMatchObject({ value: '금호역', tag: '3호선', sub: '620m · 도보 약 13분' })
    expect(rows[1]).toMatchObject({ label: '1km 안 역', value: '2곳' })
    expect(rows[2]).toMatchObject({ value: '금호초', sub: '350m' })
    expect(rows[3]).toMatchObject({ value: '금호중', sub: '1.3km' })
    expect(rows[4]).toMatchObject({ value: '응봉근린공원', sub: '400m' })
  })
  it('계산했는데 3km 안에 없음 = value null(화면 `3km 안에 없음`), 1km 안 0곳 (QA LN-01·LD-07·LF-02)', () => {
    const rows = locationRows({ ...A1A, stationName: null, stationLines: null, stationDistanceM: null, stations1km: 0, middleName: null, middleDistanceM: null })
    expect(rows.find((r) => r.id === 'station')).toMatchObject({ value: null })
    expect(rows.find((r) => r.id === 'station')?.tag).toBeUndefined()
    expect(rows.find((r) => r.id === 'stations1km')).toMatchObject({ value: '0곳' })
    expect(rows.find((r) => r.id === 'elementary')).toMatchObject({ value: '금호초' })
    expect(rows.find((r) => r.id === 'middle')).toMatchObject({ value: null })
  })
  it('A1b 묶음이 계산되면 학원·병원·마트 줄, 0곳은 `0곳` (QA LN-05)', () => {
    const rows = locationRows({
      ...A1A,
      academies1km: 0,
      hospitals1km: 18,
      martName: '○○마트',
      martDistanceM: 1200,
      sourceDates: { ...A1A.sourceDates, store: '2026-09-30', mart: '2026-11-30' },
    })
    expect(rows.slice(5)).toMatchObject([
      { id: 'academies', value: '0곳' },
      { id: 'hospitals', value: '18곳' },
      { id: 'mart', value: '○○마트', sub: '1.2km' },
    ])
  })
  it('계산 전 묶음은 줄이 없음', () => {
    expect(locationRows({ ...A1A, sourceDates: { station: '2026-06-18' } }).map((r) => r.id)).toEqual(['station', 'stations1km'])
  })
})

it('출처·기준일 줄: 계산한 묶음만', () => {
  expect(locationSourceText(A1A)).toBe(
    '도시철도역사정보(국가철도공단) 2026-06-18 · 전국초중등학교위치표준데이터 2026-10-01 · 전국도시공원정보표준데이터 2026-11-29 · 공공데이터포털(이용허락범위 제한 없음)',
  )
})

it('출처·기준일 줄: A1b 묶음까지 다섯 원본 + 이용허락 문구 (QA LU-03)', () => {
  expect(locationSourceText({ ...A1A, sourceDates: { ...A1A.sourceDates, store: '2026-09-30', mart: '2026-12-03' } })).toBe(
    '도시철도역사정보(국가철도공단) 2026-06-18 · 전국초중등학교위치표준데이터 2026-10-01 · 전국도시공원정보표준데이터 2026-11-29 · ' +
      '상가(상권)정보(소상공인시장진흥공단) 2026-09-30 · 대규모점포 인허가(행정안전부) 2026-12-03 · 공공데이터포털(이용허락범위 제한 없음)',
  )
})
