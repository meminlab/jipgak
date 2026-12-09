/**
 * 계산 과정 카드(BANB-147 명세 2절, QA tc-my-funds-v2 P). 내 자금 화면 "살 수 있는 최대 금액" 바로 위.
 *   ① 순자산 → ② − 매수에 안 쓰는 자산 → ③ + 계속 갚는 대출 → ④ = 가용 현금
 *   → ⑤ 대출 가능액(LTV / 가격 구간 한도 / DSR, 걸린 한도 강조) → ⑥ − 부대비용 → ⑦ = 살 수 있는 최대 금액
 * ①~④는 지역과 무관, ⑤~⑦은 지역 토글(기본 수도권 규제). 계산은 lib/myFunds(cashSteps·loanSteps) 순수 함수.
 * 보유 주택(BANB-148, QA Q5 A안): ②에 보유 주택 시세, ③에 팔 집 연결 대출을 넣고 잔금 전 매도 주택은 "매도 순수령액" 줄을 더한다.
 *   먼저 사고 파는 주택은 회색 줄(합에 안 들어감). 팔 집이 있으면 6개월 처분 약정 안내 한 줄.
 */
import { useState } from 'react'
import { Segmented } from '../../components/ui'
import type { LoanBinding } from '../../lib/calc/engine'
import type { Policy } from '../../lib/calc/policy'
import { REGULATED_CAPITAL, UNREGULATED_CAPITAL } from '../../lib/calc/maxPrice'
import { formatManwon } from '../../lib/money'
import {
  cashSteps,
  incomeDetailText,
  loanSteps,
  saleDetailText,
  type CashSteps,
  type FundsData,
  type FundsSummary,
  type HouseholdIncome,
} from '../../lib/myFunds'

type RegionKey = 'regulated' | 'unregulated'
const REGION_OPTIONS = [
  { value: 'regulated', label: '수도권 규제' },
  { value: 'unregulated', label: '수도권 비규제' },
] as const

/** 부대비용(원) 표시: 상세 대출 카드와 같이 만원 반올림 */
const wonToManwon = (won: number) => Math.round(won / 10000)

/** 부호 붙은 금액: 음수(깡통)도 숨기지 않는다(H-42, Q7) */
const signed = (v: number) => (v < 0 ? `− ${formatManwon(-v)}` : `+ ${formatManwon(v)}`)

/** 금액이 숫자·단위 사이에서 줄바뀌지 않게(BANB-147 QA 경미: "1,900 / 만") */
const Nw = ({ children }: { children: string }) => <span className="nw">{children}</span>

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
  let c: CashSteps | null
  try {
    c = cashSteps(data, policy)
  } catch {
    c = null
  }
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
      {c && (
        <>
          <dl className="kv-list num">
            <Row label="① 순자산" sub="자산 − 대출 잔액" value={formatManwon(c.netWorth)} />
            {c.unusedAssets > 0 && (
              <Row
                label="② 매수에 안 쓰는 자산"
                sub={c.homeValue > 0 ? `보유 주택 시세 ${formatManwon(c.homeValue)} 포함` : undefined}
                value={`− ${formatManwon(c.unusedAssets)}`}
                cls={c.homeValue > 0 ? 'home' : undefined}
              />
            )}
            {c.keptLoans > 0 && (
              <Row
                label="③ 매수 뒤에도 갚는 대출"
                sub={c.hasSell ? '되돌림 · 팔 집 대출 포함' : '되돌림'}
                value={`+ ${formatManwon(c.keptLoans)}`}
                cls={c.hasSell ? 'home' : undefined}
              />
            )}
            {c.sales.map((x, i) => (
              <Row key={x.assetId ?? i} label="보유 주택 매도 순수령액" sub={saleDetailText(x)} value={signed(x.net)} cls="sale" />
            ))}
            <Row label="④ 가용 현금" value={`= ${formatManwon(c.cash)}`} cls="total" />
          </dl>
          {c.laterNet !== null && (
            <p className="caption calc-note calc-later">
              팔고 나서 들어올 돈 <Nw>{c.laterNet < 0 ? `−${formatManwon(-c.laterNet)}` : formatManwon(c.laterNet)}</Nw> — 잔금 때는 쓸 수
              없어요(잔금일 조정·브리지론이 필요할 수 있어요)
            </p>
          )}
          {c.clamped && <p className="caption calc-note">갚을 대출이 쓸 수 있는 자산보다 많아 0으로 계산해요</p>}
          {c.hasSell && (
            <p className="warnline">
              대출 실행일부터 6개월 안에 기존 집 매도(명의이전)를 못 하면 대출을 바로 갚아야 하고 3년간 주택 대출이 제한돼요.
            </p>
          )}
        </>
      )}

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
              {incomeDetailText(income)} · 기존 연 원리금 <Nw>{formatManwon(summary.existingAnnualDebt)}</Nw> · 스트레스 금리{' '}
              <Nw>{`${l.stressPct}%`}</Nw>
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
