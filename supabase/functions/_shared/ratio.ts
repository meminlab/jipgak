/**
 * 건축물대장 총괄표제부·표제부 → 단지 용적률·건폐율(BANB-107, 명세 BANB-92 F7). 순수 함수만 둔다(단위 테스트 대상).
 *
 * API (건축HUB 건축물대장정보, 전유공용면적과 같은 키·주소 규칙 → ledger.ts)
 *   - 총괄표제부 getBrRecapTitleInfo : 대지(지번) 단위 요약. vlRat(용적률 %) · bcRat(건폐율 %)
 *   - 표제부     getBrTitleInfo      : 동 단위. mainAtchGbCd 0 = 주건축물 / 1 = 부속건축물
 *
 * 값 고르는 규칙 (용적률·건폐율을 따로 판정한다)
 *   1. 총괄표제부 값 중 0·빈 값·범위 밖을 빼고 남은 값이 모두 같으면 쓴다(recap).
 *      남은 값이 서로 다르면 미확인(conflict)이고 표제부로 넘어가지 않는다(Q17).
 *      남은 값이 없으면 2로 간다(Q18·Q21).
 *   2. 표제부 주건축물이 정확히 1동이면 그 동 값을 쓴다(title). 값이 0·빈 값·범위 밖이면 미확인.
 *   3. 주건축물이 2동 이상이면 값이 같아도 미확인(multi_main). 부속건축물은 동 수에도 값에도 넣지 않는다.
 *   4. 받는 범위: 용적률 1~1,500%, 건폐율 1~100%(양 끝 포함). 1 미만은 `0%`로 보여 범위 밖(Q19).
 *
 * 미확인 사유(컬럼 *_source 값): 주소 연결이 나아지거나 규칙이 바뀌면 그 사유 묶음만 다시 부를 수 있게 나눠 둔다(Q20).
 */

import { type CountsDecision, countOf, decideCounts, parkingOf } from './counts.ts'

export const RECAP_PATH = 'getBrRecapTitleInfo'
export const TITLE_PATH = 'getBrTitleInfo'
/** 표제부를 최대 몇 쪽까지 볼지(쪽당 100동). 주건축물이 2동 나오면 그 전에 멈춘다. */
export const TITLE_MAX_PAGES = 3
/** 건축HUB 하루 상한 8,000건 중 이 수집 몫(나머지 2,000건은 공급면적 지연 수집 BANB-69). 실패·재시도 포함 */
export const RATIO_DAILY_CAP = 6_000

export interface RatioRange {
  min: number
  max: number
}
export const FAR_RANGE: RatioRange = { min: 1, max: 1500 }
export const BCR_RANGE: RatioRange = { min: 1, max: 100 }

/** 값을 쓴 출처 */
export type RatioValueSource = 'recap' | 'title'
/** 미확인 사유 */
export type RatioUnknownReason =
  | 'no_address' // 법정동·지번 없음(주소 연결 실패)
  | 'block_jibun' // 본번 없음(신도시 블록 지번, 주소 연결 실패)
  | 'not_registered' // 총괄표제부·표제부 모두 0건
  | 'no_value' // 값이 0·빈 값
  | 'out_of_range' // 값은 있으나 범위 밖
  | 'conflict' // 총괄표제부 여러 개 값이 다름
  | 'multi_main' // 주건축물 2동 이상
  | 'error' // 서로 다른 날 3번 연속 호출 오류
export type RatioSource = RatioValueSource | RatioUnknownReason

export const RATIO_SOURCES: readonly RatioSource[] = [
  'recap',
  'title',
  'no_address',
  'block_jibun',
  'not_registered',
  'no_value',
  'out_of_range',
  'conflict',
  'multi_main',
  'error',
]

export interface RatioPick {
  /** 원값 문자열(numeric 으로 그대로 저장). 미확인이면 null */
  value: string | null
  source: RatioSource
}

/** 대장 행 하나의 두 값(원문). 표제부는 주건축물 여부도 */
export interface RatioRow {
  far: string | null
  bcr: string | null
  /** 표제부만: mainAtchGbCd = 0 */
  main?: boolean
  /** 세대수 hhldCnt(0 이상 정수, BANB-123). 값 고르기는 counts.ts */
  households?: number
  /** 주차 옥내·옥외 자주식·기계식 대수 합(BANB-123) */
  parking?: number
  /** 표제부만: 주용도 mainPurpsCdNm(0세대 동이 비주거인지 가르는 데 씀, BANB-123) */
  purpose?: string | null
}

type Classified = { kind: 'ok'; value: string } | { kind: 'none' } | { kind: 'oor' }

/**
 * 원문 → 판정. 숫자가 아니거나 빈 값·0 → none(값 없음), 그 밖에 범위 밖(음수 포함) → oor, 범위 안 → ok.
 * 값은 앞뒤 공백만 뗀 원문을 그대로 쓴다(반올림·내림해서 저장하지 않음, QA V-01).
 */
export function classifyRatio(raw: string | null | undefined, range: RatioRange): Classified {
  const t = (raw ?? '').trim()
  if (!/^[-+]?\d+(\.\d+)?$/.test(t)) return { kind: 'none' }
  const n = Number(t)
  if (n === 0) return { kind: 'none' }
  if (n < range.min || n > range.max) return { kind: 'oor' }
  return { kind: 'ok', value: t.replace(/^\+/, '') }
}

type RecapStep = { kind: 'value'; value: string } | { kind: 'conflict' } | { kind: 'none'; oor: number }

/** 규칙 1: 총괄표제부 값들 */
export function recapStep(raws: readonly (string | null)[], range: RatioRange): RecapStep {
  const ok: string[] = []
  let oor = 0
  for (const r of raws) {
    const c = classifyRatio(r, range)
    if (c.kind === 'ok') ok.push(c.value)
    else if (c.kind === 'oor') oor++
  }
  if (ok.length === 0) return { kind: 'none', oor }
  const first = Number(ok[0])
  return ok.every((v) => Number(v) === first) ? { kind: 'value', value: ok[0] } : { kind: 'conflict' }
}

export interface RatioDecision {
  far: RatioPick
  bcr: RatioPick
  /** 범위 밖 값 건수(PR·운영 보고용). 총괄 = 총괄표제부 행 값, 표제부 = 주건축물 1동 값 */
  oorRecap: number
  oorTitle: number
}

/** 표제부를 불러야 하는지: 두 값 중 하나라도 규칙 1에서 못 구했으면(none) 부른다. 다름(conflict)은 넘어가지 않는다. */
export function needsTitle(recap: readonly RatioRow[]): boolean {
  return (
    recapStep(
      recap.map((r) => r.far),
      FAR_RANGE,
    ).kind === 'none' ||
    recapStep(
      recap.map((r) => r.bcr),
      BCR_RANGE,
    ).kind === 'none'
  )
}

/**
 * 단지 1곳의 용적률·건폐율을 고른다.
 * @param recap 총괄표제부 행(0건이면 빈 배열)
 * @param title 표제부 행. 부르지 않았으면 null(규칙 1로 두 값이 모두 정해졌을 때)
 * @param titleTotal 표제부 totalCount(0건 판정용). 부르지 않았으면 무시
 * @param titleIncomplete 표제부를 끝까지 받지 못했는지(주건축물 수를 다 세지 못함)
 */
export function decideRatios(
  recap: readonly RatioRow[],
  title: readonly RatioRow[] | null,
  titleTotal = 0,
  titleIncomplete = false,
): RatioDecision {
  let oorRecap = 0
  let oorTitle = 0
  const mains = (title ?? []).filter((r) => r.main === true)

  const pick = (key: 'far' | 'bcr', range: RatioRange): RatioPick => {
    const r1 = recapStep(
      recap.map((r) => r[key]),
      range,
    )
    if (r1.kind === 'value') return { value: r1.value, source: 'recap' }
    if (r1.kind === 'conflict') return { value: null, source: 'conflict' }
    oorRecap += r1.oor
    const unknown = (fallback: RatioUnknownReason): RatioPick => ({
      value: null,
      source: r1.oor > 0 ? 'out_of_range' : fallback,
    })
    if (title === null) return unknown('no_value') // 부르지 않음(호출부 실수 방지용, 보통 오지 않음)
    // 표제부를 끝까지 못 받았으면(TITLE_MAX_PAGES 넘는 지번) 주건축물이 1동인지 알 수 없다 → 2동 이상과 같이 미확인(규칙 3, QA 경미 1)
    if (mains.length >= 2 || titleIncomplete) return { value: null, source: 'multi_main' }
    if (mains.length === 0) return unknown(recap.length === 0 && titleTotal === 0 ? 'not_registered' : 'no_value')
    const c = classifyRatio(mains[0][key], range)
    if (c.kind === 'ok') return { value: c.value, source: 'title' }
    if (c.kind === 'oor') {
      oorTitle++
      return { value: null, source: 'out_of_range' }
    }
    return unknown('no_value')
  }

  const far = pick('far', FAR_RANGE)
  const bcr = pick('bcr', BCR_RANGE)
  return { far, bcr, oorRecap, oorTitle }
}

/** 주차 대수 필드(옥내 자주식·옥내 기계식·옥외 자주식·옥외 기계식, BANB-123) */
export const PARKING_TAGS = ['indrAutoUtcnt', 'indrMechUtcnt', 'oudrAutoUtcnt', 'oudrMechUtcnt'] as const

/** 대장 응답 item 본문 → 행. tag 는 ledger.ts 의 xmlTag 를 넘긴다(순수 함수 유지) */
export function ratioRowFromItem(item: string, tag: (xml: string, name: string) => string | null, withMain: boolean): RatioRow {
  const row: RatioRow = {
    far: tag(item, 'vlRat'),
    bcr: tag(item, 'bcRat'),
    households: countOf(tag(item, 'hhldCnt')),
    parking: parkingOf(PARKING_TAGS.map((n) => tag(item, n))),
  }
  if (withMain) {
    row.main = tag(item, 'mainAtchGbCd') === '0'
    row.purpose = tag(item, 'mainPurpsCdNm')
  }
  return row
}

/**
 * 오늘 남은 호출 수: 이 수집 상한(6,000)과 건축HUB 합계 상한(8,000, 공급면적 지연 수집과 합산) 중 작은 쪽.
 * @param ratioCalls 오늘(서울) 이 수집 호출 수
 * @param supplyCalls 오늘(서울) 공급면적 지연 수집 호출 수
 */
export function remainingRatioCalls(ratioCalls: number, supplyCalls: number, totalCap = 8_000, ownCap = RATIO_DAILY_CAP): number {
  return Math.max(Math.min(ownCap - ratioCalls, totalCap - ratioCalls - supplyCalls), 0)
}

/** 대장 한 쪽(공통 해석 결과). 호출부가 재시도까지 마친 뒤 넘긴다 */
export interface RatioPage {
  total: number
  rows: RatioRow[]
}

/**
 * 단지 1곳 조회 순서: 총괄표제부 1쪽 → (규칙 1로 못 정한 값이 있으면) 표제부를 주건축물 2동이 보일 때까지 최대 TITLE_MAX_PAGES 쪽.
 * 같은 응답으로 세대수·주차도 고른다(BANB-123, counts.ts). 세대수 때문에 표제부를 더 부르지 않는다.
 * fetchPage 가 던지면(호출 오류) 그대로 던진다 → 호출부는 이 단지를 확인함으로 기록하지 않는다(Q20).
 * @param sharedLot 같은 지번을 다른 단지도 쓰는지(세대수·주차 미확인)
 */
export async function lookupRatios(
  fetchPage: (path: typeof RECAP_PATH | typeof TITLE_PATH, pageNo: number) => Promise<RatioPage>,
  sharedLot = false,
): Promise<RatioDecision & { titleCalled: boolean; counts: CountsDecision }> {
  const recap = await fetchPage(RECAP_PATH, 1)
  if (!needsTitle(recap.rows)) {
    return { ...decideRatios(recap.rows, null), titleCalled: false, counts: decideCounts(recap.rows, null, sharedLot) }
  }
  const first = await fetchPage(TITLE_PATH, 1)
  const rows = [...first.rows]
  for (let p = 2; p <= TITLE_MAX_PAGES; p++) {
    if (rows.length >= first.total || rows.filter((r) => r.main).length >= 2) break
    const next = await fetchPage(TITLE_PATH, p)
    if (next.rows.length === 0) break
    rows.push(...next.rows)
  }
  const incomplete = rows.length < first.total && rows.filter((r) => r.main).length < 2
  const counts = decideCounts(recap.rows, { rows, total: first.total, complete: rows.length >= first.total }, sharedLot)
  return { ...decideRatios(recap.rows, rows, first.total, incomplete), titleCalled: true, counts }
}
