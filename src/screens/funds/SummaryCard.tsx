/**
 * 내 자금 요약 카드(BANB-84 S4, BANB-87 A안 + BANB-90 보완 1·3·4).
 * 맨 위 "살 수 있는 최대 금액" 두 칸(수도권 규제 / 비규제, 같은 크기, 칸마다 적용 기준)
 * → 짧은 고지 한 줄 → (있으면) 주황 안내 → 가용 현금 · 기존 연 원리금 · 순자산(참고, 흐림).
 */
import { CircleAlert, Wallet } from 'lucide-react'
import { EmptyState } from '../../components/ui'
import { formatManwon } from '../../lib/money'
import { maxNote, maxPriceView, type FundsSummary } from '../../lib/myFunds'

const NOTE_TEXT = {
  clamped: '갚을 대출이 쓸 수 있는 자산보다 많아요',
  noCash: '가용 현금이 없어요. 자산의 "매수에 사용"과 대출의 "매수 전 상환"을 확인해 주세요',
  none: '살 수 있는 금액이 없어요',
} as const

export default function SummaryCard({ summary, onAddAsset }: { summary: FundsSummary; onAddAsset: () => void }) {
  const note = maxNote(summary)
  if (note === 'noAssets') {
    return (
      <section className="card funds-summary" aria-label="내 자금 요약">
        <EmptyState icon={<Wallet size={20} />} title="자산을 입력하세요">
          현금·예적금, 투자자산, 돌려받을 전세보증금을 넣으면 살 수 있는 최대 금액을 계산해요.
        </EmptyState>
        <button type="button" className="btn secondary" onClick={onAddAsset}>
          자산 추가
        </button>
      </section>
    )
  }
  const reg = maxPriceView(summary.regulated)
  const unreg = maxPriceView(summary.unregulated)
  const warn = note === 'noCash' ? (summary.cashClamped ? NOTE_TEXT.clamped : NOTE_TEXT.noCash) : note === 'none' ? NOTE_TEXT.none : null
  return (
    <section className="card funds-summary" aria-labelledby="funds-max-title">
      <p id="funds-max-title" className="sum-lbl">
        살 수 있는 최대 금액 <span className="caption">· 전용 85㎡ 이하</span>
      </p>
      <div className="max-two">
        {(
          [
            ['수도권 규제지역', reg],
            ['수도권 비규제', unreg],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="max-box">
            <span className="k">{k}</span>
            <b className="v num">{v.amount}</b>
            {v.basis && <span className="b">{v.basis}</span>}
          </div>
        ))}
      </div>
      <p className="caption sum-note">참고용 계산이에요 · 실제 한도는 금융기관 심사에 따라요</p>
      {warn && (
        <p className="shortline" role="status">
          <CircleAlert aria-hidden size={14} strokeWidth={1.75} />
          {warn}
        </p>
      )}
      <div className="divider" />
      <dl className="kv-list num">
        <div className="kv">
          <dt>
            가용 현금 <span className="caption">매수에 쓸 돈</span>
          </dt>
          <dd>{formatManwon(summary.cash)}</dd>
        </div>
        <div className="kv">
          <dt>
            기존 연 원리금 <span className="caption">DSR 반영</span>
          </dt>
          <dd>{formatManwon(summary.existingAnnualDebt)}</dd>
        </div>
        <div className="kv dim">
          <dt>
            순자산 <span className="caption">참고</span>
          </dt>
          <dd>{formatManwon(summary.netWorth)}</dd>
        </div>
      </dl>
    </section>
  )
}
