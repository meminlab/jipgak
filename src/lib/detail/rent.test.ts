import { describe, expect, it } from 'vitest'
import { formatSignedManwon, formatYieldTenths, LAND_PERMIT_GAP_NOTICE, RENT_DISCLAIMER, rentCardView, type RentStats } from './rent'

const text = (sub: { text: string }[]) => sub.map((s) => s.text).join('')

// QA 표본 R(DB 계산 결과): 전세 61,500·4건·61%·갭 38,500 / 월세 3.3%·3건
const R: RentStats = { jeonsePrice: 61500, jeonseCount: 4, jeonseRatio: 61, jeonseGap: 38500, rentYieldTenths: 33, rentCount: 3 }
const EMPTY: RentStats = { jeonsePrice: null, jeonseCount: null, jeonseRatio: null, jeonseGap: null, rentYieldTenths: null, rentCount: null }

describe('formatYieldTenths (정수 연산)', () => {
  it.each([
    [33, '3.3%'],
    [30, '3.0%'],
    [29, '2.9%'],
    [36, '3.6%'],
    [5, '0.5%'],
    [120, '12.0%'],
  ])('%i → %s', (t, s) => expect(formatYieldTenths(t)).toBe(s))
})

describe('formatSignedManwon', () => {
  it('음수는 formatManwon 과 같은 하이픈(-) 부호만, 색 없음', () => {
    expect(formatSignedManwon(-2500)).toBe('-2,500만')
    expect(formatSignedManwon(-5000)).toBe('-5,000만')
    expect(formatSignedManwon(38500)).toBe('3억 8,500만')
  })
})

describe('rentCardView', () => {
  it('D6-01 표본 R 전세 줄: 금액은 기본 표기(5억 2,000만 형식), 건수는 계산에 쓴 건수', () => {
    const v = rentCardView(R, 3, 'none')
    expect(v.jeonse.value).toBe('6억 1,500만')
    expect(v.jeonse.muted).toBe(false)
    expect(text(v.jeonse.sub)).toBe('전세가율 61% · 갭 3억 8,500만 · 최근 6개월 4건')
    expect(v.jeonse.sub.filter((s) => s.bold).map((s) => s.text)).toEqual(['61%', '3억 8,500만'])
  })

  it('D6-02 표본 R 월세 줄: 3.3%, 3건, 세전·비용 제외', () => {
    const v = rentCardView(R, 3, 'none')
    expect(v.wolse.label).toBe('월세수익률')
    expect(v.wolse.value).toBe('3.3%')
    expect(text(v.wolse.sub)).toBe('최근 6개월 3건 · 세전·비용 제외')
  })

  it('D6-04 마이너스 갭은 - 부호로 보인다(0억 아님)', () => {
    const v = rentCardView({ ...R, jeonsePrice: 61000, jeonseCount: 3, jeonseRatio: 104, jeonseGap: -2500 }, 2, 'none')
    expect(text(v.jeonse.sub)).toBe('전세가율 104% · 갭 -2,500만 · 최근 6개월 3건')
  })

  it('D6-05 전월세 0건: 두 줄 모두 거래 없음 · 최근 6개월 0건(흐림)', () => {
    const v = rentCardView(EMPTY, 5, 'none')
    expect([v.jeonse.value, v.jeonse.muted, text(v.jeonse.sub)]).toEqual(['거래 없음', true, '최근 6개월 0건'])
    expect([v.wolse.value, v.wolse.muted, text(v.wolse.sub)]).toEqual(['거래 없음', true, '최근 6개월 0건'])
  })

  it('J-03 매매 0건: 전세가는 보이고 비율·갭은 미확인, 월세수익률은 미확인', () => {
    const v = rentCardView({ ...EMPTY, jeonsePrice: 62000, jeonseCount: 3 }, 0, 'active')
    expect(v.jeonse.value).toBe('6억 2,000만')
    expect(text(v.jeonse.sub)).toBe('전세가율·갭 미확인(6개월 매매 없음) · 최근 6개월 3건')
    expect([v.wolse.value, v.wolse.muted, text(v.wolse.sub)]).toEqual(['미확인', true, '6개월 매매 없음'])
    expect(v.permitNotice).toBeNull() // 갭 줄이 없으니 토허 안내도 없음(Q7 ①)
  })

  it('J-04 전세 0건·월세 있음 / J-05 월세만 0건', () => {
    const j4 = rentCardView({ ...EMPTY, rentYieldTenths: 30, rentCount: 1 }, 2, 'none')
    expect([j4.jeonse.value, j4.wolse.value]).toEqual(['거래 없음', '3.0%'])
    const j5 = rentCardView({ ...R, rentYieldTenths: null, rentCount: null }, 2, 'none')
    expect([j5.jeonse.value, j5.wolse.value, text(j5.wolse.sub)]).toEqual(['6억 1,500만', '거래 없음', '최근 6개월 0건'])
  })

  it('매매 건수를 아직 모르면(null) 월세 0건은 거래 없음으로 둔다', () => {
    expect(rentCardView(EMPTY, null, 'none').wolse.value).toBe('거래 없음')
  })

  it('고지 문구', () => {
    expect(RENT_DISCLAIMER).toBe('참고용 계산이에요. 실거래 중위값 기준이며 매물 시세와 다를 수 있어요')
  })
})

describe('토허 갭 안내 (BANB-102 G4, QA G-01~G-06)', () => {
  it('G-01 지정 중 → 전세 줄 아래 문구', () => {
    expect(rentCardView(R, 3, 'active').permitNotice).toBe(LAND_PERMIT_GAP_NOTICE)
    expect(LAND_PERMIT_GAP_NOTICE).toBe(
      '토지거래허가구역이라 원칙적으로 2년 실거주해야 해서 갭투자가 어려워요. 실거주 유예 같은 예외는 매수 전 확인하세요.',
    )
  })
  it('G-02 확인 중(기한 지남) → 문구', () => {
    expect(rentCardView(R, 3, 'checking').permitNotice).toBe(LAND_PERMIT_GAP_NOTICE)
  })
  it('G-03·G-04·G-05 해당 없음(규제지역만·시작 전 포함 none) → 없음', () => {
    expect(rentCardView(R, 3, 'none').permitNotice).toBeNull()
  })
  it('G-06 전세 데이터 없음(갭 줄 없음) → 없음', () => {
    expect(rentCardView(EMPTY, 3, 'active').permitNotice).toBeNull()
  })
  it('마이너스 갭이어도 갭이 보이면 문구', () => {
    expect(rentCardView({ ...R, jeonseGap: -100, jeonseRatio: 100 }, 1, 'active').permitNotice).toBe(LAND_PERMIT_GAP_NOTICE)
  })
})
