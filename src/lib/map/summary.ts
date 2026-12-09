/**
 * 지도 마커·요약 시트용 단지 판정(순수 함수). 화면·카카오맵과 무관하게 테스트한다.
 *
 * "내 예산 안" 판정(기획 결정 2026-11-27, docs/spec-mvp.md 2절):
 *   평형별 최근 1건 실거래가(해제 제외)로 계산한 필요 자금 ≤ 종잣돈이면 예산 안.
 *   평형 = 평형 그룹(area_groups, BANB-143): 최근가는 그룹 안 모든 타입 거래 중 가장 최근, 계산 면적은 그룹 최소 전용.
 *   단지에 평형이 여럿이면 한 평형이라도 예산 안이면 단지를 예산 안으로 본다. 거래 없는 평형은 판정에서 뺀다.
 */
import type { NeedResult } from '../calc/engine'
import { floorM2, type AreaUnit } from '../areaUnit'
import { formatManwon } from '../money'

/**
 * 평형 요약. 지도는 평형 그룹(area_groups, BANB-143 — 같은 평형 타입을 합친 값)을 1개 = 평형 1개로 쓴다:
 * id = 대표 타입 id, exclusiveArea = 그룹 최소 전용(표시·버킷·계산), supplyArea = 평 표시용 공급.
 */
export interface AreaSummary {
  id: number
  /** 그룹 구성 타입 id(스크랩 상태·해제에 쓴다). 없으면 [id] */
  typeIds?: number[]
  exclusiveArea: number // 전용 ㎡ (그룹 최소)
  /** 그룹 최대 전용(요약 시트 범위 표기). 없으면 exclusiveArea */
  exclusiveMax?: number
  supplyArea: number | null // 공급 ㎡ (건축물대장)
  latestPrice: number | null // 최근 1건(해제 제외) 만원
  latestDate: string | null // YYYY-MM-DD
  /** 전월세 요약(BANB-98, area_types 계산값 그대로). 없거나 null = 미확인. 지도 필터(BANB-99)만 쓴다 */
  jeonseRatio?: number | null // 전세가율 정수 %
  jeonseGap?: number | null // 갭 만원(음수 = 마이너스 갭)
  rentYieldTenths?: number | null // 월세수익률 0.1% 단위 정수
}

export interface ComplexSummary {
  id: number
  name: string
  lat: number
  lng: number
  sigunguCode: string
  umdName: string | null
  approvedOn: string | null // 사용승인일 YYYY-MM-DD (K-apt)
  buildYear: number | null // 건축년도(실거래, K-apt 미매칭 때)
  households: number | null // K-apt 우선, 없으면 건축물대장(BANB-123, repo 가 합침)
  hallwayType: string | null // K-apt 원문(필터에서 normalizeHallway)
  heatingType: string | null // K-apt 난방 원문(필터에서 normalizeHeating, BANB-94)
  parkingSpaces: number | null // 총 주차대수(K-apt 우선, 없으면 건축물대장, BANB-123)
  floorAreaRatio?: number | string | null // 용적률 원값(건축물대장, BANB-107). 필터는 정수 % 내림(BANB-108). null = 값 없음·조회 전
  buildingCoverageRatio?: number | string | null // 건폐율 원값. 같은 규칙
  areas: AreaSummary[]
}

export type TradedArea = AreaSummary & { latestPrice: number; latestDate: string }

/** 평형 하나의 필요 자금 계산(엔진 호출을 감싼 것). 화면에서 policy·profile·지역을 묶어 넘긴다. */
export type Judge = (complex: ComplexSummary, area: TradedArea) => NeedResult

export interface ComplexView {
  complex: ComplexSummary
  /** 마커·시트에 보여줄 대표 평형. 거래가 하나도 없으면 null */
  rep: TradedArea | null
  /** 대표 평형의 필요 자금(내 조건이 없으면 null) */
  need: NeedResult | null
  /** 예산 안 여부. 내 조건이 없으면 null(판정 안 함) */
  inBudget: boolean | null
  /** 거래가 있는 평형 수 */
  tradedCount: number
}

export const PYEONG_M2 = 3.3058

/** 공급면적 → 평형(반올림 정수, 명세 3절) */
export function pyeongOf(supplyArea: number): number {
  return Math.round(supplyArea / PYEONG_M2)
}

/**
 * 마커 평형 표기.
 *   평 모드: 공급면적이 있으면 "34평", 없으면 "전용 84㎡"(공급 미확인)
 *   ㎡ 모드: 전용 "84㎡"
 * 정수 ㎡는 버림(결정 기록 Q3: 84.97 → 84).
 */
export function markerAreaLabel(area: Pick<AreaSummary, 'exclusiveArea' | 'supplyArea'>, unit: AreaUnit = 'pyeong'): string {
  if (unit === 'm2') return `${floorM2(area.exclusiveArea)}㎡`
  if (area.supplyArea !== null) return `${pyeongOf(area.supplyArea)}평`
  return `전용 ${floorM2(area.exclusiveArea)}㎡`
}

/** 이 레벨 이하(가까이)에서는 마커 2줄째에 세대수도 쓴다(BANB-80 2절, 디자인 리뷰에서 조정 가능) */
export const HOUSEHOLDS_UNTIL_LEVEL = 3

/** 마커 2번째 줄(QA M-04~M-06): 레벨 1~3 "34평 · 1,230세대", 그보다 멀거나 세대수 미확인이면 평형만 */
export function markerSubLabel(
  area: Pick<AreaSummary, 'exclusiveArea' | 'supplyArea'>,
  households: number | null,
  level: number,
  unit: AreaUnit = 'pyeong',
): string {
  const a = markerAreaLabel(area, unit)
  return households !== null && level <= HOUSEHOLDS_UNTIL_LEVEL ? `${a} · ${households.toLocaleString('ko-KR')}세대` : a
}

/** N년차 = 올해 − 사용승인 연도 + 1 (BANB-64 Q12). 사용승인일이 없으면 건축년도로. */
export function ageYears(approvedOn: string | null, buildYear: number | null, todayYear: number): number | null {
  const year = approvedOn ? Number(approvedOn.slice(0, 4)) : buildYear
  if (!year || !Number.isFinite(year)) return null
  const age = todayYear - year + 1
  return age >= 1 ? age : null
}

/** 최근 거래일 표시: 올해면 "10.24", 아니면 "2025.10.24" */
export function formatTradeDate(date: string, todayYear: number): string {
  const [y, m, d] = date.split('-')
  return Number(y) === todayYear ? `${m}.${d}` : `${y}.${m}.${d}`
}

function isTraded(a: AreaSummary): a is TradedArea {
  return a.latestPrice !== null && a.latestDate !== null
}

/** 가장 최근에 거래된 평형. 같은 날이면 전용이 작은 평형, 그다음 id 순(결정적으로). */
function mostRecent<T extends TradedArea>(areas: T[]): T | null {
  let best: T | null = null
  for (const a of areas) {
    if (
      best === null ||
      a.latestDate > best.latestDate ||
      (a.latestDate === best.latestDate &&
        (a.exclusiveArea < best.exclusiveArea || (a.exclusiveArea === best.exclusiveArea && a.id < best.id)))
    ) {
      best = a
    }
  }
  return best
}

/**
 * 단지 하나를 판정한다.
 * - 대표 평형: 예산 안이면 예산 안 평형 중 가장 최근 거래, 아니면 전체 중 가장 최근 거래.
 *   (마커 색과 마커 숫자가 서로 맞게 하려는 것)
 * - judge 가 null(내 조건 미입력)이면 판정하지 않고 가장 최근 거래 평형만 고른다.
 */
export function viewComplex(complex: ComplexSummary, judge: Judge | null): ComplexView {
  return viewComplexOf(complex, complex.areas, judge)
}

/**
 * viewComplex 규칙을 평형 일부(areas)에만 적용한다 — 지도 필터를 통과한 평형만으로 대표·색을 고를 때(BANB-80 Q1).
 * 반환하는 complex 는 원래 단지 그대로(요약 시트의 스크랩 평형 목록 등은 전체 평형을 쓴다).
 */
export function viewComplexOf(complex: ComplexSummary, areas: readonly AreaSummary[], judge: Judge | null): ComplexView {
  const traded = areas.filter(isTraded)
  if (judge === null) {
    return { complex, rep: mostRecent(traded), need: null, inBudget: null, tradedCount: traded.length }
  }
  const judged = traded.map((area) => ({ area, need: judge(complex, area) }))
  const ok = judged.filter((j) => j.need.balanceWon !== null && j.need.balanceWon >= 0)
  const pool = ok.length > 0 ? ok : judged
  const rep = mostRecent(pool.map((j) => j.area))
  const need = rep === null ? null : (pool.find((j) => j.area === rep)?.need ?? null)
  return { complex, rep, need, inBudget: ok.length > 0, tradedCount: traded.length }
}

/** 마커 aria-label(QA M-08): 세대수는 레벨과 무관하게 넣고, 미확인이면 뺀다 */
export function markerAriaLabel(view: ComplexView, unit: AreaUnit): string {
  const { complex, rep, inBudget } = view
  const hh = complex.households !== null ? `, ${complex.households.toLocaleString('ko-KR')}세대` : ''
  const budget = inBudget === true ? ', 예산 안' : inBudget === false ? ', 예산 밖' : ''
  return rep
    ? `${complex.name}${hh}, ${markerAreaLabel(rep, unit)} 최근 거래 ${formatManwon(rep.latestPrice)}${budget}`
    : `${complex.name}${hh}, 거래 없음`
}
