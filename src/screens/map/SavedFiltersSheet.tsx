/**
 * "저장한 조건" 시트(BANB-84 S2, BANB-87 시안 A-4). 지도 칩 줄 맨 앞 [저장 N]을 누르면 열린다.
 * - 목록(이름 + 조건 요약) → 누르면 지금 필터를 통째로 바꾼다(병합 아님)
 * - ✎ → 이름 변경·삭제(삭제는 확인 후)
 * - 지금 조건 저장: 같은 이름이 있으면 덮어쓸지 묻는다. 조건이 없거나 20개가 차면 막는다
 * - 실패: 문구 + 다시 시도(상한·중복·이미 지워짐은 안내만)
 * 규칙·문구는 lib/map/savedFilters 의 순수 함수를 쓴다.
 */
import { Pencil, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AreaUnit } from '../../lib/areaUnit'
import { filterSummary, readMapFilter, type MapFilter } from '../../lib/map/filter'
import {
  findByName,
  nameError,
  nameLength,
  SAVE_BLOCK_MESSAGES,
  SAVED_ERROR_MESSAGES,
  SAVED_NAME_MAX,
  saveBlock,
  type SavedFilter,
} from '../../lib/map/savedFilters'
import { SavedFilterError } from '../../lib/repo'
import type { SavedFilters } from './useSavedFilters'

interface Props {
  saved: SavedFilters
  /** 지금 필터(저장할 값). "내 예산까지"는 'budget' 그대로 */
  filter: MapFilter
  unit: AreaUnit
  onLoad: (item: SavedFilter) => void
  onClose: () => void
}

/** 실패 → 문구 + 다시 시도 가능 여부(상한·중복·이미 지워짐은 다시 시도해도 같아서 안내만) */
function failure(e: unknown, otherText: string): { text: string; retry: boolean } {
  if (e instanceof SavedFilterError && e.kind !== 'other') return { text: SAVED_ERROR_MESSAGES[e.kind], retry: false }
  return { text: otherText, retry: true }
}

type Fail = { text: string; retry: boolean } | null

export default function SavedFiltersSheet({ saved, filter, unit, onLoad, onClose }: Props) {
  const titleId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  const { reload } = saved
  useEffect(() => {
    sheetRef.current?.focus()
    reload(true) // 다른 기기에서 바꾼 목록 반영(QA R-11)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reload])

  const [editingId, setEditingId] = useState<number | null>(null)
  /** 편집 중 항목이 다른 기기에서 지워졌을 때 안내(목록은 다시 읽음) */
  const [gone, setGone] = useState<string | null>(null)
  const list = saved.list
  const items = list.state === 'ready' ? list.items : []

  return createPortal(
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={sheetRef}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            저장한 조건
          </h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>

        {list.state === 'loading' && (
          <p className="caption" role="status">
            저장한 조건을 불러오는 중이에요…
          </p>
        )}
        {list.state === 'error' && (
          <p className="help error saved-fail" role="alert">
            저장한 조건을 불러오지 못했어요.
            <button type="button" className="linkbtn" onClick={() => saved.reload()}>
              다시 시도
            </button>
          </p>
        )}
        {list.state === 'ready' && items.length === 0 && (
          <p className="caption sheet-hint">
            아직 저장한 조건이 없어요. 지금 고른 조건에 이름을 붙여 두면 폰·PC 어디서든 불러올 수 있어요.
          </p>
        )}
        {items.length > 0 && (
          <>
            <ul className="scrap-list" aria-label="저장한 조건 목록">
              {items.map((item) =>
                item.id === editingId ? (
                  <EditRow
                    key={item.id}
                    item={item}
                    items={items}
                    saved={saved}
                    onDone={() => setEditingId(null)}
                    onGone={(text) => {
                      setEditingId(null)
                      setGone(text)
                    }}
                  />
                ) : (
                  <li key={item.id} className="saved-row">
                    <button type="button" className="saved-load" onClick={() => onLoad(item)}>
                      <b>{item.name}</b>
                      <span className="caption">{filterSummary(readMapFilter(item.filter).filter, unit) ?? '조건 없음'}</span>
                    </button>
                    <button
                      type="button"
                      className="iconbtn"
                      aria-label={`${item.name} 이름 변경·삭제`}
                      onClick={() => {
                        setEditingId(item.id)
                        setGone(null)
                      }}
                    >
                      <Pencil aria-hidden size={16} strokeWidth={1.75} />
                    </button>
                  </li>
                ),
              )}
            </ul>
            <p className="caption">누르면 지금 필터를 이 조건으로 바꿔요.</p>
          </>
        )}
        {gone && (
          <p className="help error" role="alert">
            {gone}
          </p>
        )}

        <SaveForm saved={saved} items={items} ready={list.state === 'ready'} filter={filter} unit={unit} />
      </div>
    </div>,
    document.body,
  )
}

// ---------------------------------------------------------------------------
// 지금 조건 저장
// ---------------------------------------------------------------------------

function SaveForm({
  saved,
  items,
  ready,
  filter,
  unit,
}: {
  saved: SavedFilters
  items: SavedFilter[]
  ready: boolean
  filter: MapFilter
  unit: AreaUnit
}) {
  const inputId = useId()
  const helpId = useId()
  const [name, setName] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<Fail>(null)
  const [done, setDone] = useState<string | null>(null)
  /** 같은 이름이 있을 때 덮어쓸 대상 */
  const [overwrite, setOverwrite] = useState<SavedFilter | null>(null)

  const summary = filterSummary(filter, unit)
  const block = saveBlock(filter, items, name)
  const invalid = touched ? nameError(name) : null

  const run = (op: () => Promise<void>, doneText: string) => {
    setBusy(true)
    setFail(null)
    setDone(null)
    op()
      .then(() => {
        setName('')
        setTouched(false)
        setOverwrite(null)
        setDone(doneText)
      })
      .catch((e: unknown) => setFail(failure(e, '저장하지 못했어요. 연결을 확인해 주세요.'))) // 이름은 그대로 둔다(E-03)
      .finally(() => setBusy(false))
  }
  const insert = () => run(() => saved.insert(name, filter), '저장했어요')
  const doOverwrite = (target: SavedFilter) => run(() => saved.overwrite(target.id, filter), `‘${target.name}’에 덮어썼어요`)

  const submit = () => {
    setTouched(true)
    setDone(null)
    if (nameError(name) !== null || block !== null) return
    const same = findByName(items, name)
    if (same) setOverwrite(same)
    else insert()
  }

  const help = invalid ?? (block ? SAVE_BLOCK_MESSAGES[block] : null)

  return (
    <form
      className="saved-form"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="field">
        <label htmlFor={inputId}>
          지금 조건 저장 <span className="caption">{summary ?? '조건 없음'}</span>
        </label>
        <div className={`input${invalid ? ' invalid' : ''}`}>
          <input
            id={inputId}
            className="text-left"
            autoComplete="off"
            enterKeyHint="done"
            placeholder={`이름 (${SAVED_NAME_MAX}자까지)`}
            value={name}
            disabled={busy || overwrite !== null}
            onChange={(e) => {
              setName(e.target.value)
              setFail(null)
              setDone(null)
            }}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={helpId}
          />
          <span className="u num" aria-hidden>
            {nameLength(name.trim())}/{SAVED_NAME_MAX}
          </span>
        </div>
        <p id={helpId} className={`help${invalid || fail ? ' error' : ''}`} role={fail || invalid ? 'alert' : 'status'}>
          {fail ? (
            <>
              {fail.text}
              {fail.retry && (
                <button type="button" className="linkbtn" onClick={() => (overwrite ? doOverwrite(overwrite) : insert())}>
                  다시 시도
                </button>
              )}
            </>
          ) : (
            (help ?? done)
          )}
        </p>
      </div>
      {overwrite ? (
        <div className="saved-confirm" role="alertdialog" aria-label="덮어쓰기 확인">
          <p>‘{overwrite.name}’ 조건이 이미 있어요. 지금 조건으로 덮어쓸까요?</p>
          <div className="edit-actions">
            <span className="grow" />
            <button type="button" className="btn text small" onClick={() => setOverwrite(null)} disabled={busy}>
              아니오
            </button>
            <button type="button" className="btn primary small" onClick={() => doOverwrite(overwrite)} disabled={busy}>
              덮어쓰기
            </button>
          </div>
        </div>
      ) : (
        <button type="submit" className="btn primary" disabled={!ready || busy || block !== null}>
          {busy ? '저장하는 중…' : '저장'}
        </button>
      )}
    </form>
  )
}

// ---------------------------------------------------------------------------
// 이름 변경·삭제
// ---------------------------------------------------------------------------

function EditRow({
  item,
  items,
  saved,
  onDone,
  onGone,
}: {
  item: SavedFilter
  items: SavedFilter[]
  saved: SavedFilters
  onDone: () => void
  onGone: (text: string) => void
}) {
  const inputId = useId()
  const helpId = useId()
  const [name, setName] = useState(item.name)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<Fail>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const invalid = nameError(name) ?? (findByName(items, name, item.id) ? SAVED_ERROR_MESSAGES.duplicate : null)

  const run = (op: () => Promise<void>, otherText: string) => {
    setBusy(true)
    setFail(null)
    op()
      .then(onDone)
      .catch((e: unknown) => {
        if (e instanceof SavedFilterError && e.kind === 'not_found') onGone(SAVED_ERROR_MESSAGES.not_found)
        else setFail(failure(e, otherText))
      })
      .finally(() => setBusy(false))
  }
  const rename = () => {
    if (invalid) return
    if (name.trim() === item.name) return onDone()
    run(() => saved.rename(item.id, name), '이름을 바꾸지 못했어요.')
  }
  const remove = () => run(() => saved.remove(item.id), '지우지 못했어요.')

  return (
    <li className="inline-edit saved-edit">
      {confirmDelete ? (
        <p className="span2">‘{item.name}’ 조건을 지울까요? 지금 지도에 적용된 필터는 그대로예요.</p>
      ) : (
        <div className="field span2">
          <label htmlFor={inputId}>이름 변경</label>
          <div className={`input${invalid ? ' invalid' : ''}`}>
            <input
              id={inputId}
              className="text-left"
              autoComplete="off"
              enterKeyHint="done"
              value={name}
              disabled={busy}
              onChange={(e) => {
                setName(e.target.value)
                setFail(null)
              }}
              onKeyDown={(e) => e.key === 'Enter' && rename()}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={helpId}
            />
            <span className="u num" aria-hidden>
              {nameLength(name.trim())}/{SAVED_NAME_MAX}
            </span>
          </div>
        </div>
      )}
      <p id={helpId} className={`help span2${invalid || fail ? ' error' : ''}`} role={fail ? 'alert' : undefined}>
        {fail ? (
          <>
            {fail.text}
            {fail.retry && (
              <button type="button" className="linkbtn" onClick={confirmDelete ? remove : rename}>
                다시 시도
              </button>
            )}
          </>
        ) : confirmDelete ? null : (
          invalid
        )}
      </p>
      <div className="edit-actions span2">
        {confirmDelete ? (
          <>
            <span className="grow" />
            <button type="button" className="btn text small" onClick={() => setConfirmDelete(false)} disabled={busy}>
              취소
            </button>
            <button type="button" className="btn primary small danger-fill" onClick={remove} disabled={busy}>
              삭제
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn text danger" onClick={() => setConfirmDelete(true)} disabled={busy}>
              삭제
            </button>
            <span className="grow" />
            <button type="button" className="btn text small" onClick={onDone} disabled={busy}>
              취소
            </button>
            <button type="button" className="btn primary small" onClick={rename} disabled={busy || invalid !== null}>
              저장
            </button>
          </>
        )}
      </div>
    </li>
  )
}
