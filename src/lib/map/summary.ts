/**
 * 지도 마커·요약 시트용 단지 판정(순수 함수). 화면·카카오맵과 무관하게 테스트한다.
 *
 * "내 예산 안" 판정(기획 결정 2026-11-27, docs/spec-mvp.md 2절):
 *   평형별 최근 1건 실거래가(area_types.latest_price, 해제 제외)로 계산한 필요 자금 ≤ 종잣돈이면 예산 안.
 *   단지에 평형이 여럿이면 한 평형이라도 예산 안이면 단지를 예산 안으로 본다. 거래 없는 평형은 판정에서 뺀다.
 */
import type { NeedResult } from '../calc/engine'

/** 평형 요약(area_types 의 요약값만) */
export interface AreaSummary {
  id: number
  exclusiveArea: number // 전용 ㎡
  supplyArea: number | null // 공급 ㎡ (건축물대장)
  latestPrice: number | null // 최근 1건(해제 제외) 만원
  latestDate: string | null // YYYY-MM-DD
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
  households: number | null
  hallwayType: string | null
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

const PYEONG_M2 = 3.3058

/** 공급면적 → 평형(반올림 정수, 명세 3절) */
export function pyeongOf(supplyArea: number): number {
  return Math.round(supplyArea / PYEONG_M2)
}

/** 마커 2번째 줄: 공급면적이 있으면 "34평", 없으면 "전용 84㎡"(공급 미확인) */
export function markerAreaLabel(area: AreaSummary): string {
  if (area.supplyArea !== null) return `${pyeongOf(area.supplyArea)}평`
  return `전용 ${Math.round(area.exclusiveArea)}㎡`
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
  const traded = complex.areas.filter(isTraded)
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

/** "내 예산 안" 토글이 켜져 있으면 예산 안 단지만 남긴다(QA C-05~C-10). */
export function visibleViews(views: readonly ComplexView[], budgetOnly: boolean): ComplexView[] {
  return budgetOnly ? views.filter((v) => v.inBudget === true) : [...views]
}
