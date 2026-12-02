/**
 * 평/㎡ 단위(앱 전체 1개 설정, BANB-80 3절). 지도·상세·목록 어디서 바꾸든 모든 화면이 같이 바뀐다.
 */
import { useSyncExternalStore } from 'react'
import { AREA_UNIT_KEY, parseAreaUnit, type AreaUnit } from '../lib/areaUnit'
import { loadAreaUnit, saveAreaUnit } from '../lib/prefs'

let current: AreaUnit | null = null
const listeners = new Set<() => void>()

function get(): AreaUnit {
  if (current === null) current = loadAreaUnit()
  return current
}

function set(u: AreaUnit): void {
  if (u === get()) return
  current = u
  saveAreaUnit(u)
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  // 다른 탭에서 바꾼 값도 반영
  const onStorage = (e: StorageEvent) => {
    if (e.key !== AREA_UNIT_KEY) return
    current = parseAreaUnit(e.newValue)
    l()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', onStorage)
  }
}

export default function useAreaUnit(): [AreaUnit, (u: AreaUnit) => void] {
  return [useSyncExternalStore(subscribe, get, get), set]
}
