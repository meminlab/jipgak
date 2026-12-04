import { describe, expect, it } from 'vitest'
import { areaLabel } from './area'
import {
  addMonths,
  changeTenths,
  formatChange,
  halfFromMonths,
  halfLabel,
  halfOf,
  isReporting,
  latestValid,
  mean,
  median,
  monthlySeries,
  rangeStartYm,
  recentRange,
  sixMonthStart,
  type Trade,
} from './stats'

const t = (date: string, price: number, extra: Partial<Trade> = {}): Trade => ({
  date,
  price,
  floor: 5,
  isDirect: false,
  isCancelled: false,
  dong: null,
  ...extra,
})

describe('6개월·집계 중 (Q16)', () => {
  it('6개월 전 같은 날, 없으면 말일', () => {
    expect(sixMonthStart('2026-12-01')).toBe('2026-06-01')
    expect(sixMonthStart('2026-08-31')).toBe('2026-02-28')
    expect(sixMonthStart('2028-08-31')).toBe('2028-02-29')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
  })

  it('D-08 최근 6개월 9억·9억 5,000만·9억 2,000만 → 9억 ~ 9억 5,000만', () => {
    const r = recentRange(
      [t('2026-06-02', 90000), t('2026-09-01', 95000), t('2026-11-20', 92000), t('2026-05-31', 50000)],
      '2026-12-01',
    )
    expect(r).toEqual({ count: 3, min: 90000, max: 95000, median: 92000 })
  })

  // BANB-76: 경계일(6개월 전 같은 날)은 제외 — DB refresh_6m_window(contract_date > today − 6 months)와 같은 구간
  it('B-02 today 2026-12-02: 06-02 거래는 제외, 06-03 은 포함', () => {
    expect(recentRange([t('2026-06-02', 50000)], '2026-12-02')).toBeNull()
    expect(recentRange([t('2026-06-02', 50000), t('2026-06-03', 90000)], '2026-12-02')).toEqual({
      count: 1,
      min: 90000,
      max: 90000,
      median: 90000,
    })
  })

  it('B-03 월말: today 2026-08-31 → 경계 02-28 제외, 03-01 포함', () => {
    expect(recentRange([t('2026-02-28', 50000)], '2026-08-31')).toBeNull()
    expect(recentRange([t('2026-02-28', 50000), t('2026-03-01', 70000)], '2026-08-31')?.min).toBe(70000)
  })

  it('D-09 해제 거래는 구간에서 제외', () => {
    const r = recentRange([t('2026-10-01', 90000), t('2026-10-02', 99000, { isCancelled: true })], '2026-12-01')
    expect(r?.max).toBe(90000)
  })

  it('D-10 6개월 안 거래 없음 → null', () => {
    expect(recentRange([t('2025-03-10', 90000)], '2026-12-01')).toBeNull()
  })

  it('집계 중 = 오늘 − 계약일 ≤ 30일', () => {
    expect(isReporting('2026-11-01', '2026-12-01')).toBe(true)
    expect(isReporting('2026-10-31', '2026-12-01')).toBe(false)
    expect(isReporting('2026-12-01', '2026-12-01')).toBe(true)
  })

  it('D-31 최근 1건이 해제면 직전 유효 거래', () => {
    const l = latestValid([t('2026-11-01', 90000, { isCancelled: true }), t('2026-10-01', 88000)])
    expect(l?.price).toBe(88000)
    expect(latestValid([])).toBeNull()
  })
})

describe('대비 % (Q18·Q19, D-32~38)', () => {
  const pct = (cur: number, peak: number) => formatChange(changeTenths(cur, peak))
  it.each([
    [90000, 120000, '−25.0%'], // D-32
    [100000, 110000, '−9.1%'], // D-33
    [90000, 80000, '+12.5%'], // D-34
    [100000, 100000, '0.0%'], // D-35
    [39980, 40000, '−0.1%'], // D-36 정확히 −0.05
    [40020, 40000, '+0.1%'], // D-37 정확히 +0.05
    [39990, 40000, '0.0%'], // D-38 −0.025 → "−0.0%" 금지
    [87000, 102000, '−14.7%'],
  ])('현재가 %i / 고점 %i → %s', (cur, peak, want) => {
    expect(pct(cur, peak)).toBe(want)
  })

  it('D-28·29·30 고점 또는 현재가가 없으면 "–"', () => {
    expect(formatChange(changeTenths(90000, null))).toBe('–')
    expect(formatChange(changeTenths(null, 90000))).toBe('–')
  })
})

describe('중앙값 (Q21, D-51·52)', () => {
  it('홀수', () => expect(median([120000, 90000, 100000])).toBe(100000))
  it('짝수 → 가운데 두 값 평균', () => expect(median([90000, 100000, 110000, 120000])).toBe(105000))
  it('만원 미만 내림', () => expect(median([90000, 90001])).toBe(90000))
})

describe('월별 집계·반기 값 맞춤', () => {
  const trades = [
    t('2013-06-30', 50000),
    t('2013-07-01', 52000),
    t('2024-01-05', 90000),
    t('2024-01-20', 95000),
    t('2024-03-02', 88000),
    t('2024-06-30', 99000, { isCancelled: true }),
    t('2024-07-01', 97000),
  ]

  it('D-53 반기 경계', () => {
    expect(halfOf('2013-06')).toBe(14)
    expect(halfOf('2013-07')).toBe(15)
    expect(halfLabel(14)).toBe('2013 상반기')
    expect(halfLabel(41)).toBe('2026 하반기')
  })

  it('빈 달은 stats null(0으로 그리지 않음), 해제 제외', () => {
    const s = monthlySeries(trades, '2024-01', '2024-07', '2026-12-01')
    expect(s.map((p) => p.ym)).toEqual(['2024-01', '2024-02', '2024-03', '2024-04', '2024-05', '2024-06', '2024-07'])
    expect(s[0].stats).toEqual({ count: 2, min: 90000, max: 95000, median: 92500, mean: 92500 })
    expect(s[1].stats).toBeNull()
    expect(s[5].stats).toBeNull() // 해제만 있던 달
  })

  it('D-62 월별 6개월 합 = 반기 최고·최저·건수', () => {
    const s = monthlySeries(trades, '2024-01', '2024-12', '2026-12-01')
    expect(halfFromMonths(s, halfOf('2024-01'))).toEqual({ count: 3, min: 88000, max: 95000 })
    expect(halfFromMonths(s, halfOf('2024-07'))).toEqual({ count: 1, min: 97000, max: 97000 })
  })

  it('집계 중인 달 표시(그달 말일이 30일 안)', () => {
    const s = monthlySeries([], '2026-09', '2026-12', '2026-12-01')
    expect(s.map((p) => p.reporting)).toEqual([false, false, true, true])
  })

  it('범위 시작 월', () => {
    expect(rangeStartYm('2026-12-01', 12)).toBe('2026-01')
    expect(rangeStartYm('2026-12-01', 84)).toBe('2020-01')
  })
})

describe('평형 표기 (D-04~06)', () => {
  it('D-04 공급 112.40 → 34평, 출처 대장', () => {
    const l = areaLabel({ exclusiveArea: 84.8, supplyArea: 112.4, supplySource: 'ledger' })
    expect(l.title).toBe('34평')
    expect(l.sub).toBe('전용 84.80㎡ · 공급 112.40㎡')
    expect(l.source).toBe('대장')
  })

  it('D-05 114.05 → 34평 / 114.06 → 35평', () => {
    expect(areaLabel({ exclusiveArea: 84, supplyArea: 114.05, supplySource: 'ledger' }).title).toBe('34평')
    expect(areaLabel({ exclusiveArea: 84, supplyArea: 114.06, supplySource: 'ledger' }).title).toBe('35평')
  })

  it('D-06 공급 없음 → "전용 84.97㎡(전용 26평)"', () => {
    const l = areaLabel({ exclusiveArea: 84.97, supplyArea: null, supplySource: 'not_found' })
    expect(l.full).toBe('전용 84.97㎡(전용 26평)')
    expect(l.source).toBe('공급 미확인')
  })

  it('조회 전이고 조회 중이면 "확인 중"', () => {
    expect(areaLabel({ exclusiveArea: 59.9, supplyArea: null, supplySource: null }, true).source).toBe('확인 중')
    expect(areaLabel({ exclusiveArea: 59.9, supplyArea: null, supplySource: 'not_found' }, true).source).toBe('공급 미확인')
  })
})

// BANB-117 R3: 월별 평균 = 해제 제외 유효 거래 가격의 산술 평균, 만원 미만 반올림(.5 올림). QA tc-price-chart-v1 A절 손계산
describe('월별 평균 (BANB-117 A절)', () => {
  it('A-01~A-07 손계산', () => {
    expect(mean([52000, 51000, 53000, 53200])).toBe(52300) // 209200 ÷ 4
    expect(mean([49000])).toBe(49000)
    expect(mean([50000, 50001])).toBe(50001) // 50000.5 → 올림
    expect(mean([50000, 50000, 50001])).toBe(50000) // .33 → 내림
    expect(mean([50000, 50001, 50001])).toBe(50001) // .67 → 올림
    expect(mean([30000, 50000, 52000])).toBe(44000) // 중앙값이면 50000
    expect(mean([99999, 100000, 100002])).toBe(100000)
  })
  it('A-11 빈 배열은 null', () => {
    expect(mean([])).toBeNull()
  })
  it('A-08·A-09·A-10·A-12 해제 제외, 해제만 있으면 거래 없음, 달마다 따로, 건수·최저·최고는 그대로', () => {
    const s = monthlySeries(
      [
        t('2026-05-03', 52000),
        t('2026-05-20', 52000),
        t('2026-05-21', 90000, { isCancelled: true }),
        t('2026-06-02', 30000, { isCancelled: true }),
        t('2026-07-01', 40000),
        t('2026-07-02', 41001),
      ],
      '2026-05',
      '2026-07',
      '2026-12-04',
    )
    expect(s[0].stats).toEqual({ count: 2, min: 52000, max: 52000, median: 52000, mean: 52000 })
    expect(s[1].stats).toBeNull()
    expect(s[2].stats).toEqual({ count: 2, min: 40000, max: 41001, median: 40500, mean: 40501 })
  })
})
