/**
 * 내 자금 맨 아래 계정 카드 + 로그아웃 확인 시트(BANB-101).
 * 상단바의 글자 없는 로그아웃 아이콘이 "이 화면 나가기"처럼 읽혀서, 글자 있는 [로그아웃]을 아래로 옮기고 확인을 붙였다.
 * 시트 틀은 내 자금 편집 시트와 같다(모바일 바텀시트, PC ≥768 가운데 모달).
 */
import { useEffect, useId, useReducer, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Banner } from '../../components/ui'
import { LOGOUT_TEXT, logoutReducer, runLogout, type LogoutState } from '../../lib/logoutFlow'
import { signOut } from '../../lib/repo'

interface Props {
  email: string | null
  /** 버튼으로 로그아웃에 성공했을 때(로그인 화면 안내용) */
  onSignedOut: () => void
}

export default function AccountCard({ email, onSignedOut }: Props) {
  const [state, dispatch] = useReducer(logoutReducer, { phase: 'closed' })
  const buttonRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  const open = state.phase !== 'closed' && state.phase !== 'done'

  // 닫히면 포커스를 [로그아웃] 버튼으로 돌려준다
  useEffect(() => {
    if (open) wasOpen.current = true
    else if (wasOpen.current && state.phase === 'closed') {
      wasOpen.current = false
      buttonRef.current?.focus()
    }
  }, [open, state.phase])

  const confirm = async () => {
    if (state.phase !== 'idle' && state.phase !== 'error') return
    dispatch('confirm')
    const result = await runLogout(signOut)
    dispatch(result)
    if (result === 'succeeded') onSignedOut()
  }

  return (
    <section className="card account-card" aria-labelledby="account-title">
      <h2 id="account-title" className="card-title">
        계정
      </h2>
      <div className="account-row">
        <p className="account-id">
          <span className="field-label">로그인 계정</span>
          <span className="account-email" title={email ?? undefined}>
            {email ?? '이메일 정보 없음'}
          </span>
        </p>
        <button
          ref={buttonRef}
          type="button"
          className="btn secondary account-logout"
          aria-haspopup="dialog"
          onClick={() => dispatch('open')}
        >
          로그아웃
        </button>
      </div>
      {open && <LogoutSheet state={state} onCancel={() => dispatch('cancel')} onConfirm={() => void confirm()} />}
    </section>
  )
}

interface SheetProps {
  state: LogoutState
  onCancel: () => void
  onConfirm: () => void
}

/** 확인 시트(포털). 열리면 시트에 포커스, 첫 탭 = [취소]. 취소·Esc·바깥 누르기 = 아무것도 바꾸지 않고 닫기. */
function LogoutSheet(props: SheetProps) {
  const busy = props.state.phase === 'busy'
  const cancelRef = useRef(props.onCancel)
  const busyRef = useRef(busy)
  useEffect(() => {
    cancelRef.current = props.onCancel
    busyRef.current = busy
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busyRef.current && cancelRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return createPortal(
    <div className="modal center-md" role="presentation" onClick={(e) => e.target === e.currentTarget && !busy && props.onCancel()}>
      <LogoutDialog {...props} autoFocus />
    </div>,
    document.body,
  )
}

/** 시트 본문. 포털 없이 렌더할 수 있게 분리(정적 렌더 테스트용). */
export function LogoutDialog({ state, onCancel, onConfirm, autoFocus }: SheetProps & { autoFocus?: boolean }) {
  const titleId = useId()
  const bodyId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const busy = state.phase === 'busy'
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  return (
    <div
      ref={ref}
      className="modal-sheet logout-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      tabIndex={-1}
    >
      <div className="grab" aria-hidden />
      <h2 id={titleId} className="sheet-title">
        {LOGOUT_TEXT.title}
      </h2>
      <p id={bodyId} className="logout-body">
        {LOGOUT_TEXT.body}
      </p>
      {state.phase === 'error' && (
        <Banner kind="danger" title={LOGOUT_TEXT.errorTitle}>
          {LOGOUT_TEXT.errorBody}
        </Banner>
      )}
      <div className="scrap-actions">
        <button type="button" className="btn text logout-cancel" onClick={onCancel} disabled={busy}>
          {LOGOUT_TEXT.cancel}
        </button>
        <button type="button" className="btn primary" onClick={onConfirm} disabled={busy}>
          {busy ? LOGOUT_TEXT.busy : LOGOUT_TEXT.confirm}
        </button>
      </div>
    </div>
  )
}
