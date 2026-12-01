/**
 * 지도 위 HTML 마커·클러스터(CustomOverlay 내용). docs/design.md "지도 마커" 기준.
 * 텍스트는 textContent 로만 넣는다(단지명 등 외부 데이터 → HTML 주입 방지).
 */
import { formatManwon, formatMarkerPrice } from '../../lib/money'
import { markerAreaLabel, type ComplexView } from '../../lib/map/summary'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** 말풍선 마커: 1줄 가격 + 1줄 평형. 예산 안 = 초록, 예산 밖 = 흐린 흰색, 판정 없음 = 흰색, 선택 = 검정 테두리 */
export function markerElement(view: ComplexView, selected: boolean, onClick: () => void): HTMLElement {
  const { complex, rep, inBudget } = view
  const tone = inBudget === true ? ' in' : inBudget === false ? ' dim' : ''
  const button = el('button', `mk${tone}${selected ? ' sel' : ''}${rep ? '' : ' none'}`)
  button.type = 'button'
  const body = el('span', 'body')
  if (rep) {
    body.append(el('span', 'p', formatMarkerPrice(rep.latestPrice)), el('span', 'a', markerAreaLabel(rep)))
  } else {
    body.append(el('span', 'p', '–'), el('span', 'a', '거래 없음'))
  }
  button.append(body)
  const budget = inBudget === true ? ', 예산 안' : inBudget === false ? ', 예산 밖' : ''
  button.setAttribute(
    'aria-label',
    rep
      ? `${complex.name}, ${markerAreaLabel(rep)} 최근 거래 ${formatManwon(rep.latestPrice)}${budget}`
      : `${complex.name}, 거래 없음`,
  )
  if (selected) button.setAttribute('aria-pressed', 'true')
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return button
}

/** 클러스터: 원 + 개수 + (예산 안이 1개 이상일 때) "예산 안 N". 예산 안이 있으면 초록, 없으면 회색 숫자만 */
export function clusterElement(count: number, inBudget: number | null, onClick: () => void): HTMLElement {
  const button = el('button', `cl${inBudget !== null && inBudget > 0 ? ' in' : ''}`)
  button.type = 'button'
  button.append(el('span', 'n', count.toLocaleString('ko-KR')))
  // 예산 안이 0이면 라벨 없이 숫자만(디자인 리뷰: 회색 클러스터는 숫자만)
  if (inBudget !== null && inBudget > 0) button.append(el('small', '', `예산 안 ${inBudget.toLocaleString('ko-KR')}`))
  button.setAttribute(
    'aria-label',
    `단지 ${count}개${inBudget !== null ? `, 예산 안 ${inBudget}개` : ''}. 눌러서 확대`,
  )
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return button
}
