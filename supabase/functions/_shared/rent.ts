// 국토교통부_아파트 전월세 실거래가 자료(RTMSDataSvcAptRent) 응답 처리 — BANB-98. 순수 함수만 둔다.
// XML 파싱·오류 분류는 매매(rtms.ts)와 같은 함수를 쓴다(응답 형식이 같음).
// Edge Function(Deno)과 vitest(Node) 양쪽에서 import 한다. 런타임 전용 API(Deno.*, fetch)는 쓰지 않는다.

import { recentMonths } from './rtms.ts'

export const RENT_ENDPOINT =
  'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent'

/**
 * 하루 전월세 API 호출 상한(최초 적재·일일 갱신 합계, 실패 호출 포함).
 * 이 API 는 매매와 한도가 따로다(하루 10,000건). 팀 규칙: 실제 한도의 80%.
 */
export const RENT_DAILY_CALL_CAP = 8_000

/** 최초 적재: 이번 달 포함 7개월(계산 창 6개월 + 신고 기한 1개월) / 일일 갱신: 최근 3개월 */
export type RentMode = 'rent_backfill' | 'rent_daily'
export const RENT_MONTHS_BY_MODE: Record<RentMode, number> = { rent_backfill: 7, rent_daily: 3 }

export function rentMonths(today: string, mode: RentMode): string[] {
  return recentMonths(today, RENT_MONTHS_BY_MODE[mode])
}

/**
 * 계약구분 코드(rent_trades.contract_kind). 원문은 앞뒤 공백을 정리한 뒤 판정한다(BANB-92 F6 보충 Q11).
 *   0 = 빈 값, 1 = 신규, 2 = 갱신(계산에서 뺀다), 9 = 그 밖(원문 변형 — 계산에는 넣는다)
 */
export type ContractKind = 0 | 1 | 2 | 9

export function contractKindOf(raw: string | undefined): ContractKind {
  const s = (raw ?? '').trim()
  if (s === '') return 0
  if (s === '신규') return 1
  if (s === '갱신') return 2
  return 9
}

/** ingest_rent_trades() 가 받는 행. 원본에는 평형 id·계약일·보증금·월세·계약구분만 남긴다(매칭은 DB가 한다). */
export interface RentRow {
  apt_seq: string
  exclusive_area: number
  contract_date: string // YYYY-MM-DD
  deposit: number // 만원, 0 이상
  monthly_rent: number // 만원, 0 = 전세
  contract_kind: ContractKind
  /** 계약구분 원문(앞뒤 공백 정리). 분포 보고용이고 저장하지 않는다. */
  contract_type_raw: string
}

/** "140,000" → 140000, " 0 " → 0. 숫자가 아니면 null (매매 parseDealAmount 와 달리 0 을 받는다) */
export function parseManwon(raw: string | undefined): number | null {
  if (raw == null) return null
  const s = raw.replace(/[,\s]/g, '')
  if (!/^\d+$/.test(s)) return null
  return Number(s)
}

function isoDate(y: number, m: number, d: number): string | null {
  if (!(y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * API item 1건 → ingest_rent_trades 행. 필수값(aptSeq·면적·계약일·보증금·월세)이 없으면 null.
 * 보증금 0 · 월세 0 인 행은 값이 없는 행으로 보고 버린다(전세 중위값을 0 쪽으로 끌어내린다).
 */
export function normalizeRent(item: Record<string, string>): RentRow | null {
  const aptSeq = (item.aptSeq ?? '').trim()
  const area = Number((item.excluUseAr ?? '').trim() || NaN)
  const contract = isoDate(Number(item.dealYear), Number(item.dealMonth), Number(item.dealDay))
  const deposit = parseManwon(item.deposit)
  const rent = parseManwon(item.monthlyRent)
  if (aptSeq === '' || !(area > 0) || contract === null || deposit === null || rent === null) return null
  if (deposit === 0 && rent === 0) return null
  return {
    apt_seq: aptSeq,
    exclusive_area: Math.round(area * 100) / 100,
    contract_date: contract,
    deposit,
    monthly_rent: rent,
    contract_kind: contractKindOf(item.contractType),
    contract_type_raw: (item.contractType ?? '').trim(),
  }
}
