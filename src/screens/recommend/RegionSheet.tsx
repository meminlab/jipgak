/** 선호 지역 "구 더 보기" 시트: 시·도별 구 칩, 최대 MAX_REGIONS개(부모가 max 로 넘김) */
import { X } from 'lucide-react'
import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SidoGroup } from '../../lib/map/regions'

interface Props {
  groups: SidoGroup[]
  selected: string[]
  max: number
  onClose: () => void
  onToggle: (code: string) => void
}

export default function RegionSheet({ groups, selected, max, onClose, onToggle }: Props) {
  const titleId = useId()
  const [sido, setSido] = useState(groups[0]?.name ?? '')
  const group = groups.find((g) => g.name === sido)
  return createPortal(
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet rq-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <div>
            <h2 id={titleId} className="sheet-title">
              선호 지역
            </h2>
            <p className="caption num">
              {selected.length} / {max}개 골랐어요
            </p>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        <div className="rq-chips" role="radiogroup" aria-label="시·도">
          {groups.map((g) => (
            <button key={g.name} type="button" role="radio" aria-checked={g.name === sido} className={g.name === sido ? 'rq-chip sm on' : 'rq-chip sm'} onClick={() => setSido(g.name)}>
              {g.short}
            </button>
          ))}
        </div>
        <div className="rq-chips" role="group" aria-label="구">
          {group?.sigungus.map((s) => {
            const on = selected.includes(s.code)
            return (
              <button key={s.code} type="button" aria-pressed={on} className={on ? 'rq-chip sm on' : 'rq-chip sm'} onClick={() => onToggle(s.code)}>
                {s.name}
              </button>
            )
          })}
        </div>
        <button type="button" className="btn primary" onClick={onClose}>
          확인
        </button>
      </div>
    </div>,
    document.body,
  )
}
