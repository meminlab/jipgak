/**
 * 끌어서 순서 바꾸기(추천 칩 줄·순서 시트·질문 3단계) — 포인터 이벤트만 쓴다.
 *   - 손잡이(grip)는 누르자마자 끌기(touch-action: none)
 *   - 칩은 가로로 스크롤되는 줄이라 0.3초 길게 누른 뒤부터 끌기(그 전에 움직이면 스크롤)
 *   - 끌기가 일어난 뒤 따라오는 click 은 무시한다(칩 끄기·켜기와 겹치지 않게)
 *   - 키보드: 손잡이에서 ←↑ / →↓ 로 한 칸씩
 *
 * 쓰는 법: 감싸는 요소에 ref={setContainer}, 순서가 바뀌는 요소마다 data-reorder-item={i},
 *   손잡이(또는 칩)에 data-reorder-handle={i} 와 {...handlers}.
 */
import { useEffect, useMemo, useRef, useState } from 'react'

const LONG_PRESS_MS = 300
const MOVE_CANCEL_PX = 8

interface DragState {
  index: number
  pointerId: number
  x: number
  y: number
  active: boolean
  timer: number | null
  moved: boolean
}

const indexOf = (el: Element) => Number((el as HTMLElement).dataset.reorderHandle)

export function useReorder(count: number, onMove: (from: number, to: number) => void, axis: 'x' | 'y', longPress: boolean) {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const drag = useRef<DragState | null>(null)
  const suppressClick = useRef(false)
  const live = useRef({ count, onMove })
  useEffect(() => {
    live.current = { count, onMove }
  }, [count, onMove])

  // 끌고 있는 동안 터치 스크롤을 막는다(passive: false 가 필요해 직접 단다)
  useEffect(() => {
    if (!container) return
    const block = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault()
    }
    container.addEventListener('touchmove', block, { passive: false })
    return () => container.removeEventListener('touchmove', block)
  }, [container])

  const handlers = useMemo(() => {
    const itemEl = (i: number) => container?.querySelector<HTMLElement>(`[data-reorder-item="${i}"]`) ?? null
    const end = () => {
      const d = drag.current
      if (!d) return
      if (d.timer !== null) window.clearTimeout(d.timer)
      if (d.moved) suppressClick.current = true
      itemEl(d.index)?.classList.remove('dragging')
      drag.current = null
    }
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0 || live.current.count < 2) return
        const target = e.currentTarget
        const pointerId = e.pointerId
        const d: DragState = { index: indexOf(target), pointerId, x: e.clientX, y: e.clientY, active: !longPress, timer: null, moved: false }
        drag.current = d
        const activate = () => {
          d.active = true
          itemEl(d.index)?.classList.add('dragging')
          try {
            target.setPointerCapture(pointerId)
          } catch {
            /* 이미 놓았으면 무시 */
          }
        }
        if (longPress) d.timer = window.setTimeout(activate, LONG_PRESS_MS)
        else activate()
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const d = drag.current
        if (!d || e.pointerId !== d.pointerId) return
        if (!d.active) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_CANCEL_PX) end()
          return
        }
        const p = axis === 'x' ? e.clientX : e.clientY
        for (let i = 0; i < live.current.count; i++) {
          if (i === d.index) continue
          const r = itemEl(i)?.getBoundingClientRect()
          if (!r) continue
          const mid = axis === 'x' ? r.left + r.width / 2 : r.top + r.height / 2
          if ((i < d.index && p < mid) || (i > d.index && p > mid)) {
            itemEl(d.index)?.classList.remove('dragging')
            live.current.onMove(d.index, i)
            d.index = i
            d.moved = true
            // 다시 그려진 뒤 같은 자리 요소에 표시
            requestAnimationFrame(() => itemEl(i)?.classList.add('dragging'))
            break
          }
        }
      },
      onPointerUp: end,
      onPointerCancel: end,
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
        const fwd = e.key === 'ArrowDown' || e.key === 'ArrowRight'
        if (!back && !fwd) return
        const from = indexOf(e.currentTarget)
        const to = from + (back ? -1 : 1)
        if (to < 0 || to >= live.current.count) return
        e.preventDefault()
        live.current.onMove(from, to)
      },
      onClickCapture: (e: React.MouseEvent) => {
        if (suppressClick.current) {
          suppressClick.current = false
          e.preventDefault()
          e.stopPropagation()
        }
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (longPress) e.preventDefault()
      },
    }
  }, [container, axis, longPress])

  return { handlers, setContainer }
}
