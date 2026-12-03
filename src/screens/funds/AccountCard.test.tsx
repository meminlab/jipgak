/**
 * BANB-101 로그아웃 확인 시트: 취소/확인 분기(L2·L3·L6)와 접근성(L5).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOGOUT_TEXT, logoutReducer, runLogout, type LogoutEvent, type LogoutState } from '../../lib/logoutFlow'
import LoginScreen from '../LoginScreen'
import { LogoutDialog } from './AccountCard'

const run = (events: LogoutEvent[], from: LogoutState = { phase: 'closed' }) => events.reduce(logoutReducer, from)

describe('logoutReducer', () => {
  it('L2 열기 → 취소 = 닫힘(아무것도 안 바뀜)', () => {
    expect(run(['open'])).toEqual({ phase: 'idle' })
    expect(run(['open', 'cancel'])).toEqual({ phase: 'closed' })
  })

  it('L3 열기 → 확인 → 성공 = done', () => {
    expect(run(['open', 'confirm'])).toEqual({ phase: 'busy' })
    expect(run(['open', 'confirm', 'succeeded'])).toEqual({ phase: 'done' })
  })

  it('L6 실패 = 시트 열린 채 error, 다시 확인 가능', () => {
    expect(run(['open', 'confirm', 'failed'])).toEqual({ phase: 'error' })
    expect(run(['open', 'confirm', 'failed', 'confirm'])).toEqual({ phase: 'busy' })
    expect(run(['open', 'confirm', 'failed', 'cancel'])).toEqual({ phase: 'closed' })
  })

  it('진행 중에는 취소·다시 확인을 무시', () => {
    expect(run(['open', 'confirm', 'cancel'])).toEqual({ phase: 'busy' })
    expect(run(['open', 'confirm', 'confirm'])).toEqual({ phase: 'busy' })
  })

  it('닫힌 상태에서 확인·결과 이벤트는 무시', () => {
    expect(run(['confirm'])).toEqual({ phase: 'closed' })
    expect(run(['succeeded'])).toEqual({ phase: 'closed' })
  })
})

describe('runLogout', () => {
  it('signOut 성공 → succeeded', async () => {
    expect(await runLogout(async () => {})).toBe('succeeded')
  })
  it('signOut 실패(오프라인 등) → failed', async () => {
    expect(
      await runLogout(async () => {
        throw new Error('Failed to fetch')
      }),
    ).toBe('failed')
  })
})

const noop = () => {}

describe('LogoutDialog (L5)', () => {
  it('role=dialog + 제목 연결, 글자 있는 버튼, 첫 버튼 = 취소', () => {
    const html = renderToStaticMarkup(<LogoutDialog state={{ phase: 'idle' }} onCancel={noop} onConfirm={noop} />)
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    const labelled = html.match(/aria-labelledby="([^"]+)"/)?.[1]
    expect(labelled).toBeTruthy()
    expect(html).toContain(`id="${labelled}"`)
    expect(html).toContain(LOGOUT_TEXT.title)
    expect(html).toContain(LOGOUT_TEXT.body)
    const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
    expect(buttons).toEqual([LOGOUT_TEXT.cancel, LOGOUT_TEXT.confirm])
    expect(html).not.toContain('role="alert"')
  })

  it('진행 중: "로그아웃하는 중…" + 두 버튼 비활성', () => {
    const html = renderToStaticMarkup(<LogoutDialog state={{ phase: 'busy' }} onCancel={noop} onConfirm={noop} />)
    expect(html).toContain(LOGOUT_TEXT.busy)
    expect(html.split('disabled=""').length - 1).toBe(2)
  })

  it('실패: 시트 안 danger 배너', () => {
    const html = renderToStaticMarkup(<LogoutDialog state={{ phase: 'error' }} onCancel={noop} onConfirm={noop} />)
    expect(html).toContain('role="alert"')
    expect(html).toContain(LOGOUT_TEXT.errorTitle)
    expect(html).toContain(LOGOUT_TEXT.errorBody)
  })
})

describe('로그인 화면 "로그아웃했어요" (L3)', () => {
  it('버튼으로 로그아웃했을 때만 보인다', () => {
    expect(renderToStaticMarkup(<LoginScreen signedOut />)).toContain(LOGOUT_TEXT.done)
    expect(renderToStaticMarkup(<LoginScreen />)).not.toContain(LOGOUT_TEXT.done)
  })
})
