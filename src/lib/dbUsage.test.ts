import { describe, expect, it } from 'vitest'
import { dbUsageView } from './dbUsage'

const MB = 1024 * 1024
const AT = '2026-12-01T06:10:00+09:00'

describe('dbUsageView (BANB-71 용량 표시)', () => {
  it('운영 ops_metrics 값을 정수 MB 로 보여준다', () => {
    const v = dbUsageView(83 * MB + 400 * 1024, AT)
    expect(v.mb).toBe(83)
    expect(v.level).toBe('ok')
    expect(v.message).toBeNull()
    expect(v.percent).toBeCloseTo(16.68, 1)
  })

  it('350MB 미만은 정상, 350MB 부터 경고', () => {
    expect(dbUsageView(350 * MB - 1, AT).level).toBe('ok')
    const v = dbUsageView(350 * MB, AT)
    expect(v.level).toBe('warn')
    expect(v.message).toContain('70%를 넘었어요')
    expect(v.percent).toBe(70)
  })

  it('450MB 부터 위험, 한도를 넘어도 막대는 100%', () => {
    expect(dbUsageView(450 * MB, AT).level).toBe('danger')
    expect(dbUsageView(450 * MB, AT).message).toContain('90%')
    expect(dbUsageView(620 * MB, AT).percent).toBe(100)
  })

  it('기록 시각을 기기 시간대로 표시', () => {
    const d = new Date(AT)
    const p = (n: number) => String(n).padStart(2, '0')
    expect(dbUsageView(MB, AT).recordedLabel).toBe(
      `마지막 기록 ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`,
    )
  })
})
