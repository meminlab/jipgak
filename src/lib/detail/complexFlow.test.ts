import { describe, expect, it } from 'vitest'
import {
  areaTradeCounts,
  complexBasis,
  complexMonthlySeries,
  defaultAreaId,
  rareAreaHint,
  rareHintTarget,
  type ComplexArea,
  type ComplexTrade,
} from './complexFlow'

const tr = (areaTypeId: number, date: string, price: number, isCancelled = false): ComplexTrade => ({ areaTypeId, date, price, isCancelled })

describe('기본 평형 = 최근 7년 거래 최다 (BANB-124 1)', () => {
  const areas = [
    { id: 1, latestDate: '2026-10-01' },
    { id: 2, latestDate: '2026-11-20' },
    { id: 3, latestDate: null },
  ]

  it('D-01 건수가 가장 많은 평형(최근 거래 평형이 아니어도)', () => {
    expect(defaultAreaId(areas, new Map([[1, 5], [2, 3]]))).toBe(1)
  })

  it('D-02·D-03 동률이면 최근 거래일이 늦은 쪽(같은 달이면 날짜로)', () => {
    expect(defaultAreaId(areas, new Map([[1, 3], [2, 3]]))).toBe(2)
    expect(defaultAreaId([{ id: 1, latestDate: '2026-11-21' }, ...areas.slice(1)], new Map([[1, 3], [2, 3]]))).toBe(1)
  })

  it('D-04 모두 0건이면 지금 규칙(최근 거래 평형), 조회 실패(null)도 같음', () => {
    expect(defaultAreaId(areas, new Map())).toBe(2)
    expect(defaultAreaId(areas, new Map([[1, 0], [2, 0]]))).toBe(2)
    expect(defaultAreaId(areas, null)).toBe(2)
  })

  it('D-07·D-08 거래가 아예 없는 단지면 첫 평형, 평형이 없으면 null', () => {
    expect(defaultAreaId([{ id: 7, latestDate: null }, { id: 8, latestDate: null }], new Map())).toBe(7)
    expect(defaultAreaId([], new Map())).toBeNull()
  })

  it('D-10·D-11 직접 고른 평형(내 단지·비교)은 건수와 상관없이 유지, 이 단지 평형이 아니면 무시', () => {
    expect(defaultAreaId(areas, new Map([[1, 9], [2, 1]]), 2)).toBe(2)
    expect(defaultAreaId(areas, new Map([[1, 9], [2, 1]]), 99)).toBe(1)
    expect(defaultAreaId(areas, new Map([[1, 9]]), null)).toBe(1)
  })

  it('D-06 7년 탭 시작 달 이전 거래는 세지 않는다(아카이브 연 단위 잔여분)', () => {
    // 오늘 2027-01-15 → 7년 탭 시작 2020-02. 2020-01 거래 3건은 빼고 센다
    const trades = [tr(1, '2020-01-10', 1), tr(1, '2020-01-20', 1), tr(1, '2020-01-25', 1), tr(2, '2020-02-01', 1), tr(2, '2024-05-01', 1)]
    const counts = areaTradeCounts(trades, '2020-02')
    expect(counts.get(1)).toBeUndefined()
    expect(counts.get(2)).toBe(2)
    expect(defaultAreaId(areas, counts)).toBe(2)
    expect(areaTradeCounts(trades).get(1)).toBe(3)
  })

  it('D-05 건수는 해제 거래를 뺀다', () => {
    const counts = areaTradeCounts([tr(1, '2026-01-01', 1), tr(1, '2026-01-02', 1, true), tr(1, '2026-01-03', 1, true), tr(2, '2026-01-01', 1), tr(2, '2026-02-01', 1)])
    expect(counts.get(1)).toBe(1)
    expect(counts.get(2)).toBe(2)
    expect(defaultAreaId(areas, counts)).toBe(2)
  })
})

describe('단지 전체 평당가 월 평균 (BANB-124 2) — 손계산', () => {
  // 공급 33.058㎡ = 10평, 66.116㎡ = 20평 → 평당가 = 가격 ÷ 10 / ÷ 20
  const areas: ComplexArea[] = [
    { id: 1, exclusiveArea: 26.4464, supplyArea: 33.058 }, // 전용 8평
    { id: 2, exclusiveArea: 52.8928, supplyArea: 66.116 }, // 전용 16평
    { id: 3, exclusiveArea: 39.6696, supplyArea: null }, // 전용 12평, 공급 미확인
  ]
  const today = '2026-12-04'

  it('공급 기준: 그 달 모든 평형 거래 평당가의 평균, 해제 제외', () => {
    const { basis, months } = complexMonthlySeries(
      [tr(1, '2026-03-05', 30000), tr(2, '2026-03-20', 50000), tr(2, '2026-03-21', 90000, true), tr(1, '2026-05-01', 32000)],
      areas.slice(0, 2),
      '2026-01',
      '2026-12',
      today,
    )
    expect(basis).toBe('supply')
    const mar = months.find((m) => m.ym === '2026-03')!
    // (3,000 + 2,500) ÷ 2 = 2,750 — 해제 9억은 빠짐
    expect(mar).toMatchObject({ count: 2, mean: 2750, min: 2500, max: 3000 })
    expect(months.find((m) => m.ym === '2026-05')).toMatchObject({ count: 1, mean: 3200 })
    expect(months.find((m) => m.ym === '2026-04')).toMatchObject({ count: 0, mean: null })
    expect(months).toHaveLength(12)
  })

  it('만원 반올림(.5 올림)', () => {
    // 3,000 + 2,500.5 → 2,750.25 → 2,750 / 3,001 + 2,500 → 2,750.5 → 2,751
    const a = complexMonthlySeries([tr(1, '2026-03-05', 30000), tr(2, '2026-03-20', 50010)], areas.slice(0, 2), '2026-03', '2026-03', today)
    expect(a.months[0].mean).toBe(2750)
    const b = complexMonthlySeries([tr(1, '2026-03-05', 30010), tr(2, '2026-03-20', 50000)], areas.slice(0, 2), '2026-03', '2026-03', today)
    expect(b.months[0].mean).toBe(2751)
  })

  it('공급면적 없는 평형에 거래가 있으면 전부 전용 기준', () => {
    const { basis, months } = complexMonthlySeries(
      [tr(1, '2026-03-05', 30000), tr(3, '2026-03-06', 36000)],
      areas,
      '2026-03',
      '2026-03',
      today,
    )
    expect(basis).toBe('exclusive')
    // 30,000 ÷ 8평 = 3,750 / 36,000 ÷ 12평 = 3,000 → 평균 3,375
    expect(months[0]).toMatchObject({ count: 2, mean: 3375, min: 3000, max: 3750 })
  })

  it('W-07 공급 없는 평형에 거래가 한 건도 없어도 전용 기준(기준은 단지 모든 평형으로 정함)', () => {
    const { basis, months } = complexMonthlySeries([tr(1, '2026-03-05', 30000)], areas, '2026-03', '2026-03', today)
    expect(basis).toBe('exclusive')
    expect(months[0].mean).toBe(3750) // 30,000 ÷ 전용 8평
    expect(complexBasis(areas.slice(0, 2))).toBe('supply')
  })

  it('W-08 공급 지연 수집으로 공급이 생기면 다시 읽은 평형 목록으로 공급 기준', () => {
    expect(complexBasis([...areas.slice(0, 2), { ...areas[2], supplyArea: 49.587 }])).toBe('supply')
  })

  it('최근 1개월은 집계 중(월별 차트와 같은 규칙), 평형 목록에 없는 거래는 뺀다', () => {
    const { months } = complexMonthlySeries([tr(1, '2026-11-20', 30000), tr(99, '2026-11-21', 99999)], areas.slice(0, 2), '2026-10', '2026-12', today)
    expect(months.map((m) => m.reporting)).toEqual([false, true, true])
    expect(months[1]).toMatchObject({ count: 1, mean: 3000 })
  })
})

describe('거래 드문 평형 안내 (BANB-124 3)', () => {
  it('1·2건이면 한 줄, 0건·3건 이상이면 없음', () => {
    expect(rareAreaHint(1, 84)).toBe('이 평형은 최근 7년 거래 1건이에요')
    expect(rareAreaHint(2, 84)).toBe('이 평형은 최근 7년 거래 2건이에요')
    expect(rareAreaHint(3, 84)).toBeNull()
    expect(rareAreaHint(0, 84)).toBeNull()
  })

  it('기간에 맞춘 문구(1년·3년·7년·전체 = 2006년 이후)', () => {
    expect(rareAreaHint(2, 12)).toBe('이 평형은 최근 1년 거래 2건이에요')
    expect(rareAreaHint(1, 36)).toBe('이 평형은 최근 3년 거래 1건이에요')
    expect(rareAreaHint(2, 'all')).toBe('이 평형은 2006년 이후 거래 2건이에요')
  })

  it('`단지 전체 보기`: 보기 = 단지 전체, 전체 탭이면 7년 탭으로', () => {
    expect(rareHintTarget(12)).toEqual({ view: 'complex', period: 12 })
    expect(rareHintTarget(84)).toEqual({ view: 'complex', period: 84 })
    expect(rareHintTarget('all')).toEqual({ view: 'complex', period: 84 })
  })
})

describe('QA BANB-122 W-V 손계산 그대로', () => {
  // X: 전용 84.97 · 공급 112.4 / Y: 전용 59.92 · 공급 80.0 / Z: 전용 49.5 · 공급 없음
  const X = { id: 1, exclusiveArea: 84.97, supplyArea: 112.4 }
  const Y = { id: 2, exclusiveArea: 59.92, supplyArea: 80.0 }
  const Z = { id: 3, exclusiveArea: 49.5, supplyArea: null }
  const mar = [tr(1, '2025-03-02', 100000), tr(1, '2025-03-10', 102000), tr(2, '2025-03-20', 70000)]
  const one = (trades: ComplexTrade[], areas: ComplexArea[]) => complexMonthlySeries(trades, areas, '2025-03', '2025-03', '2026-12-04')

  it('W-01 거래별 소수 유지 → 평균 → 한 번 반올림 = 2,945(2,944 아님)', () => {
    expect(one(mar, [X, Y]).months[0]).toMatchObject({ mean: 2945, count: 3 })
  })
  it('W-02 해제 15억 추가 → 2,945, 3건', () => {
    expect(one([...mar, tr(1, '2025-03-25', 150000, true)], [X, Y]).months[0]).toMatchObject({ mean: 2945, count: 3 })
  })
  it('W-03 Y 1건 70,000 → 2,893', () => {
    expect(one([tr(2, '2025-03-20', 70000)], [X, Y]).months[0].mean).toBe(2893)
  })
  it('W-04 .5 경계(6.6116㎡ = 2평, 10,001 → 5,000.5) → 5,001', () => {
    expect(one([tr(9, '2025-03-01', 10001)], [{ id: 9, exclusiveArea: 6.6116, supplyArea: 6.6116 }]).months[0].mean).toBe(5001)
  })
  it('W-05 해제만 있는 달 → 거래 없음', () => {
    expect(one([tr(1, '2025-03-02', 100000, true)], [X, Y]).months[0]).toMatchObject({ mean: null, count: 0 })
  })
  it('W-06 Z(공급 없음) 추가 → 전용 기준 3,907', () => {
    const r = one(mar, [X, Y, Z])
    expect(r.basis).toBe('exclusive')
    expect(r.months[0].mean).toBe(3907)
  })
})
