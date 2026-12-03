/**
 * 단지 상세 시세 탭 "전월세" 카드 표시 규칙 — 순수 함수(BANB-98, BANB-92 F6 / BANB-97 B안 shot-detail).
 * 값은 DB 평형 요약(area_types.jeonse_* / rent_*)을 그대로 쓴다. 계산은 DB(calc_rent_stats)가 하고 여기서는 표기만 한다
 * — 지도 필터(BANB-99)도 같은 저장값으로 판정하므로 표시값 = 판정값이다.
 *
 *   전세 줄: 값 `5억 2,000만`, 아래 `전세가율 62% · 갭 3억 2,000만 · 최근 6개월 14건`
 *   월세 줄: 값 `3.4%`, 아래 `최근 6개월 8건 · 세전·비용 제외`
 *   0건: 값 `거래 없음`(흐림), 아래 `최근 6개월 0건`
 *   매매 0건(6개월): 전세가는 보이고 비율·갭은 미확인, 월세수익률은 미확인(명세 "매매 0건이면 미확인")
 *   토허 안내: 토지거래허가 지정 중·확인 중 단지이고 갭이 보일 때만 전세 줄 아래 1줄(BANB-102 G4, QA Q7 ①)
 */
import { formatManwon } from '../money'
import type { LandPermitStatus } from '../regulation'

export interface RentStats {
  jeonsePrice: number | null
  jeonseCount: number | null
  jeonseRatio: number | null
  jeonseGap: number | null
  /** 월세수익률 0.1% 단위 정수(33 = 3.3%) */
  rentYieldTenths: number | null
  rentCount: number | null
}

export interface RentLine {
  label: string
  /** 큰 값. muted 면 흐린 글자(거래 없음·미확인) */
  value: string
  muted: boolean
  /** 아래 작은 줄. 굵게 보일 부분은 bold 로 나눠 준다 */
  sub: { text: string; bold?: boolean }[]
}

export interface RentCardView {
  jeonse: RentLine
  wolse: RentLine
  /** 전세 줄 아래 토허 안내(없으면 null) */
  permitNotice: string | null
}

export const RENT_DISCLAIMER = '참고용 계산이에요. 실거래 중위값 기준이며 매물 시세와 다를 수 있어요'
export const LAND_PERMIT_GAP_NOTICE =
  '토지거래허가구역이라 원칙적으로 2년 실거주해야 해서 갭투자가 어려워요. 실거주 유예 같은 예외는 매수 전 확인하세요.'

const NO_TRADE = '거래 없음'
const UNKNOWN = '미확인'

/** 금액(만원). 음수는 디자인 기준대로 색 없이 − 부호(U+2212)만 붙인다: −2,500만 */
export function formatSignedManwon(manwon: number): string {
  return manwon < 0 ? `−${formatManwon(-manwon)}` : formatManwon(manwon)
}

/** 0.1% 단위 정수 → `3.4%`. 정수 연산만 쓴다(부동소수 오차 없음). */
export function formatYieldTenths(tenths: number): string {
  const sign = tenths < 0 ? '−' : ''
  const abs = Math.abs(tenths)
  return `${sign}${Math.floor(abs / 10)}.${abs % 10}%`
}

const countText = (n: number | null) => `최근 6개월 ${(n ?? 0).toLocaleString('ko-KR')}건`

/**
 * @param stats       평형 요약(DB)
 * @param saleCount6m 최근 6개월 매매 유효 거래 수(상세가 이미 불러온 실거래로 센 값). null = 아직 모름(불러오는 중·오류)
 * @param landPermit  토지거래허가 상태(regulation.landPermitOf)
 */
export function rentCardView(stats: RentStats, saleCount6m: number | null, landPermit: LandPermitStatus): RentCardView {
  const noSale = saleCount6m === 0

  let jeonse: RentLine
  if (stats.jeonsePrice === null) {
    jeonse = { label: '전세', value: NO_TRADE, muted: true, sub: [{ text: countText(0) }] }
  } else if (stats.jeonseRatio === null || stats.jeonseGap === null) {
    jeonse = {
      label: '전세',
      value: formatManwon(stats.jeonsePrice),
      muted: false,
      sub: [{ text: `전세가율·갭 ${UNKNOWN}(6개월 매매 없음) · ${countText(stats.jeonseCount)}` }],
    }
  } else {
    jeonse = {
      label: '전세',
      value: formatManwon(stats.jeonsePrice),
      muted: false,
      sub: [
        { text: '전세가율 ' },
        { text: `${stats.jeonseRatio}%`, bold: true },
        { text: ' · 갭 ' },
        { text: formatSignedManwon(stats.jeonseGap), bold: true },
        { text: ` · ${countText(stats.jeonseCount)}` },
      ],
    }
  }

  let wolse: RentLine
  if (stats.rentYieldTenths !== null) {
    wolse = {
      label: '월세수익률',
      value: formatYieldTenths(stats.rentYieldTenths),
      muted: false,
      sub: [{ text: `${countText(stats.rentCount)} · 세전·비용 제외` }],
    }
  } else if (noSale) {
    wolse = { label: '월세수익률', value: UNKNOWN, muted: true, sub: [{ text: '6개월 매매 없음' }] }
  } else {
    wolse = { label: '월세수익률', value: NO_TRADE, muted: true, sub: [{ text: countText(0) }] }
  }

  const gapShown = stats.jeonsePrice !== null && stats.jeonseGap !== null
  const permitNotice = gapShown && (landPermit === 'active' || landPermit === 'checking') ? LAND_PERMIT_GAP_NOTICE : null

  return { jeonse, wolse, permitNotice }
}
