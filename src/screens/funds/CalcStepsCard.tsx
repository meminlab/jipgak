/**
 * 계산 과정 카드(BANB-147 명세 2절, QA tc-my-funds-v2 P). 내 자금 화면 "살 수 있는 최대 금액" 바로 위.
 *   ① 순자산 → ② − 매수에 안 쓰는 자산 → ③ + 계속 갚는 대출 → ④ = 가용 현금
 *   → ⑤ 대출 가능액(LTV / 가격 구간 한도 / DSR, 걸린 한도 강조) → ⑥ − 부대비용 → ⑦ = 살 수 있는 최대 금액
 * ①~④는 지역과 무관, ⑤~⑦은 지역 토글(기본 수도권 규제). 계산은 lib/myFunds(cashSteps·loanSteps) 순수 함수.
 */
import { useState } from 'react'
import { Segmented } from '../../components/ui'
import type { LoanBinding } from '../../lib/calc/engine'
import type { Policy } from '../../lib/calc/policy'
import { REGULATED_CAPITAL, UNREGULATED_CAPITAL } from '../../lib/calc/maxPrice'
import { formatManwon } from '../../lib/money'
import { cashSteps, incomeDetailText, loanSteps, type FundsData, type FundsSummary, type HouseholdIncome } from '../../lib/myFunds'

type RegionKey = 'regulated' | 'unregulated'
const REGION_OPTIONS = [
  { value: 'regulated', label: '수도권 규제' },
  { value: 'unregulated', label: '수도권 비규제' },
] as const

/** 부대비용(원) 표시: 상세 대출 카드와 같이 만원 반올림 */
const wonToManwon = (won: number) => Math.round(won / 10000)

function Row({ label, value, cls, sub }: { label: string; value: string; cls?: string; sub?: string }) {
  return (
    <div className={`kv${cls ? ` ${cls}` : ''}`}>
      <dt>
        {label}
        {sub && <span className="caption">{sub}</span>}
      </dt>
      <dd>{value}</dd>
    </div>
  )
}

export default function CalcStepsCard({
  data,
  summary,
  policy,
  income,
}: {
  data: FundsData
  summary: FundsSummary
  policy: Policy
  income: HouseholdIncome
}) {
  const [regionKey, setRegionKey] = useState<RegionKey>('regulated')
  const c = cashSteps(data)
  const region = regionKey === 'regulated' ? REGULATED_CAPITAL : UNREGULATED_CAPITAL
  let l: ReturnType<typeof loanSteps> = null
  try {
    l = loanSteps(policy, region, regionKey === 'regulated' ? summary.regulated : summary.unregulated)
  } catch {
    l = null
  }
  const bind = (b: LoanBinding) => (l && l.binding === b ? 'sub bind' : 'sub')
  const banned = l?.binding === 'banned'

  return (
    <section className="card calc-steps" aria-labelledby="calc-steps-title">
      <h2 id="calc-steps-title" className="card-title">
        계산 과정
      </h2>
      <dl className="kv-list num">
        <Row label="① 순자산" sub="자산 − 대출 잔액" value={formatManwon(c.netWorth)} />
        {c.unusedAssets > 0 && <Row label="② 매수에 안 쓰는 자산" value={`− ${formatManwon(c.unusedAssets)}`} />}
        {c.keptLoans > 0 && <Row label="③ 매수 뒤에도 갚는 대출" sub="되돌림" value={`+ ${formatManwon(c.keptLoans)}`} />}
        <Row label="④ 가용 현금" value={`= ${formatManwon(c.cash)}`} cls="total" />
      </dl>
      {c.clamped && <p className="caption calc-note">갚을 대출이 쓸 수 있는 자산보다 많아 0으로 계산해요</p>}

      <div className="divider" />
      <Segmented<RegionKey> label="지역" options={REGION_OPTIONS} value={regionKey} onChange={setRegionKey} />

      {l === null ? (
        <dl className="kv-list num">
          <Row label="⑦ 살 수 있는 최대 금액" value="—" cls="total" />
        </dl>
      ) : (
        <>
          <dl className="kv-list num">
            <Row label="⑤ 대출 가능액" sub="최대 금액에서" value="" cls="head" />
            <Row label="LTV" value={formatManwon(l.ltv)} cls={bind(banned ? 'banned' : 'ltv')} />
            <Row label="가격 구간 한도" value={banned || l.cap === null ? '—' : formatManwon(l.cap)} cls={bind('cap')} />
            <Row label="DSR" value={banned ? '—' : l.dsr === null ? '계산 불가' : formatManwon(l.dsr)} cls={bind('dsr')} />
          </dl>
          {!banned && (
            <p className="caption calc-note">
              {incomeDetailText(income)} · 기존 연 원리금 {formatManwon(summary.existingAnnualDebt)} · 스트레스 금리{' '}
              {l.stressPct}%
            </p>
          )}
          <dl className="kv-list num">
            <Row label="적용 대출" sub={l.basis} value={`+ ${formatManwon(l.available)}`} cls="bind-total" />
            <Row label="⑥ 부대비용" sub="취득세 등" value={`− ${formatManwon(wonToManwon(l.costsWon))}`} />
            <Row
              label="⑦ 살 수 있는 최대 금액"
              value={`= ${formatManwon(l.price)}${l.capped ? ' 이상' : ''}`}
              cls="total"
            />
          </dl>
        </>
      )}
      <p className="caption">100만원 단위로 내려서 보여 줘요 · 전용 85㎡ 이하 가정</p>
    </section>
  )
}
