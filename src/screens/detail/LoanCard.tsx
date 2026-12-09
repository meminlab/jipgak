/**
 * 살 각 탭 카드(명세 5절: 대출 가능액 = min(LTV, 가격 구간 한도, DSR), 필요 자금).
 * 계산은 BANB-69 그대로. BANB-82(C안)에서 순서만 바꿨다:
 *   필요 자금(display, 화면 유일 강조) + 가용 현금·부족/여유 → LTV | DSR 2칸(적용 배지) → 계산 내역(매매가·대출 가능액·부대비용 펼침) → 안내 문구
 * 안내 문구는 조건 없음·거래 없음 상태에도 항상 붙인다(QA V-03).
 */
import { Ban, ChevronDown, FileX, Info, Wallet } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Disclaimer, EmptyState } from '../../components/ui'
import { computeNeed, displayBalance, displayNeed, isAddOnPurchase, isProfileReady, type BuyerProfile, type NeedResult } from '../../lib/calc/engine'
import { bannedNoticeText, disclaimerText, NOTICE_TEXT } from '../../lib/calc/notices'
import { num, requireRule, type Policy, type Region } from '../../lib/calc/policy'
import { balanceText } from '../../lib/detail/view'
import { formatManwon } from '../../lib/money'
import type { DetailArea } from '../../lib/repo'

const HOUSE_LABEL = ['무주택', '1주택', '2주택 이상'] as const

const formatNeed = (n: NeedResult) => formatManwon(displayNeed(n.needWon))

export default function LoanCard(props: {
  area: DetailArea
  latestPrice: number | null
  range: { min: number; max: number } | null
  policy: Policy | null | undefined
  region: Region | null
  profile: BuyerProfile | null | undefined
  onOpenConditions: () => void
}) {
  const { area, latestPrice, range, policy, region, profile, onOpenConditions } = props
  const [costOpen, setCostOpen] = useState(false)

  const calc = useMemo(() => {
    if (!policy || !region || !isProfileReady(profile ?? null) || latestPrice === null) return null
    try {
      const p = profile as BuyerProfile
      const need = computeNeed(policy, p, region, latestPrice, area.exclusiveArea)
      const low = range ? computeNeed(policy, p, region, range.min, area.exclusiveArea) : null
      const high = range ? computeNeed(policy, p, region, range.max, area.exclusiveArea) : null
      const ltvKey = need.loan.firstTimeApplied ? 'ltv.first_time' : 'ltv.base'
      const ltvPct = num(requireRule(policy, ltvKey, region), 'rate_pct', ltvKey)
      return { need, low, high, ltvPct }
    } catch {
      return 'failed' as const
    }
  }, [policy, region, profile, latestPrice, range, area.exclusiveArea])

  const head = (
    <div className="seclabel">
      <h2>이 평형 살 각?</h2>
      {latestPrice !== null && <span className="badge b-gray">최근 1건 기준</span>}
    </div>
  )
  const disclaimer = <Disclaimer>{disclaimerText(policy?.regulationDate ?? null)}</Disclaimer>

  if (latestPrice === null) {
    return (
      <div className="card">
        {head}
        <EmptyState icon={<FileX size={20} />} title="7년간 거래가 없어요">
          기준가를 만들 수 없어 필요 자금을 계산하지 않아요.
        </EmptyState>
        {disclaimer}
      </div>
    )
  }
  if (profile === undefined || (policy === undefined && isProfileReady(profile))) {
    return (
      <div className="card">
        {head}
        <p className="caption">계산 준비 중이에요…</p>
        {disclaimer}
      </div>
    )
  }
  if (!isProfileReady(profile)) {
    return (
      <div className="card">
        {head}
        <EmptyState icon={<Wallet size={20} />} title="자산을 입력하세요">
          자산과 소득을 넣으면 이 평형을 살 수 있는지 바로 계산해요.
        </EmptyState>
        <button type="button" className="btn primary" onClick={onOpenConditions}>
          내 자금 입력하기
        </button>
        {disclaimer}
      </div>
    )
  }
  if (calc === null || calc === 'failed') {
    return (
      <div className="card">
        {head}
        <p className="caption">규제·세율 설정값을 읽지 못해 계산하지 못했어요. 잠시 후 다시 열어 주세요.</p>
        {disclaimer}
      </div>
    )
  }

  const { need, low, high, ltvPct } = calc
  const { loan, costs } = need
  const banned = loan.binding === 'banned'
  const ltvShown = loan.cap !== null ? Math.min(loan.ltv, loan.cap) : loan.ltv
  const ltvApplied = loan.binding === 'ltv' || loan.binding === 'cap'
  const addOn = isAddOnPurchase(profile)
  const ltvSub = banned
    ? addOn
      ? '추가 구입 주담대 불가'
      : '2주택 이상 주담대 불가'
    : loan.binding === 'cap'
      ? `가격 구간 한도 ${formatManwon(loan.cap!)}`
      : `${region!.isRegulated ? '규제지역' : region!.isCapital ? '수도권 비규제' : '비규제'} · ${
          loan.firstTimeApplied ? '생애최초' : addOn ? '1주택 추가 구입' : HOUSE_LABEL[profile.houseCount]
        } ${ltvPct}%`
  const balance = need.balanceWon !== null ? displayBalance(need.balanceWon) : null
  const manwon = (won: number) => Math.round(won / 10000)
  const taxWon = costs.acquisitionTax - costs.firstTimeRelief + costs.educationTax + costs.ruralSpecialTax
  const notices = [...new Set(need.notices)].filter((n) => n !== 'multiHouseBanned' && n !== 'addOnBanned')

  return (
    <div className="card">
      {head}
      {banned && (
        <div className="banner danger">
          <Ban aria-hidden size={16} />
          <div>
            <b>이 지역은 주담대가 나오지 않아요</b>
            {bannedNoticeText(need.notices)}
          </div>
        </div>
      )}
      <div className="needhero">
        <div>
          <p className="caption">필요 자금</p>
          <p className="money-l num">{formatManwon(displayNeed(need.needWon))}</p>
        </div>
        {balance && profile.seedMoney !== null && (
          <div className="right">
            <p className="caption num">가용 현금 {formatManwon(profile.seedMoney)}</p>
            <span className={`gap-pill num ${balance.kind}`}>{balanceText(balance)}</span>
          </div>
        )}
      </div>
      {low && high && (
        <p className="caption num need-range">
          6개월 구간 기준: {formatNeed(low)}
          {low.needWon !== high.needWon ? ` ~ ${formatNeed(high)}` : ''}
        </p>
      )}
      <div className="loan2">
        <div className={ltvApplied ? 'loanbox apply' : 'loanbox'}>
          <div className="t">
            LTV 기준 {ltvApplied && <span className="badge b-brand">적용</span>}
          </div>
          <div className="v num">{formatManwon(ltvShown)}</div>
          <div className="s">{ltvSub}</div>
        </div>
        {loan.dsr === null ? (
          <div className="loanbox off">
            <div className="t">DSR 기준</div>
            <div className="v">계산 불가</div>
            <div className="s">
              <button type="button" className="linkbtn" onClick={onOpenConditions}>
                연소득 입력 ›
              </button>
            </div>
          </div>
        ) : (
          <div className={loan.binding === 'dsr' ? 'loanbox apply' : 'loanbox'}>
            <div className="t">
              DSR 기준 {loan.binding === 'dsr' && <span className="badge b-brand">적용</span>}
            </div>
            <div className="v num">{formatManwon(loan.dsr)}</div>
            <div className="s num">스트레스 금리 포함 {loan.dsrRatePct.toFixed(2)}%</div>
          </div>
        )}
      </div>
      <div className="costs">
        <div className="costline">
          <span>매매가</span>
          <b className="num">{formatManwon(need.price)}</b>
        </div>
        <div className="costline">
          <span>− 대출 가능액</span>
          <b className="num">{formatManwon(loan.available)}</b>
        </div>
        <button type="button" className="costline toggle-costs" aria-expanded={costOpen} onClick={() => setCostOpen((v) => !v)}>
          <span>
            + 부대비용 <ChevronDown aria-hidden size={16} className={costOpen ? 'flip' : undefined} />
          </span>
          <b className="num">{formatManwon(manwon(costs.total))}</b>
        </button>
        {costOpen && (
          <ul className="costdetail num">
            <li>
              취득세·교육세{costs.ruralSpecialTax > 0 ? '·농특세' : ''} {formatManwon(manwon(taxWon))}
              {costs.firstTimeRelief > 0 ? ` (생애최초 감면 −${formatManwon(manwon(costs.firstTimeRelief))} 반영)` : ''}
            </li>
            <li>중개보수 {formatManwon(manwon(costs.brokerage))}</li>
            <li>법무·등기비 {formatManwon(manwon(costs.legalRegistration))}</li>
            {costs.moving > 0 && <li>이사비 {formatManwon(manwon(costs.moving))}</li>}
          </ul>
        )}
      </div>
      {notices.length > 0 && (
        <ul className="notices">
          {notices.map((n) => (
            <li key={n}>
              <Info aria-hidden size={14} /> {NOTICE_TEXT[n]}
            </li>
          ))}
        </ul>
      )}
      {disclaimer}
    </div>
  )
}
