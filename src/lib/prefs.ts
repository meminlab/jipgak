/**
 * 기기 설정 저장(localStorage) — BANB-80. 지도 필터·평/㎡ 단위·지도 레이어 켜짐(BANB-106)·비교함(BANB-112).
 * DB가 아니라 기기별 저장(결정 기록). 여러 기기 동기화가 필요해지면 이 모듈만 user_profile 로 바꾼다.
 * 저장소를 못 쓰는 환경(사파리 개인 정보 보호 모드 등)에서는 조용히 기본값으로 동작한다.
 */
import { AREA_UNIT_KEY, parseAreaUnit, type AreaUnit } from './areaUnit'
import { COMPARE_KEY, parseCompare, serializeCompare, type CompareItem } from './compare/store'
import { MAP_FILTER_KEY, parseMapFilter, serializeMapFilter, type MapFilter } from './map/filter'
import { MAP_LAYERS_KEY, parseMapLayers, serializeMapLayers, type MapLayers } from './map/regulationLayer'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 저장 실패는 무시(이번 세션에서만 유지)
  }
}

export const loadAreaUnit = (): AreaUnit => parseAreaUnit(read(AREA_UNIT_KEY))
export const saveAreaUnit = (u: AreaUnit): void => write(AREA_UNIT_KEY, u)
export const loadMapFilter = (): MapFilter => parseMapFilter(read(MAP_FILTER_KEY))
export const saveMapFilter = (f: MapFilter): void => write(MAP_FILTER_KEY, serializeMapFilter(f))
export const loadMapLayers = (): MapLayers => parseMapLayers(read(MAP_LAYERS_KEY))
export const saveMapLayers = (l: MapLayers): void => write(MAP_LAYERS_KEY, serializeMapLayers(l))
export const loadCompare = (): CompareItem[] => parseCompare(read(COMPARE_KEY))
export const saveCompare = (items: readonly CompareItem[]): void => write(COMPARE_KEY, serializeCompare(items))

/** 옛 사용자 "부부 합산 나눠 주세요" 안내를 닫았는지(BANB-147, 1회성). 기기별 저장 — 다른 기기에서는 한 번 더 보일 수 있다. */
export const INCOME_SPLIT_NOTICE_KEY = 'jipgak.notice.incomeSplit.v1'
export const loadIncomeSplitDismissed = (): boolean => read(INCOME_SPLIT_NOTICE_KEY) === '1'
export const saveIncomeSplitDismissed = (): void => write(INCOME_SPLIT_NOTICE_KEY, '1')

/** "집을 '기타'로 넣으셨다면 보유 주택으로" 안내를 닫았는지(BANB-148, 1회성). 기기별 저장 */
export const OTHER_ASSET_NOTICE_KEY = 'jipgak.notice.otherAsset.v1'
export const loadOtherAssetDismissed = (): boolean => read(OTHER_ASSET_NOTICE_KEY) === '1'
export const saveOtherAssetDismissed = (): void => write(OTHER_ASSET_NOTICE_KEY, '1')
