/**
 * 추천 결과 조각(시안 BANB-125 ⑥·⑦·⑦b): 우선순위 칩 줄, 카드(근거 칩 → 기여 막대), 순서 시트, 뺀 단지 시트, 설정 지우기 확인.
 */
import { Briefcase, ChartColumn, ChevronDown, ChevronUp, CircleMinus, EyeOff, GripVertical, ListOrdered, MapPin, School, TrainFront, Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { AreaUnit } from '../../lib/areaUnit'
import type { CommuteLine } from '../../lib/recommend/commute'
import { areaTexts } from '../../lib/list/rows'
import { ageYears } from '../../lib/map/summary'
import { formatManwon } from '../../lib/money'
import {
  cardChips,
  isThin,
  marketBars,
  marketChipText,
  marketExplain,
  prefBars,
  prefExplain,
  prefFact,
  weakFact,
  type BarRow,
  type CardChip,
  type RecommendItem,
  type ScoringView,
} from '../../lib/recommend/card'
import { PREF_KEYS, PREF_LABEL, prefChips, type PrefKey, type RecommendSettings, type Who } from '../../lib/recommend/settings'
import { CompareToggle } from '../compare/CompareParts'
import { useReorder } from './useReorder'

const PREF_ICON: Record<PrefKey, typeof TrainFront> = { station: TrainFront, school: School, region: MapPin, commute: Briefcase }
const dot = (iso: string) => iso.replaceAll('-', '.')

// ---------------------------------------------------------------------------
// 우선순위 칩 줄
// ---------------------------------------------------------------------------

export function PriorityChips({
  s,
  onToggle,
  onMove,
  onOpenOrder,
}: {
  s: RecommendSettings
  onToggle: (k: PrefKey) => void
  onMove: (from: number, to: number) => void
  onOpenOrder: () => void
}) {
  const chips = prefChips(s)
  const onCount = s.order.length
  const { handlers: dragHandlers, setContainer: setDragBox } = useReorder(onCount, onMove, 'x', true)
  // 줄이 넘치면(390 폭에 선호 3개 이상) 오른쪽 끝을 흐리게 해 밀어서 더 볼 수 있음을 알린다(디자인 제안 A, BANB-131)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [more, setMore] = useState(false)
  const setRow = useCallback(
    (el: HTMLDivElement | null) => {
      setDragBox(el)
      setBox(el)
    },
    [setDragBox],
  )
  useEffect(() => {
    if (!box) return
    const check = () => setMore(box.scrollLeft + box.clientWidth < box.scrollWidth - 1)
    check()
    box.addEventListener('scroll', check, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    ro?.observe(box)
    return () => {
      box.removeEventListener('scroll', check)
      ro?.disconnect()
    }
  }, [box, chips.length, onCount])
  return (
    <>
      <div className={more ? 'chiprow rc-chips more' : 'chiprow rc-chips'} ref={setRow} role="group" aria-label="중요한 순서">
        {chips.map((c, i) => (
          <button
            key={c.key}
            data-reorder-item={c.on ? i : undefined}
            type="button"
            className={c.on ? 'chip rc-pchip on' : 'chip rc-pchip off'}
            aria-pressed={c.on}
            aria-label={`${PREF_LABEL[c.key]} ${c.on ? `${c.rank}순위, 눌러서 끄기` : '꺼짐, 눌러서 켜기'}`}
            onClick={() => onToggle(c.key)}
            data-reorder-handle={c.on ? i : undefined} {...(c.on ? dragHandlers : {})}
          >
            <span className="rc-n num" aria-hidden>
              {c.rank}
            </span>
            {PREF_LABEL[c.key]}
          </button>
        ))}
        <span className="chip rc-pchip fixed" aria-label="시장 지표, 늘 마지막">
          시장 지표
        </span>
        <button type="button" className="chip rc-order" onClick={onOpenOrder} aria-label="순서 바꾸기">
          <ListOrdered aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
      {chips.length > 0 && <p className="caption rc-hint">눌러서 끄기 · 끌어서 순서 바꾸기</p>}
    </>
  )
}

// ---------------------------------------------------------------------------
// 카드
// ---------------------------------------------------------------------------

interface CardProps {
  it: RecommendItem
  prefs: PrefKey[]
  commuters: { who: Who; place: string }[]
  /** 시장 점수 있는 후보 수(`후보 N개 중`) */
  marketCandidates: number
  scoring: ScoringView
  unit: AreaUnit
  todayYear: number
  place: string
  /** 출퇴근 시간 한 줄(위 5곳만, BANB-134). 없으면 줄을 그리지 않는다 */
  commute?: CommuteLine
  onOpenDetail: () => void
  onExclude: () => void
}

export function ResultCard({ it, prefs, commuters, marketCandidates, scoring, unit, todayYear, place, commute, onOpenDetail, onExclude }: CardProps) {
  const [open, setOpen] = useState<PrefKey | 'market' | null>(null)
  const chips = cardChips(it, prefs)
  const who = commuters.map((c) => c.who)
  const { title } = areaTexts(it.exclusiveArea, it.supplyArea !== null ? { value: it.supplyArea, source: 'ledger' } : null, unit, it.exclusiveMax)
  const age = ageYears(it.approvedOn, it.buildYear, todayYear)
  const meta = [`${place}${it.umdName ? ` ${it.umdName}` : ''}`, title, age !== null ? `${age}년차` : null, it.households !== null ? `${it.households.toLocaleString('ko-KR')}세대` : null]
    .filter(Boolean)
    .join(' · ')
  const thin = isThin(it, scoring.thinMinTrades)
  const label = `${it.name} ${title}`

  const chipEl = (c: CardChip) => {
    if (c.kind === 'market') {
      const isOpen = open === 'market'
      return (
        <button key="market" type="button" className={isOpen ? 'rc-ev open' : 'rc-ev'} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : 'market')}>
          <ChartColumn aria-hidden size={16} strokeWidth={1.75} />
          <span className="num">{marketChipText(it, marketCandidates)}</span>
          {thin && <span className="rc-warn">거래 적음</span>}
          {isOpen ? <ChevronUp aria-hidden size={14} /> : <ChevronDown aria-hidden size={14} />}
        </button>
      )
    }
    const Icon = PREF_ICON[c.key]
    const isOpen = open === c.key
    return (
      <button key={c.key} type="button" className={isOpen ? 'rc-ev open' : 'rc-ev'} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.key)}>
        <Icon aria-hidden size={16} strokeWidth={1.75} />
        <span className="num">{prefFact(it, c.key, who)}</span>
        {isOpen ? <ChevronUp aria-hidden size={14} /> : <ChevronDown aria-hidden size={14} />}
      </button>
    )
  }

  return (
    <article className="lcard rc-card" aria-label={label}>
      <h2 className="name">
        <button type="button" className="lname" onClick={onOpenDetail}>
          {it.name}
        </button>
      </h2>
      <p className="meta num">{meta}</p>
      <div className="rc-price num">
        <span>
          {it.latestPrice !== null && it.latestDate !== null ? (
            <>
              <span className="caption">최근 실거래 {dot(it.latestDate)}</span> <b className="money-m">{formatManwon(it.latestPrice)}</b>
            </>
          ) : (
            <span className="caption">거래 없음</span>
          )}
        </span>
        {it.jeonseRatio !== null && <span className="rc-jeonse">전세가율 {it.jeonseRatio}%</span>}
      </div>
      {commute && <CommuteRow line={commute} />}
      <div className="rc-evs">
        {chips.evidence.map(chipEl)}
        {chips.weak && (
          <span className="rc-weak">
            <CircleMinus aria-hidden size={16} strokeWidth={1.75} />
            <span className="sr-only">아쉬운 점: </span>
            {weakFact(it, chips.weak, who)}
          </span>
        )}
      </div>
      {open !== null && open !== 'market' && prefs.length > 0 && (
        <Bars title="고른 기준별 점수" note="0~100 · 순서가 앞일수록 크게 반영" rows={prefBars(it, prefs, scoring.weights)} explain={prefExplain(it, prefs, commuters, scoring)} />
      )}
      {open === 'market' && <Bars title="시장 지표" note="후보 안 백분위 0~100" rows={marketBars(it)} explain={marketExplain(it, scoring.thinMinTrades)} />}
      <div className="lfoot rc-foot">
        <button type="button" className="linkbtn rc-exclude" onClick={onExclude}>
          <EyeOff aria-hidden size={16} strokeWidth={1.75} /> 이 단지 빼기
        </button>
        <CompareToggle complexId={it.complexId} areaTypeId={it.id} typeIds={it.typeIds} size="sm" label={label} />
      </div>
    </article>
  )
}

/** 출퇴근 시간 한 줄. 불러오는 중에는 같은 자리에 회색 문구(높이 유지) */
export function CommuteRow({ line }: { line: NonNullable<CommuteLine> }) {
  if (line.kind === 'loading') {
    return (
      <p className="rc-commute loading">
        <TrainFront aria-hidden size={16} strokeWidth={1.75} />
        <span>출퇴근 시간 확인 중…</span>
      </p>
    )
  }
  return (
    <p className="rc-commute num">
      <TrainFront aria-hidden size={16} strokeWidth={1.75} />
      <span>{line.text}</span>
    </p>
  )
}

function Bars({ title, note, rows, explain }: { title: string; note: string; rows: BarRow[]; explain: string }) {
  return (
    <div className="rc-bars">
      <div className="rc-bars-head">
        <b>{title}</b>
        <span className="caption">{note}</span>
      </div>
      {rows.map((r) => (
        <div key={r.label} className="rc-bar">
          <span className="lbl">
            {r.label}
            {r.sub && <small>{r.sub}</small>}
          </span>
          <span className="track" aria-hidden>
            {r.value !== null && <i className={r.muted ? 'muted' : undefined} style={{ width: `${Math.max(0, Math.min(100, r.value))}%` }} />}
          </span>
          <span className={r.value === null ? 'v miss' : 'v num'}>{r.value === null ? '빠짐' : Math.round(r.value)}</span>
        </div>
      ))}
      {explain && <p className="caption rc-explain">{explain}</p>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 시트
// ---------------------------------------------------------------------------

function Sheet({ title, sub, onClose, children }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
  const id = useId()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="modal center-md" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet rq-sheet" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <div>
            <h2 id={id} className="sheet-title">
              {title}
            </h2>
            {sub && <p className="caption">{sub}</p>}
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** ⑦b 순서 바꾸기: 줄마다 스위치(끄기)와 손잡이(순서). 바꾸면 바로 다시 줄 세움, 저장 버튼 없음 */
export function OrderSheet({
  s,
  canCommute,
  describe,
  onSet,
  onMove,
  onClose,
}: {
  s: RecommendSettings
  canCommute: boolean
  describe: (k: PrefKey) => string
  onSet: (k: PrefKey, on: boolean) => void
  onMove: (from: number, to: number) => void
  onClose: () => void
}) {
  const { handlers: dragHandlers, setContainer: setDragBox } = useReorder(s.order.length, onMove, 'y', false)
  const rest = PREF_KEYS.filter((k) => !s.order.includes(k))
  const row = (k: PrefKey, i: number | null) => {
    const on = i !== null
    const disabled = k === 'commute' && !canCommute
    return (
      <li key={k} data-reorder-item={on ? i : undefined} className={on ? 'rc-orow on' : 'rc-orow'}>
        <span className="rq-num num" aria-hidden>
          {on ? i + 1 : '–'}
        </span>
        <span className="txt">
          <b>{PREF_LABEL[k]}</b>
          <span className="caption">{disabled ? '근무지를 넣으면 켤 수 있어요' : on ? describe(k) : s.off.includes(k) ? '꺼 둠 · 켜면 맨 뒤에 붙어요' : '고르지 않음 · 켜면 맨 뒤에 붙어요'}</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${PREF_LABEL[k]} ${on ? '끄기' : '켜기'}`}
          disabled={disabled}
          className={`toggle${on ? ' on' : ''}`}
          onClick={() => onSet(k, !on)}
        />
        {on && (
          <button type="button" className="rq-grip" aria-label={`${PREF_LABEL[k]} 순서 옮기기(현재 ${i + 1}순위, 화살표 키로 이동)`} data-reorder-handle={i} {...dragHandlers}>
            <GripVertical aria-hidden size={20} strokeWidth={1.75} />
          </button>
        )}
      </li>
    )
  }
  return (
    <Sheet title="중요한 순서" sub="바꾸면 바로 다시 줄 세워요." onClose={onClose}>
      <ul className="rc-olist" ref={setDragBox}>
        {s.order.map((k, i) => row(k, i))}
        {rest.map((k) => row(k, null))}
        <li className="rc-orow fixed">
          <span className="rq-num" aria-hidden>
            <ChartColumn size={16} strokeWidth={1.75} />
          </span>
          <span className="txt">
            <b>시장 지표</b>
            <span className="caption">늘 마지막 기준</span>
          </span>
        </li>
      </ul>
      <button type="button" className="btn secondary" onClick={onClose}>
        닫기
      </button>
    </Sheet>
  )
}

/** 뺀 단지 목록 + 되돌리기 */
export function ExcludedSheet({
  items,
  onRestore,
  onClose,
}: {
  items: { id: number; name: string; place: string }[] | null | 'error'
  onRestore: (id: number) => void
  onClose: () => void
}) {
  return (
    <Sheet title="뺀 단지" sub="되돌리면 다시 줄 세워요." onClose={onClose}>
      {items === null ? (
        <p className="loading" role="status">
          불러오는 중이에요…
        </p>
      ) : items === 'error' ? (
        <p className="caption">목록을 불러오지 못했어요. 잠시 후 다시 열어 주세요.</p>
      ) : items.length === 0 ? (
        <p className="caption">뺀 단지가 없어요.</p>
      ) : (
        <ul className="rc-exlist">
          {items.map((c) => (
            <li key={c.id}>
              <span className="txt">
                <b>{c.name}</b>
                <span className="caption">{c.place}</span>
              </span>
              <button type="button" className="btn small secondary" onClick={() => onRestore(c.id)}>
                <Undo2 aria-hidden size={16} strokeWidth={1.75} /> 되돌리기
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}

/** 내 추천 설정 지우기 확인 */
export function ClearSheet({ busy, error, onConfirm, onClose }: { busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet title="내 추천 설정을 지울까요?" onClose={onClose}>
      <p className="caption">근무지·평형·예산·중요한 순서·선호 지역·뺀 단지를 모두 지워요. 지운 뒤에는 처음부터 다시 골라요.</p>
      {error && (
        <p className="help error" role="alert">
          {error}
        </p>
      )}
      <div className="scrap-actions">
        <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
          취소
        </button>
        <button type="button" className="btn primary rc-danger" onClick={onConfirm} disabled={busy}>
          {busy ? '지우는 중…' : '지우기'}
        </button>
      </div>
    </Sheet>
  )
}
