import { describe, expect, it } from 'vitest'
import { linePlan, trimLeadingEmpty, type ChartPoint } from '../detail/chart'
import { monthlySeries, rangeStartYm, type Trade } from '../detail/stats'
import { basisM2, compareDomain, compareSeries, defaultSelected, perPyeong, priceBasis, valueKindOf, valueLine, type HalfIn, type SeriesColumn } from './chart'

const TODAY = '2026-12-03'
const t = (date: string, price: number, isCancelled = false): Trade => ({ date, price, floor: 5, isDirect: false, isCancelled, dong: null })

/** QA 표본 열 A(공급 111.52㎡ · 전용 84.80㎡) — 2026년 거래 */
const A: Trade[] = [
  t('2026-03-05', 100000),
  t('2026-03-20', 104000),
  t('2026-05-02', 98000),
  t('2026-05-10', 99000),
  t('2026-05-11', 101000),
  t('2026-05-12', 50000, true),
  t('2026-06-01', 100001),
  t('2026-06-02', 100002),
]
const col = (trades: Trade[] | null, halves: HalfIn[] | null = null, areaM2 = 111.52): SeriesColumn => ({ trades, halves, areaM2 })
const idx = (labels: string[], label: string) => labels.indexOf(label)

describe('겹친 차트 월별 값 (QA CC)', () => {
  it('CC-01 표본 A 1년: 03=102,000, 04 빈 점, 05=99,333(평균·해제 제외), 06=100,002(반올림), 04를 건너 이어짐', () => {
    const s = compareSeries([col(A)], 12, TODAY, 'price')
    const v = s.values[0]
    const at = (m: number) => v[idx(s.labels, `2026년 ${m}월`)]
    expect(at(3)).toBe(102000)
    expect(at(4)).toBeNull()
    expect(at(5)).toBe(99333)
    expect(at(6)).toBe(100002)
    const plan = valueLine(v, s.partial)
    expect(plan.solid.map((i) => s.labels[i])).toEqual(['2026년 3월', '2026년 5월', '2026년 6월'])
    expect(plan.dashed).toEqual([])
  })

  it('CC-02 상세 월별 차트(monthlySeries 평균 → linePlan)와 점·선이 같음 — 1·3·7년', () => {
    for (const months of [12, 36, 84] as const) {
      const s = compareSeries([col(A)], months, TODAY, 'price')
      const detail = monthlySeries(A, rangeStartYm(TODAY, months), TODAY.slice(0, 7), TODAY)
      expect(s.values[0]).toEqual(detail.map((m) => m.stats?.mean ?? null))
      expect(s.partial).toEqual(detail.map((m) => m.reporting))
      const pts: ChartPoint[] = detail.map((m) => ({
        label: m.ym,
        count: m.stats?.count ?? 0,
        min: m.stats?.min ?? null,
        max: m.stats?.max ?? null,
        value: m.stats?.mean ?? null,
        partial: m.reporting,
      }))
      expect(valueLine(s.values[0], s.partial)).toEqual(linePlan(pts))
    }
  })

  it('CC-03 열마다 거래 월이 달라도 같은 월 축', () => {
    const B = [t('2026-04-15', 70000)]
    const s = compareSeries([col(A), col(B)], 12, TODAY, 'price')
    expect(s.values[0].length).toBe(s.values[1].length)
    const apr = idx(s.labels, '2026년 4월')
    expect(s.values[0][apr]).toBeNull()
    expect(s.values[1][apr]).toBe(70000)
    expect(valueLine(s.values[1], s.partial)).toMatchObject({ solid: [apr], single: apr })
  })

  it('CC-05 1년 안에 거래 없는 열은 값이 모두 null, 다른 열은 그대로', () => {
    const s = compareSeries([col([t('2019-01-01', 50000)]), col(A)], 12, TODAY, 'price')
    expect(s.values[0].every((v) => v === null)).toBe(true)
    expect(s.values[1].some((v) => v !== null)).toBe(true)
  })

  it('아직 못 읽은 열(null)도 축 길이를 맞춘다', () => {
    const s = compareSeries([col(null), col(A)], 12, TODAY, 'price')
    expect(s.values[0]).toHaveLength(12)
    expect(s.values[0].every((v) => v === null)).toBe(true)
  })

  it('집계 중 달(최근 30일)은 상세와 같이 partial', () => {
    const s = compareSeries([col(A)], 12, TODAY, 'price')
    expect(s.partial[s.partial.length - 1]).toBe(true)
    expect(s.partial[0]).toBe(false)
  })
})

describe('겹친 차트 전체(반기) (QA CC-04)', () => {
  const h = (half: number, count: number, medianPrice: number | null, inProgress = false): HalfIn => ({ half, count, medianPrice, inProgress })
  // 2008 상반기 = 4, 2015 상반기 = 18
  const HA = [h(0, 0, null), h(1, 0, null), h(2, 0, null), h(3, 0, null), h(4, 3, 50000), h(5, 0, null), h(6, 2, 52000)]
  const HB = [...Array.from({ length: 18 }, (_, i) => h(i, 0, null)), h(18, 4, 80000), h(19, 1, 81000, true)]

  it('가로축 = 가장 이른 열의 첫 거래 반기(2008 상반기)부터, 늦은 열은 그 전 빈칸', () => {
    const s = compareSeries([col(null, HA), col(null, HB)], 'all', TODAY, 'price')
    expect(s.labels[0]).toBe('2008 상반기')
    expect(s.labels[s.labels.length - 1]).toBe('2015 하반기')
    expect(s.values[0][0]).toBe(50000)
    expect(s.values[0][1]).toBeNull() // 2008 하반기 거래 없음 → 값 없음, 선은 건너 이어짐
    expect(valueLine(s.values[0], s.partial).solid).toEqual([0, 2])
    expect(s.values[1][idx(s.labels, '2015 상반기')]).toBe(80000)
    expect(s.values[1].slice(0, idx(s.labels, '2015 상반기')).every((v) => v === null)).toBe(true)
    expect(s.partial[s.partial.length - 1]).toBe(true) // 진행 중 반기
  })

  it('열 하나면 상세 장기 차트(trimLeadingEmpty)와 같은 점', () => {
    const s = compareSeries([col(null, HA)], 'all', TODAY, 'price')
    expect(s.values[0]).toEqual(trimLeadingEmpty(HA).map((p) => (p.count > 0 ? p.medianPrice : null)))
  })

  it('반기 요약이 없으면 빈 축', () => {
    expect(compareSeries([col(null, []), col(null, null)], 'all', TODAY, 'price').labels).toEqual([])
  })
})

describe('평당가 기준 전환 (QA CC-P)', () => {
  const SA = { exclusiveArea: 84.8, supplyArea: 111.52 }
  const SB = { exclusiveArea: 59.92, supplyArea: 82.6 }
  const SC = { exclusiveArea: 84.97, supplyArea: null }

  it('CP-01 모두 공급 있음 → 공급 기준. 102,000 ÷ 33.73평 → 3,023(정확값, 만원 미만 내림)', () => {
    expect(priceBasis([SA, SB])).toBe('supply')
    expect(perPyeong(102000, basisM2(SA, 'supply'))).toBe(3023)
  })

  it('CP-02 하나라도 공급 없음 → 모두 전용 기준(A 도 전용평)', () => {
    const basis = priceBasis([SA, SC])
    expect(basis).toBe('exclusive')
    expect(basisM2(SA, basis)).toBe(84.8)
    // 102,000 ÷ (84.80 ÷ 3.3058 = 25.652…) = 3,976.2 → 3,976
    expect(perPyeong(102000, basisM2(SA, basis))).toBe(3976)
  })

  it('CP-03 공급 없는 열을 빼면 다시 공급 기준', () => expect(priceBasis([SA])).toBe('supply'))
  it('CP-04 공급 없는 열 하나만 → 전용', () => expect(priceBasis([SC])).toBe('exclusive'))

  it('차트 평당가 = 월 평균 ÷ 기준평, 가격 모드 값은 그대로(CP-05)', () => {
    const s = compareSeries([col(A, null, 111.52)], 12, TODAY, 'perPyeong')
    expect(s.values[0][idx(s.labels, '2026년 3월')]).toBe(3023)
    const p = compareSeries([col(A, null, 111.52)], 12, TODAY, 'price')
    expect(p.values[0][idx(p.labels, '2026년 3월')]).toBe(102000)
  })

  it('정수 경계에서 1 작아지지 않음', () => {
    // 33.058㎡ = 정확히 10평 → 100,000 ÷ 10 = 10,000
    expect(perPyeong(100000, 33.058)).toBe(10000)
  })
})

describe('값 종류·선 계획', () => {
  it('1·3·7년 = 평균, 전체 = 중앙값(상세 차트와 같은 낱말)', () => {
    expect(([12, 36, 84] as const).map(valueKindOf)).toEqual(['mean', 'mean', 'mean'])
    expect(valueKindOf('all')).toBe('median')
  })
  it('집계 중 점으로 가는 마지막 마디만 점선, 빈 점은 건넌다', () => {
    const plan = valueLine([100, null, 120, null, 130], [false, false, false, false, true])
    expect(plan.solid).toEqual([0, 2])
    expect(plan.dashed).toEqual([2, 4])
    expect(plan.single).toBeNull()
  })
})

describe('세로축·처음 선택', () => {
  it('값이 없으면 domain 없음', () => expect(compareDomain([[null, null]])).toBeNull())
  it('모든 열 값을 담는다', () => {
    const d = compareDomain([[100, null], [null, 200]])!
    expect(d.domain[0]).toBeLessThanOrEqual(100)
    expect(d.domain[1]).toBeGreaterThanOrEqual(200)
  })
  it('처음 선택 = 어느 열이든 값이 있는 마지막 점', () => {
    expect(defaultSelected({ labels: ['a', 'b', 'c'], partial: [false, false, false], values: [[1, null, null], [null, 2, null]], ticks: [] })).toBe(1)
  })
})
