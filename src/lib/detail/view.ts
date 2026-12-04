/**
 * 단지 상세 C안(탭형, BANB-82) 표시 규칙 — 순수 함수. 화면(DetailScreen)과 분리해 테스트한다.
 *   머리: `시군구 동 · N년차 · N세대` / 현재가(최근 1건, 해제 제외) / 부족·여유 알약
 *   시세 탭: 가격 요약 2칸(6개월 거래 · 전고점 대비), 실거래 표 최근 5건 + 더보기
 *   단지 정보 탭: 주소·사용승인·세대·동·복도·주차·시공사(K-apt), 미연결이면 카드 전체 "단지 정보 없음"
 *     (BANB-123: 미연결이어도 건축물대장 세대수·주차가 있으면 표를 보이고 없는 줄은 "정보 없음")
 * 결정 기록(기획 2026-12-02, BANB-83 Q1~Q5)을 그대로 따른다.
 */
import { computeNeed, displayBalance, isProfileReady, type Balance, type BuyerProfile } from '../calc/engine'
import type { Policy, Region } from '../calc/policy'
import { ledgerSourceLabel, type CountOrigins } from '../counts'
import { parkingPerHouseholdLabel } from '../map/filter'
import { ageYears } from '../map/summary'
import { formatManwon } from '../money'
import type { RatioInput } from '../ratio'
import { changeTenths, formatChange, recentRange, type Trade } from './stats'

export const dot = (iso: string) => iso.replaceAll('-', '.')

export function shortSido(name: string | null): string {
  if (!name) return ''
  return name.replace(/특별자치시$|특별자치도$|특별시$|광역시$|도$/, '')
}

// ---------------------------------------------------------------------------
// 머리
// ---------------------------------------------------------------------------

export interface HeadInput {
  sigunguName: string | null
  umdName: string | null
  approvedOn: string | null
  buildYear: number | null
  households: number | null
}

/** `분당구 정자동 · 18년차 · 1,230세대` — 없는 칸은 구분점 없이 뺀다(H-07). */
export function headCaption(c: HeadInput, todayYear: number): string {
  const place = [c.sigunguName, c.umdName].filter(Boolean).join(' ')
  const age = ageYears(c.approvedOn, c.buildYear, todayYear)
  return [place || null, age !== null ? `${age}년차` : null, c.households !== null ? `${c.households.toLocaleString('ko-KR')}세대` : null]
    .filter(Boolean)
    .join(' · ')
}

/** 머리 부족/여유 알약 상태. 살 각 탭과 같은 계산(computeNeed, 최근 1건 기준)을 쓴다. */
export type HeadBalance =
  | { kind: 'hidden' } // 거래 없음·계산 준비 중·설정값 오류
  | { kind: 'needProfile' } // 내 조건 없음 → "내 조건 입력" 링크
  | { kind: 'balance'; balance: Balance }

export function headBalance(args: {
  latestPrice: number | null
  exclusiveArea: number
  policy: Policy | null | undefined
  region: Region | null
  profile: BuyerProfile | null | undefined
}): HeadBalance {
  const { latestPrice, exclusiveArea, policy, region, profile } = args
  if (latestPrice === null || profile === undefined) return { kind: 'hidden' }
  if (!isProfileReady(profile)) return { kind: 'needProfile' }
  if (!policy || !region) return { kind: 'hidden' }
  try {
    const need = computeNeed(policy, profile, region, latestPrice, exclusiveArea)
    return need.balanceWon === null ? { kind: 'hidden' } : { kind: 'balance', balance: displayBalance(need.balanceWon) }
  } catch {
    return { kind: 'hidden' }
  }
}

/** 알약 글자: `2억 3,000만 부족` / `5,000만 여유` */
export function balanceText(b: Balance): string {
  return `${formatManwon(b.manwon)} ${b.kind === 'short' ? '부족' : '여유'}`
}

// ---------------------------------------------------------------------------
// 시세 탭 — 가격 요약 2칸
// ---------------------------------------------------------------------------

export interface SummaryCell {
  label: string
  value: string
  sub: string | null
  /** 전고점 대비 색(하락 파랑 / 상승 빨강) */
  tone?: 'up' | 'down' | null
}

export interface SummaryInput {
  latestPrice: number | null
  latestDate: string | null
  peakPrice: number | null
  peakDate: string | null
}

const DASH = '—'

/**
 * 가격 요약 카드 2칸(BANB-82 4절, Q5).
 *   1칸: `6개월 거래 N건` + 최저~최고(같으면 1개). 0건이면 값 = 최근 1건 가격, 부제 `최근 1건 2025.03.10`.
 *   2칸: `전고점 대비` + `−25.0%`, 부제 `12억 · 2021.10`(전전고점은 요약에 없음 — `전체` 차트 점으로만).
 *   그 평형에 거래가 아예 없으면 두 칸 모두 값 `—`, 부제 `거래 없음`.
 */
export function priceSummary(trades: readonly Trade[], area: SummaryInput, today: string): [SummaryCell, SummaryCell] {
  const latest = area.latestPrice !== null && area.latestDate !== null ? { price: area.latestPrice, date: area.latestDate } : null
  if (!latest) {
    return [
      { label: '6개월 거래 0건', value: DASH, sub: '거래 없음' },
      { label: '전고점 대비', value: DASH, sub: '거래 없음' },
    ]
  }
  const range = recentRange(trades, today)
  const six: SummaryCell = range
    ? {
        label: `6개월 거래 ${range.count.toLocaleString('ko-KR')}건`,
        value: range.min === range.max ? formatManwon(range.min) : `${formatManwon(range.min)} ~ ${formatManwon(range.max)}`,
        sub: null,
      }
    : { label: '6개월 거래 0건', value: formatManwon(latest.price), sub: `최근 1건 ${dot(latest.date)}` }
  const tenths = changeTenths(latest.price, area.peakPrice)
  const peak: SummaryCell =
    area.peakPrice !== null && area.peakDate !== null
      ? {
          label: '전고점 대비',
          value: formatChange(tenths),
          sub: `${formatManwon(area.peakPrice)} · ${dot(area.peakDate.slice(0, 7))}`,
          tone: tenths === null || tenths === 0 ? null : tenths < 0 ? 'down' : 'up',
        }
      : { label: '전고점 대비', value: DASH, sub: '2013년~ 거래 없음' }
  return [six, peak]
}

// ---------------------------------------------------------------------------
// 시세 탭 — 실거래가 흐름 기간 / 실거래 표
// ---------------------------------------------------------------------------

/** 내용 탭(저장하지 않음 — 상세를 열면 항상 시세) */
export type ContentTab = 'price' | 'buy' | 'info'

export const CONTENT_TABS: readonly { value: ContentTab; label: string }[] = [
  { value: 'price', label: '시세' },
  { value: 'buy', label: '살 각' },
  { value: 'info', label: '단지 정보' },
]

export const DEFAULT_TAB: ContentTab = 'price'

export type Period = 12 | 36 | 84 | 'all'

export const PERIODS: readonly { value: Period; label: string }[] = [
  { value: 12, label: '1년' },
  { value: 36, label: '3년' },
  { value: 84, label: '7년' },
  { value: 'all', label: '전체' },
]

export const DEFAULT_PERIOD: Period = 84

/** 실거래 표 첫 표시 행 수(BANB-82: 10 → 5) */
export const FIRST_ROWS = 5

/**
 * 실거래 표에 보일 행과 더보기 글자. 5건 이하면 더보기 없음(Q3).
 * 건수 N은 표 행 수와 같다(해제도 행으로 보이므로 포함, L-06).
 */
export function tradeRows<T>(trades: readonly T[], expanded: boolean): { rows: readonly T[]; more: string | null } {
  if (expanded || trades.length <= FIRST_ROWS) return { rows: trades, more: null }
  return { rows: trades.slice(0, FIRST_ROWS), more: `더보기 (7년 ${trades.length.toLocaleString('ko-KR')}건)` }
}

// ---------------------------------------------------------------------------
// 단지 정보 탭
// ---------------------------------------------------------------------------

export interface InfoInput extends HeadInput, RatioInput, CountOrigins {
  sidoName: string | null
  jibun: string | null
  buildings: number | null
  hallwayType: string | null
  /** 난방 방식(K-apt 원문, BANB-94). 변형 원문도 그대로 보여 준다(필터만 미확인) */
  heatingType: string | null
  parkingSpaces: number | null
  builder: string | null
  matchStatus: string
}

export interface InfoRow {
  label: string
  /** null = 그 칸만 "정보 없음" */
  value: string | null
}

/** K-apt 와 연결된 단지인지(matched_jibun / matched_name). pending·unmatched 는 단지 정보가 없다. */
export function isKaptMatched(matchStatus: string): boolean {
  return matchStatus.startsWith('matched')
}

/** `1,230세대 · 12개동` — 한쪽만 있으면 있는 값만(Q4), 둘 다 없으면 null */
export function householdsAndBuildings(households: number | null, buildings: number | null): string | null {
  const parts = [
    households !== null ? `${households.toLocaleString('ko-KR')}세대` : null,
    buildings !== null ? `${buildings.toLocaleString('ko-KR')}개동` : null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** 세대당 주차 `세대당 1.20대` — 지도 요약 시트와 같은 표시 함수(소수 둘째 자리 내림, BANB-89). 세대수 없거나 0이면 계산 불가 */
export function parkingPerHousehold(parkingSpaces: number | null, households: number | null): string | null {
  const label = parkingPerHouseholdLabel(parkingSpaces, households)
  return label === null ? null : `세대당 ${label}`
}

/**
 * 단지 정보 표. K-apt 미연결이면 null(카드 전체 "단지 정보 없음", I-02).
 * BANB-123: 미연결이어도 건축물대장 세대수가 있으면 `세대·동`·`주차` 두 줄만 보인다(주차 없으면 "정보 없음").
 *   대장 주차만 있고 세대수가 없으면 세대당 주차를 낼 수 없어 "단지 정보 없음" 그대로(QA I-01~I-03, 기획 Q5).
 * 세대수·주차는 repo 가 K-apt 우선·없으면 대장으로 합친 값이다(lib/counts).
 * 사용승인일이 없으면 실거래 건축년도로 연차를 낸다(Q12 보완, I-06).
 */
export function infoRows(c: InfoInput, todayYear: number): InfoRow[] | null {
  if (!isKaptMatched(c.matchStatus)) {
    if (c.householdsFrom !== 'ledger' || c.households === null) return null
    return [
      { label: '세대·동', value: householdsAndBuildings(c.households, c.buildings) },
      { label: '주차', value: parkingPerHousehold(c.parkingSpaces, c.households) },
    ]
  }
  const addr = [shortSido(c.sidoName), c.sigunguName, c.umdName, c.jibun].filter(Boolean).join(' ')
  const age = ageYears(c.approvedOn, c.buildYear, todayYear)
  const ageText = age !== null ? ` (${age}년차)` : ''
  const approved = c.approvedOn ? `${dot(c.approvedOn.slice(0, 7))}${ageText}` : c.buildYear ? `${c.buildYear}년 준공${ageText}` : null
  return [
    { label: '주소', value: addr || null },
    { label: '사용승인', value: approved },
    { label: '세대·동', value: householdsAndBuildings(c.households, c.buildings) },
    { label: '복도유형', value: c.hallwayType },
    { label: '난방', value: c.heatingType },
    { label: '주차', value: parkingPerHousehold(c.parkingSpaces, c.households) },
    { label: '시공사', value: c.builder },
  ]
}

/**
 * 단지 정보 카드 아래 출처 줄 항목(BANB-123, QA I-05~I-09). 값 옆에는 출처를 붙이지 않고 여기 항목별로 적는다.
 *   K-apt: 연결 단지, 또는 카드 전체 "단지 정보 없음"일 때(지금처럼). 미연결 + 대장 표면 뺀다.
 *   대장 세대수·주차: 표에 실제로 보인 항목만(세대당 주차는 세대수도 있어야 보임).
 *   용적률·건폐율: 줄이 보일 때(조회 전이면 줄과 함께 숨김).
 */
export function infoSources(c: InfoInput, rows: InfoRow[] | null, ratioShown: boolean): string[] {
  const shown = (label: string) => rows?.some((r) => r.label === label && r.value !== null) ?? false
  const ledger = ledgerSourceLabel({
    householdsFrom: shown('세대·동') ? c.householdsFrom : null,
    parkingFrom: shown('주차') ? c.parkingFrom : null,
  })
  const kapt = isKaptMatched(c.matchStatus) || rows === null
  return [kapt ? '공동주택 단지정보(K-apt)' : null, ledger, ratioShown ? '용적률·건폐율 건축물대장' : null].filter((x): x is string => x !== null)
}
