/**
 * 규제 배지 + 규제 안내 시트(BANB-102 명세 G3, 시안 BANB-103 v1 M-5~M-8·P-2) — BANB-105(R1).
 *   배지: 단지 요약 시트(지도)·단지 상세 머리. 누르면 안내 시트. 해당 없으면 아무것도 그리지 않는다.
 *   안내 시트: 모바일 바텀시트, PC ≥768 가운데 모달 480(.modal.center-md).
 *     - 배지에서 열면 "이 단지" 카드(규제지역은 시작일 없이 "정해진 끝 날짜 없음"), 지도 ⓘ(R2)에서 열면 "지금 지도에 표시하는 지역" 카드.
 *     - 그 아래: 확인일·출처 → 규제지역 설명 → 토허 설명 → 동·구역 단위 안내(토지이음) → 참고용 고지.
 *     - 지도 ⓘ(R2, BANB-106)로 열면 맨 아래에 경계 데이터 출처(기준일·공공누리/CC BY 출처 표기)를 붙인다.
 * 판정은 lib/regulation 의 순수 함수만 쓴다.
 */
import { ChevronRight, ExternalLink, X } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Disclaimer } from '../components/ui'
import { disclaimerText } from '../lib/calc/notices'
import type { SidoGroup } from '../lib/map/regions'
import type { BoundaryInfo } from '../lib/map/regulationLayer'
import {
  isRegulatedCode,
  landPermitOf,
  regionSummary,
  regulationBadges,
  regulationSources,
  type Regulation,
} from '../lib/regulation'

const EUM_URL = 'https://www.eum.go.kr/'

export function RegulationBadges({
  regulation,
  code,
  today,
  onOpen,
}: {
  regulation: Regulation | null
  code: string
  today: string
  onOpen: () => void
}) {
  const badges = regulationBadges(regulation, code, today)
  if (badges.length === 0) return null
  return (
    <div className="reg-badges">
      {badges.map((b) => (
        <button key={b.kind} type="button" className="reg-badge-hit" aria-haspopup="dialog" aria-label={`${b.label} 규제 안내 보기`} onClick={onOpen}>
          <span className={`reg-badge${b.kind === 'landPermitChecking' ? ' checking' : ''}`}>
            {b.label}
            <ChevronRight aria-hidden size={12} strokeWidth={2.25} />
          </span>
        </button>
      ))}
    </div>
  )
}

export type RegulationTarget =
  | { kind: 'complex'; code: string; /** 예: 서울 마포구 */ place: string | null }
  | { kind: 'region'; groups: readonly SidoGroup[]; /** 지도 경계 파일 기준일·출처 표기(받기 전·실패면 null) */ boundary?: BoundaryInfo | null }

interface Props {
  regulation: Regulation
  target: RegulationTarget
  today: string
  /** 참고용 고지의 규제 기준일(policy.regulationDate) */
  regulationDate: string | null
  onClose: () => void
}

/** 견본 16×12: 면(규제) / 실선(토허) / 점선(토허 확인 중) — 지도 면·범례와 같은 뜻 */
export function Swatch({ kind }: { kind: 'fill' | 'line' | 'dash' }) {
  return <span className={`reg-sw ${kind}`} aria-hidden />
}

function StatusPill({ checking }: { checking: boolean }) {
  return <span className={`reg-pill${checking ? ' checking' : ''}`}>{checking ? '확인 중' : '지정 중'}</span>
}

export function ComplexCard({ regulation, code, place, today }: { regulation: Regulation; code: string; place: string | null; today: string }) {
  const regulated = isRegulatedCode(regulation, code)
  const lp = landPermitOf(regulation, code, today)
  if (!regulated && lp.status === 'none') return null
  const zone = lp.zones[0]
  const checking = lp.status === 'checking'
  return (
    <div className="reg-card">
      <p className="reg-card-title">이 단지{place ? ` · ${place}` : ''}</p>
      {regulated && (
        <div className="reg-row">
          <Swatch kind="fill" />
          <div>
            <p className="reg-row-head">
              <b>규제지역</b> <StatusPill checking={false} />
            </p>
            <p className="reg-row-sub">투기과열지구·조정대상지역 · 정해진 끝 날짜 없음</p>
          </div>
        </div>
      )}
      {zone && (
        <div className="reg-row">
          <Swatch kind={checking ? 'dash' : 'line'} />
          <div>
            <p className="reg-row-head">
              <b>토지거래허가구역</b> <StatusPill checking={checking} />
            </p>
            <p className="reg-row-sub num">
              {zone.from} ~ {zone.to}
              {checking ? ' · 기한이 지나 새 고시를 확인 중이에요' : ''}
              {zone.designator ? ` · ${zone.designator}` : ''}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

export function RegionCard({ regulation, groups, today }: { regulation: Regulation; groups: readonly SidoGroup[]; today: string }) {
  const s = regionSummary(regulation, today, groups)
  if (!s.regulated && !s.landPermit) return null
  return (
    <div className="reg-card">
      <p className="reg-card-title">지금 지도에 표시하는 지역</p>
      {s.regulated && (
        <div className="reg-row">
          <Swatch kind="fill" />
          <div>
            <p className="reg-row-head">
              <b>규제지역 {s.regulated.count}곳</b>
            </p>
            <p className="reg-row-sub">{s.regulated.description}</p>
          </div>
        </div>
      )}
      {s.landPermit && (
        <div className="reg-row">
          {/* 지정 중 묶음이 하나도 없으면(모두 기한 지남) 범례·지도와 같이 점선(BANB-105 QA 제안) */}
          <Swatch kind={s.landPermit.zones.some((z) => z.status === 'active') ? 'line' : 'dash'} />
          <div className="grow">
            <p className="reg-row-head">
              <b>토지거래허가구역 {s.landPermit.count}곳</b>
            </p>
            <ul className="reg-zones">
              {s.landPermit.zones.map((z, i) => (
                <li key={`${z.name}-${i}`}>
                  <span>
                    {z.name || `묶음 ${i + 1}`}
                    {z.designator ? ` · ${z.designator}` : ''}
                  </span>
                  <b className="num">
                    ~{z.to}
                    {z.status === 'checking' ? ' 확인 중' : ''}
                  </b>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

export default function RegulationSheet({ regulation, target, today, regulationDate, onClose }: Props) {
  const titleId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    sheetRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const sources = regulationSources(regulation, target, today)

  // body 에 그린다(ScrapSheet 와 같은 이유: .mapscreen 쌓임 맥락)
  return createPortal(
    <div className="modal center-md" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet reg-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={sheetRef}>
        <div className="grab" aria-hidden />
        <div className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            규제 안내
          </h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>

        {target.kind === 'complex' ? (
          <ComplexCard regulation={regulation} code={target.code} place={target.place} today={today} />
        ) : (
          <RegionCard regulation={regulation} groups={target.groups} today={today} />
        )}

        {(regulation.checkedOn || sources.length > 0) && (
          <div className="reg-meta">
            {regulation.checkedOn ? <span className="num">확인일 {regulation.checkedOn}</span> : <span />}
            <span className="reg-links">
              {sources.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="reg-link">
                  {s.label}
                  <ExternalLink aria-hidden size={12} strokeWidth={2} />
                </a>
              ))}
            </span>
          </div>
        )}

        <section className="reg-explain">
          <h3>
            <Swatch kind="fill" />
            규제지역(투기과열·조정)이면
          </h3>
          <p>
            대출 한도(LTV)가 낮아지고, 집이 여러 채면 세금이 무거워져요. <b>집각 대출 계산에 이미 반영돼 있어요.</b>
          </p>
          {regulation.secondHouseTaxPct != null && (
            <p>
              1주택자가 집을 팔지 않고 한 채 더 사면 취득세가 <b>{regulation.secondHouseTaxPct}%</b>예요(지방세법 §13의2, 확인 중).
            </p>
          )}
        </section>
        <section className="reg-explain">
          <h3>
            <Swatch kind="line" />
            토지거래허가구역이면
          </h3>
          <p>
            아파트를 사기 전에 <b>허가를 먼저 받아야</b> 하고, 원칙적으로 <b>2년은 직접 살아야</b> 해요. 그래서 전세를 끼고 사는 갭투자는
            원칙적으로 할 수 없어요.
          </p>
        </section>

        <p className="reg-note">
          동·구역 단위 지정(재건축 단지 등)은 표시하지 않아요. 정확한 지정 여부는{' '}
          <a href={EUM_URL} target="_blank" rel="noopener noreferrer">
            토지이음
            <ExternalLink aria-hidden size={12} strokeWidth={2} />
          </a>
          에서 확인하세요.
        </p>

        <Disclaimer>{disclaimerText(regulationDate)}</Disclaimer>

        {target.kind === 'region' && target.boundary?.attribution && (
          <p className="reg-credit">
            지도 경계{target.boundary.basisDate ? `(${target.boundary.basisDate} 기준)` : ''}: {target.boundary.attribution}
          </p>
        )}
      </div>
    </div>,
    document.body,
  )
}
