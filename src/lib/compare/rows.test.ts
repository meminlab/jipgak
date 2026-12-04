/** 비교 표 행(BANB-112) — QA tc-compare-location-v1 CT 절. 금액 단위 만원, 오늘 2026-12-03. */
import { describe, expect, it } from 'vitest'
import { seedPolicy } from '../calc/__fixtures__/seedPolicy'
import type { BuyerProfile } from '../calc/engine'
import { regionOf } from '../calc/policy'
import type { Trade } from '../detail/stats'
import { balanceText, headBalance, priceSummary } from '../detail/view'
import type { LocationMetrics } from '../location/view'
import { COMPARE_GROUPS, isEmptyCell, LEDGER_NOTE, profileState, showsLedgerCounts, visibleRows, type ColumnData, type RowContext } from './rows'

const TODAY = '2026-12-03'
const policy = seedPolicy()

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

const t = (date: string, price: number, isCancelled = false): Trade => ({ date, price, floor: 5, isDirect: false, isCancelled, dong: null })

function column(over: { area?: Partial<ColumnData['area']>; complex?: Partial<ColumnData['complex']>; trades?: Trade[] } = {}): ColumnData {
  return {
    complex: {
      id: 1,
      name: '한빛마을 2단지',
      sigunguCode: '41135',
      isCapitalArea: true,
      approvedOn: '2008-11-20',
      buildYear: 2008,
      households: 1230,
      hallwayType: '계단식',
      heatingType: '개별난방',
      parkingSpaces: 1380,
      builder: '한빛건설',
      matchStatus: 'matched_jibun',
      floorAreaRatio: null,
      buildingCoverageRatio: null,
      householdsFrom: 'kapt',
      parkingFrom: 'kapt',
      location: null,
      ...over.complex,
    },
    area: {
      id: 11,
      exclusiveArea: 84.8,
      supplyArea: 111.52,
      latestPrice: 85000,
      latestDate: '2026-11-20',
      peakPrice: 100000,
      peakDate: '2021-10-15',
      earlyPeakPrice: 120000,
      earlyPeakDate: '2009-03-02',
      rent: { jeonsePrice: 61500, jeonseCount: 14, jeonseRatio: 61, jeonseGap: 38500, rentYieldTenths: 34, rentCount: 8 },
      ...over.area,
    },
    trades: over.trades ?? [t('2026-11-20', 85000), t('2026-11-20', 90000, true), t('2026-06-04', 80000), t('2026-06-03', 70000)],
  }
}

const ctx = (over: Partial<RowContext> = {}): RowContext => ({
  today: TODAY,
  todayYear: 2026,
  basis: 'supply',
  policy,
  profile: profile(),
  regulation: null,
  ...over,
})

function cell(rowId: string, col: ColumnData, c: RowContext = ctx()) {
  for (const g of COMPARE_GROUPS) {
    const r = g.rows.find((x) => x.id === rowId)
    if (r) return r.cell(col, c)
  }
  throw new Error(`no row ${rowId}`)
}

describe('행 정의 한곳(구조)', () => {
  it('묶음 순서 = 가격 → 살 각 → 단지 → 전세', () => {
    expect(COMPARE_GROUPS.map((g) => g.title)).toEqual(['가격', '살 각', '단지', '전세', '입지'])
  })
  it('행 id 는 겹치지 않는다', () => {
    const ids = COMPARE_GROUPS.flatMap((g) => g.rows.map((r) => r.id))
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('가격 묶음 (CT-01~07)', () => {
  it('CT-01 최근 실거래 = 평형 요약 최근 1건(상세 머리와 같은 값)', () => {
    expect(cell('latest', column())).toEqual({ value: '8억 5,000만', sub: '2026.11.20' })
  })

  it('CT-02 6개월 범위 = 상세 가격 요약 1칸과 같은 값(경계일 06-03 제외, 06-04 포함, 해제 제외)', () => {
    const col = column()
    const [six] = priceSummary(col.trades, col.area, TODAY)
    expect(cell('range6m', col).value).toBe(six.value)
    expect(six.value).toBe('8억 ~ 8억 5,000만')
  })

  it('6개월 거래가 없으면 —', () => {
    expect(cell('range6m', column({ trades: [t('2025-01-01', 80000)] })).value).toBeNull()
  })

  it('CT-03 전고점 대비 −15.0% (U+2212)', () => {
    const c = cell('peak', column())
    expect(c.value).toBe('−15.0%')
    expect(c.tone).toBe('down')
    expect(c.sub).toBe('10억 · 21.10')
  })

  it('CT-04 전전고점 대비 −29.2%', () => expect(cell('earlyPeak', column()).value).toBe('−29.2%'))

  it('CT-05 대비 반올림 경계 −0.05% → −0.1%', () => {
    expect(cell('peak', column({ area: { latestPrice: 99950 } })).value).toBe('−0.1%')
  })

  it('CT-06 전전고점 없음 → —', () => {
    expect(cell('earlyPeak', column({ area: { earlyPeakPrice: null, earlyPeakDate: null } })).value).toBeNull()
  })

  it('CT-07 거래 없는 평형은 가격 묶음 모두 —', () => {
    const col = column({ area: { latestPrice: null, latestDate: null, peakPrice: null, peakDate: null, earlyPeakPrice: null, earlyPeakDate: null }, trades: [] })
    for (const id of ['latest', 'range6m', 'peak', 'earlyPeak', 'perPyeong']) expect(cell(id, col).value).toBeNull()
  })

  it('CP-07 표 평당가 = 최근 1건 ÷ 기준평(만원 미만 내림), 전용 기준이면 항목명 알약', () => {
    // 85,000 ÷ (111.52 ÷ 3.3058) = 2,519.6 → 2,519
    expect(cell('perPyeong', column())).toEqual({ value: '2,519만', sub: '공급 34평' })
    // 전용 기준: 85,000 ÷ (84.80 ÷ 3.3058) = 3,313.5 → 3,313
    expect(cell('perPyeong', column(), ctx({ basis: 'exclusive' }))).toEqual({ value: '3,313만', sub: '전용 26평' })
    const row = COMPARE_GROUPS[0].rows.find((r) => r.id === 'perPyeong')!
    expect(row.note!(ctx({ basis: 'exclusive' }))).toBe('전용면적 기준')
    expect(row.note!(ctx())).toBeNull()
  })
})

describe('살 각 묶음 (CT-08~10)', () => {
  it('CT-08 필요 자금·부족/여유가 상세 머리 알약(headBalance)과 같은 값', () => {
    const col = column()
    const hb = headBalance({
      latestPrice: col.area.latestPrice,
      exclusiveArea: col.area.exclusiveArea,
      policy,
      region: regionOf(policy, col.complex.sigunguCode, col.complex.isCapitalArea),
      profile: profile(),
    })
    expect(hb.kind).toBe('balance')
    if (hb.kind !== 'balance') return
    const b = cell('balance', col)
    expect(b.value).toBe(balanceText(hb.balance))
    expect(b.tone).toBe(hb.balance.kind)
    expect(cell('need', col).value).toMatch(/만$|억$/)
  })

  it('CT-09 내 자금 없음 → 묶음 대신 한 줄(profileState missing)', () => {
    expect(profileState(null)).toBe('missing')
    expect(profileState(profile({ seedMoney: null }))).toBe('missing')
    expect(profileState(undefined)).toBe('loading')
    expect(profileState(profile())).toBe('ready')
    expect(COMPARE_GROUPS.find((g) => g.id === 'buy')!.needsProfile).toBe(true)
  })

  it('CT-10 거래 없는 평형·정책 오류 → 그 열만 —', () => {
    expect(cell('need', column({ area: { latestPrice: null, latestDate: null } })).value).toBeNull()
    expect(cell('balance', column(), ctx({ policy: null })).value).toBeNull()
  })
})

describe('단지 묶음 (CT-12~14)', () => {
  it('CT-12 상세 단지 정보와 같은 표기(세대당 주차 내림)', () => {
    const col = column()
    expect(cell('households', col).value).toBe('1,230세대')
    expect(cell('age', col)).toEqual({ value: '19년차', sub: '2008.11' })
    expect(cell('parking', col).value).toBe('1.12대') // 1380 ÷ 1230 = 1.1219… → 1.12
    expect(cell('area', col).value).toBe('111.52/84.80㎡')
  })

  it('CT-12 K-apt 미연결 단지는 K-apt 칸(복도·난방·시공사) —', () => {
    const col = column({ complex: { matchStatus: 'unmatched' } })
    for (const id of ['hallway', 'heating', 'builder']) expect(cell(id, col).value).toBeNull()
  })

  it('BANB-123 동수 행 없음(비교에서만 뺌)', () => {
    expect(COMPARE_GROUPS.flatMap((g) => g.rows.map((r) => r.id))).not.toContain('buildings')
    expect(COMPARE_GROUPS.flatMap((g) => g.rows.map((r) => r.label))).not.toContain('동수')
  })

  it('BANB-123 세대수·세대당 주차는 K-apt 미연결이어도 합친 값(건축물대장)을 보임', () => {
    const col = column({ complex: { matchStatus: 'unmatched', households: 90, parkingSpaces: 38, householdsFrom: 'ledger', parkingFrom: 'ledger' } })
    expect([cell('households', col).value, cell('parking', col).value]).toEqual(['90세대', '0.42대'])
    const none = column({ complex: { matchStatus: 'unmatched', households: null, parkingSpaces: null, householdsFrom: null, parkingFrom: null } })
    expect([cell('households', none).value, cell('parking', none).value]).toEqual([null, null])
  })

  it('BANB-123 대장 안내 한 줄: 대장 값이 표에 실제로 보일 때만', () => {
    const c = (o: Partial<ColumnData['complex']>) => column({ complex: o }).complex
    expect(showsLedgerCounts(c({}))).toBe(false)
    expect(showsLedgerCounts(c({ householdsFrom: 'ledger' }))).toBe(true)
    expect(showsLedgerCounts(c({ parkingFrom: 'ledger' }))).toBe(true)
    // 주차만 대장인데 세대수가 없어 세대당 주차가 `—` 이면 안내 없음
    expect(showsLedgerCounts(c({ households: null, householdsFrom: null, parkingFrom: 'ledger' }))).toBe(false)
    expect(LEDGER_NOTE).toBe('세대수·주차 일부는 건축물대장 기준이에요.')
  })

  it('CT-13 공급 없음 → 공급 자리 — + 공급 미확인', () => {
    expect(cell('area', column({ area: { supplyArea: null } }))).toEqual({ value: '—/84.80㎡', sub: '공급 미확인' })
  })

  it('BANB-107 용적률·건폐율: 상세와 같은 정수 % 내림, K-apt 미연결이어도 보임, 없으면 —', () => {
    const col = column({ complex: { matchStatus: 'unmatched', floorAreaRatio: 199.99, buildingCoverageRatio: 18.9 } })
    expect([cell('far', col).value, cell('bcr', col).value]).toEqual(['199%', '18%'])
    expect([cell('far', column()).value, cell('bcr', column()).value]).toEqual([null, null])
    const ids = COMPARE_GROUPS.find((g) => g.id === 'complex')!.rows.map((r) => r.id)
    expect(ids.slice(ids.indexOf('builder'), ids.indexOf('builder') + 3)).toEqual(['builder', 'far', 'bcr'])
  })

  it('CT-14 규제 판정 데이터 없으면 배지 없음(—)', () => {
    expect(cell('regulation', column()).badges).toEqual([])
  })
})

describe('BANB-123 빈 행 숨김', () => {
  const group = (id: string) => COMPARE_GROUPS.find((g) => g.id === id)!
  const ids = (id: string, cols: (ColumnData | null)[], c: RowContext = ctx()) => visibleRows(group(id), cols, c).map((r) => r.id)
  const unmatched = (o: Partial<ColumnData['complex']> = {}) =>
    column({
      complex: { matchStatus: 'unmatched', households: null, parkingSpaces: null, householdsFrom: null, parkingFrom: null, hallwayType: null, heatingType: null, builder: null, ...o },
    })

  it('모든 열이 빈 행은 숨김(복도·난방·시공사·용적률·건폐율), 한 열이라도 값이 있으면 보임', () => {
    expect(ids('complex', [unmatched(), unmatched()])).toEqual(['area', 'age'])
    expect(ids('complex', [unmatched(), column()])).toEqual(['area', 'households', 'age', 'hallway', 'heating', 'parking', 'builder'])
  })
  it('대장으로 채운 세대수는 보임', () => {
    expect(ids('complex', [unmatched({ households: 90, householdsFrom: 'ledger' }), unmatched()])).toContain('households')
  })
  it('빈 이유 부제가 있는 칸은 빈 칸이 아님(전세 거래 없음 → 행 유지)', () => {
    const rent = { jeonsePrice: null, jeonseCount: 0, jeonseRatio: null, jeonseGap: null, rentYieldTenths: null, rentCount: 0 }
    expect(ids('rent', [column({ area: { rent } }), column({ area: { rent } })])).toEqual(['jeonseRatio'])
    expect(isEmptyCell({ value: null, sub: '6개월 매매 없음' })).toBe(false)
    expect(isEmptyCell({ value: null })).toBe(true)
  })
  it('C-09 규제 행: 배지가 있으면 빈 행 아님, 모든 열 배지 0개면 숨김', () => {
    expect(ids('complex', [unmatched()])).not.toContain('regulation')
    expect(isEmptyCell({ value: null, badges: [] })).toBe(true)
    expect(isEmptyCell({ value: null, badges: [{ kind: 'regulated', label: '투기과열·조정' }] })).toBe(false)
  })
  it('C-12 열이 1개여도 같은 규칙', () => {
    expect(ids('complex', [unmatched()])).toEqual(['area', 'age'])
  })
  it('정책·내 자금을 불러오는 중이면 숨기지 않음', () => {
    expect(ids('complex', [unmatched()], ctx({ policy: undefined }))).toEqual(group('complex').rows.map((r) => r.id))
  })
  it('묶음의 행이 모두 빈 칸이면 빈 배열(화면이 묶음 제목도 숨김) — 거래 없는 평형만 비교하면 가격 묶음 없음', () => {
    const noTrade = column({ area: { latestPrice: null, latestDate: null, peakPrice: null, peakDate: null, earlyPeakPrice: null, earlyPeakDate: null }, trades: [] })
    expect(ids('price', [noTrade, noTrade])).toEqual([])
    expect(ids('buy', [noTrade, noTrade])).toEqual([])
  })
  it('불러오는 중·오류 열이 있으면 숨기지 않음', () => {
    expect(ids('complex', [unmatched(), null])).toEqual(group('complex').rows.map((r) => r.id))
  })
})

describe('전세 묶음 (CT-15)', () => {
  it('BANB-98 저장값 그대로 61%', () => expect(cell('jeonseRatio', column())).toEqual({ value: '61%', sub: '최근 6개월 14건' }))
  it('전세 거래 없음 → —', () => {
    const rent = { jeonsePrice: null, jeonseCount: 0, jeonseRatio: null, jeonseGap: null, rentYieldTenths: null, rentCount: 0 }
    expect(cell('jeonseRatio', column({ area: { rent } })).value).toBeNull()
  })
  it('6개월 매매 없음 → 미확인(상세와 같음)', () => {
    const rent = { jeonsePrice: 50000, jeonseCount: 3, jeonseRatio: null, jeonseGap: null, rentYieldTenths: null, rentCount: 0 }
    expect(cell('jeonseRatio', column({ area: { rent } }))).toEqual({ value: '미확인', sub: '6개월 매매 없음' })
  })
})

describe('입지 행 (BANB-113 A1a, QA LN-06·LU-04)', () => {
  const loc: LocationMetrics = {
    stationName: '금호역',
    stationLines: ['3호선'],
    stationDistanceM: 620,
    stations1km: 2,
    elementaryName: '금호초등학교',
    elementaryDistanceM: 350,
    middleName: null,
    middleDistanceM: null,
    parkName: '응봉근린공원',
    parkDistanceM: 1250,
    academies1km: null,
    hospitals1km: null,
    martName: null,
    martDistanceM: null,
    sourceDates: { station: '2026-06-25', school: '2026-10-01', park: '2026-11-29' },
  }
  const group = COMPARE_GROUPS.find((g) => g.id === 'location')!
  const cells = (col: ColumnData) => Object.fromEntries(group.rows.map((r) => [r.id, r.cell(col, ctx())]))

  it('행 순서: 역 · 1km 안 역 · 초등학교 · 중학교 · 공원 · 학원 · 병원·의원 · 대형마트', () => {
    expect(group.rows.map((r) => r.label)).toEqual(['역', '1km 안 역', '초등학교', '중학교', '공원', '학원 1km 안', '병원·의원 1km 안', '대형마트'])
  })
  it('A1b 묶음 계산 전(store·mart 키 없음)이면 학원·병원·마트 칸 `—`, 모든 열이 그러면 줄이 숨음 (QA LN-03)', () => {
    const c = cells(column({ complex: { location: loc } }))
    expect([c.academies, c.hospitals, c.mart]).toEqual([{ value: null }, { value: null }, { value: null }])
    expect(visibleRows(group, [column({ complex: { location: loc } })], ctx()).map((r) => r.id)).not.toContain('academies')
  })
  it('A1b 계산 뒤: 학원 0곳은 `0곳`, 병원 수, 마트 이름·거리, 3km 안에 없음 (QA LN-05·LN-06)', () => {
    const a1b = { ...loc, academies1km: 0, hospitals1km: 18, martName: '홈플러스 월곡점', martDistanceM: 1250, sourceDates: { ...loc.sourceDates, store: '2026-09-30', mart: '2026-12-03' } }
    const c = cells(column({ complex: { location: a1b } }))
    expect(c.academies).toEqual({ value: '0곳', sub: null })
    expect(c.hospitals).toEqual({ value: '18곳', sub: null })
    expect(c.mart).toEqual({ value: '홈플러스 월곡점', sub: '1.3km' })
    expect(cells(column({ complex: { location: { ...a1b, martName: null, martDistanceM: null } } })).mart).toEqual({ value: '3km 안에 없음' })
  })
  it('상세와 같은 값·표기, 3km 안에 없으면 `3km 안에 없음`', () => {
    const c = cells(column({ complex: { location: loc } }))
    expect(c.station).toEqual({ value: '금호역', sub: '3호선 · 620m · 도보 약 13분' })
    expect(c.stations1km).toEqual({ value: '2곳', sub: null })
    expect(c.elementary).toEqual({ value: '금호초', sub: '350m' })
    expect(c.middle).toEqual({ value: '3km 안에 없음' })
    expect(c.park).toEqual({ value: '응봉근린공원', sub: '1.3km' })
  })
  it('계산 전·좌표 없음(location null)은 모두 `—`, 모든 열이 그러면 묶음이 숨음', () => {
    const c = cells(column())
    expect(Object.values(c).every((x) => x.value === null)).toBe(true)
    expect(visibleRows(group, [column(), column()], ctx())).toEqual([])
    expect(visibleRows(group, [column(), column({ complex: { location: loc } })], ctx()).map((r) => r.id)).toEqual([
      'station',
      'stations1km',
      'elementary',
      'middle',
      'park',
    ])
  })
  it('묶음이 계산 전이면 그 칸은 `—`', () => {
    const c = cells(column({ complex: { location: { ...loc, sourceDates: { station: '2026-06-25' } } } }))
    expect(c.station.value).toBe('금호역')
    expect(c.elementary).toEqual({ value: null })
  })
})
