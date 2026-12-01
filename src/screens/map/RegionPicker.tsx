/** 지역 선택: 시·도 > 시·군·구 > 동 (명세 2절). 단계마다 "전체"로 멈출 수 있다. */
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { uniqueUmds, type SidoGroup, type SigunguOption, type UmdOption } from '../../lib/map/regions'
import { fetchRegionComplexes } from '../../lib/repo'

export type RegionRows = Awaited<ReturnType<typeof fetchRegionComplexes>>

export interface RegionChoice {
  sido: SidoGroup
  sigungu: SigunguOption
  umd: UmdOption | null
  /** 그 시·군·구 단지의 법정동·좌표(지도 이동, 좌표 없는 단지 수에 씀) */
  rows: RegionRows
}

type Umds = { state: 'loading' } | { state: 'error' } | { state: 'ready'; rows: RegionRows; umds: UmdOption[] }

interface Props {
  groups: SidoGroup[]
  onSelect: (choice: RegionChoice) => void
  onClose: () => void
}

export default function RegionPicker({ groups, onSelect, onClose }: Props) {
  const [sido, setSido] = useState<SidoGroup | null>(groups.length === 1 ? groups[0] : null)
  const [sigungu, setSigungu] = useState<SigunguOption | null>(null)
  const [umds, setUmds] = useState<Umds>({ state: 'loading' })
  const [retry, setRetry] = useState(0)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    titleRef.current?.focus()
  }, [sido, sigungu])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (!sigungu) return
    let alive = true
    fetchRegionComplexes(sigungu.code)
      .then((rows) => alive && setUmds({ state: 'ready', rows, umds: uniqueUmds(rows) }))
      .catch(() => alive && setUmds({ state: 'error' }))
    return () => {
      alive = false
    }
  }, [sigungu, retry])

  const back = sigungu ? () => setSigungu(null) : sido && groups.length > 1 ? () => setSido(null) : null
  const title = sigungu ? `${sido?.short} ${sigungu.name}` : sido ? sido.short : '지역 선택'

  // 지도 화면(position: fixed)의 쌓임 맥락 밖으로 꺼내 탭바 위에 덮는다
  return createPortal(
    <div className="picker" role="dialog" aria-modal="true" aria-labelledby="picker-title">
      <header className="picker-head">
        {back ? (
          <button type="button" className="iconbtn" onClick={back} aria-label="이전 단계">
            <ChevronLeft aria-hidden size={20} strokeWidth={1.75} />
          </button>
        ) : (
          <span className="iconbtn-spacer" />
        )}
        <h2 id="picker-title" ref={titleRef} tabIndex={-1}>
          {title}
        </h2>
        <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
          <X aria-hidden size={20} strokeWidth={1.75} />
        </button>
      </header>
      <p className="picker-step caption">
        {sigungu ? '동을 고르세요' : sido ? '시·군·구를 고르세요' : '시·도를 고르세요'}
      </p>

      <ul className="picker-list">
        {!sido &&
          groups.map((g) => (
            <li key={g.name}>
              <button type="button" onClick={() => setSido(g)}>
                <span>{g.name}</span>
                <ChevronRight aria-hidden size={16} strokeWidth={1.75} />
              </button>
            </li>
          ))}

        {sido &&
          !sigungu &&
          sido.sigungus.map((s) => (
            <li key={s.code}>
              <button
                type="button"
                onClick={() => {
                  setUmds({ state: 'loading' })
                  setSigungu(s)
                }}
              >
                <span>{s.name}</span>
                <ChevronRight aria-hidden size={16} strokeWidth={1.75} />
              </button>
            </li>
          ))}

        {sido && sigungu && umds.state === 'ready' && (
          <>
            <li>
              <button
                type="button"
                className="all"
                onClick={() => onSelect({ sido, sigungu, umd: null, rows: umds.rows })}
              >
                <span>{sigungu.name} 전체</span>
              </button>
            </li>
            {umds.umds.map((u) => (
              <li key={u.code}>
                <button type="button" onClick={() => onSelect({ sido, sigungu, umd: u, rows: umds.rows })}>
                  <span>{u.name}</span>
                </button>
              </li>
            ))}
          </>
        )}
      </ul>

      {sigungu && umds.state === 'loading' && (
        <p className="loading" role="status">
          동 목록을 불러오는 중이에요…
        </p>
      )}
      {sigungu && umds.state === 'error' && (
        <div className="picker-error" role="alert">
          <p>동 목록을 불러오지 못했어요. 연결을 확인해 주세요.</p>
          <button type="button" className="btn secondary small" onClick={() => {
              setUmds({ state: 'loading' })
              setRetry((n) => n + 1)
            }}>
            다시 시도
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
