/**
 * 단지 정보 탭(BANB-82 6절): 주소 · 사용승인(N년차) · 세대·동 · 복도유형 · 난방(BANB-94) · 주차(세대당) · 시공사 + 출처.
 * K-apt 미연결이면 카드 전체 "단지 정보 없음", 항목 하나만 비면 그 칸 "정보 없음".
 */
import { Building2 } from 'lucide-react'
import { EmptyState } from '../../components/ui'
import { infoRows, type InfoInput } from '../../lib/detail/view'

export default function InfoCard({ complex, todayYear }: { complex: InfoInput; todayYear: number }) {
  const rows = infoRows(complex, todayYear)
  return (
    <>
      <div className="card">
        {rows ? (
          <dl className="kvlist">
            {rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd className={r.value === null ? 'none' : 'num'}>{r.value ?? '정보 없음'}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <EmptyState icon={<Building2 size={20} />} title="단지 정보 없음">
            공동주택 단지정보(K-apt)와 연결되지 않은 단지예요. 실거래는 시세 탭에서 정상으로 보여요.
          </EmptyState>
        )}
      </div>
      <p className="caption info-src">출처: 공동주택 단지정보(K-apt)</p>
    </>
  )
}
