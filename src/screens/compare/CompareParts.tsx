/**
 * 비교 담기 토글 · 비교 바 · 안내(토스트) — BANB-112, 시안 BANB-110 v1.
 *   토글: 꺼짐 = 흰 면 + `+ 비교 담기`, 켜짐 = 검정 면 + `✓ 비교 중`(선택 = 검정 규칙, 초록은 살 각 판단색이라 안 씀)
 *   비교 바: 왼쪽 아래 알약 `▥ 비교 N ●●● 보기 ›`. 지도 요약 시트가 열려 있으면 숨긴다(시트 안 토글·안내가 대신).
 *   열 색 4개는 구분용(판단색 아님) + 번호 점을 함께 붙여 색만으로 구분하지 않는다.
 */
import { Check, ChevronRight, Columns2, Plus } from 'lucide-react'
import type { CSSProperties } from 'react'
import { cmpColor, inCompare } from '../../lib/compare/store'
import { useCompareOptional } from './compareCtx'

export function CmpNo({ n, className }: { n: number; className?: string }) {
  return (
    <span className={`cmp-no${className ? ` ${className}` : ''}`} style={{ background: cmpColor(n) } as CSSProperties} aria-hidden>
      {n}
    </span>
  )
}

export function CompareToggle({
  complexId,
  areaTypeId,
  typeIds,
  size = 'md',
  label,
}: {
  complexId: number
  /** 평형 그룹 대표 타입 id(새로 담을 때 저장하는 id) */
  areaTypeId: number
  /** 평형 그룹 구성 타입 id(BANB-144). 그중 하나라도 담겨 있으면 `비교 중` */
  typeIds?: readonly number[]
  /** md = 상세 머리 36, lg = 지도 요약 시트 52, sm = 내 단지 목록 30(터치 영역 44) */
  size?: 'sm' | 'md' | 'lg'
  /** 스크린 리더용 대상 이름(예: `한빛마을 2단지 34평`) */
  label?: string
}) {
  const cmp = useCompareOptional()
  if (!cmp) return null
  const ids = typeIds ?? [areaTypeId]
  const on = inCompare(cmp.items, ids)
  return (
    <button
      type="button"
      className={`cmp-tg ${size}${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={label ? `${label} ${on ? '비교에서 빼기' : '비교에 담기'}` : undefined}
      onClick={() => cmp.toggle({ complexId, areaTypeId }, ids)}
    >
      {on ? <Check aria-hidden size={size === 'lg' ? 18 : 16} strokeWidth={2.25} /> : <Plus aria-hidden size={size === 'lg' ? 18 : 16} strokeWidth={2.25} />}
      {on ? '비교 중' : '비교 담기'}
    </button>
  )
}

/**
 * 비교 바 + 안내. Shell 이 화면 아래(탭 바 위 16 / 푸시 화면에서는 아래 12)에 한 번 그린다.
 * @param bottom 아래 기준 위치(CSS 길이)
 * @param showBar 비교 바를 보일지(비교 화면 안·지도 요약 시트 열림이면 false)
 * @param railGap 오른쪽 버튼 줄(지도)과 겹치지 않게 안내 오른쪽을 비울지
 */
export function CompareDock({ bottom, showBar, railGap }: { bottom: string; showBar: boolean; railGap: boolean }) {
  const cmp = useCompareOptional()
  if (!cmp) return null
  const n = cmp.items.length
  const toast = cmp.toast
  if (!toast && (!showBar || n === 0)) return null
  return (
    <div className={`cmp-dock${railGap ? ' rail' : ''}`} style={{ bottom }}>
      {toast && (
        <p className="cmp-toast" role="status" key={toast.id}>
          <span>{toast.text}</span>
          {toast.action && (
            <button type="button" className="linkbtn" onClick={toast.action.run}>
              {toast.action.label}
            </button>
          )}
        </p>
      )}
      {showBar && n > 0 && (
        <button type="button" className="cmp-bar" onClick={cmp.open} aria-label={`비교 ${n}개 보기`}>
          <Columns2 aria-hidden size={16} strokeWidth={1.75} />
          <span className="num">비교 {n}</span>
          <span className="dots" aria-hidden>
            {cmp.items.map((it, i) => (
              <i key={it.areaTypeId} style={{ background: cmpColor(i + 1) }} />
            ))}
          </span>
          <span className="go">
            보기 <ChevronRight aria-hidden size={14} strokeWidth={2} />
          </span>
        </button>
      )}
    </div>
  )
}
