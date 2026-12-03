/**
 * 지도 필터 바텀시트(BANB-80 1절 + BANB-84 S1): 금액 / 평형 / 세대수 / 주차 / 복도. 칩을 누르면 열리고 [적용]으로 반영한다.
 * 판정·선택지·검증은 lib/map/filter 의 순수 함수만 쓴다.
 */
import { Check, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { AreaUnit } from '../../lib/areaUnit'
import {
  BUCKETS,
  bucketLabel,
  eokLabel,
  HALLWAY_TYPES,
  HOUSEHOLD_OPTIONS,
  isPriceOn,
  PARKING_OPTIONS,
  parkingOptionLabel,
  PRICE_OPTIONS,
  priceRangeError,
  type BucketKey,
  type HallwayType,
  type MapFilter,
  type UnknownCounts,
} from '../../lib/map/filter'

export type FilterKind = 'price' | 'area' | 'households' | 'parking' | 'hallway'

interface Props {
  kind: FilterKind
  filter: MapFilter
  unit: AreaUnit
  /** 내 자금이 있어 "내 예산까지"를 고를 수 있는지 */
  canJudge: boolean
  /** "내 예산까지" 아래 줄: "규제 N · 비규제 M" / "가용 현금 없음"(BANB-84 S4). 없으면 null */
  budgetLine?: string | null
  /** 지금 불러온 영역에서 다른 조건은 통과하고 그 조건만 미확인인 단지 수(결정 기록 Q2, BANB-85 Q1) */
  unknown: UnknownCounts
  onApply: (next: MapFilter) => void
  onClose: () => void
  onOpenConditions: () => void
}

const TITLES: Record<FilterKind, string> = { price: '금액', area: '평형', households: '세대수', parking: '세대당 주차', hallway: '복도유형' }

export default function FilterSheet(props: Props) {
  const { kind, onClose } = props
  const titleId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)

  // 열릴 때 한 번만 포커스(부모가 다시 그려져도 선택 상자에서 포커스를 뺏지 않게)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    sheetRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // body 에 그린다: .mapscreen(position: fixed)이 쌓임 맥락을 만들어 모달이 하단 탭바(z 5) 아래로 깔리던 문제(BANB-80 QA D-1·D-2)
  return createPortal(
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={sheetRef}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            {TITLES[kind]}
            {/* 금액 항목 옆 작은 글씨(BANB-84 S1, BANB-87 시안: 시트 제목 옆). 매물·호가 문구는 넣지 않음 */}
            {kind === 'price' && <span className="caption title-note">최근 실거래가 기준</span>}
          </h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        {kind === 'price' && <PriceBody {...props} />}
        {kind === 'area' && <AreaBody {...props} />}
        {kind === 'households' && <HouseholdsBody {...props} />}
        {kind === 'parking' && <ParkingBody {...props} />}
        {kind === 'hallway' && <HallwayBody {...props} />}
      </div>
    </div>,
    document.body,
  )
}

function Footer({ onReset, onApply, disabled }: { onReset: () => void; onApply: () => void; disabled?: boolean }) {
  return (
    <div className="scrap-actions">
      <button type="button" className="btn text" onClick={onReset}>
        초기화
      </button>
      <button type="button" className="btn primary" onClick={onApply} disabled={disabled}>
        적용
      </button>
    </div>
  )
}

function Opt({
  role,
  on,
  disabled,
  onClick,
  children,
}: {
  role: 'checkbox' | 'radio'
  on: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={on}
      disabled={disabled}
      className={`scrap-opt fopt${on ? ' on' : ''}${role === 'radio' ? ' radio' : ''}`}
      onClick={onClick}
    >
      <span className="box" aria-hidden>
        {on && <Check size={16} strokeWidth={2.5} />}
      </span>
      <span className="txt">{children}</span>
    </button>
  )
}

// ---------------------------------------------------------------------------
// 금액
// ---------------------------------------------------------------------------

type UpperMode = 'budget' | 'price' | 'none'
const DEFAULT_UPPER = 100000 // "금액 직접"을 처음 고를 때 10억

function PriceBody({ filter, canJudge, budgetLine, onApply, onOpenConditions, onClose }: Props) {
  const minId = useId()
  const maxId = useId()
  const [min, setMin] = useState<number | null>(filter.priceMin)
  const [mode, setMode] = useState<UpperMode>(() => {
    if (typeof filter.priceMax === 'number') return 'price'
    if (filter.priceMax === 'budget') return canJudge ? 'budget' : 'none'
    // 금액 필터를 처음 켤 때: 내 자금이 있으면 "내 예산까지"가 기본(F-13)
    return !isPriceOn(filter) && canJudge ? 'budget' : 'none'
  })
  const [upper, setUpper] = useState<number>(typeof filter.priceMax === 'number' ? filter.priceMax : DEFAULT_UPPER)
  const max = mode === 'budget' ? 'budget' : mode === 'price' ? upper : null
  const error = priceRangeError(min, max)

  const pick = (m: UpperMode) => {
    setMode(m)
    // "금액 직접"으로 바꿀 때 최소보다 작으면 최소에 맞춰 시작
    if (m === 'price' && min !== null && upper < min) setUpper(min)
  }

  return (
    <>
      <p className="caption">평형별 최근 1건 실거래가로 걸러요. 한 평형이 조건을 모두 만족해야 단지가 보여요.</p>
      <div className="field">
        <label htmlFor={minId}>최소</label>
        <select id={minId} className="select" value={min ?? ''} onChange={(e) => setMin(e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">제한 없음</option>
          {PRICE_OPTIONS.map((v) => (
            <option key={v} value={v}>
              {eokLabel(v)}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="field">
        <legend>최대</legend>
        {/* BANB-87 A-3: 선택지 카드 + "내 예산까지" 아래에 규제·비규제 최대 금액(BANB-84 S4) */}
        <div className="scrap-list" role="radiogroup" aria-label="최대 금액">
          <Opt role="radio" on={mode === 'budget'} disabled={!canJudge} onClick={() => pick('budget')}>
            <b>내 예산까지</b>
            {canJudge && budgetLine && <span className="caption num budget-line">{budgetLine}</span>}
            {canJudge && <span className="caption">단지 지역에 맞는 금액으로 걸러요</span>}
          </Opt>
          <Opt role="radio" on={mode === 'price'} onClick={() => pick('price')}>
            <b>금액 직접</b>
          </Opt>
          <Opt role="radio" on={mode === 'none'} onClick={() => pick('none')}>
            <b>제한 없음</b>
          </Opt>
        </div>
      </fieldset>
      {!canJudge && (
        <p className="caption">
          내 자금(자산·소득)을 넣으면 "내 예산까지"를 고를 수 있어요.{' '}
          <button
            type="button"
            className="linkbtn"
            onClick={() => {
              onClose()
              onOpenConditions()
            }}
          >
            내 자금 입력 ›
          </button>
        </p>
      )}
      {mode === 'budget' && <p className="caption">최근 1건으로 계산한 필요 자금이 가용 현금 안인 평형만 보여요.</p>}
      {mode === 'price' && (
        <div className="field">
          <label htmlFor={maxId}>최대 금액</label>
          <select id={maxId} className="select" value={upper} onChange={(e) => setUpper(Number(e.target.value))}>
            {PRICE_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {eokLabel(v)}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <p className="help error" role="alert">
          {error}
        </p>
      )}
      <Footer
        onReset={() => {
          setMin(null)
          setMode('none')
        }}
        disabled={error !== null}
        onApply={() => onApply({ ...filter, priceMin: min, priceMax: max })}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// 평형
// ---------------------------------------------------------------------------

function AreaBody({ filter, unit, onApply }: Props) {
  const [keys, setKeys] = useState<BucketKey[]>(filter.buckets)
  const toggle = (k: BucketKey) => setKeys((cur) => (cur.includes(k) ? cur.filter((v) => v !== k) : [...cur, k]))
  return (
    <>
      <p className="caption">전용면적 기준이에요. 여러 개를 고를 수 있어요.</p>
      <div className="scrap-list" role="group" aria-label="평형 구간">
        {BUCKETS.map((b) => (
          <Opt key={b.key} role="checkbox" on={keys.includes(b.key)} onClick={() => toggle(b.key)}>
            <b>{bucketLabel(b, unit)}</b>
          </Opt>
        ))}
      </div>
      {unit === 'pyeong' && <p className="caption">평대는 전용면적으로 어림한 값이라 단지 표시 평형과 다를 수 있어요.</p>}
      <Footer
        onReset={() => setKeys([])}
        onApply={() => onApply({ ...filter, buckets: BUCKETS.map((b) => b.key).filter((k) => keys.includes(k)) })}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// 세대수
// ---------------------------------------------------------------------------

/** 조건별 "미확인 N곳 제외/포함" + "미확인 단지도 보기" 토글(세대수·주차·복도 공통) */
function UnknownToggle({ label, count, on, onToggle }: { label: string; count: number; on: boolean; onToggle: () => void }) {
  return (
    <div className="unknown-hh">
      <p className="caption num">
        {label} 미확인 {count.toLocaleString('ko-KR')}곳 {on ? '포함' : '제외'}
      </p>
      <Opt role="checkbox" on={on} onClick={onToggle}>
        <b>미확인 단지도 보기</b>
        <span className="caption">단지 정보(K-apt)가 아직 없거나 값을 확인할 수 없는 단지예요.</span>
      </Opt>
    </div>
  )
}

function HouseholdsBody({ filter, unknown, onApply }: Props) {
  const [min, setMin] = useState<number | null>(filter.minHouseholds)
  const [includeUnknown, setIncludeUnknown] = useState(filter.includeUnknownHouseholds)
  const options: { value: number | null; label: string }[] = [
    { value: null, label: '전체' },
    ...HOUSEHOLD_OPTIONS.map((v) => ({ value: v, label: `${v.toLocaleString('ko-KR')}세대+` })),
  ]
  return (
    <>
      <div className="scrap-list" role="radiogroup" aria-label="최소 세대수">
        {options.map((o) => (
          <Opt key={o.label} role="radio" on={min === o.value} onClick={() => setMin(o.value)}>
            <b>{o.label}</b>
          </Opt>
        ))}
      </div>
      {min !== null && (
        <UnknownToggle label="세대수" count={unknown.households} on={includeUnknown} onToggle={() => setIncludeUnknown((v) => !v)} />
      )}
      <Footer
        onReset={() => {
          setMin(null)
          setIncludeUnknown(false)
        }}
        onApply={() => onApply({ ...filter, minHouseholds: min, includeUnknownHouseholds: min === null ? false : includeUnknown })}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// 세대당 주차(BANB-84 S1)
// ---------------------------------------------------------------------------

function ParkingBody({ filter, unknown, onApply }: Props) {
  const [min, setMin] = useState<number | null>(filter.minParking)
  const [includeUnknown, setIncludeUnknown] = useState(filter.includeUnknownParking)
  const options: { value: number | null; label: string }[] = [
    { value: null, label: '전체' },
    ...PARKING_OPTIONS.map((v) => ({ value: v, label: `${parkingOptionLabel(v)} 이상` })),
  ]
  return (
    <>
      <p className="caption">총 주차대수 ÷ 세대수예요.</p>
      <div className="scrap-list" role="radiogroup" aria-label="세대당 주차 최소">
        {options.map((o) => (
          <Opt key={o.label} role="radio" on={min === o.value} onClick={() => setMin(o.value)}>
            <b>{o.label}</b>
          </Opt>
        ))}
      </div>
      {min !== null && (
        <UnknownToggle label="주차" count={unknown.parking} on={includeUnknown} onToggle={() => setIncludeUnknown((v) => !v)} />
      )}
      <Footer
        onReset={() => {
          setMin(null)
          setIncludeUnknown(false)
        }}
        onApply={() => onApply({ ...filter, minParking: min, includeUnknownParking: min === null ? false : includeUnknown })}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// 복도유형(BANB-84 S1)
// ---------------------------------------------------------------------------

function HallwayBody({ filter, unknown, onApply }: Props) {
  const [picked, setPicked] = useState<HallwayType[]>(filter.hallways)
  const [includeUnknown, setIncludeUnknown] = useState(filter.includeUnknownHallway)
  const toggle = (h: HallwayType) => setPicked((cur) => (cur.includes(h) ? cur.filter((v) => v !== h) : [...cur, h]))
  const on = picked.length > 0
  return (
    <>
      <p className="caption">여러 개를 고를 수 있어요.</p>
      <div className="scrap-list" role="group" aria-label="복도유형">
        {HALLWAY_TYPES.map((h) => (
          <Opt key={h} role="checkbox" on={picked.includes(h)} onClick={() => toggle(h)}>
            <b>{h}</b>
          </Opt>
        ))}
      </div>
      {on && <UnknownToggle label="복도유형" count={unknown.hallway} on={includeUnknown} onToggle={() => setIncludeUnknown((v) => !v)} />}
      <Footer
        onReset={() => {
          setPicked([])
          setIncludeUnknown(false)
        }}
        onApply={() =>
          onApply({
            ...filter,
            hallways: HALLWAY_TYPES.filter((h) => picked.includes(h)),
            includeUnknownHallway: on ? includeUnknown : false,
          })
        }
      />
    </>
  )
}
