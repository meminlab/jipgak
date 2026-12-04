/**
 * 건축물대장 총괄표제부·표제부 → 단지 세대수·총주차대수(BANB-123). 순수 함수만 둔다(단위 테스트 대상).
 * 용적률 수집(BANB-107, ratio.ts)이 받은 응답을 그대로 쓴다 — 이 값 때문에 호출을 더 하지 않는다.
 *
 * 응답 필드(2026-12-04 표본 100단지로 확인)
 *   - 세대수 hhldCnt : 총괄표제부·표제부 둘 다 있음
 *   - 주차 indrAutoUtcnt + indrMechUtcnt + oudrAutoUtcnt + oudrMechUtcnt(옥내·옥외 자주식·기계식 대수) : 둘 다 있음
 *     총괄표제부에는 totPkngCnt 도 있으나 네 값 합과 8/53행이 달랐고 K-apt 일치율이 나아지지 않아 쓰지 않는다.
 *
 * 값 고르는 규칙 (세대수·주차를 따로 판정한다)
 *   1. 같은 지번을 2개 이상 단지가 쓰면 미확인(shared_lot) — 한 대장을 두 단지에 나눌 수 없다.
 *   2. 총괄표제부 값 중 0·빈 값을 빼고 남은 값이 모두 같으면 쓴다(recap). 서로 다르면 미확인(conflict).
 *   3. 남은 값이 없으면 표제부: 세대수 = 주건축물(mainAtchGbCd 0) hhldCnt 합, 주차 = 전체 행(부속 주차장 포함) 합(title).
 *      - 세대수: 주건축물 중 0세대 동은 주용도(mainPurpsCdNm)가 비주거(상가·주차·근린생활시설 등)면 빼고 더한다.
 *        주거 용도(RESIDENTIAL_PURPOSES)이거나 주용도가 빈 값인 동이 0세대면 합을 믿을 수 없어 미확인(residential_zero, QA H-07, 기획 Q2).
 *      - 표제부를 부르지 않았으면(용적률이 총괄표제부에서 정해짐) 미확인(title_skipped) — 이 값 때문에 호출을 늘리지 않는다.
 *      - 표제부를 끝 쪽까지 못 받았으면 미확인(incomplete).
 *      - 총괄표제부·표제부 모두 0건이면 not_registered, 합이 0이면 no_value.
 *   hoCnt(호수)로 세대수를 대신하지 않는다(표본에서 hhldCnt 0·hoCnt 있음 0건).
 */
import type { RatioRow } from './ratio.ts'

/** 값을 쓴 출처 */
export type CountValueSource = 'recap' | 'title'
/** 미확인 사유 */
export type CountUnknownReason =
  | 'no_address' // 법정동·지번 없음(주소 연결 실패, 호출 안 함)
  | 'block_jibun' // 본번 없음(블록 지번, 호출 안 함)
  | 'shared_lot' // 같은 지번을 2개 이상 단지가 씀
  | 'not_registered' // 총괄표제부·표제부 모두 0건
  | 'no_value' // 값이 0·빈 값
  | 'conflict' // 총괄표제부 여러 개 값이 다름
  | 'title_skipped' // 총괄표제부에 값이 없고 표제부는 부르지 않음(호출 안 늘림)
  | 'incomplete' // 표제부를 끝 쪽까지 못 받음
  | 'residential_zero' // 표제부 주거 용도(또는 용도 빈 값) 주건축물에 0세대 동이 있음
  | 'error' // 서로 다른 날 3번 연속 호출 오류
export type CountSource = CountValueSource | CountUnknownReason

export const COUNT_SOURCES: readonly CountSource[] = [
  'recap',
  'title',
  'no_address',
  'block_jibun',
  'shared_lot',
  'not_registered',
  'no_value',
  'conflict',
  'title_skipped',
  'incomplete',
  'residential_zero',
  'error',
]

/**
 * 주거로 보는 주용도(건축물대장 mainPurpsCdNm). 이 용도의 주건축물이 0세대면 세대수 미확인.
 * 표본(12-04) 표제부 주건축물 주용도: 공동주택·단독주택·제1·2종근린생활시설·근린생활시설·자동차관련시설·노유자시설·교육연구시설·업무시설·판매시설.
 * 업무·판매시설도 세대가 있으면(주상복합·오피스텔) 더하지만, 0세대면 비주거로 보고 뺀다.
 */
export const RESIDENTIAL_PURPOSES: readonly string[] = ['단독주택', '공동주택', '아파트', '연립주택', '다세대주택', '다가구주택', '다중주택', '공관', '기숙사']

/** 0세대 주건축물을 빼도 되는지: 주용도가 있고 주거 용도가 아니면 뺀다(빈 값은 주거로 봄 — 보수적) */
export function isNonResidential(purpose: string | null | undefined): boolean {
  const p = (purpose ?? '').trim()
  return p !== '' && !RESIDENTIAL_PURPOSES.includes(p)
}

export interface CountPick {
  /** 1 이상 정수. 미확인이면 null */
  value: number | null
  source: CountSource
}

export interface CountsDecision {
  households: CountPick
  parking: CountPick
}

/** 표제부 조회 결과. 부르지 않았으면 null */
export interface TitleRows {
  rows: readonly RatioRow[]
  total: number
  /** 끝 쪽까지 받았는지(rows 가 total 개) */
  complete: boolean
}

/** 원문 → 0 이상 정수. 숫자가 아니거나 빈 값이면 0 */
export function countOf(raw: string | null | undefined): number {
  const t = (raw ?? '').trim()
  if (!/^\d+(\.0+)?$/.test(t)) return 0
  return Number.parseInt(t, 10)
}

/** 주차 네 값 합. 하나도 없으면 0 */
export function parkingOf(raws: readonly (string | null | undefined)[]): number {
  return raws.reduce((s, r) => s + countOf(r), 0)
}

/** 총괄표제부 값들: 0 을 뺀 값이 모두 같으면 그 값, 다르면 conflict, 없으면 none */
function recapCount(values: readonly number[]): { kind: 'value'; value: number } | { kind: 'conflict' } | { kind: 'none' } {
  const ok = values.filter((v) => v > 0)
  if (ok.length === 0) return { kind: 'none' }
  return ok.every((v) => v === ok[0]) ? { kind: 'value', value: ok[0] } : { kind: 'conflict' }
}

/**
 * 단지 1곳의 세대수·주차를 고른다.
 * @param recap 총괄표제부 행(0건이면 빈 배열)
 * @param title 표제부(부르지 않았으면 null)
 * @param sharedLot 같은 지번을 다른 단지도 쓰는지
 */
export function decideCounts(recap: readonly RatioRow[], title: TitleRows | null, sharedLot: boolean): CountsDecision {
  if (sharedLot) return { households: { value: null, source: 'shared_lot' }, parking: { value: null, source: 'shared_lot' } }

  /** fromTitle: 숫자 = 표제부 합, 문자열 = 미확인 사유(합 0 이 아닌 다른 이유) */
  const pick = (fromRecap: (r: RatioRow) => number, fromTitle: (rows: readonly RatioRow[]) => number | CountUnknownReason): CountPick => {
    const r = recapCount(recap.map(fromRecap))
    if (r.kind === 'value') return { value: r.value, source: 'recap' }
    if (r.kind === 'conflict') return { value: null, source: 'conflict' }
    if (title === null) return { value: null, source: 'title_skipped' }
    if (recap.length === 0 && title.total === 0) return { value: null, source: 'not_registered' }
    if (!title.complete) return { value: null, source: 'incomplete' }
    const sum = fromTitle(title.rows)
    if (typeof sum === 'string') return { value: null, source: sum }
    return sum > 0 ? { value: sum, source: 'title' } : { value: null, source: 'no_value' }
  }

  return {
    households: pick(
      (r) => r.households ?? 0,
      (rows) => {
        let sum = 0
        for (const r of rows) {
          if (r.main !== true) continue
          const h = r.households ?? 0
          if (h > 0) sum += h
          else if (!isNonResidential(r.purpose)) return 'residential_zero'
        }
        return sum
      },
    ),
    parking: pick(
      (r) => r.parking ?? 0,
      (rows) => rows.reduce((s, r) => s + (r.parking ?? 0), 0),
    ),
  }
}
