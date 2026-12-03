/**
 * 로그아웃 확인 시트 상태(BANB-101). 화면과 분리한 순수 함수.
 * closed → (open) → idle → (confirm) → busy → 성공: done / 실패: error(시트 열린 채) → (confirm) 다시 시도.
 * busy 동안에는 취소·Esc·바깥 누르기·다시 누르기를 무시한다.
 */
export type LogoutState = { phase: 'closed' } | { phase: 'idle' } | { phase: 'busy' } | { phase: 'error' } | { phase: 'done' }

export type LogoutEvent = 'open' | 'cancel' | 'confirm' | 'failed' | 'succeeded'

export const LOGOUT_TEXT = {
  title: '로그아웃할까요?',
  body: '저장한 자금·필터는 그대로 남아 있어요. 같은 이메일로 다시 로그인하면 이어서 볼 수 있어요.',
  cancel: '취소',
  confirm: '로그아웃',
  busy: '로그아웃하는 중…',
  errorTitle: '로그아웃하지 못했어요',
  errorBody: '연결을 확인하고 다시 시도해 주세요.',
  done: '로그아웃했어요',
} as const

export function logoutReducer(s: LogoutState, e: LogoutEvent): LogoutState {
  switch (e) {
    case 'open':
      return s.phase === 'closed' ? { phase: 'idle' } : s
    case 'cancel':
      return s.phase === 'idle' || s.phase === 'error' ? { phase: 'closed' } : s
    case 'confirm':
      return s.phase === 'idle' || s.phase === 'error' ? { phase: 'busy' } : s
    case 'failed':
      return s.phase === 'busy' ? { phase: 'error' } : s
    case 'succeeded':
      return s.phase === 'busy' ? { phase: 'done' } : s
  }
}

/** 확인 → signOut 실행 → 결과 이벤트. signOut 이 던지면 'failed'(세션은 그대로). */
export async function runLogout(signOut: () => Promise<void>): Promise<'succeeded' | 'failed'> {
  try {
    await signOut()
    return 'succeeded'
  } catch {
    return 'failed'
  }
}
