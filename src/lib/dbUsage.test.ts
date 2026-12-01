import { describe, expect, it } from 'vitest'
import { dbUsageView } from './dbUsage'

const MB = 1_000_000
const AT = '2026-12-01T06:10:00+09:00'

describe('dbUsageView (BANB-71 용량 표시)', () => {
  it('운영 ops_metrics 값을 정수 MB 로 보여준다', () => {
    const v = dbUsageView(83 * MB + 400_000, AT)
    expect(v.mb).toBe(83)
    expect(v.level).toBe('ok')
    expect(v.message).toBeNull()
    expect(v.percent).toBeCloseTo(16.68, 1)
  })

  it('10진 MB(Q17): 350,000,000 바이트는 정상, 350,000,001 바이트부터 경고', () => {
    const at = dbUsageView(350_000_000, AT)
    expect(at.level).toBe('ok')
    expect(at.mb).toBe(350)
    expect(at.percent).toBe(70)
    const v = dbUsageView(350_000_001, AT)
    expect(v.level).toBe('warn')
    expect(v.message).toContain('70%를 넘었어요')
    // 예전 1024 단위에서 경고가 빠지던 구간(350MiB 미만)도 경고
    expect(dbUsageView(367_001_599, AT).level).toBe('warn')
  })

  it('450,000,000 바이트는 경고, 450,000,001 바이트부터 위험, 한도를 넘어도 막대는 100%', () => {
    expect(dbUsageView(450_000_000, AT).level).toBe('warn')
    expect(dbUsageView(450_000_001, AT).level).toBe('danger')
    expect(dbUsageView(450_000_001, AT).message).toContain('90%')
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
