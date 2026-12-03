/**
 * 시세 탭 "전월세" 카드(BANB-98, BANB-97 B안 shot-detail): 선택한 평형의 전세·월세수익률 한 줄씩 + 카드 아래 고지 문구.
 * 토지거래허가 지정 중·확인 중 단지는 전세 줄(갭) 아래에 안내 1줄(BANB-102 G4). 판정은 regulation.landPermitOf.
 */
import { Disclaimer } from '../../components/ui'
import { RENT_DISCLAIMER, rentCardView, type RentLine, type RentStats } from '../../lib/detail/rent'
import type { LandPermitStatus } from '../../lib/regulation'

function Line({ line, notice }: { line: RentLine; notice?: string | null }) {
  return (
    <div className="rent-line">
      <div className="rent-main">
        <span className="rent-k">{line.label}</span>
        <b className={`rent-v num${line.muted ? ' muted' : ''}`}>{line.value}</b>
      </div>
      <p className="rent-sub num">
        {line.sub.map((s, i) => (s.bold ? <b key={i}>{s.text}</b> : <span key={i}>{s.text}</span>))}
      </p>
      {notice && <p className="rent-permit">{notice}</p>}
    </div>
  )
}

export default function RentCard(props: { stats: RentStats; saleCount6m: number | null; landPermit: LandPermitStatus }) {
  const v = rentCardView(props.stats, props.saleCount6m, props.landPermit)
  return (
    <>
      <section className="card rent-card" aria-labelledby="rent-card-title">
        <h3 id="rent-card-title" className="rent-title">
          전월세 <small>최근 6개월 실거래 중위값</small>
        </h3>
        <Line line={v.jeonse} notice={v.permitNotice} />
        <Line line={v.wolse} />
      </section>
      <Disclaimer>{RENT_DISCLAIMER}</Disclaimer>
    </>
  )
}
