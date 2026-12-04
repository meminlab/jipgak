/** 비교함 컨텍스트(값은 CompareContext.tsx 의 CompareProvider 가 채운다) */
import { createContext, useContext } from 'react'
import type { CompareItem } from '../../lib/compare/store'

export interface Toast {
  id: number
  text: string
  action: { label: string; run: () => void } | null
}

export interface CompareApi {
  items: CompareItem[]
  toggle: (item: CompareItem) => void
  remove: (areaTypeId: number) => void
  replace: (fromAreaTypeId: number, toAreaTypeId: number) => void
  /** 없어진 평형 빼기(exists=false 만). 뺀 게 있으면 안내 1번 */
  prune: (exists: (item: CompareItem) => boolean) => void
  /** 비교 화면 열기 */
  open: () => void
  toast: Toast | null
  dismissToast: () => void
  /** 지도 요약 시트 높이(열려 있을 때만). 비교 바를 숨기고 안내를 시트 위로 올린다 */
  mapSheetH: number | null
  setMapSheetH: (h: number | null) => void
}

export const Ctx = createContext<CompareApi | null>(null)

export function useCompare(): CompareApi {
  const v = useContext(Ctx)
  if (!v) throw new Error('useCompare outside CompareProvider')
  return v
}

/** Provider 없이 그릴 때(화면 단위 테스트) 담기 버튼·비교 바를 숨기기 위한 선택적 사용 */
export function useCompareOptional(): CompareApi | null {
  return useContext(Ctx)
}
