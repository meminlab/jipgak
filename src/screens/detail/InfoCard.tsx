/**
 * 단지 정보 탭(BANB-82 6절): 주소 · 사용승인(N년차) · 세대·동 · 복도유형 · 난방(BANB-94) · 주차(세대당) · 시공사
 * · 용적률·건폐율(건축물대장, BANB-107) + 출처.
 * K-apt 미연결이면 카드 전체 "단지 정보 없음", 항목 하나만 비면 그 칸 "정보 없음".
 * 세대수·주차는 K-apt 가 없으면 건축물대장 값(BANB-123). 미연결이어도 대장 세대수가 있으면 세대·동·주차 두 줄을 보인다.
 * 값 옆에 출처를 붙이지 않고 카드 아래 출처 줄에 항목별로 적는다(`… · 세대수·주차 건축물대장 · 용적률·건폐율 건축물대장`).
 * 용적률·건폐율은 K-apt 와 상관없이 건축물대장에서 오므로 미연결 단지에도 보인다. 아직 조회 전이면 줄을 숨긴다(Q22).
 */
import { Building2 } from 'lucide-react'
import { EmptyState } from '../../components/ui'
import { infoRows, infoSources, type InfoInput } from '../../lib/detail/view'
import { ratioText } from '../../lib/ratio'

const RATIO_LABEL = '용적률·건폐율'

export default function InfoCard({ complex, todayYear }: { complex: InfoInput; todayYear: number }) {
  const rows = infoRows(complex, todayYear)
  const ratio = ratioText(complex)
  const ratioItem = ratio && (
    <div key={RATIO_LABEL}>
      <dt>{RATIO_LABEL}</dt>
      <dd className={ratio.known ? 'num ratio' : 'none ratio'}>{ratio.text}</dd>
    </div>
  )
  const sources = infoSources(complex, rows, ratio !== null)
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
            {ratioItem}
          </dl>
        ) : (
          <>
            <EmptyState icon={<Building2 size={20} />} title="단지 정보 없음">
              공동주택 단지정보(K-apt)와 연결되지 않은 단지예요. 실거래는 시세 탭에서 정상으로 보여요.
            </EmptyState>
            {ratioItem && <dl className="kvlist info-extra">{ratioItem}</dl>}
          </>
        )}
      </div>
      <p className="caption info-src">출처: {sources.join(' · ')}</p>
    </>
  )
}
