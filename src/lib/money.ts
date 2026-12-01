/**
 * 금액 표시(명세 5절): 억·만원 단위. 입력 단위는 DB와 같은 "만원" 정수.
 *   formatManwon(73500) === '7억 3,500만'
 *   formatManwon(-1200) === '-1,200만'
 */
export function formatManwon(manwon: number): string {
  if (!Number.isFinite(manwon)) throw new RangeError(`invalid amount: ${manwon}`)
  const rounded = Math.round(manwon)
  if (rounded === 0) return '0원'
  const abs = Math.abs(rounded)
  const eok = Math.floor(abs / 10000)
  const man = abs % 10000
  const parts: string[] = []
  if (eok > 0) parts.push(`${eok.toLocaleString('ko-KR')}억`)
  if (man > 0) parts.push(`${man.toLocaleString('ko-KR')}만`)
  return (rounded < 0 ? '-' : '') + parts.join(' ')
}

/**
 * 지도 마커 전용 축약 표기(docs/design.md "금액·숫자 표기"): 1억 이상은 억 단위 소수 1자리(반올림),
 * 1억 미만은 기본 표기. 소수가 0이면 생략한다.
 *   formatMarkerPrice(87000) === '8.7억'
 *   formatMarkerPrice(100000) === '10억'
 *   formatMarkerPrice(8500) === '8,500만'
 */
export function formatMarkerPrice(manwon: number): string {
  if (!Number.isFinite(manwon)) throw new RangeError(`invalid amount: ${manwon}`)
  const rounded = Math.round(manwon)
  if (rounded < 10000) return formatManwon(rounded)
  const tenths = Math.floor((rounded + 500) / 1000) // 정수 연산으로 반올림(부동소수 오차 없음)
  const eok = Math.floor(tenths / 10)
  const frac = tenths % 10
  return `${eok.toLocaleString('ko-KR')}${frac === 0 ? '' : `.${frac}`}억`
}
