/**
 * 단지 상세 C안(BANB-82) 화면 조각 — 정적 렌더로 접근성·표시를 확인한다(QA BANB-83 T-05, G-07, L-05, V-01·V-03, I-02).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { seedPolicy } from '../../lib/calc/__fixtures__/seedPolicy'
import type { BuyerProfile } from '../../lib/calc/engine'
import type { Trade } from '../../lib/detail/stats'
import { CONTENT_TABS, PERIODS, type InfoInput } from '../../lib/detail/view'
import type { DetailArea } from '../../lib/repo'
import InfoCard from './InfoCard'
import LoanCard from './LoanCard'
import RentCard from './RentCard'
import TabList from './Tabs'
import TradesCard from './TradesCard'

const count = (html: string, needle: string) => html.split(needle).length - 1

describe('TabList 접근성 (T-05, G-07)', () => {
  it('T-05 내용 탭: tablist 1개, tab 3개, 선택 탭만 aria-selected=true, aria-controls ↔ 패널 id', () => {
    const html = renderToStaticMarkup(<TabList base="dtab" label="내용" items={CONTENT_TABS} value="buy" onChange={() => {}} className="ctabs" />)
    expect(count(html, 'role="tablist"')).toBe(1)
    expect(count(html, 'role="tab"')).toBe(3)
    expect(count(html, 'aria-selected="true"')).toBe(1)
    expect(html).toMatch(/id="dtab-tab-buy" aria-selected="true" aria-controls="dtab-panel-buy"/)
    expect(html).toContain('aria-controls="dtab-panel-price"')
    expect(html).toContain('aria-controls="dtab-panel-info"')
  })

  it('G-07 기간 탭: 같은 tablist 방식, 4개, 공유 패널', () => {
    const html = renderToStaticMarkup(<TabList base="flow" label="기간" items={PERIODS} value={84} onChange={() => {}} className="seg" sharedPanel />)
    expect(count(html, 'role="tab"')).toBe(4)
    expect(html).toMatch(/id="flow-tab-84" aria-selected="true"/)
    expect(count(html, 'aria-controls="flow-panel-chart"')).toBe(4)
  })
})

const t = (date: string, price: number, over: Partial<Trade> = {}): Trade => ({
  date,
  price,
  floor: 7,
  isDirect: false,
  isCancelled: false,
  dong: '101',
  ...over,
})

describe('TradesCard (L-01, L-03, L-05)', () => {
  const TODAY = '2026-12-03'
  it('L-01 7년 23건 → 5행 + `더보기 (7년 23건)`', () => {
    const trades = Array.from({ length: 23 }, (_, i) => t(`2026-0${(i % 9) + 1}-01`, 80000 + i))
    const html = renderToStaticMarkup(<TradesCard trades={trades} today={TODAY} title="34평" lastCollected={null} />)
    expect(count(html, '<tr')).toBe(1 + 5)
    expect(html).toContain('더보기 (7년 23건)')
  })

  it('L-03 5건이면 더보기 없음', () => {
    const trades = Array.from({ length: 5 }, (_, i) => t('2026-05-01', 80000 + i))
    const html = renderToStaticMarkup(<TradesCard trades={trades} today={TODAY} title="34평" lastCollected={null} />)
    expect(html).not.toContain('더보기')
  })

  it('L-05 해제 취소선 / 직거래 / 집계 중 배지', () => {
    const trades = [t('2026-11-20', 90000), t('2026-09-01', 85000, { isCancelled: true }), t('2026-08-01', 84000, { isDirect: true })]
    const html = renderToStaticMarkup(<TradesCard trades={trades} today={TODAY} title="34평" lastCollected={null} />)
    expect(html).toContain('집계 중')
    expect(html).toContain('<s>8억 5,000만</s>')
    expect(html).toContain('직거래')
  })

  it('AX-03 평형 그룹(타입 2개)이면 행마다 `전용 60.00`, 타입 1개면 표기 없음 (BANB-143)', () => {
    const trades = [t('2026-09-12', 140000, { areaTypeId: 2 }), t('2026-03-19', 117000, { areaTypeId: 1 })]
    const labels = new Map([
      [1, '전용 59.99'],
      [2, '전용 60.00'],
    ])
    const html = renderToStaticMarkup(<TradesCard trades={trades} today={TODAY} title="25평" lastCollected={null} typeLabels={labels} />)
    expect(count(html, 'class="tr-type"')).toBe(2)
    expect(html.indexOf('전용 60.00')).toBeLessThan(html.indexOf('전용 59.99'))
    expect(renderToStaticMarkup(<TradesCard trades={trades} today={TODAY} title="34평" lastCollected={null} typeLabels={null} />)).not.toContain(
      'tr-type',
    )
  })
})

const area: DetailArea = {
  id: 1,
  exclusiveArea: 84.8,
  supplyArea: 111.52,
  supplySource: 'ledger',
  latestPrice: 120000,
  latestDate: '2026-10-21',
  peakPrice: 160000,
  peakDate: '2021-10-03',
  earlyPeakPrice: null,
  earlyPeakDate: null,
  rent: { jeonsePrice: null, jeonseCount: null, jeonseRatio: null, jeonseGap: null, rentYieldTenths: null, rentCount: null },
}

const profile: BuyerProfile = {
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
}

describe('살 각 탭 LoanCard (V-01·V-03)', () => {
  const policy = seedPolicy()
  const region = { isCapital: true, isRegulated: false }

  it('V-01 순서: 필요 자금 + 부족/여유 → LTV|DSR → 계산 내역 → 안내 문구', () => {
    const html = renderToStaticMarkup(
      <LoanCard area={area} latestPrice={120000} range={null} policy={policy} region={region} profile={profile} onOpenConditions={() => {}} />,
    )
    const order = ['필요 자금', 'gap-pill', 'LTV 기준', 'DSR 기준', '매매가', '대출 가능액', '부대비용', 'class="disclaimer"'].map((s) => html.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // 화면 유일 강조(display) = 필요 자금
    expect(count(html, 'money-l')).toBe(1)
  })

  it('V-03 조건 없음·거래 없음·준비 중에도 안내 문구가 있다', () => {
    const cases = [
      <LoanCard key="a" area={area} latestPrice={120000} range={null} policy={policy} region={region} profile={null} onOpenConditions={() => {}} />,
      <LoanCard key="b" area={area} latestPrice={null} range={null} policy={policy} region={region} profile={profile} onOpenConditions={() => {}} />,
      <LoanCard key="c" area={area} latestPrice={120000} range={null} policy={undefined} region={null} profile={profile} onOpenConditions={() => {}} />,
      <LoanCard key="d" area={area} latestPrice={120000} range={null} policy={null} region={null} profile={profile} onOpenConditions={() => {}} />,
    ]
    for (const el of cases) expect(renderToStaticMarkup(el)).toContain('class="disclaimer"')
  })
})

describe('단지 정보 탭 InfoCard (I-01·I-02)', () => {
  const base: InfoInput = {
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
    builder: null,
    matchStatus: 'matched_jibun',
    floorAreaRatio: null,
    buildingCoverageRatio: null,
    ratioCheckedAt: null,
    householdsFrom: 'kapt',
    parkingFrom: 'kapt',
  }
  it('I-01·I-03 항목 표 + 출처, 빈 칸만 `정보 없음`', () => {
    const html = renderToStaticMarkup(<InfoCard complex={base} todayYear={2026} />)
    expect(html).toContain('1,230세대 · 12개동')
    expect(html).toContain('<dt>난방</dt><dd class="num">지역난방</dd>')
    expect(count(html, '정보 없음')).toBe(1)
    expect(html).toContain('출처: 공동주택 단지정보(K-apt)')
  })
  it('I-02 미연결 → 카드 전체 `단지 정보 없음`(항목 표 없음)', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...base, matchStatus: 'unmatched' }} todayYear={2026} />)
    expect(html).toContain('단지 정보 없음')
    expect(html).not.toContain('<dl')
  })
  // BANB-107 용적률·건폐율 (QA F7-S)
  const checked = { ...base, ratioCheckedAt: '2026-12-03T00:00:00Z' }
  it('S7-01 둘 다 있음 → 한 줄 + 출처 건축물대장', () => {
    const html = renderToStaticMarkup(
      <InfoCard complex={{ ...checked, floorAreaRatio: 245.37, buildingCoverageRatio: 18.9 }} todayYear={2026} />,
    )
    expect(html).toContain('<dt>용적률·건폐율</dt><dd class="num ratio">용적률 245% · 건폐율 18%</dd>')
    expect(html).toContain('출처: 공동주택 단지정보(K-apt) · 용적률·건폐율 건축물대장')
  })
  it('S7-03 하나만 있으면 그것만(빈 자리 표시 없음)', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...checked, floorAreaRatio: 245 }} todayYear={2026} />)
    expect(html).toContain('>용적률 245%</dd>')
    expect(html).not.toContain('건폐율 0%')
    expect(html).not.toContain('건폐율 —')
  })
  it('S7-05 확인했는데 둘 다 없음 → 미확인 문구(흐린 글자)', () => {
    const html = renderToStaticMarkup(<InfoCard complex={checked} todayYear={2026} />)
    expect(html).toContain('<dt>용적률·건폐율</dt><dd class="none ratio">미확인(건축물대장에 값 없음)</dd>')
  })
  it('S7-06 아직 조회 전 → 줄 숨김, 출처에도 없음', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...base, floorAreaRatio: null }} todayYear={2026} />)
    expect(html).not.toContain('용적률')
    expect(html).toContain('출처: 공동주택 단지정보(K-apt)</p>')
  })
  it('K-apt 미연결이어도 대장 값은 빈 상태 아래에 보임', () => {
    const html = renderToStaticMarkup(
      <InfoCard
        complex={{ ...checked, matchStatus: 'unmatched', floorAreaRatio: 199.99, buildingCoverageRatio: 15 }}
        todayYear={2026}
      />,
    )
    expect(html).toContain('단지 정보 없음')
    expect(html).toContain('<dl class="kvlist info-extra">')
    expect(html).toContain('용적률 199% · 건폐율 15%')
  })
  // BANB-123 세대수·주차 건축물대장 (QA tc-households-chart-v1.1 I)
  const ledgerOnly: InfoInput = {
    ...base,
    matchStatus: 'unmatched',
    approvedOn: null,
    buildYear: 1998,
    households: 1200,
    buildings: null,
    hallwayType: null,
    heatingType: null,
    parkingSpaces: 1300,
    builder: null,
    householdsFrom: 'ledger',
    parkingFrom: 'ledger',
  }
  const ratioOn = { ratioCheckedAt: '2026-12-05T00:00:00Z', floorAreaRatio: 185.74, buildingCoverageRatio: 38.95 }
  it('I-01 미연결 + 대장 세대·주차 → 세대·동·주차 두 줄(+용적률)만, 주소·사용승인·복도·난방·시공사 줄 없음', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...ledgerOnly, ...ratioOn }} todayYear={2026} />)
    expect(html).not.toContain('단지 정보 없음')
    expect(html).toContain('<dt>세대·동</dt><dd class="num">1,200세대</dd>')
    expect(html).toContain('<dt>주차</dt><dd class="num">세대당 1.08대</dd>')
    for (const l of ['주소', '사용승인', '복도유형', '난방', '시공사']) expect(html).not.toContain(`<dt>${l}</dt>`)
    expect(html).toContain('용적률 185% · 건폐율 38%')
  })
  it('I-02 미연결 + 대장 세대만 → 주차 줄 `정보 없음`', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...ledgerOnly, parkingSpaces: null, parkingFrom: null }} todayYear={2026} />)
    expect(html).toContain('<dt>세대·동</dt><dd class="num">1,200세대</dd>')
    expect(html).toContain('<dt>주차</dt><dd class="none">정보 없음</dd>')
    expect(html).toContain('출처: 세대수 건축물대장</p>')
  })
  it('I-03 미연결 + 대장 주차만 → `단지 정보 없음` 그대로', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...ledgerOnly, households: null, householdsFrom: null }} todayYear={2026} />)
    expect(html).toContain('단지 정보 없음')
    expect(html).toContain('출처: 공동주택 단지정보(K-apt)</p>')
  })
  it('I-04 미연결 + 대장 둘 다 없음 → `단지 정보 없음`(회귀)', () => {
    const html = renderToStaticMarkup(
      <InfoCard complex={{ ...ledgerOnly, households: null, parkingSpaces: null, householdsFrom: null, parkingFrom: null }} todayYear={2026} />,
    )
    expect(html).toContain('단지 정보 없음')
  })
  it('I-05 연결 + K-apt 값 → 출처에 대장 없음', () => {
    expect(renderToStaticMarkup(<InfoCard complex={base} todayYear={2026} />)).toContain('출처: 공동주택 단지정보(K-apt)</p>')
  })
  it('I-06 연결 + 세대만 대장 → `1,200세대 · 12개동`, 출처 `세대수 건축물대장` / 주차만 대장 → `주차 건축물대장`', () => {
    const h = renderToStaticMarkup(<InfoCard complex={{ ...base, households: 1200, householdsFrom: 'ledger' }} todayYear={2026} />)
    expect(h).toContain('1,200세대 · 12개동')
    expect(h).toContain('출처: 공동주택 단지정보(K-apt) · 세대수 건축물대장</p>')
    expect(renderToStaticMarkup(<InfoCard complex={{ ...base, parkingFrom: 'ledger' }} todayYear={2026} />)).toContain('출처: 공동주택 단지정보(K-apt) · 주차 건축물대장</p>')
  })
  it('I-07 값 옆에 출처 글자 없음', () => {
    const html = renderToStaticMarkup(<InfoCard complex={ledgerOnly} todayYear={2026} />)
    expect(html.split('<p class="caption info-src">')[0]).not.toContain('건축물대장')
  })
  it('I-08 연결 + 세대·주차 대장 + 용적률 → 명세 예시 그대로', () => {
    const html = renderToStaticMarkup(<InfoCard complex={{ ...base, ...ratioOn, householdsFrom: 'ledger', parkingFrom: 'ledger' }} todayYear={2026} />)
    expect(html).toContain('출처: 공동주택 단지정보(K-apt) · 세대수·주차 건축물대장 · 용적률·건폐율 건축물대장</p>')
  })
  it('I-09 미연결 + 대장만 → K-apt 빼고, 용적률 줄 없으면 그 부분도 없음', () => {
    expect(renderToStaticMarkup(<InfoCard complex={{ ...ledgerOnly, ...ratioOn }} todayYear={2026} />)).toContain(
      '출처: 세대수·주차 건축물대장 · 용적률·건폐율 건축물대장</p>',
    )
    expect(renderToStaticMarkup(<InfoCard complex={ledgerOnly} todayYear={2026} />)).toContain('출처: 세대수·주차 건축물대장</p>')
  })
})

describe('RentCard (BANB-98, QA F6-S·G)', () => {
  const R = { jeonsePrice: 61500, jeonseCount: 4, jeonseRatio: 61, jeonseGap: 38500, rentYieldTenths: 33, rentCount: 3 }
  it('D6-01·D6-02·D6-06 전세·월세 줄과 고지 문구, 제목 연결', () => {
    const html = renderToStaticMarkup(<RentCard stats={R} saleCount6m={3} landPermit="none" />)
    expect(html).toContain('aria-labelledby="rent-card-title"')
    expect(html).toContain('6억 1,500만')
    expect(html).toContain('<b>61%</b>')
    expect(html).toContain('3.3%')
    expect(html).toContain('최근 6개월 3건 · 세전·비용 제외')
    expect(html).toContain('참고용 계산이에요. 실거래 중위값 기준이며 매물 시세와 다를 수 있어요')
    expect(html).not.toContain('rent-permit')
  })
  it('G-01 토허 지정 중: 전세 줄 안(월세 줄 앞)에 안내', () => {
    const html = renderToStaticMarkup(<RentCard stats={R} saleCount6m={3} landPermit="active" />)
    const permit = html.indexOf('rent-permit')
    expect(permit).toBeGreaterThan(html.indexOf('전세가율'))
    expect(permit).toBeLessThan(html.indexOf('월세수익률'))
  })
})
