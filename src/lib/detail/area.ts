/**
 * 평형 표기(명세 3절, docs/design.md "면적", QA D-04~D-06). 순수 함수.
 *   공급 있음: 제목 "34평", 설명 "전용 84.80㎡ · 공급 111.52㎡", 출처 "대장"
 *   공급 없음: 제목 "전용 84.97㎡", 설명 "(전용 26평) · 공급 미확인" → 한 줄로 "전용 84.97㎡(전용 26평)"
 * 상세에서는 전용·공급을 소수 둘째 자리까지 보여준다(같은 단지 84.79·84.98㎡ 평형을 구분하려고).
 *
 * ㎡ 모드(BANB-80 3절): 전용㎡가 제목. 제목 "84.80㎡", 부제 "공급 111.52㎡ · 34평"(공급 없으면 "공급 미확인").
 */
import type { AreaUnit } from '../areaUnit'
import { pyeongOf } from '../map/summary'

export type SupplySource = 'ledger' | 'not_found' | null

export interface AreaLabelInput {
  exclusiveArea: number
  supplyArea: number | null
  supplySource: SupplySource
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

/**
 * 지도 요약 시트 한 줄 표기(소수 둘째 자리 — 마커와 달리 84.79·84.98㎡ 타입을 구분).
 *   평: "34평 · 전용 84.80㎡" / 공급 없음 "전용 84.80㎡"
 *   ㎡: "84.80㎡ · 공급 111.52㎡ · 34평" / 공급 없음 "84.80㎡ · 공급 미확인"
 */
export function sheetAreaLabel(a: { exclusiveArea: number; supplyArea: number | null }, unit: AreaUnit = 'pyeong'): string {
  if (unit === 'm2') return `${m2(a.exclusiveArea)} · ${a.supplyArea !== null ? m2SupplySub(a.supplyArea) : '공급 미확인'}`
  const ex = `전용 ${m2(a.exclusiveArea)}`
  return a.supplyArea !== null ? `${pyeongOf(a.supplyArea)}평 · ${ex}` : ex
}
