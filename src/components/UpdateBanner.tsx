/** 새 버전 안내 배너(BANB-116) — 표시용. 서비스워커 연결은 UpdatePrompt.tsx */
import { RefreshCw, X } from 'lucide-react'

export function UpdateBanner({
  reloading,
  onReload,
  onClose,
}: {
  reloading: boolean
  onReload: () => void
  onClose: () => void
}) {
  return (
    <div className="update-banner" role="status">
      <RefreshCw aria-hidden size={18} strokeWidth={1.75} />
      <span className="update-banner-msg">새 버전이 있어요</span>
      <button type="button" className="btn small primary" onClick={onReload} disabled={reloading}>
        {reloading ? '새로고침 중…' : '새로고침'}
      </button>
      <button type="button" className="iconbtn" aria-label="닫기" onClick={onClose}>
        <X aria-hidden size={18} strokeWidth={1.75} />
      </button>
    </div>
  )
}
