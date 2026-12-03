/**
 * 카카오맵 JS SDK 로더 + 이 앱이 쓰는 만큼의 최소 타입.
 * 키는 VITE_KAKAO_JS_KEY(브라우저 노출 가능, 도메인 제한 — 명세 10절)만 쓴다.
 * services 라이브러리(지오코더)는 좌표 없는 지역으로 이동할 때만 쓴다.
 */

export interface KLatLng {
  getLat(): number
  getLng(): number
}
export interface KPoint {
  x: number
  y: number
}
export interface KLatLngBounds {
  getSouthWest(): KLatLng
  getNorthEast(): KLatLng
  extend(latlng: KLatLng): void
}
export interface KProjection {
  containerPointFromCoords(latlng: KLatLng): KPoint
}
export interface KMap {
  getBounds(): KLatLngBounds
  getLevel(): number
  setLevel(level: number, opts?: { anchor?: KLatLng; animate?: boolean }): void
  setCenter(latlng: KLatLng): void
  panTo(latlng: KLatLng): void
  setBounds(bounds: KLatLngBounds, paddingTop?: number, paddingRight?: number, paddingBottom?: number, paddingLeft?: number): void
  getProjection(): KProjection
  relayout(): void
}
export interface KCustomOverlay {
  setMap(map: KMap | null): void
}
/** 다각형(규제 레이어, BANB-106). path 가 여러 개면 evenodd 로 채운다(구멍·떨어진 섬). 이벤트를 달지 않는다. */
export interface KPolygon {
  setMap(map: KMap | null): void
}
export interface KPolygonOptions {
  path: KLatLng[][]
  fillColor: string
  fillOpacity: number
  strokeColor: string
  strokeWeight: number
  strokeOpacity: number
  strokeStyle: 'solid' | 'shortdash'
  zIndex?: number
}
export interface KGeocoderResult {
  x: string // 경도
  y: string // 위도
}
export interface KakaoMaps {
  load(cb: () => void): void
  Map: new (container: HTMLElement, opts: { center: KLatLng; level: number }) => KMap
  LatLng: new (lat: number, lng: number) => KLatLng
  LatLngBounds: new (sw?: KLatLng, ne?: KLatLng) => KLatLngBounds
  CustomOverlay: new (opts: {
    position: KLatLng
    content: HTMLElement
    xAnchor?: number
    yAnchor?: number
    zIndex?: number
    clickable?: boolean
  }) => KCustomOverlay
  Polygon: new (opts: KPolygonOptions) => KPolygon
  event: {
    addListener(target: unknown, type: string, handler: (...args: unknown[]) => void): void
    removeListener(target: unknown, type: string, handler: (...args: unknown[]) => void): void
  }
  services: {
    Geocoder: new () => {
      addressSearch(address: string, cb: (result: KGeocoderResult[], status: string) => void): void
    }
    Status: { OK: string; ZERO_RESULT: string; ERROR: string }
  }
}

declare global {
  interface Window {
    kakao?: { maps: KakaoMaps }
  }
}

let loading: Promise<KakaoMaps> | null = null

export function loadKakaoMaps(appKey: string): Promise<KakaoMaps> {
  if (window.kakao?.maps?.Map) return Promise.resolve(window.kakao.maps)
  if (loading) return loading
  loading = new Promise<KakaoMaps>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(appKey)}&autoload=false&libraries=services`
    script.async = true
    const fail = () => {
      loading = null
      script.remove()
      reject(new Error('카카오맵 SDK를 불러오지 못했어요'))
    }
    script.onload = () => {
      const maps = window.kakao?.maps
      if (!maps) return fail()
      maps.load(() => resolve(maps))
    }
    script.onerror = fail
    document.head.appendChild(script)
  })
  return loading
}

/** 지오코딩(주소 → 좌표). 결과가 없으면 null. 카카오 로컬 API 일일 한도에 들어간다(사용자 지역 선택 때만 호출). */
export function geocode(maps: KakaoMaps, address: string): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    new maps.services.Geocoder().addressSearch(address, (result, status) => {
      if (status !== maps.services.Status.OK || result.length === 0) return resolve(null)
      resolve({ lat: Number(result[0].y), lng: Number(result[0].x) })
    })
  })
}
