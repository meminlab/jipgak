/**
 * 단지 정보 탭 `입지` 카드(BANB-113 A1a, 디자인 BANB-110 v1 4·4b).
 * 역(이름·노선·거리·도보) · 1km 안 역 · 초·중학교 · 공원 (+ A1b 학원·병원·마트는 그 묶음이 계산된 뒤에만 줄이 생긴다).
 * 계산 전 `입지 정보 준비 중`, 좌표 없음 `위치 정보가 없어 계산하지 못했어요`(명세 보충 Q9). 3km 밖은 `3km 안에 없음`(회색).
 * 카드 안 추정 안내, 카드 밖 출처·기준일 줄.
 */
import type { ReactNode } from 'react'
import { BookOpen, Clock, Cross, School, ShoppingCart, TrainFront, TreeDeciduous } from 'lucide-react'
import {
  ESTIMATE_NOTE,
  locationRows,
  locationSourceText,
  locationState,
  NO_COORDS_TEXT,
  NOT_WITHIN_TEXT,
  PENDING_TEXT,
  type LocationIcon,
  type LocationMetrics,
} from '../../lib/location/view'

const ICONS: Record<LocationIcon, ReactNode> = {
  station: <TrainFront size={16} aria-hidden />,
  stations: <Clock size={16} aria-hidden />,
  school: <School size={16} aria-hidden />,
  park: <TreeDeciduous size={16} aria-hidden />,
  academy: <BookOpen size={16} aria-hidden />,
  hospital: <Cross size={16} aria-hidden />,
  mart: <ShoppingCart size={16} aria-hidden />,
}

export default function LocationCard({ location, hasCoords }: { location: LocationMetrics | null; hasCoords: boolean }) {
  const state = locationState(location, hasCoords)
  const title = (
    <h3 id="loc-card-title" className="loc-title">
      입지 <small>단지에서 직선거리</small>
    </h3>
  )
  if (state !== 'ready' || !location) {
    return (
      <section className="card loc-card" aria-labelledby="loc-card-title">
        {title}
        <p className="loc-empty">{state === 'noCoords' ? NO_COORDS_TEXT : PENDING_TEXT}</p>
      </section>
    )
  }
  const rows = locationRows(location)
  return (
    <>
      <section className="card loc-card" aria-labelledby="loc-card-title">
        {title}
        <dl className="kvlist loc-list">
          {rows.map((r) => (
            <div key={r.id}>
              <dt>
                <span className="loc-ic">{ICONS[r.icon]}</span>
                {r.label}
              </dt>
              {r.value === null ? (
                <dd className="none">{NOT_WITHIN_TEXT}</dd>
              ) : (
                <dd>
                  <span className="loc-v">
                    {r.value}
                    {r.tag && <span className="loc-tag"> {r.tag}</span>}
                  </span>
                  {r.sub && <span className="loc-sub num">{r.sub}</span>}
                </dd>
              )}
            </div>
          ))}
        </dl>
        <p className="loc-note">{ESTIMATE_NOTE}</p>
      </section>
      <p className="caption info-src">출처: {locationSourceText(location)}</p>
    </>
  )
}
