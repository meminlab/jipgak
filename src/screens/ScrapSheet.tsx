/**
 * ☆ 스크랩 평형 선택 시트(시나리오 5, QA E-01~E-06) — BANB-70
 * 단지 상세와 지도 요약 시트에서 같이 쓴다.
 *   - 기본 선택: 이미 스크랩한 평형, 없으면 거래(7년, 해제 제외)가 가장 많은 평형(같으면 전용이 작은 평형)
 *   - 0개 선택이면 저장 불가. 이미 스크랩한 단지는 "내 단지에서 빼기"로 모두 해제(직접 입력값은 보존)
 *   - 저장하면 공급면적 지연 수집을 요청한다(상세를 안 열고 스크랩하는 경로 대비, 잠금·하루 상한은 서버 그대로)
 */
import { Check, LoaderCircle, Star, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { allTypeIds, groupScrapDiff, scrappedGroupIds, sumByGroup } from '../lib/areaGroup'
import { defaultScrapArea } from '../lib/list/rows'
import type { AreaUnit } from '../lib/areaUnit'
import { m2, m2SupplySub } from '../lib/detail/area'
import { pyeongOf } from '../lib/map/summary'
import useAreaUnit from './useAreaUnit'
import { formatManwon } from '../lib/money'
import { fetchAreaTradeCounts, requestSupplyArea, saveScraps } from '../lib/repo'

/** 평형 그룹 1개(BANB-143). id = 대표 타입 id, typeIds = 구성 타입 */
export interface ScrapArea {
  id: number
  typeIds: number[]
  exclusiveArea: number
  exclusiveMax?: number
  supplyArea: number | null
  latestPrice: number | null
}

/** ☆ 버튼(스크랩한 단지면 노란 채움) */
export function StarButton({ scrapped, onClick, disabled }: { scrapped: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className={scrapped ? 'iconbtn star on' : 'iconbtn star'}
      onClick={onClick}
      disabled={disabled}
      aria-label={scrapped ? '내 단지 평형 바꾸기' : '내 단지에 담기'}
      aria-pressed={scrapped}
    >
      <Star aria-hidden size={22} strokeWidth={1.75} />
    </button>
  )
}

function areaTitle(a: ScrapArea, unit: AreaUnit): { title: string; sub: string } {
  const max = a.exclusiveMax ?? a.exclusiveArea
  const exM2 = max > a.exclusiveArea ? `${a.exclusiveArea.toFixed(2)}~${m2(max)}` : m2(a.exclusiveArea)
  if (unit === 'm2') {
    return { title: exM2, sub: a.supplyArea !== null ? m2SupplySub(a.supplyArea) : '공급 미확인' }
  }
  const ex = `전용 ${exM2}`
  return a.supplyArea !== null ? { title: `${pyeongOf(a.supplyArea)}평`, sub: ex } : { title: ex, sub: `전용 ${pyeongOf(a.exclusiveArea)}평 · 공급 미확인` }
}

interface Props {
  userId: string
  complexId: number
  complexName: string
  areas: readonly ScrapArea[]
  /** 지금 스크랩된 타입 id(부모가 이미 읽은 값). 그룹 안 어느 타입이든 있으면 그 평형은 담김 */
  scrapped: readonly number[]
  onClose: () => void
  /** 저장 후 스크랩된 타입 id */
  onSaved: (scrapped: number[]) => void
}

export default function ScrapSheet({ userId, complexId, complexName, areas, scrapped, onClose, onSaved }: Props) {
  const titleId = useId()
  const [counts, setCounts] = useState<Map<number, number> | null | 'error'>(null)
  const [selected, setSelected] = useState<Set<number> | null>(scrapped.length > 0 ? new Set(scrappedGroupIds(areas, scrapped)) : null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const [unit] = useAreaUnit()

  // 평형별 거래 수(기본 평형 고르기 + 표시). 그룹 = 구성 타입 거래 수 합
  useEffect(() => {
    let alive = true
    fetchAreaTradeCounts(allTypeIds(areas))
      .then((byType) => {
        if (!alive) return
        const m = sumByGroup(areas, byType)
        setCounts(m)
        setSelected((cur) => cur ?? new Set([defaultScrapArea(areas, m)].filter((v): v is number => v !== null)))
      })
      .catch(() => {
        if (!alive) return
        setCounts('error')
        // 거래 수를 못 읽으면 최근 거래가 있는 평형 중 전용이 가장 작은 평형
        const traded = areas.filter((a) => a.latestPrice !== null)
        setSelected((cur) => cur ?? new Set([defaultScrapArea(traded.length > 0 ? traded : areas, new Map())].filter((v): v is number => v !== null)))
      })
    return () => {
      alive = false
    }
  }, [areas])

  useEffect(() => {
    sheetRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (id: number) =>
    setSelected((cur) => {
      const next = new Set(cur ?? [])
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const save = async (sel: Set<number>) => {
    setSaving(true)
    setError(null)
    try {
      // 새로 담는 그룹 = 대표 타입 id, 빼는 그룹 = 그 사용자의 그룹 안 모든 타입 행(BANB-143 명세 5절)
      const { add, remove, after } = groupScrapDiff(areas, scrapped, sel)
      await saveScraps(userId, add, remove)
      if (add.length > 0 && areas.some((a) => a.supplyArea === null)) {
        requestSupplyArea(complexId).catch(() => undefined) // 실패해도 스크랩은 그대로(다음 상세 열기 때 다시)
      }
      onSaved(after)
    } catch {
      setError('저장하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.')
      setSaving(false)
    }
  }

  const count = selected?.size ?? 0
  const already = scrapped.length > 0

  // body 에 그린다: .mapscreen(position: fixed)이 쌓임 맥락을 만들어 모달이 하단 탭바(z 5) 아래로 깔리던 문제(BANB-80 QA D-1·D-2)
  return createPortal(
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <div className="modal-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={sheetRef}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <div>
            <h2 id={titleId} className="sheet-title">
              {already ? '담은 평형 바꾸기' : '내 단지에 담기'}
            </h2>
            <p className="caption">{complexName} · 비교할 평형을 골라 주세요</p>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기" disabled={saving}>
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        {selected === null ? (
          <p className="loading" role="status">
            평형을 불러오는 중이에요…
          </p>
        ) : (
          <ul className="scrap-list" aria-label="평형">
            {areas.map((a) => {
              const { title, sub } = areaTitle(a, unit)
              const on = selected.has(a.id)
              const n = counts instanceof Map ? counts.get(a.id) ?? 0 : null
              return (
                <li key={a.id}>
                  <button type="button" role="checkbox" aria-checked={on} className={on ? 'scrap-opt on' : 'scrap-opt'} onClick={() => toggle(a.id)}>
                    <span className="box" aria-hidden>
                      {on && <Check size={16} strokeWidth={2.5} />}
                    </span>
                    <span className="txt">
                      <b>{title}</b>
                      <span className="caption num">
                        {sub}
                        {n !== null ? ` · 7년 거래 ${n.toLocaleString('ko-KR')}건` : ''}
                      </span>
                    </span>
                    <span className="num price">{a.latestPrice !== null ? formatManwon(a.latestPrice) : '거래 없음'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {counts === 'error' && <p className="caption">거래 수를 읽지 못해 최근 거래가 있는 평형을 기본으로 골랐어요.</p>}
        {error && (
          <p className="help error" role="alert">
            {error}
          </p>
        )}
        <div className="scrap-actions">
          {already && (
            <button type="button" className="btn text danger" disabled={saving} onClick={() => save(new Set())}>
              내 단지에서 빼기
            </button>
          )}
          <button type="button" className="btn primary" disabled={saving || count === 0} onClick={() => selected && save(selected)}>
            {saving ? <LoaderCircle aria-hidden size={18} className="spin" /> : null}
            {count === 0 ? '평형을 하나 이상 골라 주세요' : `${count}개 평형 담기`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
