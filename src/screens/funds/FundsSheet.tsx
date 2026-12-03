/**
 * 내 자금 편집 시트(BANB-87 A안 A-2): 모바일은 바텀시트, PC(≥768)는 가운데 모달(.modal.center-md).
 * 자산·대출 시트가 함께 쓰는 틀: 제목 + 닫기, 내용, [삭제(수정일 때)] [저장], 삭제 확인, 저장 실패 안내.
 */
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Banner } from '../../components/ui'

export type SheetSave = { state: 'idle' } | { state: 'saving' } | { state: 'error'; message: string }

interface Props {
  title: string
  /** 수정이면 [삭제]를 보인다 */
  canDelete: boolean
  /** 삭제 확인 문구의 대상("이 자산", "이 대출") */
  what: string
  save: SheetSave
  onSubmit: () => void
  onDelete: () => void
  onClose: () => void
  children: ReactNode
}

export default function FundsSheet({ title, canDelete, what, save, onSubmit, onDelete, onClose, children }: Props) {
  const titleId = useId()
  const sheetRef = useRef<HTMLFormElement>(null)
  const [confirming, setConfirming] = useState(false)
  const busy = save.state === 'saving'
  const closeRef = useRef(onClose)
  const busyRef = useRef(busy)
  useEffect(() => {
    closeRef.current = onClose
    busyRef.current = busy
  })
  useEffect(() => {
    sheetRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busyRef.current && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!busy) onSubmit()
  }

  return createPortal(
    <div className="modal center-md" role="presentation" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="modal-sheet funds-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={sheetRef}
        onSubmit={submit}
        noValidate
      >
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            {title}
          </h2>
          <button type="button" className="iconbtn" onClick={onClose} disabled={busy} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>

        {children}

        {save.state === 'error' && (
          <Banner kind="danger" title="저장하지 못했어요">
            {save.message}
          </Banner>
        )}

        {confirming ? (
          <div className="saved-confirm" role="alertdialog" aria-label={`${what} 삭제 확인`}>
            <span>{what}을(를) 삭제할까요? 되돌릴 수 없어요.</span>
            <div className="scrap-actions">
              <button type="button" className="btn text" onClick={() => setConfirming(false)} disabled={busy}>
                취소
              </button>
              <button type="button" className="btn primary danger-fill" onClick={onDelete} disabled={busy}>
                {busy ? '삭제하는 중…' : '삭제'}
              </button>
            </div>
          </div>
        ) : (
          <div className="scrap-actions">
            {canDelete && (
              <button type="button" className="btn text danger-text" onClick={() => setConfirming(true)} disabled={busy}>
                삭제
              </button>
            )}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? '저장하는 중…' : '저장'}
            </button>
          </div>
        )}
      </form>
    </div>,
    document.body,
  )
}

/** 종류 칩(선택 = 검정, 칩 디자인 기준). 한 줄에 넘치면 줄바꿈 */
export function KindChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      <div className="kind-chips" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={o.value === value ? 'chip on' : 'chip'}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
