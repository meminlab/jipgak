/**
 * 좌표 변환 EPSG:5174 → WGS84(BANB-114 A1b) — 순수 함수. 계산 스크립트(scripts/location/compute.mjs)가 Node 로 바로 불러오므로 import 없이, 지울 수 있는 TS 문법만 쓴다.
 *
 * 행정안전부 지방행정 인허가 파일(대규모점포 등)의 `좌표정보(X)·(Y)`는 "보정계수 안들어간 Bessel 중부원점TM(EPSG:5174)".
 * PROJ 정의: +proj=tmerc +lat_0=38 +lon_0=127.0028902777778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel
 *            +towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43
 * 순서: TM 역변환(Bessel 타원체 위경도) → 지구중심 직교좌표 → 7-파라미터 Helmert(위치 벡터 방식) → WGS84 위경도.
 * X = 동쪽(easting), Y = 북쪽(northing).
 */

export interface LatLng {
  lat: number
  lng: number
}

const BESSEL = { a: 6377397.155, f: 1 / 299.1528128 }
const WGS84 = { a: 6378137, f: 1 / 298.257223563 }

export const EPSG5174 = {
  lat0: 38,
  lon0: 127.0028902777778,
  k0: 1,
  falseEasting: 200000,
  falseNorthing: 500000,
  /** towgs84: 이동(m) dx, dy, dz · 회전(초) rx, ry, rz · 축척(ppm) */
  towgs84: [-115.8, 474.99, 674.11, 1.16, -2.31, -1.63, 6.43] as const,
}

const DEG = Math.PI / 180
const SEC = DEG / 3600

/** 자오선 호장(적도 → 위도 phi) — Snyder(1987) 3-21 */
function meridianArc(phi: number, a: number, e2: number): number {
  const e4 = e2 * e2
  const e6 = e4 * e2
  return (
    a *
    ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
      ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
      ((35 * e6) / 3072) * Math.sin(6 * phi))
  )
}

/** TM 역변환(Snyder 8-18 ~ 8-25): 평면 (x, y) → 같은 타원체의 위경도(도) */
export function tmInverse(x: number, y: number, p = EPSG5174, ell = BESSEL): LatLng {
  const { a, f } = ell
  const e2 = f * (2 - f)
  const ep2 = e2 / (1 - e2)
  const M0 = meridianArc(p.lat0 * DEG, a, e2)
  const M = M0 + (y - p.falseNorthing) / p.k0
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256))
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2))
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu)
  const sin1 = Math.sin(phi1)
  const cos1 = Math.cos(phi1)
  const tan1 = Math.tan(phi1)
  const C1 = ep2 * cos1 * cos1
  const T1 = tan1 * tan1
  const N1 = a / Math.sqrt(1 - e2 * sin1 * sin1)
  const R1 = (a * (1 - e2)) / (1 - e2 * sin1 * sin1) ** 1.5
  const D = (x - p.falseEasting) / (N1 * p.k0)
  const lat =
    phi1 -
    ((N1 * tan1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6) / 720)
  const lng =
    p.lon0 * DEG +
    (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5) / 120) / cos1
  return { lat: lat / DEG, lng: lng / DEG }
}

function toEcef(p: LatLng, ell: { a: number; f: number }): [number, number, number] {
  const e2 = ell.f * (2 - ell.f)
  const phi = p.lat * DEG
  const lam = p.lng * DEG
  const N = ell.a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2)
  return [N * Math.cos(phi) * Math.cos(lam), N * Math.cos(phi) * Math.sin(lam), N * (1 - e2) * Math.sin(phi)]
}

/** 지구중심 직교좌표 → 위경도(높이 무시, 반복법 — 1e-12 rad 수렴) */
function fromEcef([X, Y, Z]: [number, number, number], ell: { a: number; f: number }): LatLng {
  const e2 = ell.f * (2 - ell.f)
  const p = Math.hypot(X, Y)
  let phi = Math.atan2(Z, p * (1 - e2))
  for (let i = 0; i < 10; i++) {
    const N = ell.a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2)
    const h = p / Math.cos(phi) - N
    const next = Math.atan2(Z, p * (1 - (e2 * N) / (N + h)))
    if (Math.abs(next - phi) < 1e-12) {
      phi = next
      break
    }
    phi = next
  }
  return { lat: phi / DEG, lng: Math.atan2(Y, X) / DEG }
}

/** 7-파라미터 Helmert(위치 벡터 방식, PROJ +towgs84 와 같음) */
function helmert([X, Y, Z]: [number, number, number], t: readonly number[]): [number, number, number] {
  const [dx, dy, dz, rxs, rys, rzs, ppm] = t
  const rx = rxs * SEC
  const ry = rys * SEC
  const rz = rzs * SEC
  const s = 1 + ppm * 1e-6
  return [dx + s * (X - rz * Y + ry * Z), dy + s * (rz * X + Y - rx * Z), dz + s * (-ry * X + rx * Y + Z)]
}

/** EPSG:5174 (X 동쪽, Y 북쪽, m) → WGS84 위경도(도). 숫자가 아니면 null */
export function epsg5174ToWgs84(x: number, y: number): LatLng | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const bessel = tmInverse(x, y)
  return fromEcef(helmert(toEcef(bessel, BESSEL), EPSG5174.towgs84), WGS84)
}
