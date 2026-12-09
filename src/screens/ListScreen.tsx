/**
 * 내 단지 목록(명세 2절, 시나리오 6, 시안 3-list, QA tc-screens-v1.1 E절) — BANB-70
 *   평형별 카드 한 줄: 필요 자금 구간 / 예산 안·부족(최근 1건 기준) / 대출 가능액 / 연식·세대수 / 공급·전용·평형 /
 *   방·화장실 / 현재가 / 전고점·전전고점 대비 % / 메모. 정렬 5종(방향 고정) + "예산 안만".
 *   카드에서 바로 수정(방·화장실·공급면적(자동값 없을 때)·메모) → user_area_notes(본인만).
 * 계산은 lib/list/rows 의 순수 함수, 데이터는 lib/repo 만 쓴다.
 * BANB-128: 머리 아래 `스크랩 N | 추천` 세그먼트(시안 BANB-125 B안). 추천은 screens/recommend/RecommendView.
 */
import { AlertCircle, Star, Wallet } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { Disclaimer, EmptyState, UnitToggle } from '../components/ui'
import { isProfileReady, type BuyerProfile } from '../lib/calc/engine'
import { disclaimerText } from '../lib/calc/notices'
import { buildPolicy, type Policy } from '../lib/calc/policy'
import { formatChange } from '../lib/detail/stats'
import {
  budgetRows,
  buildRow,
  charLength,
  COUNT_MAX,
  isSortKey,
  MEMO_MAX,
  noteForm,
  SORTS,
  sortRows,
  validateNote,
  type AreaNote,
  type ListRow,
  type NoteErrors,
  type NoteForm,
  type SortKey,
} from '../lib/list/rows'
import { formatManwon } from '../lib/money'
import { buyerProfileOf, type FundsData } from '../lib/myFunds'
import { kstToday } from '../lib/regulation'
import { fetchFunds, fetchMyList, fetchPolicyRules, saveAreaNote, saveScraps, type MyListData } from '../lib/repo'
import { CompareToggle } from './compare/CompareParts'
import RecommendView from './recommend/RecommendView'
import useAreaUnit from './useAreaUnit'

interface Props {
  userId: string
  /** 상세에서 스크랩이 바뀌면 App 이 올려 다시 읽게 한다 */
  reloadKey: number
  onOpenDetail: (complexId: number, areaTypeId: number) => void
  onOpenMap: () => void
  onOpenConditions: () => void
}

const dot = (iso: string) => iso.replaceAll('-', '.')
const SORT_STORE = 'jipgak.listSort'
const VIEW_STORE = 'jipgak.listView'
type ListView = 'scrap' | 'recommend'

function loadView(): ListView {
  try {
    return sessionStorage.getItem(VIEW_STORE) === 'recommend' ? 'recommend' : 'scrap'
  } catch {
    return 'scrap'
  }
}

function loadSort(): SortKey {
  try {
    const v = sessionStorage.getItem(SORT_STORE)
    return isSortKey(v) ? v : 'need'
  } catch {
    return 'need'
  }
}

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T }
/** 평형 그룹 1줄(BANB-144). 키 = 그룹 대표 id */
type ListData = MyListData

const BINDING_LABEL = { ltv: 'LTV', cap: '한도', dsr: 'DSR' } as const

export default function ListScreen({ userId, reloadKey, onOpenDetail, onOpenMap, onOpenConditions }: Props) {
  const [today] = useState(() => kstToday())
  const [list, setList] = useState<Load<ListData>>({ state: 'loading' })
  const [retry, setRetry] = useState(0)
  /** undefined = 불러오는 중, null = 설정값 없음·오류 */
  const [policy, setPolicy] = useState<Policy | null | undefined>(undefined)
  /** 소득·대출 조건 + 자산 + 대출(undefined = 불러오는 중, null = 오류) */
  const [funds, setFunds] = useState<FundsData | null | undefined>(undefined)
  const profile = useMemo<BuyerProfile | null | undefined>(() => buyerProfileOf(funds, policy), [funds, policy])
  const [sort, setSortState] = useState<SortKey>(loadSort)
  const [budgetOnly, setBudgetOnly] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [unit, setUnit] = useAreaUnit()
  const [view, setViewState] = useState<ListView>(loadView)
  const setView = (v: ListView) => {
    setViewState(v)
    try {
      sessionStorage.setItem(VIEW_STORE, v)
    } catch {
      /* 이번 화면에서만 유지 */
    }
  }

  const setSort = (k: SortKey) => {
    setSortState(k)
    try {
      sessionStorage.setItem(SORT_STORE, k)
    } catch {
      /* 저장 안 돼도 이번 화면에서는 유지 */
    }
  }

  // 목록(다시 읽을 때는 이전 목록을 그대로 두고 바꿔 끼운다)
  useEffect(() => {
    let alive = true
    fetchMyList()
      .then((d) => alive && setList({ state: 'ready', data: d }))
      .catch(() => alive && setList((cur) => (cur.state === 'ready' ? cur : { state: 'error' })))
    return () => {
      alive = false
    }
  }, [retry, reloadKey])

  // 설정값·내 조건(탭에 들어올 때마다 새로 읽어 E-16 즉시 반영)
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
  }, [today, reloadKey])

  const ready = isProfileReady(profile ?? null)
  const ctx = useMemo(() => (policy && profile && isProfileReady(profile) ? { policy, profile } : null), [policy, profile])
  const todayYear = Number(today.slice(0, 4))
  const rows = useMemo(
    () => (list.state === 'ready' ? list.data.items.map((it) => buildRow(it, list.data.notes.get(it.areaTypeId) ?? null, ctx, todayYear, unit)) : []),
    [list, ctx, todayYear, unit],
  )
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])
  const shown = budgetRows(sorted, budgetOnly && ready)
  const calcFailed = rows.some((r) => r.calcFailed) || (ready && policy === null)

  /** 메모 저장 뒤: 그룹(키 = 대표 id)의 메모와 저장한 행 id */
  const patchNote = (areaTypeId: number, savedTo: number, note: AreaNote) =>
    setList((cur) => {
      if (cur.state !== 'ready') return cur
      const notes = new Map(cur.data.notes)
      notes.set(areaTypeId, note)
      const noteIds = new Map(cur.data.noteIds)
      noteIds.set(areaTypeId, savedTo)
      return { state: 'ready', data: { ...cur.data, notes, noteIds } }
    })
  const dropItem = (areaTypeId: number) =>
    setList((cur) =>
      cur.state !== 'ready' ? cur : { state: 'ready', data: { ...cur.data, items: cur.data.items.filter((i) => i.areaTypeId !== areaTypeId) } },
    )

  const header = (
    <>
      <div className="appbar">
        <h1>내 단지</h1>
        <UnitToggle value={unit} onChange={setUnit} />
      </div>
      <div className="seg list-view" role="tablist" aria-label="내 단지 보기">
        <button type="button" role="tab" aria-selected={view === 'scrap'} className={view === 'scrap' ? 'on' : undefined} onClick={() => setView('scrap')}>
          스크랩 {list.state === 'ready' && <span className="count num">{list.data.items.length}</span>}
        </button>
        <button type="button" role="tab" aria-selected={view === 'recommend'} className={view === 'recommend' ? 'on' : undefined} onClick={() => setView('recommend')}>
          추천
        </button>
      </div>
    </>
  )

  if (view === 'recommend') {
    return (
      <section className="screen list rc-screen">
        {header}
        <RecommendView userId={userId} unit={unit} onOpenDetail={onOpenDetail} onOpenConditions={onOpenConditions} />
      </section>
    )
  }

  if (list.state === 'loading') {
    return (
      <section className="screen list">
        {header}
        <p className="loading" role="status">
          내 단지를 불러오는 중이에요…
        </p>
      </section>
    )
  }
  if (list.state === 'error') {
    return (
      <section className="screen list">
        {header}
        <EmptyState icon={<AlertCircle size={20} />} title="내 단지를 불러오지 못했어요">
          네트워크를 확인하고 다시 시도해 주세요.
        </EmptyState>
        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            setList({ state: 'loading' })
            setRetry((n) => n + 1)
          }}
        >
          다시 시도
        </button>
      </section>
    )
  }
  if (list.data.items.length === 0) {
    return (
      <section className="screen list">
        {header}
        <EmptyState icon={<Star size={20} />} title="아직 담은 단지가 없어요">
          지도에서 단지를 열고 ☆를 눌러 살 각인 단지를 모아 보세요.
        </EmptyState>
        <button type="button" className="btn secondary" onClick={onOpenMap}>
          지도에서 단지 찾기
        </button>
      </section>
    )
  }

  return (
    <section className="screen list">
      {header}
      <div className="sortrow" role="radiogroup" aria-label="정렬">
        {SORTS.map((s) => (
          <button
            key={s.key}
            type="button"
            role="radio"
            aria-checked={sort === s.key}
            className={sort === s.key ? 'chip on' : 'chip'}
            onClick={() => setSort(s.key)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="list-sub">
        <span className="caption num">
          {ready && profile ? (
            <>
              가용 현금 <b>{formatManwon(profile.seedMoney!)}</b> 기준 · 6개월 구간
            </>
          ) : profile === undefined ? (
            '내 자금을 불러오는 중이에요…'
          ) : (
            '자산을 입력하지 않아 필요 자금을 계산하지 않아요'
          )}
        </span>
        <label className={ready ? 'mini-toggle' : 'mini-toggle disabled'}>
          예산 안만
          <button
            type="button"
            role="switch"
            aria-checked={budgetOnly && ready}
            aria-label="예산 안 단지만 보기"
            disabled={!ready}
            className={`toggle${budgetOnly && ready ? ' on' : ''}`}
            onClick={() => setBudgetOnly((v) => !v)}
          />
        </label>
      </div>

      {profile !== undefined && !ready && (
        <div className="card list-cta">
          <EmptyState icon={<Wallet size={20} />} title="조건을 입력하세요">
            자산을 넣으면 평형마다 필요 자금과 대출 가능액을 계산하고 정렬해요.
          </EmptyState>
          <button type="button" className="btn primary" onClick={onOpenConditions}>
            내 자금 입력하기
          </button>
        </div>
      )}
      {calcFailed && <p className="notice">규제·세율 설정값을 읽지 못해 일부 계산을 하지 못했어요. 잠시 후 다시 열어 주세요.</p>}

      {shown.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Wallet size={20} />} title="예산 안 단지가 없어요">
            최근 1건 기준으로 가용 현금 안에 드는 평형이 없어요.
          </EmptyState>
          <button type="button" className="btn secondary" onClick={() => setBudgetOnly(false)}>
            예산 필터 끄기
          </button>
        </div>
      ) : (
        <ul className="lcards">
          {shown.map((r) => (
            <li key={r.item.areaTypeId}>
              <ListCard
                row={r}
                noteId={list.state === 'ready' ? (list.data.noteIds.get(r.item.areaTypeId) ?? r.item.areaTypeId) : r.item.areaTypeId}
                userId={userId}
                editing={editing === r.item.areaTypeId}
                onEdit={() => setEditing(r.item.areaTypeId)}
                onCloseEdit={() => setEditing(null)}
                onSaved={(savedTo, note) => {
                  patchNote(r.item.areaTypeId, savedTo, note)
                  setEditing(null)
                }}
                onRemoved={() => {
                  dropItem(r.item.areaTypeId)
                  setEditing(null)
                }}
                onOpenDetail={() => onOpenDetail(r.item.complexId, r.item.areaTypeId)}
              />
            </li>
          ))}
        </ul>
      )}
      {ctx && <Disclaimer>{disclaimerText(ctx.policy.regulationDate)}</Disclaimer>}
    </section>
  )
}

// ---------------------------------------------------------------------------
// 카드
// ---------------------------------------------------------------------------

interface CardProps {
  row: ListRow
  /** 메모를 저장할 행 id(그룹 메모 규칙, BANB-144) */
  noteId: number
  userId: string
  editing: boolean
  onEdit: () => void
  onCloseEdit: () => void
  onSaved: (savedTo: number, note: AreaNote) => void
  onRemoved: () => void
  onOpenDetail: () => void
}

function ListCard({ row: r, noteId, userId, editing, onEdit, onCloseEdit, onSaved, onRemoved, onOpenDetail }: CardProps) {
  const it = r.item
  const meta = [r.age !== null ? `${r.age}년차` : null, it.households !== null ? `${it.households.toLocaleString('ko-KR')}세대` : null, r.areaText]
    .filter(Boolean)
    .join(' · ')
  // 금액 중간에서 줄이 바뀌지 않게 금액마다 묶고 " ~ "에서만 줄바꿈
  const need =
    r.needLow === null || r.needHigh === null ? null : r.needLow === r.needHigh ? (
      <span className="nw">{formatManwon(r.needLow)}</span>
    ) : (
      <>
        <span className="nw">{formatManwon(r.needLow)}</span> ~ <span className="nw">{formatManwon(r.needHigh)}</span>
      </>
    )
  const note = r.note
  const blank = (v: number | null | undefined) => v === null || v === undefined

  return (
    <article className={editing ? 'lcard editing' : r.traded ? 'lcard' : 'lcard none'} aria-label={`${it.complexName} ${r.title}`}>
      <div className="top">
        <div className="who">
          <h2 className="name">
            <button type="button" className="lname" onClick={onOpenDetail}>
              {it.complexName} · {r.title}
            </button>
          </h2>
          <p className="meta num">{r.traded ? meta : `${meta} · 거래 없음 · 정렬 맨 뒤`}</p>
        </div>
        {!r.traded ? (
          <span className="badge b-gray">거래 없음</span>
        ) : r.inBudget === true ? (
          <span className="badge b-brand">살 각</span>
        ) : r.inBudget === false ? (
          <span className="badge b-short">부족</span>
        ) : null}
      </div>

      {r.traded && (
        <div className="need">
          <div className="amt">
            <p className="caption">필요 자금{r.rangeBased ? ' (6개월 구간)' : ''}</p>
            <p className="money-m num">{need ?? '–'}</p>
          </div>
          {r.balance && (
            <div className="right">
              <p className="caption">현재가 기준</p>
              <p className={`bal num ${r.balance.kind === 'short' ? 'short' : 'enough'}`}>
                {r.balance.kind === 'short' ? '부족' : '여유'} {formatManwon(r.balance.manwon)}
              </p>
            </div>
          )}
        </div>
      )}

      <div className="facts num">
        {r.traded && (
          <>
            <span>
              현재가 <b>{formatManwon(it.latestPrice!)}</b> <span className="muted">{dot(it.latestDate!)}</span>
            </span>
            <span>
              대출{' '}
              {r.loanBinding === 'banned' ? (
                <b className="danger">불가</b>
              ) : r.loan !== null ? (
                <>
                  <b>{formatManwon(r.loan)}</b> <span className="muted">{BINDING_LABEL[r.loanBinding as 'ltv' | 'cap' | 'dsr']}</span>
                </>
              ) : (
                <b>–</b>
              )}
            </span>
            <Change label="전고점 대비" tenths={r.peakTenths} />
            <Change label="전전고점 대비" tenths={r.earlyPeakTenths} />
          </>
        )}
        <span>
          방{' '}
          <button type="button" className={blank(note?.rooms) ? 'editable blank' : 'editable'} onClick={onEdit} aria-label="방 수 수정">
            {blank(note?.rooms) ? '입력' : note!.rooms}
          </button>{' '}
          · 화장실{' '}
          <button type="button" className={blank(note?.bathrooms) ? 'editable blank' : 'editable'} onClick={onEdit} aria-label="화장실 수 수정">
            {blank(note?.bathrooms) ? '입력' : note!.bathrooms}
          </button>
        </span>
        {it.supplyArea === null && (
          <span>
            공급{' '}
            <button type="button" className={r.supply ? 'editable' : 'editable blank'} onClick={onEdit} aria-label="공급면적 직접 입력">
              {r.supply ? `${r.supply.value.toFixed(2)}㎡` : '직접 입력'}
            </button>
            {r.supply && <span className="muted"> 직접 입력</span>}
          </span>
        )}
      </div>
      {r.traded && !r.rangeBased && (
        <p className="caption num lnote">6개월 거래 없음 · {dot(it.latestDate!)} 1건 기준</p>
      )}
      {!editing && note?.memo && (
        <button type="button" className="memo" onClick={onEdit} aria-label="메모 수정">
          {note.memo}
        </button>
      )}
      {!editing && (
        // 카드 아래 줄: 왼쪽 메모·수정, 오른쪽 비교 담기(BANB-112, 30 높이 · 터치 영역 44)
        <div className="lfoot">
          {!note?.memo ? (
            <button type="button" className="linkbtn lmemo" onClick={onEdit}>
              메모·수정
            </button>
          ) : (
            <span />
          )}
          <CompareToggle complexId={it.complexId} areaTypeId={it.areaTypeId} typeIds={it.typeIds} size="sm" label={`${it.complexName} ${r.title}`} />
        </div>
      )}
      {editing && (
        <NoteEditor
          row={r}
          noteId={noteId}
          userId={userId}
          onCancel={onCloseEdit}
          onSaved={onSaved}
          onRemoved={onRemoved}
        />
      )}
    </article>
  )
}

function Change({ label, tenths }: { label: string; tenths: number | null }) {
  return (
    <span>
      {label} <b className={tenths === null ? 'muted' : tenths < 0 ? 'down' : tenths > 0 ? 'up' : undefined}>{formatChange(tenths)}</b>
    </span>
  )
}

// ---------------------------------------------------------------------------
// 카드 안 수정
// ---------------------------------------------------------------------------

function NoteEditor({
  row: r,
  noteId,
  userId,
  onCancel,
  onSaved,
  onRemoved,
}: {
  row: ListRow
  /** 메모를 저장할 행(그룹에서 보여 준 메모의 타입 id, 없으면 대표 id) */
  noteId: number
  userId: string
  onCancel: () => void
  onSaved: (savedTo: number, note: AreaNote) => void
  onRemoved: () => void
}) {
  const id = useId()
  const allowSupply = r.item.supplyArea === null
  const [form, setForm] = useState<NoteForm>(() => noteForm(r.note))
  const [errors, setErrors] = useState<NoteErrors>({})
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [fail, setFail] = useState<string | null>(null)

  const set = (k: keyof NoteForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }))
    setErrors((er) => ({ ...er, [k]: undefined }))
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const v = validateNote(form, allowSupply, r.note?.supplyArea ?? null)
    if (!v.ok) {
      setErrors(v.errors)
      return
    }
    setBusy('save')
    setFail(null)
    try {
      onSaved(noteId, await saveAreaNote(userId, noteId, v.values))
    } catch {
      setFail('저장하지 못했어요. 값을 확인하고 다시 시도해 주세요.')
      setBusy(null)
    }
  }

  const remove = async () => {
    setBusy('remove')
    setFail(null)
    try {
      // 그룹 해제(BANB-144): 그룹 안 내 저장 행 모두(같은 그룹 타입을 여러 개 저장했어도)
      await saveScraps(userId, [], r.item.typeIds)
      onRemoved()
    } catch {
      setFail('목록에서 빼지 못했어요. 다시 시도해 주세요.')
      setBusy(null)
    }
  }

  const memoLen = charLength(form.memo.trim())
  const supplyPreview = (() => {
    const n = Number(form.supplyArea)
    return allowSupply && form.supplyArea.trim() !== '' && Number.isFinite(n) && n > 0 ? `= ${Math.round(n / 3.3058)}평` : null
  })()

  return (
    <form className="inline-edit" onSubmit={save} noValidate>
      <NumField id={`${id}-r`} label="방" unit="개" value={form.rooms} onChange={set('rooms')} error={errors.rooms} inputMode="numeric" autoFocus />
      <NumField id={`${id}-b`} label="화장실" unit="개" value={form.bathrooms} onChange={set('bathrooms')} error={errors.bathrooms} inputMode="numeric" />
      {allowSupply && (
        <div className="span2">
          <NumField
            id={`${id}-s`}
            label="공급면적"
            unit="㎡"
            value={form.supplyArea}
            onChange={set('supplyArea')}
            error={errors.supplyArea}
            inputMode="decimal"
            help={supplyPreview ?? '대장에서 못 찾은 평형만 직접 넣어요'}
          />
        </div>
      )}
      <div className="span2 field">
        <div className={`input memo-input${errors.memo ? ' invalid' : ''}`}>
          <label htmlFor={`${id}-m`} className="inline-label">
            메모
          </label>
          <textarea
            id={`${id}-m`}
            rows={2}
            value={form.memo}
            onChange={set('memo')}
            placeholder="남향 동만 · 학군 확인"
            aria-invalid={errors.memo ? true : undefined}
            aria-describedby={`${id}-mh`}
          />
        </div>
        <p id={`${id}-mh`} className={errors.memo ? 'help error' : 'help'}>
          {errors.memo ?? `${memoLen.toLocaleString('ko-KR')} / ${MEMO_MAX.toLocaleString('ko-KR')}자`}
        </p>
      </div>
      {fail && (
        <p className="span2 help error" role="alert">
          {fail}
        </p>
      )}
      <div className="span2 edit-actions">
        <button type="button" className="btn text danger" onClick={remove} disabled={busy !== null}>
          목록에서 빼기
        </button>
        <span className="grow" />
        <button type="button" className="btn small secondary" onClick={onCancel} disabled={busy !== null}>
          취소
        </button>
        <button type="submit" className="btn small primary" disabled={busy !== null}>
          {busy === 'save' ? '저장 중…' : '저장'}
        </button>
      </div>
    </form>
  )
}

function NumField(props: {
  id: string
  label: string
  unit: string
  value: string
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  error?: string
  inputMode: 'numeric' | 'decimal'
  help?: string
  autoFocus?: boolean
}) {
  return (
    <div className="field">
      <div className={`input${props.error ? ' invalid' : ''}`}>
        <label htmlFor={props.id} className="inline-label">
          {props.label}
        </label>
        <input
          id={props.id}
          inputMode={props.inputMode}
          autoComplete="off"
          value={props.value}
          onChange={props.onChange}
          placeholder={props.inputMode === 'numeric' ? `0~${COUNT_MAX}` : '0.00'}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={`${props.id}-h`}
          autoFocus={props.autoFocus}
        />
        <span className="u">{props.unit}</span>
      </div>
      <p id={`${props.id}-h`} className={props.error ? 'help error' : 'help'}>
        {props.error ?? props.help ?? ''}
      </p>
    </div>
  )
}
