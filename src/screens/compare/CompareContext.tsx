/**
 * 비교함 상태(BANB-112). Shell 이 한 번 두고, 담기 버튼(상세 머리·지도 요약 시트·내 단지 목록)·비교 바·비교 화면이 같이 쓴다.
 * 한 화면에서 담으면 다른 화면도 새로고침 없이 같은 상태(QA CB-09). 다른 탭에서 바꾼 값도 storage 이벤트로 따라간다.
 * 저장은 lib/prefs(기기 저장 `jipgak.compare.v1`)만 쓴다. 계산 규칙은 lib/compare/store 의 순수 함수.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { loadCompare, saveCompare } from '../../lib/prefs'
import { fetchAreaComplexIds, fetchAreaGroupIds } from '../../lib/repo'
import {
  addedText,
  COMPARE_KEY,
  FULL_TEXT,
  mergeSameGroup,
  parseCompare,
  pruneCompare,
  prunedText,
  removeCompare,
  replaceCompareArea,
  toggleCompare,
  type CompareItem,
} from '../../lib/compare/store'
import { Ctx, type CompareApi, type Toast } from './compareCtx'

const TOAST_MS = 4000

export function CompareProvider({ onOpen, children }: { onOpen: () => void; children: ReactNode }) {
  const [items, setItems] = useState<CompareItem[]>(loadCompare)
  const [toast, setToast] = useState<Toast | null>(null)
  const [mapSheetH, setMapSheetH] = useState<number | null>(null)
  const seq = useRef(0)
  const itemsRef = useRef(items)
  const openRef = useRef(onOpen)
  useEffect(() => {
    openRef.current = onOpen
  }, [onOpen])

  const commit = useCallback((next: CompareItem[]) => {
    itemsRef.current = next
    setItems(next)
    saveCompare(next)
  }, [])

  const show = useCallback((text: string, action: Toast['action'] = null) => {
    seq.current += 1
    setToast({ id: seq.current, text, action })
  }, [])

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), TOAST_MS)
    return () => window.clearTimeout(id)
  }, [toast])

  // 다른 탭(창)에서 비교함을 바꾸면 따라간다
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== COMPARE_KEY) return
      const next = parseCompare(e.newValue)
      itemsRef.current = next
      setItems(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // 앱을 열 때 한 번: 없어진 단지·평형을 빼고 안내 1번(QA CR-01·02). 조회 실패면 아무것도 빼지 않는다(CR-04)
  // 같은 평형 그룹 타입이 2개 담겨 있으면 먼저 담긴 1열로 합친다(BANB-144 명세 7절, 안내 없음)
  useEffect(() => {
    const start = itemsRef.current
    if (start.length === 0) return
    let alive = true
    const ids = start.map((i) => i.areaTypeId)
    Promise.all([fetchAreaComplexIds(ids), fetchAreaGroupIds(ids).catch(() => new Map<number, number>())])
      .then(([found, groups]) => {
        if (!alive) return
        // 확인한 원소만 판정한다(그사이 새로 담은 평형은 그대로 둔다)
        const checked = new Set(ids)
        const r = pruneCompare(itemsRef.current, (i) => !checked.has(i.areaTypeId) || found.get(i.areaTypeId) === i.complexId)
        const m = mergeSameGroup(r.items, (id) => groups.get(id))
        if (r.removed === 0 && m.merged === 0) return
        itemsRef.current = m.items
        setItems(m.items)
        saveCompare(m.items)
        if (r.removed === 0) return
        seq.current += 1
        setToast({ id: seq.current, text: prunedText(r.removed), action: null })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const open = useCallback(() => {
    setToast(null)
    openRef.current()
  }, [])

  const api = useMemo<CompareApi>(
    () => ({
      items,
      toggle: (item, typeIds) => {
        const r = toggleCompare(itemsRef.current, item, typeIds)
        if (r.result === 'full') {
          show(FULL_TEXT, { label: '비교함 열기', run: open })
          return
        }
        commit(r.items)
        if (r.result === 'added') show(addedText(r.items.length), { label: '보기', run: open })
        else setToast(null)
      },
      remove: (id) => commit(removeCompare(itemsRef.current, id)),
      replace: (from, to, toTypeIds) => commit(replaceCompareArea(itemsRef.current, from, to, toTypeIds)),
      merge: (groupOf) => {
        const r = mergeSameGroup(itemsRef.current, groupOf)
        if (r.merged > 0) commit(r.items)
      },
      prune: (exists) => {
        const r = pruneCompare(itemsRef.current, exists)
        if (r.removed === 0) return
        commit(r.items)
        show(prunedText(r.removed))
      },
      open,
      toast,
      dismissToast: () => setToast(null),
      mapSheetH,
      setMapSheetH,
    }),
    [items, toast, mapSheetH, commit, show, open],
  )
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>
}
