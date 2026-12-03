/**
 * 접근성 탭 줄(BANB-82): role="tablist" / "tab" + aria-selected + aria-controls ↔ tabpanel(aria-labelledby).
 * 상세의 내용 탭 `[시세 | 살 각 | 단지 정보]` 과 차트 기간 탭 `1년 | 3년 | 7년 | 전체` 가 같이 쓴다.
 * 키보드: Tab 으로 각 탭에 가고 Enter/Space 로 고른다(버튼 기본 동작). 좌우 화살표·Home·End 로도 옮겨 고른다.
 */
import { useRef, type KeyboardEvent } from 'react'
import { panelId, tabId } from './tabIds'

export interface TabItem<T extends string | number> {
  value: T
  label: string
}

interface Props<T extends string | number> {
  /** id 접두사(화면 안에서 유일) */
  base: string
  label: string
  items: readonly TabItem<T>[]
  value: T
  onChange: (value: T) => void
  className: string
  /** 탭 하나가 패널 하나와 짝인지(기간 탭은 패널 1개를 같이 씀) */
  sharedPanel?: boolean
}

export default function TabList<T extends string | number>({ base, label, items, value, onChange, className, sharedPanel }: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const cur = items.findIndex((it) => it.value === value)
    const next =
      e.key === 'ArrowRight' ? (cur + 1) % items.length
      : e.key === 'ArrowLeft' ? (cur - 1 + items.length) % items.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : -1
    if (next < 0) return
    e.preventDefault()
    onChange(items[next].value)
    refs.current[next]?.focus()
  }
  return (
    <div className={className} role="tablist" aria-label={label} onKeyDown={onKey}>
      {items.map((it, i) => {
        const on = it.value === value
        return (
          <button
            key={it.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            id={tabId(base, it.value)}
            aria-selected={on}
            aria-controls={sharedPanel ? panelId(base, 'chart') : panelId(base, it.value)}
            className={on ? 'on' : undefined}
            onClick={() => onChange(it.value)}
          >
            {it.label}
          </button>
        )
      })}
    </div>
  )
}
