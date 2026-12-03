/** 새 버전 안내 배너 표시(BANB-116). 닫기·새로고침 동작은 UpdatePrompt(서비스워커 연결) — 실기기 확인 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UpdateBanner } from './UpdateBanner'

const noop = () => undefined

describe('UpdateBanner', () => {
  it('문구·[새로고침]·닫기(X, 레이블 있음)', () => {
    const html = renderToStaticMarkup(<UpdateBanner reloading={false} onReload={noop} onClose={noop} />)
    expect(html).toContain('새 버전이 있어요')
    expect(html).toContain('>새로고침</button>')
    expect(html).toContain('aria-label="닫기"')
    expect(html).toContain('role="status"')
    expect(html).not.toContain('disabled')
  })

  it('새로고침 누른 뒤엔 버튼 잠금 + 진행 문구', () => {
    const html = renderToStaticMarkup(<UpdateBanner reloading onReload={noop} onClose={noop} />)
    expect(html).toContain('새로고침 중…')
    expect(html).toContain('disabled')
  })
})
