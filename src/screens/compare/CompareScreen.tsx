/**
 * 아파트 비교 화면(BANB-112 C1, 명세 BANB-109 v1 B, 시안 BANB-110 v1 5~8번).
 *   푸시 화면(탭 위를 덮음, 뒤로 가기로 닫힘). 상단 바 `‹ 비교 N/4` + 평/㎡.
 *   차트 카드(가격|평당가 · 기간) → 표(열 = 담은 평형, 담은 순서. 항목명 열 고정, 열 머리는 세로 스크롤 때 상단 바 아래 고정).
 *   모바일은 가로 스크롤(2열 + 3번째 일부), PC ≥768 은 4열 다 보임. 승자 강조 없음 — 값만 나란히.
 * 데이터: 열마다 기존 상세 조회(fetchComplexDetail·fetchGroupTrades·fetchGroupHalfSeries). 새 테이블·공공 API 호출 없음.
 * 열 = 평형 그룹(BANB-144): 저장 id 가 그룹 안 어느 타입이든 그 그룹 열(합친 거래·반기 그래프·그룹 값). 같은 그룹 열이 2개면 앞의 1열로 합친다.
 * 행은 lib/compare/rows 의 COMPARE_GROUPS 한곳에서만 정의한다.
 */
import { AlertCircle, Check, ChevronDown, ChevronLeft, Columns2, X } from 'lucide-react'
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Disclaimer, UnitToggle } from '../../components/ui'
import type { AreaUnit } from '../../lib/areaUnit'
import { disclaimerText } from '../../lib/calc/notices'
import { buildPolicy, type Policy } from '../../lib/calc/policy'
import { basisM2, compareSeries, priceBasis, valueKindOf, type PriceMode, type SeriesColumn } from '../../lib/compare/chart'
import {
  COMPARE_GROUPS,
  DASH,
  headArea,
  LEDGER_NOTE,
  profileState,
  showsLedgerCounts,
  visibleRows,
  type Cell,
  type ColumnData,
  type RowContext,
} from '../../lib/compare/rows'
import { groupOfType } from '../../lib/areaGroup'
import { cmpColor, COMPARE_MAX, inCompare, type CompareItem } from '../../lib/compare/store'
import { m2 } from '../../lib/detail/area'
import type { Trade } from '../../lib/detail/stats'
import { DEFAULT_PERIOD, PERIODS, type Period } from '../../lib/detail/view'
import { formatManwon } from '../../lib/money'
import { buyerProfileOf, type FundsData } from '../../lib/myFunds'
import { kstToday, regulationOf } from '../../lib/regulation'
import {
  fetchComplexDetail,
  fetchFunds,
  fetchGroupHalfSeries,
  fetchGroupTrades,
  fetchPolicyRules,
  type ComplexDetail,
  type DetailGroup,
  type HalfPoint,
} from '../../lib/repo'
import useAreaUnit from '../useAreaUnit'
import CompareChart from './CompareChart'
import { useCompare } from './compareCtx'
import { CmpNo } from './CompareParts'

type ColLoad =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'missing' }
  | { state: 'ready'; complex: ComplexDetail; area: DetailGroup; trades: Trade[]; halves: HalfPoint[] }

interface Props {
  onBack: () => void
  onOpenDetail: (complexId: number, areaTypeId: number) => void
  onOpenConditions: () => void
}

const PRICE_MODES: readonly { value: PriceMode; label: string }[] = [
  { value: 'price', label: '가격' },
  { value: 'perPyeong', label: '평당가' },
]

function useWide(): boolean {
  const q = '(min-width: 768px)'
  const [wide, setWide] = useState(() => window.matchMedia?.(q).matches ?? false)
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

/** 열마다 상세 조회. 같은 단지는 한 번만 부른다. 조회 실패(error)와 없어짐(missing)을 구분한다(QA CR-04). */
function useColumns(items: readonly CompareItem[]) {
  const [loads, setLoads] = useState<Record<number, ColLoad>>({})
  const started = useRef(new Set<number>())
  const cache = useRef(new Map<number, Promise<ComplexDetail | null>>())

  const load = (it: CompareItem) => {
    started.current.add(it.areaTypeId)
    const id = it.areaTypeId
    const put = (v: ColLoad) => setLoads((l) => ({ ...l, [id]: v }))
    put({ state: 'loading' })
    let p = cache.current.get(it.complexId)
    if (!p) {
      p = fetchComplexDetail(it.complexId)
      cache.current.set(it.complexId, p)
      p.catch(() => cache.current.delete(it.complexId))
    }
    p.then(async (d) => {
      // 저장 id 가 대표가 아닌 타입이어도 그 그룹 열(BANB-144)
      const area = d ? groupOfType(d.groups, id) : null
      if (!d || !area) return put({ state: 'missing' })
      const [trades, halves] = await Promise.all([fetchGroupTrades(area.typeIds), fetchGroupHalfSeries(id)])
      put({ state: 'ready', complex: d, area, trades, halves })
    }).catch(() => put({ state: 'error' }))
  }

  useEffect(() => {
    for (const it of items) if (!started.current.has(it.areaTypeId)) load(it)
    // load 는 ref·setState 만 쓰므로 items 가 바뀔 때만 새 열을 읽는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  const retry = (it: CompareItem) => {
    cache.current.delete(it.complexId)
    load(it)
  }
  return { loads, retry }
}

export default function CompareScreen({ onBack, onOpenDetail, onOpenConditions }: Props) {
  const cmp = useCompare()
  const { items } = cmp
  const [today] = useState(() => kstToday())
  const todayYear = Number(today.slice(0, 4))
  const [unit, setUnit] = useAreaUnit()
  const wide = useWide()
  const { loads, retry } = useColumns(items)
  const [policy, setPolicy] = useState<Policy | null | undefined>(undefined)
  const [funds, setFunds] = useState<FundsData | null | undefined>(undefined)
  const profile = useMemo(() => buyerProfileOf(funds, policy), [funds, policy])
  const regulation = useMemo(() => regulationOf(policy), [policy])
  const [mode, setMode] = useState<PriceMode>('price')
  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD)
  const [pick, setPick] = useState<CompareItem | null>(null)
  const headRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    fetchPolicyRules()
      .then((rules) => {
        try {
          if (alive) setPolicy(buildPolicy(rules, today))
        } catch {
          if (alive) setPolicy(null)
        }
      })
      .catch(() => alive && setPolicy(null))
    fetchFunds()
      .then((d) => alive && setFunds(d))
      .catch(() => alive && setFunds(null))
    return () => {
      alive = false
    }
  }, [today])

  // 없어진 단지·평형은 모든 열을 다 읽은 뒤 한 번에 빼고 안내 1번(N = 뺀 열 수)
  const allSettled = items.every((it) => loads[it.areaTypeId] && loads[it.areaTypeId].state !== 'loading')
  const missing = items.filter((it) => loads[it.areaTypeId]?.state === 'missing').length
  useEffect(() => {
    if (allSettled && missing > 0) cmp.prune((it) => loads[it.areaTypeId]?.state !== 'missing')
  }, [allSettled, missing, cmp, loads])

  // 같은 평형 그룹 열(다른 탭·옛 저장값)은 먼저 담긴 1열로 합친다(BANB-144 명세 7절, 안내 없음)
  const groupOf = (id: number) => {
    const l = loads[id]
    return l?.state === 'ready' ? l.area.typeIds[0] : undefined
  }
  const groupKeys = items.map((it) => groupOf(it.areaTypeId)).filter((g) => g !== undefined)
  const dupGroups = groupKeys.length - new Set(groupKeys).size
  useEffect(() => {
    if (dupGroups > 0) cmp.merge((id) => {
      const l = loads[id]
      return l?.state === 'ready' ? l.area.typeIds[0] : undefined
    })
  }, [dupGroups, cmp, loads])

  // 마지막 열을 빼면 닫는다(QA CH-08)
  const empty = items.length === 0
  useEffect(() => {
    if (empty) onBack()
  }, [empty, onBack])

  const ready = items.map((it) => {
    const l = loads[it.areaTypeId]
    return l?.state === 'ready' ? l : null
  })
  const basis = priceBasis(ready.filter((r) => r !== null).map((r) => r!.area))
  const seriesCols: SeriesColumn[] = ready.map((r) => (r ? { trades: r.trades, halves: r.halves, areaM2: basisM2(r.area, basis) } : { trades: null, halves: null, areaM2: 1 }))
  const series = compareSeries(seriesCols, period, today, mode)
  const names = ready.map((r) => (r ? `${r.complex.name} ${headArea(r.area, unit).title}` : '불러오는 중'))
  const ctx: RowContext = { today, todayYear, basis, policy, profile, regulation }
  const pState = profileState(profile)
  const n = items.length
  // 빈 행 숨김(BANB-123): 모든 열을 다 불러온 뒤에만 숨긴다(불러오는 중·오류 열이 있으면 null 이 섞여 모두 보임)
  const cols: (ColumnData | null)[] = ready.map((r) => (r ? { complex: r.complex, area: r.area, trades: r.trades } : null))
  const groups = COMPARE_GROUPS.map((g) => ({ g, rows: visibleRows(g, cols, ctx) })).filter(
    ({ g, rows }) => rows.length > 0 || (g.needsProfile && pState !== 'ready'),
  )
  const ledgerNote = ready.some((r) => r !== null && showsLedgerCounts(r.complex))
  const one = n === 1

  // 표 가로 스크롤 ↔ 고정된 열 머리 맞춤
  const onBodyScroll = (left: number) => {
    if (headRef.current) headRef.current.style.transform = `translateX(${-left}px)`
  }
  const gridStyle = { ['--n' as string]: String(one ? 2 : n) }
  const colStyle = (i: number) => ({ gridColumn: String(i + 2) })

  const valueCell = (c: Cell): ReactNode => {
    if (c.badges !== undefined) {
      return c.badges.length === 0 ? (
        <span className="em">{DASH}</span>
      ) : (
        <span className="reg-badges">
          {c.badges.map((b) => (
            <span key={b.kind} className={`reg-badge sm${b.kind === 'landPermitChecking' ? ' checking' : ''}`}>
              {b.label}
            </span>
          ))}
        </span>
      )
    }
    return (
      <>
        {c.value === null ? (
          <span className="em">{DASH}</span>
        ) : (
          <span className={c.tone ? `chg ${c.tone}` : undefined}>
            {/* 범위는 금액 단위로만 줄을 바꾼다(`9억 3,900만` / `~ 9억 8,100만`) — 사이 공백은 감싸지 않아 거기서만 꺾인다 */}
            {c.value.split(' ~ ').map((part, i) => (
              <span key={i}>
                {i > 0 && ' '}
                <span className="nowrap">{i > 0 ? `~ ${part}` : part}</span>
              </span>
            ))}
          </span>
        )}
        {c.sub && <small>{c.sub}</small>}
      </>
    )
  }

  const loadingCell = (it: CompareItem) => {
    const l = loads[it.areaTypeId]
    return <span className="em">{!l || l.state === 'loading' ? '…' : DASH}</span>
  }

  return (
    <section className="cmp" aria-label="아파트 비교">
      <div className="cmp-top">
        <button type="button" className="iconbtn" onClick={onBack} aria-label="뒤로 가기">
          <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />
        </button>
        <h1>
          비교 <small className="num">{n}/{COMPARE_MAX}</small>
        </h1>
        <UnitToggle value={unit} onChange={setUnit} />
      </div>

      <div className="cmp-body">
        <div className="card cmp-chart">
          <div className="cmp-tools">
            <div className="seg mini cmp-mode" role="group" aria-label="값">
              {PRICE_MODES.map((m) => (
                <button key={m.value} type="button" className={mode === m.value ? 'on' : undefined} aria-pressed={mode === m.value} onClick={() => setMode(m.value)}>
                  {m.label}
                </button>
              ))}
            </div>
            <div className="seg mini period" role="group" aria-label="기간">
              {PERIODS.map((p) => (
                <button key={String(p.value)} type="button" className={period === p.value ? 'on' : undefined} aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          {mode === 'perPyeong' && basis === 'exclusive' && <p className="basis-pill">전용면적 기준</p>}
          {ready.some((r) => r !== null) ? (
            <CompareChart series={series} names={names} mode={mode} kind={valueKindOf(period)} partialText={period === 'all' ? '진행 중' : '집계 중'} wide={wide} />
          ) : (
            <p className="caption chart-empty">불러오는 중이에요…</p>
          )}
          <p className="caption">
            {period === 'all' ? '반기 중앙값' : '월 평균'} · 해제 거래 제외 · 상세 차트와 같은 값이에요.
          </p>
        </div>

        {/* 열 머리: 세로 스크롤 때 상단 바 아래 고정. 가로 위치는 아래 표 스크롤을 따라간다 */}
        <div className="ctable-head">
          <div className="ctable" style={gridStyle} ref={headRef}>
            <div className="l hl">항목</div>
            {items.map((it, i) => {
              const l = loads[it.areaTypeId]
              const r = l?.state === 'ready' ? l : null
              const a = r ? headArea(r.area, unit) : null
              return (
                <div key={it.areaTypeId} className="h" style={{ ...colStyle(i), ['--c' as string]: cmpColor(i + 1) }}>
                  <button type="button" className="x" onClick={() => cmp.remove(it.areaTypeId)} aria-label={`${r ? r.complex.name : '이 열'} 비교에서 빼기`}>
                    <X aria-hidden size={16} strokeWidth={2} />
                  </button>
                  <div className="nm">
                    <CmpNo n={i + 1} />
                    {r ? (
                      <button type="button" className="t" onClick={() => onOpenDetail(r.complex.id, r.area.id)}>
                        {r.complex.name}
                      </button>
                    ) : (
                      <span className="t muted">{l?.state === 'error' ? '불러오지 못했어요' : '불러오는 중…'}</span>
                    )}
                  </div>
                  {r && a ? (
                    <button type="button" className="ar" onClick={() => setPick(it)} aria-label={`평형 바꾸기, 지금 ${a.title}`}>
                      <span className="ar-txt">
                        {keepWords(a.title)} <small>{keepWords(a.small)}</small>
                      </span>
                      <ChevronDown aria-hidden size={14} strokeWidth={2} />
                    </button>
                  ) : l?.state === 'error' ? (
                    <button type="button" className="linkbtn" onClick={() => retry(it)}>
                      다시 시도
                    </button>
                  ) : null}
                </div>
              )
            })}
            {one && <div className="h ghost" style={colStyle(1)} aria-hidden />}
          </div>
        </div>

        <div className="ctable-box">
        <div className="ctable-wrap" onScroll={(e) => onBodyScroll(e.currentTarget.scrollLeft)}>
          <div className="ctable" style={gridStyle}>
            {groups.map(({ g, rows }) => (
              <GroupRows key={g.id}>
                <div className="g">
                  <b>{g.title}</b>
                </div>
                {g.needsProfile && pState !== 'ready' ? (
                  <>
                    <div className="l">{g.rows[0].label}</div>
                    <div className="span" style={{ gridColumn: `2 / span ${n}` }}>
                      <div className="inner">
                        {pState === 'loading' ? (
                          <span>불러오는 중이에요…</span>
                        ) : (
                          <>
                            <span>내 자금을 넣으면 필요 자금을 나란히 볼 수 있어요</span>
                            <button type="button" className="linkbtn" onClick={onOpenConditions}>
                              내 자금 입력 ›
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  rows.map((row) => {
                    const note = row.note?.(ctx) ?? null
                    return (
                      <GroupRows key={row.id}>
                        <div className="l">
                          {row.label}
                          {note && <span className="basis-pill">{note}</span>}
                        </div>
                        {items.map((it, i) => {
                          const col = cols[i]
                          return (
                            <div key={it.areaTypeId} className="v" style={colStyle(i)}>
                              {col ? valueCell(row.cell(col, ctx)) : loadingCell(it)}
                            </div>
                          )
                        })}
                      </GroupRows>
                    )
                  })
                )}
              </GroupRows>
            ))}
          </div>
          {one && (
            <div className="addcol" aria-live="polite">
              <div className="in">
                <Columns2 aria-hidden size={20} strokeWidth={1.75} />
                <b>하나 더 담으면 나란히 볼 수 있어요</b>
                <span>지도·내 단지에서 [비교 담기]를 누르세요</span>
              </div>
            </div>
          )}
        </div>
          {!wide && n > 2 && <div className="scroll-hint" aria-hidden />}
        </div>
        {ledgerNote && <p className="caption cmp-note">{LEDGER_NOTE}</p>}
        <div className="cmp-foot">
          <Disclaimer>{disclaimerText(policy?.regulationDate ?? null)}</Disclaimer>
        </div>
      </div>

      {pick && (() => {
        const l = loads[pick.areaTypeId]
        if (l?.state !== 'ready') return null
        return (
          <AreaPickSheet
            complex={l.complex}
            current={pick.areaTypeId}
            items={items}
            unit={unit}
            onClose={() => setPick(null)}
            onPick={(to) => {
              cmp.replace(pick.areaTypeId, to.id, to.typeIds)
              setPick(null)
            }}
          />
        )
      })()}
      {loadsHaveError(items, loads) && (
        <p className="cmp-err" role="status">
          <AlertCircle aria-hidden size={16} strokeWidth={1.75} /> 일부 단지를 불러오지 못했어요. 열 머리의 다시 시도를 눌러 주세요.
        </p>
      )}
    </section>
  )
}

function loadsHaveError(items: readonly CompareItem[], loads: Record<number, ColLoad>): boolean {
  return items.some((it) => loads[it.areaTypeId]?.state === 'error')
}

/**
 * 띄어쓰기에서만 줄을 바꾼다: 낱말마다 줄바꿈 금지(`25평`, `60.00㎡`가 `25`/`평`처럼 갈라지지 않게). 글자는 그대로 — BANB-150.
 * `word-break: keep-all`만으로는 크롬이 숫자와 `㎡` 사이를 끊어서 낱말을 감싼다.
 */
function keepWords(text: string): ReactNode {
  return text.split(' ').map((w, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="nw">{w}</span>
    </Fragment>
  ))
}

/** 묶음·행을 grid 에 그대로 펼치기 위한 껍데기(DOM 을 만들지 않음) */
function GroupRows({ children }: { children: ReactNode }) {
  return <>{children}</>
}

/** 평형 바꾸기 바텀시트: 같은 단지 평형(그룹, BANB-144) 목록. 지금 평형 ✓, 다른 열에 담긴 평형은 `비교 중` 비활성(명세 Q6) */
function AreaPickSheet(props: {
  complex: ComplexDetail
  current: number
  items: readonly CompareItem[]
  unit: AreaUnit
  onClose: () => void
  onPick: (group: DetailGroup) => void
}) {
  const { complex, current, items, unit, onClose, onPick } = props
  const titleId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    sheetRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={sheetRef}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <div>
            <h2 id={titleId} className="sheet-title">
              평형 바꾸기
            </h2>
            <p className="caption">{complex.name}</p>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        <ul className="pick-list" aria-label="평형">
          {complex.groups.map((a) => {
            const isCur = a.typeIds.includes(current)
            const taken = !isCur && inCompare(items, a.typeIds)
            const h = headArea(a, unit)
            const ex = a.exclusiveMax > a.exclusiveArea ? `${a.exclusiveArea.toFixed(2)}~${m2(a.exclusiveMax)}` : m2(a.exclusiveArea)
            return (
              <li key={a.id}>
                <button type="button" disabled={taken} aria-current={isCur ? 'true' : undefined} onClick={() => (isCur ? onClose() : onPick(a))}>
                  <span className="txt">
                    <b>{h.title}</b>
                    <span className="caption num">
                      전용 {ex} · {a.latestPrice !== null ? `최근 ${formatManwon(a.latestPrice)}` : '7년간 거래 없음'}
                    </span>
                  </span>
                  {isCur && <Check aria-label="지금 평형" size={20} strokeWidth={2} />}
                  {taken && <span className="badge b-gray">비교 중</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>,
    document.body,
  )
}
