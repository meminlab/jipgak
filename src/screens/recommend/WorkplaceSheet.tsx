/**
 * 근무지 고르기 시트(시안 BANB-125 ④b): `가까운 역 | 지역(구·동)`.
 *   역 탭: 이름 검색 → 줄(역 이름 · 노선 · 구). 계산은 역이 속한 구 기준.
 *   지역 탭: 시·도 → 구 → 동(선택). 동은 고르지 않아도 된다.
 * 주소·회사 이름은 받지 않는다(저장 값 = 역 ID 또는 구·동 코드).
 */
import { Check, Info, Search, X } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { uniqueUmds, type UmdOption } from '../../lib/map/regions'
import { fetchRegionComplexes } from '../../lib/repo'
import { searchStations, WHO_LABEL, type Who, type Work } from '../../lib/recommend/settings'
import type { GeoData } from './Questions'

const umdCache = new Map<string, Promise<UmdOption[]>>()
function umdsOf(sigungu: string): Promise<UmdOption[]> {
  let p = umdCache.get(sigungu)
  if (!p) {
    p = fetchRegionComplexes(sigungu).then(uniqueUmds)
    p.catch(() => umdCache.delete(sigungu))
    umdCache.set(sigungu, p)
  }
  return p
}

function placeText(geo: GeoData, code: string): string {
  const p = geo.place.get(code)
  return p ? `${p.sido} ${p.name}` : code
}

/** 근무지 한 줄(카드·시트 공용) */
export function WorkplaceText({ work, geo }: { work: Work; geo: GeoData | null }) {
  const [dong, setDong] = useState<string | null>(null)
  const umd = 'umd' in work ? work.umd : undefined
  const sigungu = 'sigungu' in work ? work.sigungu : null
  useEffect(() => {
    if (!sigungu || !umd) return
    let alive = true
    umdsOf(sigungu)
      .then((list) => alive && setDong(list.find((u) => u.code === umd)?.name ?? null))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [sigungu, umd])
  if ('station' in work) {
    const st = geo?.stations.get(work.station)
    if (!st) return <b>역 정보 없음</b>
    return (
      <>
        <b>{st.name}</b> <small>{[...st.lines, geo?.place.get(st.sigungu)?.name].filter(Boolean).join(' · ')}</small>
      </>
    )
  }
  return (
    <>
      <b>{geo ? placeText(geo, work.sigungu) : work.sigungu}</b> <small>{umd ? (dong ?? '') : '동 고르지 않음'}</small>
    </>
  )
}

interface Props {
  who: Who
  geo: GeoData
  current: Work | null
  onClose: () => void
  onPick: (w: Work) => void
}

export default function WorkplaceSheet({ who, geo, current, onClose, onPick }: Props) {
  const titleId = useId()
  const [tab, setTab] = useState<'station' | 'region'>(current && 'sigungu' in current ? 'region' : 'station')
  const [q, setQ] = useState('')
  const results = useMemo(() => searchStations(geo.stationList, q), [geo.stationList, q])
  const curSig = current && 'sigungu' in current ? current.sigungu : null
  const [sido, setSido] = useState(() => {
    const g = curSig ? geo.groups.find((x) => x.sigungus.some((s) => s.code === curSig)) : null
    return (g ?? geo.groups[0])?.name ?? ''
  })
  const [gu, setGu] = useState<string | null>(curSig)
  // 구마다 동 목록(받은 구를 같이 기록해, 다른 구를 고르면 받는 중으로 보인다)
  const [loaded, setLoaded] = useState<{ gu: string; list: UmdOption[] | 'error' } | null>(null)
  const umds = gu && loaded?.gu === gu ? loaded.list : null

  useEffect(() => {
    if (!gu) return
    let alive = true
    umdsOf(gu)
      .then((list) => alive && setLoaded({ gu, list }))
      .catch(() => alive && setLoaded({ gu, list: 'error' }))
    return () => {
      alive = false
    }
  }, [gu])

  const group = geo.groups.find((g) => g.name === sido)

  return createPortal(
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet rq-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            {who === 'me' ? '나의' : `${WHO_LABEL[who]}의`} 근무지
          </h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        <div className="seg" role="tablist" aria-label="근무지 고르는 방법">
          <button type="button" role="tab" aria-selected={tab === 'station'} className={tab === 'station' ? 'on' : undefined} onClick={() => setTab('station')}>
            가까운 역
          </button>
          <button type="button" role="tab" aria-selected={tab === 'region'} className={tab === 'region' ? 'on' : undefined} onClick={() => setTab('region')}>
            지역(구·동)
          </button>
        </div>

        {tab === 'station' ? (
          <>
            <div className="rq-search">
              <Search aria-hidden size={20} strokeWidth={1.75} />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="역 이름"
                aria-label="역 이름 검색"
                autoFocus
                enterKeyHint="search"
              />
              {q && (
                <button type="button" className="iconbtn" onClick={() => setQ('')} aria-label="지우기">
                  <X aria-hidden size={18} strokeWidth={1.75} />
                </button>
              )}
            </div>
            {q.trim() !== '' && results.length === 0 && <p className="caption rq-empty">수집 지역 안에서 "{q.trim()}" 역을 찾지 못했어요.</p>}
            <ul className="rq-results">
              {results.map((s) => {
                const on = current !== null && 'station' in current && current.station === s.id
                return (
                  <li key={s.id}>
                    <button type="button" className="rq-result" onClick={() => onPick({ station: s.id })} aria-pressed={on}>
                      <span className="txt">
                        <b>{s.name}</b>
                        <span className="caption">{[...s.lines, placeText(geo, s.sigungu)].join(' · ')}</span>
                      </span>
                      {on && <Check aria-hidden size={22} strokeWidth={2} />}
                    </button>
                  </li>
                )
              })}
            </ul>
            <p className="rq-info">
              <Info aria-hidden size={16} strokeWidth={1.75} />
              역이 속한 구를 기준으로 계산해요.
            </p>
          </>
        ) : (
          <div className="rq-region">
            <div className="rq-chips" role="radiogroup" aria-label="시·도">
              {geo.groups.map((g) => (
                <button
                  key={g.name}
                  type="button"
                  role="radio"
                  aria-checked={g.name === sido}
                  className={g.name === sido ? 'rq-chip sm on' : 'rq-chip sm'}
                  onClick={() => {
                    setSido(g.name)
                    setGu(null)
                  }}
                >
                  {g.short}
                </button>
              ))}
            </div>
            <h3 className="rq-sub">구</h3>
            <div className="rq-chips" role="radiogroup" aria-label="구">
              {group?.sigungus.map((s) => (
                <button key={s.code} type="button" role="radio" aria-checked={gu === s.code} className={gu === s.code ? 'rq-chip sm on' : 'rq-chip sm'} onClick={() => setGu(s.code)}>
                  {s.name}
                </button>
              ))}
            </div>
            {gu && (
              <>
                <h3 className="rq-sub">
                  동 <span className="caption">고르지 않아도 돼요</span>
                </h3>
                {umds === null ? (
                  <p className="loading" role="status">
                    동을 불러오는 중이에요…
                  </p>
                ) : umds === 'error' ? (
                  <p className="caption">동 목록을 불러오지 못했어요. 구만 골라도 계산은 같아요.</p>
                ) : (
                  <div className="rq-chips" role="group" aria-label="동">
                    {umds.map((u) => (
                      <button
                        key={u.code}
                        type="button"
                        className={current && 'umd' in current && current.umd === u.code ? 'rq-chip sm on' : 'rq-chip sm'}
                        onClick={() => onPick({ sigungu: gu, umd: u.code })}
                      >
                        {u.name}
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" className="btn primary rq-pick-gu" onClick={() => onPick({ sigungu: gu })}>
                  {geo.place.get(gu)?.name ?? '이 구'}로 정하기(동 고르지 않음)
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
