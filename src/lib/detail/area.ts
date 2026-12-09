/**
 * 평형 표기(명세 3절, docs/design.md "면적", QA D-04~D-06). 순수 함수.
 *   공급 있음: 제목 "34평", 설명 "전용 84.80㎡ · 공급 111.52㎡", 출처 "대장"
 *   공급 없음: 제목 "전용 84.97㎡", 설명 "(전용 26평) · 공급 미확인" → 한 줄로 "전용 84.97㎡(전용 26평)"
 * 상세에서는 전용·공급을 소수 둘째 자리까지 보여준다(같은 단지 84.79·84.98㎡ 평형을 구분하려고).
 *
 * ㎡ 모드(BANB-80 3절): 전용㎡가 제목. 제목 "84.80㎡", 부제 "공급 111.52㎡ · 34평"(공급 없으면 "공급 미확인").
 */
import { floorM2, type AreaUnit } from '../areaUnit'
import { pyeongOf } from '../map/summary'

export type SupplySource = 'ledger' | 'not_found' | null

export interface AreaLabelInput {
  exclusiveArea: number
  supplyArea: number | null
  supplySource: SupplySource
  /** 평형 그룹(BANB-143) 값. typeCount 2 이상이면 범위 표기(없거나 1이면 지금 표기) */
  typeCount?: number
  exclusiveMax?: number
  supplyMin?: number | null
  supplyMax?: number | null
}

export const m2 = (v: number) => `${v.toFixed(2)}㎡`

export interface AreaLabel {
  title: string
  sub: string
  /** 한 줄 표기 */
  full: string
  /** 공급면적 출처 표시 */
  source: '대장' | '공급 미확인' | '확인 중'
}

export function areaLabel(a: AreaLabelInput, checking = false, unit: AreaUnit = 'pyeong'): AreaLabel {
  const pending = checking && a.supplyArea === null && a.supplySource === null
  const rangeText = groupRangeText(a, pending)
  if (rangeText !== null) {
    // 평형 그룹(타입 2개 이상): 제목은 마커와 같은 표기(평 = 대표 공급, ㎡ = 최소 전용 버림), 설명 = 범위
    const title =
      unit === 'pyeong' && a.supplyArea !== null ? `${pyeongOf(a.supplyArea)}평` : unit === 'm2' ? `${floorM2(a.exclusiveArea)}㎡` : `전용 ${floorM2(a.exclusiveArea)}㎡`
    return {
      title,
      sub: rangeText,
      full: `${title} (${rangeText})`,
      source: a.supplyArea !== null ? '대장' : pending ? '확인 중' : '공급 미확인',
    }
  }
  if (unit === 'm2') {
    const title = m2(a.exclusiveArea)
    const sub = a.supplyArea !== null ? m2SupplySub(a.supplyArea) : pending ? '공급 확인 중' : '공급 미확인'
    return {
      title,
      sub,
      full: `${title} (${sub})`,
      source: a.supplyArea !== null ? '대장' : pending ? '확인 중' : '공급 미확인',
    }
  }
  if (a.supplyArea !== null) {
    const title = `${pyeongOf(a.supplyArea)}평`
    const sub = `전용 ${m2(a.exclusiveArea)} · 공급 ${m2(a.supplyArea)}`
    return { title, sub, full: `${title} (${sub})`, source: '대장' }
  }
  const title = `전용 ${m2(a.exclusiveArea)}`
  const ex = `(전용 ${pyeongOf(a.exclusiveArea)}평)`
  return {
    title,
    sub: `${ex} · ${pending ? '공급 확인 중' : '공급 미확인'}`,
    full: `${title}${ex}`,
    source: pending ? '확인 중' : '공급 미확인',
  }
}

/** ㎡ 모드 부제(공급 있음): "공급 111.52㎡ · 34평" */
export function m2SupplySub(supplyArea: number): string {
  return `공급 ${m2(supplyArea)} · ${pyeongOf(supplyArea)}평`
}

function m2Range(min: number, max: number): string {
  return min === max ? m2(min) : `${min.toFixed(2)}~${m2(max)}`
}

/**
 * 평형 그룹 범위(상세 평형 정보, 명세 3절): `전용 59.99~60.00㎡ · 공급 81.30~81.80㎡ · 타입 2개`.
 * 공급은 있는 값만으로(1개면 단일 값, AQ3), 모두 없으면 `공급 미확인`(조회 중이면 `공급 확인 중`). 타입 1개면 null.
 */
export function groupRangeText(
  g: Pick<AreaLabelInput, 'exclusiveArea' | 'typeCount' | 'exclusiveMax' | 'supplyMin' | 'supplyMax'>,
  supplyPending = false,
): string | null {
  if (!g.typeCount || g.typeCount < 2) return null
  const supply =
    g.supplyMin != null && g.supplyMax != null
      ? `공급 ${m2Range(g.supplyMin, g.supplyMax)}`
      : supplyPending
        ? '공급 확인 중'
        : '공급 미확인'
  return `전용 ${m2Range(g.exclusiveArea, g.exclusiveMax ?? g.exclusiveArea)} · ${supply} · 타입 ${g.typeCount}개`
}

/**
 * 지도 요약 시트 한 줄 표기(소수 둘째 자리). 평형 그룹이면 전용을 범위로(59.99~60.00㎡).
 *   평: "34평 · 전용 84.80㎡" / 공급 없음 "전용 84.80㎡"
 *   ㎡: "84.80㎡ · 공급 111.52㎡ · 34평" / 공급 없음 "84.80㎡ · 공급 미확인"
 */
export function sheetAreaLabel(
  a: { exclusiveArea: number; supplyArea: number | null; exclusiveMax?: number },
  unit: AreaUnit = 'pyeong',
): string {
  // 평형 그룹(BANB-143)은 전용을 범위로: "25평 · 전용 59.99~60.00㎡"
  const exM2 = m2Range(a.exclusiveArea, a.exclusiveMax ?? a.exclusiveArea)
  if (unit === 'm2') return `${exM2} · ${a.supplyArea !== null ? m2SupplySub(a.supplyArea) : '공급 미확인'}`
  const ex = `전용 ${exM2}`
  return a.supplyArea !== null ? `${pyeongOf(a.supplyArea)}평 · ${ex}` : ex
}
