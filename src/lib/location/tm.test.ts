/** 좌표 변환 EPSG:5174 → WGS84 (BANB-114, QA LF-08) */
import { describe, expect, it } from 'vitest'
import { distanceM } from './geo'
import { epsg5174ToWgs84, tmInverse } from './tm'

describe('TM 역변환(Bessel, 중부원점 가산 10.405″)', () => {
  it('원점(200000, 500000) → 북위 38°, 동경 127.0028902777778°', () => {
    const p = tmInverse(200000, 500000)
    expect(p.lat).toBeCloseTo(38, 8)
    expect(p.lng).toBeCloseTo(127.0028902777778, 8)
  })
  it('원점에서 북쪽 111,000m → 위도만 약 1° 늘고 경도는 그대로', () => {
    const p = tmInverse(200000, 611000)
    expect(p.lng).toBeCloseTo(127.0028902777778, 8)
    expect(p.lat).toBeGreaterThan(38.99)
    expect(p.lat).toBeLessThan(39.01)
  })
})

describe('EPSG:5174 → WGS84 표본 (QA LF-08)', () => {
  // 기준값: PROJ 9(pyproj)로 같은 정의(+towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43)를 변환한 값
  it.each([
    ['이마트 하월곡점(서울 성북구)', 202667.468802014, 455858.920803881, 37.60505204, 127.03099616],
    ['이마트 마포점(서울 마포구)', 195808.904523588, 448910.741283532, 37.54244367, 126.95336493],
    ['메가마트 동래점(부산 동래구)', 389455.109101676, 191427.549247975, 35.20422915, 129.08117743],
  ])('%s: PROJ 값과 1cm 안', (_name, x, y, lat, lng) => {
    const p = epsg5174ToWgs84(x, y)!
    expect(distanceM(p, { lat, lng })).toBeLessThan(0.01)
  })
  // 다른 출처(소상공인 상가정보, WGS84)의 같은 건물(종암로 167) 업소 좌표
  const STORE = { lat: 37.6050602043942, lng: 127.030996108747 }
  it('상가정보(WGS84)의 같은 건물 좌표와 5m 안 (QA 기준 50m)', () => {
    expect(distanceM(epsg5174ToWgs84(202667.468802014, 455858.920803881)!, STORE)).toBeLessThan(5)
  })
  it('datum 변환을 빼고(Bessel 위경도 그대로) 쓰면 수백 m 어긋난다 — 변환이 빠지면 잡힌다', () => {
    expect(distanceM(tmInverse(202667.468802014, 455858.920803881), STORE)).toBeGreaterThan(300)
  })
  it('숫자가 아니면 null', () => {
    expect(epsg5174ToWgs84(NaN, 455858.9)).toBeNull()
  })
})
