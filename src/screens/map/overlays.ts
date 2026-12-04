/**
 * 지도 위 HTML 마커·클러스터(CustomOverlay 내용). docs/design.md "지도 마커" 기준.
 * 텍스트는 textContent 로만 넣는다(단지명 등 외부 데이터 → HTML 주입 방지).
 */
import { formatMarkerPrice } from '../../lib/money'
import type { AreaUnit } from '../../lib/areaUnit'
import { markerAriaLabel, markerSubLabel, type ComplexView } from '../../lib/map/summary'
import { isTap, trackMove, type TapTrack } from '../../lib/map/tap'

let lastTapAt = 0
/** 마지막 마커·클러스터 탭 시각(ms). 지도 click 이 이 탭에서 온 것이면 무시하는 데 쓴다 */
export function lastOverlayTapAt(): number {
  return lastTapAt
}

/**
 * 마커·클러스터 탭 처리(BANB-91).
 * 오버레이는 clickable:false 로 올려 누른 손가락을 지도에 그대로 넘긴다(드래그·핀치가 마커 위에서 시작해도 지도가 움직임).
 * 포인터 이벤트는 막지 않고 지켜보기만 해서, 누르는 내내 10px 안에 머문 한 손가락 탭일 때만 onTap 을 부른다.
 * 키보드(Enter/Space → detail 0 인 click)는 click 으로 처리한다.
 */
function bindTap(node: HTMLElement, onTap: () => void): void {
  let track: (TapTrack & { id: number }) | null = null
  const onOtherDown = (e: PointerEvent) => {
    if (track && e.pointerId !== track.id) track.multi = true
  }
  const onMove = (e: PointerEvent) => {
    if (track && e.pointerId === track.id) track.maxMove = trackMove(track, { x: e.clientX, y: e.clientY })
  }
  const finish = (e: PointerEvent) => {
    if (!track || e.pointerId !== track.id) return
    const tap = e.type === 'pointerup' && isTap(track, { x: e.clientX, y: e.clientY })
    track = null
    window.removeEventListener('pointerdown', onOtherDown, true)
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', finish, true)
    window.removeEventListener('pointercancel', finish, true)
    if (!tap) return
    lastTapAt = Date.now()
    // 지도가 이 터치의 touchend/mouseup 을 다 받은 뒤 다시 그리도록 다음 틱에 실행
    window.setTimeout(onTap, 0)
  }
  node.addEventListener('pointerdown', (e) => {
    if (track || (e.pointerType === 'mouse' && e.button !== 0)) return
    track = { id: e.pointerId, x: e.clientX, y: e.clientY, multi: false, maxMove: 0 }
    window.addEventListener('pointerdown', onOtherDown, true)
    window.addEventListener('pointermove', onMove, { capture: true, passive: true })
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
  })
  node.addEventListener('click', (e) => {
    e.stopPropagation()
    if (e.detail === 0) onTap() // 키보드. 마우스·터치 click 은 위 포인터 판정으로 이미 처리
  })
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/**
 * 말풍선 마커: 1줄 가격 + 1줄 평형(가까이 보면 세대수도, BANB-80 2절).
 * 예산 안 = 초록, 예산 밖 = 흐린 흰색, 판정 없음 = 흰색, 선택 = 검정 테두리
 */
export function markerElement(
  view: ComplexView,
  selected: boolean,
  /** cmpNo: 비교함 열 번호(1~4) — 왼쪽 위 번호 점(BANB-112). 없으면 null */
  opts: { level: number; unit: AreaUnit; cmpNo?: number | null },
  onClick: () => void,
): HTMLElement {
  const { complex, rep, inBudget } = view
  const tone = inBudget === true ? ' in' : inBudget === false ? ' dim' : ''
  const button = el('button', `mk${tone}${selected ? ' sel' : ''}${rep ? '' : ' none'}`)
  button.type = 'button'
  const body = el('span', 'body')
  if (rep) {
    body.append(
      el('span', 'p', formatMarkerPrice(rep.latestPrice)),
      el('span', 'a', markerSubLabel(rep, complex.households, opts.level, opts.unit)),
    )
  } else {
    body.append(el('span', 'p', '–'), el('span', 'a', '거래 없음'))
  }
  button.append(body)
  if (opts.cmpNo) {
    const no = el('span', 'cmp-no mk-cmp', String(opts.cmpNo))
    no.style.background = `var(--cmp-${opts.cmpNo})`
    no.setAttribute('aria-hidden', 'true')
    button.append(no)
  }
  button.setAttribute('aria-label', `${markerAriaLabel(view, opts.unit)}${opts.cmpNo ? `, 비교 ${opts.cmpNo}번` : ''}`)
  if (selected) button.setAttribute('aria-pressed', 'true')
  bindTap(button, onClick)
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
  bindTap(button, onClick)
  return button
}
