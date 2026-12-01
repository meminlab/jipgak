/**
 * 평형 표기(명세 3절, docs/design.md "면적", QA D-04~D-06). 순수 함수.
 *   공급 있음: 제목 "34평", 설명 "전용 84.80㎡ · 공급 111.52㎡", 출처 "대장"
 *   공급 없음: 제목 "전용 84.97㎡", 설명 "(전용 26평) · 공급 미확인" → 한 줄로 "전용 84.97㎡(전용 26평)"
 * 상세에서는 전용·공급을 소수 둘째 자리까지 보여준다(같은 단지 84.79·84.98㎡ 평형을 구분하려고).
 */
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

export function areaLabel(a: AreaLabelInput, checking = false): AreaLabel {
  if (a.supplyArea !== null) {
    const title = `${pyeongOf(a.supplyArea)}평`
    const sub = `전용 ${m2(a.exclusiveArea)} · 공급 ${m2(a.supplyArea)}`
    return { title, sub, full: `${title} (${sub})`, source: '대장' }
  }
  const title = `전용 ${m2(a.exclusiveArea)}`
  const ex = `(전용 ${pyeongOf(a.exclusiveArea)}평)`
  const pending = checking && a.supplySource === null
  return {
    title,
    sub: `${ex} · ${pending ? '공급 확인 중' : '공급 미확인'}`,
    full: `${title}${ex}`,
    source: pending ? '확인 중' : '공급 미확인',
  }
}
