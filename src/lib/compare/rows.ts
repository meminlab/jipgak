/**
 * 비교 표 행 정의(BANB-112) — 순수 함수. **행은 여기 한곳에만 정의한다.**
 * 다음 이슈가 행을 더할 때(A1 입지 → `location` 묶음, BANB-107 용적률·건폐율 → `complex` 묶음 끝 또는 새 묶음)
 * COMPARE_GROUPS 에 묶음·행만 넣으면 화면은 그대로 그린다. 값 계산은 상세와 같은 함수를 부른다.
 *
 * 묶음 순서: 가격 → 살 각 → 단지(끝에 용적률·건폐율, BANB-107) → 전세 → 입지(BANB-113 A1a · BANB-114 A1b). 승자 표시는 하지 않는다(값만 나란히).
 * 입지 칸은 상세 입지 카드와 같은 lib/location/view 값. 계산 전·좌표 없음·묶음 계산 전은 `—`, 계산했는데 3km 안에 없으면 `3km 안에 없음`.
 * 학원·병원·마트 줄은 그 묶음(store·mart)이 계산 전인 열만 있으면 모든 열이 `—`라 숨는다(기획 결정 12-03, A1b 적재 전).
 * 값이 없으면 value = null → 화면이 `—`(U+2014). 비교 중인 모든 열이 빈 행은 숨기고, 묶음의 행이 모두 숨으면 묶음 제목도 숨긴다(BANB-123).
 * 세대수·세대당 주차는 K-apt 가 없으면 건축물대장 값(BANB-123, K-apt 연결과 상관없이). 동수 행은 없다(BANB-123, 상세에는 있음).
 */
import { computeNeed, displayBalance, displayNeed, isProfileReady, type BuyerProfile } from '../calc/engine'
import { regionOf, type Policy } from '../calc/policy'
import { floorM2, type AreaUnit } from '../areaUnit'
import { m2 } from '../detail/area'
import type { RentStats } from '../detail/rent'
import { changeTenths, formatChange, recentRange, type Trade } from '../detail/stats'
import type { CountOrigins } from '../counts'
import { dot, isKaptMatched } from '../detail/view'
import { parkingPerHouseholdLabel } from '../map/filter'
import { ageYears, pyeongOf } from '../map/summary'
import { formatManwon } from '../money'
import { regulationBadges, type Regulation, type RegulationBadge } from '../regulation'
import { ratioPercent } from '../ratio'
import { locationRows, NOT_WITHIN_TEXT, type LocationMetrics, type LocationRow } from '../location/view'
import { basisM2, perPyeong, type Basis } from './chart'

export const DASH = '—'

/** 열 하나에 필요한 값(repo.ComplexDetail·DetailArea 에서 필요한 칸만) */
export interface ColumnComplex extends CountOrigins {
  id: number
  name: string
  sigunguCode: string
  isCapitalArea: boolean
  approvedOn: string | null
  buildYear: number | null
  /** 세대수·총주차대수: K-apt 우선, 없으면 건축물대장(repo 가 합친 값, 가져온 곳은 *From) */
  households: number | null
  hallwayType: string | null
  heatingType: string | null
  parkingSpaces: number | null
  builder: string | null
  matchStatus: string
  /** 용적률·건폐율 원값(건축물대장, BANB-107). 표시는 상세와 같은 정수 % 내림 */
  floorAreaRatio: number | string | null
  buildingCoverageRatio: number | string | null
  /** 입지 지표(BANB-113). null = 계산 전 또는 좌표 없음(둘 다 `—`) */
  location: LocationMetrics | null
}

/** 열 평형 = 평형 그룹(BANB-144): exclusiveArea = 그룹 최소 전용, supplyArea = 평 표시용 공급, 값 = 합친 거래 */
export interface ColumnArea {
  id: number
  exclusiveArea: number
  /** 그룹 최대 전용(타입 2개 이상이면 범위 표기). 없으면 exclusiveArea */
  exclusiveMax?: number
  supplyArea: number | null
  latestPrice: number | null
  latestDate: string | null
  peakPrice: number | null
  peakDate: string | null
  earlyPeakPrice: number | null
  earlyPeakDate: string | null
  rent: RentStats
}

export interface ColumnData {
  complex: ColumnComplex
  area: ColumnArea
  trades: readonly Trade[]
}

export interface RowContext {
  today: string
  todayYear: number
  basis: Basis
  /** undefined = 불러오는 중, null = 설정값 오류 */
  policy: Policy | null | undefined
  /** undefined = 불러오는 중 */
  profile: BuyerProfile | null | undefined
  regulation: Regulation | null
}

export interface Cell {
  /** null = `—` */
  value: string | null
  sub?: string | null
  /** 대비 % 색(상세와 같음) / 부족·여유 색(상세와 같음) */
  tone?: 'up' | 'down' | 'short' | 'enough' | null
  /** 규제 배지(규제 행만). 비어 있으면 `—` */
  badges?: RegulationBadge[]
}

export interface RowDef {
  id: string
  label: string
  /** 항목명 아래 알약(평당가 `전용면적 기준`) */
  note?: (ctx: RowContext) => string | null
  cell: (col: ColumnData, ctx: RowContext) => Cell
}

export interface GroupDef {
  id: string
  title: string
  /** 내 자금이 있어야 보이는 묶음(없으면 화면이 `내 자금 입력` 한 줄로 바꾼다) */
  needsProfile?: boolean
  rows: RowDef[]
}

const none: Cell = { value: null }

/** 전고점·전전고점 대비: `−6.7%` + `10억 5,000만 · 21.10` */
function changeCell(latest: number | null, peak: number | null, peakDate: string | null): Cell {
  const tenths = changeTenths(latest, peak)
  if (tenths === null || peak === null || peakDate === null) return none
  return {
    value: formatChange(tenths),
    sub: `${formatManwon(peak)} · ${peakDate.slice(2, 4)}.${peakDate.slice(5, 7)}`,
    tone: tenths === 0 ? null : tenths < 0 ? 'down' : 'up',
  }
}

/** 살 각 계산 — 상세 머리 알약(headBalance)·살 각 탭과 같은 입력: 최근 1건 가격·전용면적·지역·정책·내 자금 */
function needOf(col: ColumnData, ctx: RowContext) {
  const { policy, profile } = ctx
  if (col.area.latestPrice === null || !policy || !isProfileReady(profile ?? null)) return null
  try {
    return computeNeed(policy, profile!, regionOf(policy, col.complex.sigunguCode, col.complex.isCapitalArea), col.area.latestPrice, col.area.exclusiveArea)
  } catch {
    return null
  }
}

const kapt = (col: ColumnData, v: string | null): Cell => (isKaptMatched(col.complex.matchStatus) && v !== null ? { value: v } : none)
const text = (v: string | null): Cell => (v !== null ? { value: v } : none)
const householdsText = (c: ColumnComplex) => (c.households !== null ? `${c.households.toLocaleString('ko-KR')}세대` : null)
const parkingText = (c: ColumnComplex) => parkingPerHouseholdLabel(c.parkingSpaces, c.households)
/** 정수 % 한 칸(BANB-107 용적률·건폐율). 없으면 `—` */
const pct = (n: number | null): Cell => (n !== null ? { value: `${n}%` } : none)

/** 입지 칸: 상세 입지 카드의 같은 줄(locationRows)을 그대로 옮긴다. 노선은 부제 앞에 붙인다 */
function locationCell(loc: LocationMetrics | null, id: LocationRow['id']): Cell {
  if (!loc) return none
  const row = locationRows(loc).find((r) => r.id === id)
  if (!row) return none // 그 묶음은 아직 계산 전
  if (row.value === null) return { value: NOT_WITHIN_TEXT }
  const sub = [row.tag, row.sub].filter(Boolean).join(' · ')
  return { value: row.value, sub: sub || null }
}
const LOCATION_ROW_IDS: readonly { id: LocationRow['id']; label: string }[] = [
  { id: 'station', label: '역' },
  { id: 'stations1km', label: '1km 안 역' },
  { id: 'elementary', label: '초등학교' },
  { id: 'middle', label: '중학교' },
  { id: 'park', label: '공원' },
  { id: 'academies', label: '학원 1km 안' },
  { id: 'hospitals', label: '병원·의원 1km 안' },
  { id: 'mart', label: '대형마트' },
]

export const COMPARE_GROUPS: readonly GroupDef[] = [
  {
    id: 'price',
    title: '가격',
    rows: [
      {
        id: 'latest',
        label: '최근 실거래',
        cell: ({ area }) => (area.latestPrice !== null && area.latestDate !== null ? { value: formatManwon(area.latestPrice), sub: dot(area.latestDate) } : none),
      },
      {
        id: 'range6m',
        label: '6개월 범위',
        cell: ({ trades }, { today }) => {
          // 상세 가격 요약 1칸과 같은 recentRange(경계일 제외). 6개월 거래가 없으면 `—`
          const r = recentRange(trades, today)
          if (!r) return none
          return { value: r.min === r.max ? formatManwon(r.min) : `${formatManwon(r.min)} ~ ${formatManwon(r.max)}` }
        },
      },
      { id: 'peak', label: '전고점 대비', cell: ({ area }) => changeCell(area.latestPrice, area.peakPrice, area.peakDate) },
      { id: 'earlyPeak', label: '전전고점 대비', cell: ({ area }) => changeCell(area.latestPrice, area.earlyPeakPrice, area.earlyPeakDate) },
      {
        id: 'perPyeong',
        label: '평당가',
        note: ({ basis }) => (basis === 'exclusive' ? '전용면적 기준' : null),
        cell: ({ area }, { basis }) => {
          // 최근 실거래 1건 ÷ 기준평(명세 보충 Q2). 부제는 나눈 평(정수 표기)
          if (area.latestPrice === null) return none
          const m = basisM2(area, basis)
          return { value: formatManwon(perPyeong(area.latestPrice, m)), sub: `${basis === 'supply' ? '공급' : '전용'} ${pyeongOf(m)}평` }
        },
      },
    ],
  },
  {
    id: 'buy',
    title: '살 각',
    needsProfile: true,
    rows: [
      {
        id: 'need',
        label: '필요 자금',
        cell: (col, ctx) => {
          const n = needOf(col, ctx)
          return n ? { value: formatManwon(displayNeed(n.needWon)) } : none
        },
      },
      {
        id: 'balance',
        label: '부족/여유',
        cell: (col, ctx) => {
          const n = needOf(col, ctx)
          if (!n || n.balanceWon === null) return none
          const b = displayBalance(n.balanceWon)
          return { value: `${formatManwon(b.manwon)} ${b.kind === 'short' ? '부족' : '여유'}`, tone: b.kind }
        },
      },
    ],
  },
  {
    id: 'complex',
    title: '단지',
    rows: [
      {
        id: 'area',
        label: '공급/전용',
        cell: ({ area }) => ({ value: `${area.supplyArea !== null ? area.supplyArea.toFixed(2) : DASH}/${exRange(area)}`, sub: area.supplyArea === null ? '공급 미확인' : null }),
      },
      // BANB-123: 세대수·세대당 주차는 K-apt 가 없으면 건축물대장 값이라 K-apt 연결과 상관없이 보인다
      { id: 'households', label: '세대수', cell: ({ complex }) => text(householdsText(complex)) },
      {
        id: 'age',
        label: '연차',
        cell: ({ complex }, { todayYear }) => {
          // 상세 머리와 같은 ageYears(사용승인일, 없으면 실거래 건축년도)
          const age = ageYears(complex.approvedOn, complex.buildYear, todayYear)
          if (age === null) return none
          return { value: `${age}년차`, sub: complex.approvedOn ? dot(complex.approvedOn.slice(0, 7)) : complex.buildYear ? `${complex.buildYear}년 준공` : null }
        },
      },
      { id: 'hallway', label: '복도유형', cell: (col) => kapt(col, col.complex.hallwayType) },
      { id: 'heating', label: '난방', cell: (col) => kapt(col, col.complex.heatingType) },
      { id: 'parking', label: '세대당 주차', cell: ({ complex }) => text(parkingText(complex)) },
      { id: 'builder', label: '시공사', cell: (col) => kapt(col, col.complex.builder) },
      // BANB-107: 건축물대장 값이라 K-apt 연결과 상관없이 보인다. 조회 전·미확인은 `—`
      { id: 'far', label: '용적률', cell: ({ complex }) => pct(ratioPercent(complex.floorAreaRatio)) },
      { id: 'bcr', label: '건폐율', cell: ({ complex }) => pct(ratioPercent(complex.buildingCoverageRatio)) },
      {
        id: 'regulation',
        label: '규제',
        cell: ({ complex }, { regulation, today }) => {
          const badges = regulationBadges(regulation, complex.sigunguCode, today)
          return { value: null, badges }
        },
      },
    ],
  },
  {
    id: 'rent',
    title: '전세',
    rows: [
      {
        id: 'jeonseRatio',
        label: '전세가율',
        cell: ({ area }) => {
          // BANB-98 저장값·표시 규칙 그대로(상세 전월세 카드): 전세 거래 없음 / 6개월 매매 없으면 미확인
          const r = area.rent
          if (r.jeonsePrice === null) return { value: null, sub: '전세 거래 없음' }
          if (r.jeonseRatio === null) return { value: '미확인', sub: '6개월 매매 없음' }
          return { value: `${r.jeonseRatio}%`, sub: `최근 6개월 ${(r.jeonseCount ?? 0).toLocaleString('ko-KR')}건` }
        },
      },
    ],
  },
  {
    id: 'location',
    title: '입지',
    rows: LOCATION_ROW_IDS.map(({ id, label }) => ({ id, label, cell: ({ complex }: ColumnData) => locationCell(complex.location, id) })),
  },
]

/**
 * 빈 칸인지: 값 없음(`—`)이고 빈 이유 부제도 없음. 빈 이유 부제(전세가율 `6개월 매매 없음` 등)가 있으면 빈 칸으로 보지 않는다(QA C-10).
 * 규제 행은 배지가 0개면 빈 칸(QA C-09, 기획 Q8).
 */
export function isEmptyCell(c: Cell): boolean {
  if (c.badges !== undefined) return c.badges.length === 0
  return c.value === null && !c.sub
}

/**
 * 보일 행(BANB-123): 비교 중인 모든 열이 빈 칸인 행은 숨긴다. 아직 불러오는 중·오류인 열(null)이 있거나 정책·내 자금을 불러오는 중이면 모두 보인다(줄이 들썩이지 않게).
 * 빈 배열이면 묶음 제목도 숨긴다.
 */
export function visibleRows(group: GroupDef, cols: readonly (ColumnData | null)[], ctx: RowContext): RowDef[] {
  // 정책·내 자금을 불러오는 중이면 살 각·규제 칸이 잠깐 비어 있으므로 숨기지 않는다
  if (cols.length === 0 || cols.some((c) => c === null) || ctx.policy === undefined || ctx.profile === undefined) return group.rows
  return group.rows.filter((row) => cols.some((col) => !isEmptyCell(row.cell(col!, ctx))))
}

/** 이 열이 표에 건축물대장 세대수·주차를 실제로 보여 주는지(세대당 주차는 세대수도 있어야 보임) → 표 아래 안내 한 줄 */
export function showsLedgerCounts(c: ColumnComplex): boolean {
  return (c.householdsFrom === 'ledger' && householdsText(c) !== null) || (c.parkingFrom === 'ledger' && parkingText(c) !== null)
}
export const LEDGER_NOTE = '세대수·주차 일부는 건축물대장 기준이에요.'

/** 내 자금이 계산에 쓸 만큼 있는지(없으면 살 각 묶음 대신 한 줄 안내). undefined = 불러오는 중 */
export function profileState(profile: BuyerProfile | null | undefined): 'loading' | 'ready' | 'missing' {
  if (profile === undefined) return 'loading'
  return isProfileReady(profile) ? 'ready' : 'missing'
}

/** 전용 표기. 평형 그룹(타입 2개 이상)이면 범위 `59.99~60.00㎡` */
function exRange(a: { exclusiveArea: number; exclusiveMax?: number }): string {
  const max = a.exclusiveMax ?? a.exclusiveArea
  return max > a.exclusiveArea ? `${a.exclusiveArea.toFixed(2)}~${m2(max)}` : m2(a.exclusiveArea)
}

/**
 * 열 머리 평형 표기: 평 모드 `34평` + 작게 `84.97㎡`, ㎡ 모드 `84.97㎡` + 작게 `공급 34평`.
 * 평형 그룹(타입 2개 이상, BANB-144): 작게 = 전용 범위, ㎡ 모드 제목 = 최소 전용 버림 `59㎡`(상세 탭과 같음)
 */
export function headArea(a: { exclusiveArea: number; exclusiveMax?: number; supplyArea: number | null }, unit: AreaUnit): { title: string; small: string } {
  const multi = (a.exclusiveMax ?? a.exclusiveArea) > a.exclusiveArea
  if (unit === 'm2') {
    const supply = a.supplyArea !== null ? `공급 ${pyeongOf(a.supplyArea)}평` : '공급 미확인'
    return multi ? { title: `${floorM2(a.exclusiveArea)}㎡`, small: `${exRange(a)} · ${supply}` } : { title: m2(a.exclusiveArea), small: supply }
  }
  return a.supplyArea !== null
    ? { title: `${pyeongOf(a.supplyArea)}평`, small: exRange(a) }
    : { title: `전용 ${pyeongOf(a.exclusiveArea)}평`, small: exRange(a) }
}
