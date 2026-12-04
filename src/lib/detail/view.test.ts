/**
 * 단지 상세 C안(BANB-82) 표시 규칙 — QA 케이스 BANB-83(H·L·I·G 일부)을 ID 그대로 재현한다.
 * 표본 단지 X: 59㎡ 최근 7억 / 84㎡ 최근 12억 / 1,230세대 · 12개동. 금액 단위 만원.
 */
import { describe, expect, it } from 'vitest'
import { seedPolicy } from '../calc/__fixtures__/seedPolicy'
import { computeNeed, displayBalance, type BuyerProfile } from '../calc/engine'
import type { Region } from '../calc/policy'
import { DETAIL_COLUMNS } from '../repo'
import type { Trade } from './stats'
import {
  balanceText,
  CONTENT_TABS,
  DEFAULT_PERIOD,
  DEFAULT_TAB,
  headBalance,
  headCaption,
  householdsAndBuildings,
  infoRows,
  PERIODS,
  priceSummary,
  tradeRows,
  type InfoInput,
} from './view'

const TODAY = '2026-12-03'
const policy = seedPolicy()
const BUNDANG: Region = { isCapital: true, isRegulated: false }

function profile(over: Partial<BuyerProfile> = {}): BuyerProfile {
  return {
    seedMoney: 50000,
    annualIncome: 10000,
    existingAnnualDebt: 0,
    houseCount: 0,
    isFirstTimeBuyer: false,
    interestRatePct: 4.0,
    loanTermYears: 30,
    lenderType: 'bank',
    includeMovingCost: false,
    movingCost: 0,
    ...over,
  }
}

const X: InfoInput = {
  sidoName: '경기도',
  sigunguName: '분당구',
  umdName: '정자동',
  jibun: '123',
  approvedOn: '2009-06-15',
  buildYear: 2009,
  households: 1230,
  buildings: 12,
  hallwayType: '계단식',
  heatingType: '지역난방',
  parkingSpaces: 1476,
  builder: '○○건설',
  matchStatus: 'matched_jibun',
  floorAreaRatio: null,
  buildingCoverageRatio: null,
  ratioCheckedAt: null,
  householdsFrom: 'kapt',
  parkingFrom: 'kapt',
}

const t = (date: string, price: number, over: Partial<Trade> = {}): Trade => ({
  date,
  price,
  floor: 5,
  isDirect: false,
  isCancelled: false,
  dong: '101',
  ...over,
})

describe('H. 머리', () => {
  it('H-01 캡션 `시군구 동 · N년차 · N세대`', () => {
    expect(headCaption(X, 2026)).toBe('분당구 정자동 · 18년차 · 1,230세대')
  })

  it('H-07 세대수 null 이면 뒤 `·` 없이 생략', () => {
    expect(headCaption({ ...X, households: null }, 2026)).toBe('분당구 정자동 · 18년차')
    expect(headCaption({ ...X, approvedOn: null, buildYear: null, households: null }, 2026)).toBe('분당구 정자동')
  })

  it('H-01·H-02 알약 = 살 각 탭과 같은 계산(computeNeed 최근 1건)', () => {
    const p = profile()
    const hb = headBalance({ latestPrice: 120000, exclusiveArea: 84.8, policy, region: BUNDANG, profile: p })
    const need = computeNeed(policy, p, BUNDANG, 120000, 84.8)
    expect(hb).toEqual({ kind: 'balance', balance: displayBalance(need.balanceWon!) })
  })

  it('H-02 필요 자금 = 종잣돈이면 여유 0원, 1만원 많으면 1만 부족', () => {
    const p = profile()
    const need = computeNeed(policy, p, BUNDANG, 70000, 59.9)
    const exact = Math.ceil(need.needWon / 10000)
    // 종잣돈을 필요 자금(만원 올림)과 같게: 원 단위 반올림 차이 때문에 여유 0원 또는 1만 미만 → "0원 여유"
    const zero = headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy, region: BUNDANG, profile: profile({ seedMoney: exact }) })
    expect(zero.kind === 'balance' && zero.balance).toEqual({ kind: 'enough', manwon: 0 })
    expect(balanceText({ kind: 'enough', manwon: 0 })).toBe('0원 여유')
    const short = headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy, region: BUNDANG, profile: profile({ seedMoney: exact - 1 }) })
    expect(short.kind === 'balance' && balanceText(short.balance)).toMatch(/^1만 부족$|^\d+만 부족$/)
  })

  it('알약 글자 `2억 3,000만 부족` / `5,000만 여유`', () => {
    expect(balanceText({ kind: 'short', manwon: 23000 })).toBe('2억 3,000만 부족')
    expect(balanceText({ kind: 'enough', manwon: 5000 })).toBe('5,000만 여유')
  })

  it('H-03 평형을 바꾸면(7억 → 12억) 알약 값도 바뀐다', () => {
    const p = profile()
    const a = headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy, region: BUNDANG, profile: p })
    const b = headBalance({ latestPrice: 120000, exclusiveArea: 84.8, policy, region: BUNDANG, profile: p })
    expect(a).not.toEqual(b)
  })

  it('H-04 거래 없는 평형 → 알약 숨김', () => {
    expect(headBalance({ latestPrice: null, exclusiveArea: 84.8, policy, region: BUNDANG, profile: profile() })).toEqual({ kind: 'hidden' })
  })

  it('H-05 내 조건 없음 → `내 조건 입력` 링크', () => {
    expect(headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy, region: BUNDANG, profile: null })).toEqual({ kind: 'needProfile' })
    expect(headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy, region: BUNDANG, profile: profile({ seedMoney: null }) })).toEqual({
      kind: 'needProfile',
    })
  })

  it('불러오는 중·설정값 오류면 알약 숨김(빈 알약·0원 없음)', () => {
    expect(headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy, region: BUNDANG, profile: undefined }).kind).toBe('hidden')
    expect(headBalance({ latestPrice: 70000, exclusiveArea: 59.9, policy: null, region: null, profile: profile() }).kind).toBe('hidden')
  })
})

describe('T·G. 탭 기본값', () => {
  it('T-01 내용 탭 = 시세 | 살 각 | 단지 정보, 기본 시세', () => {
    expect(CONTENT_TABS.map((x) => x.label)).toEqual(['시세', '살 각', '단지 정보'])
    expect(DEFAULT_TAB).toBe('price')
  })

  it('G-01 기간 탭 1년 | 3년 | 7년 | 전체, 기본 7년', () => {
    expect(PERIODS.map((x) => x.label)).toEqual(['1년', '3년', '7년', '전체'])
    expect(DEFAULT_PERIOD).toBe(84)
  })
})

describe('시세 탭 가격 요약 2칸 (D-08~D-12, Q5)', () => {
  const area = { latestPrice: 90000, latestDate: '2026-10-21', peakPrice: 120000, peakDate: '2021-10-03' }

  it('D-08·D-11 `6개월 거래 N건` + 최저~최고 / `전고점 대비 −25.0%` + `12억 · 2021.10`', () => {
    const trades = [t('2026-10-21', 90000), t('2026-08-01', 86000), t('2026-07-01', 88000, { isCancelled: true }), t('2025-01-01', 70000)]
    const [six, peak] = priceSummary(trades, area, TODAY)
    expect(six).toEqual({ label: '6개월 거래 2건', value: '8억 6,000만 ~ 9억', sub: null })
    expect(peak).toEqual({ label: '전고점 대비', value: '−25.0%', sub: '12억 · 2021.10', tone: 'down' })
  })

  it('최저 = 최고면 금액 하나', () => {
    const [six] = priceSummary([t('2026-10-21', 90000)], area, TODAY)
    expect(six.value).toBe('9억')
  })

  it('Q5 6개월 거래 0건 → `6개월 거래 0건` + 부제 `최근 1건 2025.03.10`', () => {
    const [six] = priceSummary([t('2025-03-10', 80000)], { ...area, latestPrice: 80000, latestDate: '2025-03-10' }, TODAY)
    expect(six).toEqual({ label: '6개월 거래 0건', value: '8억', sub: '최근 1건 2025.03.10' })
  })

  it('L-07·Q5 그 평형에 거래가 아예 없으면 두 칸 모두 `—` + `거래 없음`', () => {
    const cells = priceSummary([], { latestPrice: null, latestDate: null, peakPrice: null, peakDate: null }, TODAY)
    expect(cells.map((c) => [c.value, c.sub])).toEqual([
      ['—', '거래 없음'],
      ['—', '거래 없음'],
    ])
  })

  it('전고점 없음(2013~ 거래 없음)', () => {
    const [, peak] = priceSummary([t('2026-10-21', 90000)], { ...area, peakPrice: null, peakDate: null }, TODAY)
    expect(peak.value).toBe('—')
  })
})

describe('L. 실거래 표 최근 5건 + 더보기', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => i)

  it('L-01 23건 → 5건 + `더보기 (7년 23건)`', () => {
    const r = tradeRows(many(23), false)
    expect(r.rows).toHaveLength(5)
    expect(r.more).toBe('더보기 (7년 23건)')
  })

  it('L-02 더보기 후 23건 전체(순서·개수 그대로)', () => {
    const all = many(23)
    expect(tradeRows(all, true)).toEqual({ rows: all, more: null })
  })

  it('L-03 5건·4건 → 전부, 더보기 없음 / L-04 6건 → 5건 + 더보기', () => {
    expect(tradeRows(many(5), false)).toEqual({ rows: many(5), more: null })
    expect(tradeRows(many(4), false).more).toBeNull()
    expect(tradeRows(many(6), false)).toEqual({ rows: many(5), more: '더보기 (7년 6건)' })
  })

  it('L-07 0건 → 더보기 없음', () => {
    expect(tradeRows([], false)).toEqual({ rows: [], more: null })
  })

  it('1,000건 이상은 천 단위 구분', () => {
    expect(tradeRows(many(1234), false).more).toBe('더보기 (7년 1,234건)')
  })
})

describe('I. 단지 정보 탭', () => {
  it('I-01 전 항목', () => {
    expect(infoRows(X, 2026)).toEqual([
      { label: '주소', value: '경기 분당구 정자동 123' },
      { label: '사용승인', value: '2009.06 (18년차)' },
      { label: '세대·동', value: '1,230세대 · 12개동' },
      { label: '복도유형', value: '계단식' },
      { label: '난방', value: '지역난방' },
      { label: '주차', value: '세대당 1.20대' },
      { label: '시공사', value: '○○건설' },
    ])
  })

  it('I-02 K-apt 미연결(unmatched·pending) → null(카드 전체 "단지 정보 없음")', () => {
    expect(infoRows({ ...X, matchStatus: 'unmatched' }, 2026)).toBeNull()
    expect(infoRows({ ...X, matchStatus: 'pending' }, 2026)).toBeNull()
    expect(infoRows({ ...X, matchStatus: 'matched_name' }, 2026)).not.toBeNull()
  })

  it('I-03 시공사만 null / 주차만 null → 그 칸만 정보 없음(null)', () => {
    const a = infoRows({ ...X, builder: null }, 2026)!
    expect(a.find((r) => r.label === '시공사')!.value).toBeNull()
    expect(a.filter((r) => r.value === null)).toHaveLength(1)
    const b = infoRows({ ...X, parkingSpaces: null }, 2026)!
    expect(b.find((r) => r.label === '주차')!.value).toBeNull()
    expect(b.filter((r) => r.value === null)).toHaveLength(1)
  })

  it('I-04 세대·동 한쪽만 있으면 있는 값만, 둘 다 없으면 정보 없음(Q4)', () => {
    expect(householdsAndBuildings(1230, null)).toBe('1,230세대')
    expect(householdsAndBuildings(null, 12)).toBe('12개동')
    expect(householdsAndBuildings(null, null)).toBeNull()
  })

  it('I-06 사용승인일 없으면 실거래 건축년도로 연차', () => {
    const rows = infoRows({ ...X, approvedOn: null, buildYear: 2008 }, 2026)!
    expect(rows.find((r) => r.label === '사용승인')!.value).toBe('2008년 준공 (19년차)')
    const none = infoRows({ ...X, approvedOn: null, buildYear: null }, 2026)!
    expect(none.find((r) => r.label === '사용승인')!.value).toBeNull()
  })

  it('H-10·H-11 난방: 값 없으면 그 칸만 정보 없음(복도유형과 같음), 변형 원문은 그대로', () => {
    const none = infoRows({ ...X, heatingType: null }, 2026)!
    expect(none.find((r) => r.label === '난방')!.value).toBeNull()
    expect(none.filter((r) => r.value === null)).toHaveLength(1)
    const odd = infoRows({ ...X, heatingType: '개별난방(도시가스)' }, 2026)!
    expect(odd.find((r) => r.label === '난방')!.value).toBe('개별난방(도시가스)')
  })

  it('세대수 없으면 세대당 주차 계산 불가', () => {
    expect(infoRows({ ...X, households: null }, 2026)!.find((r) => r.label === '주차')!.value).toBeNull()
  })

  it('I-05 상세 조회 컬럼에 buildings·builder 포함', () => {
    const top = DETAIL_COLUMNS.split('sigungu_codes(')[0]
    expect(top).toMatch(/\bbuildings\b/)
    expect(top).toMatch(/\bbuilder\b/)
    expect(top).toMatch(/\bheating_type\b/)
  })
})
