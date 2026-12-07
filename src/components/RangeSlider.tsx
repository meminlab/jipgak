/**
 * 범위 슬라이더(BANB-93, 디자인 BANB-97 슬라이더 기준).
 * - 눈금에만 멈춘다. 손잡이 24px, 터치 영역 44×44. 트랙 4px(꺼짐 ink-200, 선택 구간 brand-600).
 * - 양끝(two) / 한쪽(single). 손잡이가 엇갈리면 움직인 쪽이 밀어낸다(규칙은 lib/map/range).
 * - 키보드: ←→(↑↓) 한 칸, PageUp/Down 세 칸, Home/End 끝. 손잡이마다 role="slider" + aria-valuetext.
 * - 세로 스크롤과 겹치지 않게 touch-action: pan-y — 세로로 끌면 브라우저가 스크롤하고(pointercancel), 값은 바뀌지 않는다(QA K-12).
 *   트랙을 탭하면 손을 뗄 때 가까운 손잡이가 그 칸으로 간다.
 */
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { keyTarget, nearestStep, setLower, setUpper, type RangePos, type SliderScale, type TickLabel } from '../lib/map/range'

type Thumb = 'lo' | 'hi'

interface Props {
  /** 접근성 이름 앞부분: "금액" → "금액 최소" / "금액 최대" */
  label: string
  scale: SliderScale
  value: RangePos
  onChange: (next: RangePos) => void
  ticks: readonly TickLabel[]
  /** 손잡이 읽기 값(요약과 같은 문구) */
  valueText: (pos: number, thumb: Thumb) => string
  /** 한쪽 슬라이더: value.lo 만 쓴다(0..size-1) */
  single?: boolean
  /** 상한 손잡이만 비활성("내 예산까지" 켬). 하한은 계속 움직인다 */
  upperDisabled?: boolean
  /** 슬라이더 전체 비활성("마이너스 갭만 보기" 켬, BANB-99). 값은 그대로 보여 주고 조작만 막는다 */
  disabled?: boolean
}

/** 이만큼(px) 움직여야 끌기로 본다(탭과 구분) */
const DRAG_SLOP = 4

export default function RangeSlider({ label, scale, value, onChange, ticks, valueText, single, upperDisabled, disabled }: Props) {
  const trackRef = useRef<HTMLDivElement>(null)
  const loRef = useRef<HTMLSpanElement>(null)
  const hiRef = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ id: number; thumb: Thumb | null; startX: number; moved: boolean } | null>(null)
  const last = scale.size - 1
  const pct = (pos: number) => (last === 0 ? 0 : (pos / last) * 100)

  const loMax = single ? last : scale.loMax
  const apply = (thumb: Thumb, pos: number) => {
    if (single) {
      const lo = Math.min(last, Math.max(0, pos))
      if (lo !== value.lo) onChange({ lo, hi: lo })
      return
    }
    const next = thumb === 'lo' ? setLower(scale, value, pos) : setUpper(scale, value, pos)
    if (next.lo !== value.lo || next.hi !== value.hi) onChange(next)
  }

  const stepAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect()
    return nearestStep(r.width === 0 ? 0 : (clientX - r.left) / r.width, scale.size)
  }

  /** 누른 자리에서 움직일 손잡이. 두 손잡이가 겹쳐 있으면 null(움직이는 방향으로 정함 — K-10) */
  const pickThumb = (p: number): Thumb | null => {
    if (single || upperDisabled) return 'lo'
    if (value.lo === value.hi) return p < value.lo ? 'lo' : p > value.hi ? 'hi' : null
    return Math.abs(p - value.lo) <= Math.abs(p - value.hi) ? 'lo' : 'hi'
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || disabled) return
    drag.current = { id: e.pointerId, thumb: pickThumb(stepAt(e.clientX)), startX: e.clientX, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.startX
    if (!d.moved && Math.abs(dx) < DRAG_SLOP) return
    const p = stepAt(e.clientX)
    if (!d.moved) {
      d.moved = true
      if (d.thumb === null) d.thumb = dx < 0 ? 'lo' : 'hi'
      ;(d.thumb === 'lo' ? loRef : hiRef).current?.focus({ preventScroll: true })
    }
    apply(d.thumb!, p)
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== e.pointerId || d.moved) return
    // 탭: 가까운 손잡이를 그 칸으로
    const p = stepAt(e.clientX)
    const thumb = d.thumb ?? (p <= value.lo ? 'lo' : 'hi')
    apply(thumb, p)
  }
  const onPointerCancel = () => {
    drag.current = null
  }

  const onKey = (thumb: Thumb) => (e: KeyboardEvent<HTMLSpanElement>) => {
    const cur = thumb === 'lo' ? value.lo : value.hi
    const min = thumb === 'lo' || single ? 0 : scale.hiMin
    const max = thumb === 'lo' ? loMax : last
    const t = keyTarget(e.key, cur, min, max)
    if (t === null) return
    e.preventDefault()
    apply(thumb, t)
  }

  const allRange = single ? value.lo === 0 : value.lo === 0 && value.hi === last
  // 한쪽 슬라이더는 "N 이상"이라 손잡이부터 오른쪽 끝까지 채운다(디자인 리뷰, B안)
  const fillFrom = value.lo
  const fillTo = single || upperDisabled ? last : value.hi

  const thumbEl = (thumb: Thumb, pos: number, disabled: boolean) => (
    <span
      ref={thumb === 'lo' ? loRef : hiRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={single ? label : `${label} ${thumb === 'lo' ? '최소' : '최대'}`}
      aria-valuemin={thumb === 'lo' || single ? 0 : scale.hiMin}
      aria-valuemax={thumb === 'lo' ? loMax : last}
      aria-valuenow={pos}
      aria-valuetext={valueText(pos, thumb)}
      aria-disabled={disabled || undefined}
      className={`rs-thumb${allRange ? ' off' : ''}${disabled ? ' dis' : ''}`}
      style={{ left: `${pct(pos)}%`, zIndex: thumb === 'lo' && value.lo === loMax ? 2 : 1 }}
      onKeyDown={disabled ? undefined : onKey(thumb)}
    />
  )

  return (
    <div className={`rs${disabled ? ' dis' : ''}`}>
      <div
        className="rs-track"
        ref={trackRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div className="rs-rail" />
        <div
          className={`rs-fill${allRange || upperDisabled || disabled ? '' : ' on'}${upperDisabled ? ' budget' : ''}`}
          style={{ left: `${pct(fillFrom)}%`, width: `${pct(fillTo) - pct(fillFrom)}%` }}
        />
        {ticks.map((t) => (
          <i key={t.pos} className="rs-tick" style={{ left: `${pct(t.pos)}%` }} aria-hidden />
        ))}
        {thumbEl('lo', value.lo, disabled === true)}
        {!single && thumbEl('hi', upperDisabled ? last : value.hi, upperDisabled === true || disabled === true)}
      </div>
      <div className="rs-labels" aria-hidden>
        {ticks.map((t) => (
          <span
            key={t.pos}
            className={t.pos === 0 ? 'first' : t.pos === last ? 'last' : undefined}
            style={{ left: `${pct(t.pos)}%` }}
          >
            {t.label}
          </span>
        ))}
      </div>
    </div>
  )
}
