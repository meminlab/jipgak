/**
 * 단지 상세 계산(순수 함수, BANB-69). 화면과 무관하게 테스트한다.
 *
 * 확정 규칙 (BANB-64 Q12~Q16, BANB-71 Q18~Q22, 명세 v0.4 5·6절)
 *   - 최근 6개월 = 계약일이 오늘(KST)로부터 6개월 전 같은 날 이후(그날 포함). 그달에 같은 날이 없으면 말일.
 *   - "집계 중" = 계약일이 최근 30일 안(신고 기한 30일). 오늘 − 계약일 ≤ 30일.
 *   - 해제 거래는 표에만 보이고(취소선) 구간·차트·고점에서는 뺀다.
 *   - 대비 % = (현재가 ÷ 고점 − 1) × 100, 정수 연산, 절댓값 기준 소수 첫째 자리 반올림(−0.05 → −0.1). 0 이면 "0.0%".
 *   - 중앙값: 짝수 건이면 가운데 두 값의 평균, 만원 미만 내림.
 *   - 평균(월별 차트, BANB-117 R3): 유효 거래 가격의 산술 평균, 만원 미만 반올림(.5 올림).
 * 월별·반기 값 맞춤: 반기 요약(DB)과 같은 거래 집합(해제 제외)·같은 정의(최고·최저·건수·중앙값)를 쓴다.
 */

export interface Trade {
  /** 거래의 평형 타입 id(평형 그룹 조회에서만, BANB-143) */
  areaTypeId?: number
  date: string // 계약일 YYYY-MM-DD
  price: number // 만원
  floor: number | null
  isDirect: boolean
  isCancelled: boolean
  dong: string | null
}

const DAY_MS = 86_400_000

function parseIso(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m, d }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 날짜에 개월 수를 더한다. 그달에 같은 날이 없으면 말일(2026-08-31 − 6개월 = 2026-02-28). */
export function addMonths(iso: string, months: number): string {
  const { y, m, d } = parseIso(iso)
  const idx = y * 12 + (m - 1) + months
  const ny = Math.floor(idx / 12)
  const nm = (idx % 12) + 1
  return `${ny}-${pad(nm)}-${pad(Math.min(d, daysInMonth(ny, nm)))}`
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS)
}

/**
 * 최근 6개월 경계일 = 6개월 전 같은 날(없으면 말일). **경계일 자체는 구간에서 뺀다**
 * — DB 요약(refresh_6m_window: contract_date > today − 6 months)과 같은 기준(BANB-76 결정 기록).
 */
export function sixMonthStart(today: string): string {
  return addMonths(today, -6)
}

/** 신고 기한(30일) 안이라 아직 다 안 모인 거래인지 */
export function isReporting(date: string, today: string): boolean {
  const d = daysBetween(date, today)
  return d >= 0 && d <= 30
}

export const valid = (trades: readonly Trade[]) => trades.filter((t) => !t.isCancelled)

export interface PriceStats {
  count: number
  min: number
  max: number
  median: number
}

/** 중앙값(Q21): 짝수면 가운데 두 값 평균, 만원 미만 내림 */
export function median(prices: readonly number[]): number {
  if (prices.length === 0) throw new RangeError('empty')
  const s = [...prices].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 === 1 ? s[mid] : Math.floor((s[mid - 1] + s[mid]) / 2)
}

/** 평균(BANB-117 R3): 산술 평균, 만원 미만 반올림(.5 올림). 정수 연산이라 부동소수 오차가 없다. 빈 배열이면 null. */
export function mean(prices: readonly number[]): number | null {
  if (prices.length === 0) return null
  let sum = 0
  for (const p of prices) sum += p
  const n = prices.length
  return Math.floor((2 * sum + n) / (2 * n))
}

export function priceStats(prices: readonly number[]): PriceStats | null {
  if (prices.length === 0) return null
  let min = Infinity
  let max = -Infinity
  for (const p of prices) {
    if (p < min) min = p
    if (p > max) max = p
  }
  return { count: prices.length, min, max, median: median(prices) }
}

/**
 * 기준가 구간: 최근 6개월 유효 거래의 최저~최고(+건수). 없으면 null → 최근 1건만 쓴다(명세 5절).
 * 구간 = (6개월 전 같은 날, 오늘] — 목록·지도가 쓰는 DB 요약(min/max_price_6m)과 같은 구간(BANB-76).
 */
export function recentRange(trades: readonly Trade[], today: string): PriceStats | null {
  const start = sixMonthStart(today)
  return priceStats(valid(trades).filter((t) => t.date > start && t.date <= today).map((t) => t.price))
}

/** 가장 최근 유효 거래(같은 날이면 높은 층 → 높은 가격 순, 결정적으로) */
export function latestValid(trades: readonly Trade[]): Trade | null {
  let best: Trade | null = null
  for (const t of valid(trades)) {
    if (
      best === null ||
      t.date > best.date ||
      (t.date === best.date && ((t.floor ?? -999) > (best.floor ?? -999) || ((t.floor ?? -999) === (best.floor ?? -999) && t.price > best.price)))
    ) {
      best = t
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// 대비 % (Q18·Q19)
// ---------------------------------------------------------------------------

/** 대비 %의 10배(정수). (현재가 − 고점) × 1000 ÷ 고점 을 절댓값 기준 반올림. 고점이 없으면 null. */
export function changeTenths(current: number | null, peak: number | null): number | null {
  if (current === null || peak === null || peak <= 0) return null
  const num = (current - peak) * 1000
  const abs = Math.abs(num)
  const q = Math.floor((2 * abs + peak) / (2 * peak)) // round half up on |x|
  return num < 0 ? -q : q
}

const MINUS = '−' // U+2212 (디자인 기준 표기 "−14.7%")

export function formatChange(tenths: number | null): string {
  if (tenths === null) return '–'
  if (tenths === 0) return '0.0%'
  const abs = Math.abs(tenths)
  return `${tenths < 0 ? MINUS : '+'}${Math.floor(abs / 10)}.${abs % 10}%`
}

// ---------------------------------------------------------------------------
// 월별·반기 집계
// ---------------------------------------------------------------------------

/** 월별 값: 구간 값 + 평균(월별 차트의 선·말풍선 값, BANB-117) */
export interface MonthStats extends PriceStats {
  mean: number
}

export interface MonthPoint {
  ym: string // YYYY-MM
  stats: MonthStats | null // 거래 없으면 null
  /** 신고 기한 안 날짜가 섞인 달(그달 말일이 오늘로부터 30일 안) */
  reporting: boolean
}

/** fromYm ~ toYm(포함) 월별 집계. 해제 제외. */
export function monthlySeries(trades: readonly Trade[], fromYm: string, toYm: string, today: string): MonthPoint[] {
  const byMonth = new Map<string, number[]>()
  for (const t of valid(trades)) {
    const ym = t.date.slice(0, 7)
    if (ym < fromYm || ym > toYm) continue
    const list = byMonth.get(ym)
    if (list) list.push(t.price)
    else byMonth.set(ym, [t.price])
  }
  const out: MonthPoint[] = []
  for (let ym = fromYm; ym <= toYm; ym = addMonths(`${ym}-01`, 1).slice(0, 7)) {
    const { y, m } = parseIso(`${ym}-01`)
    const monthEnd = `${ym}-${pad(daysInMonth(y, m))}`
    const prices = byMonth.get(ym) ?? []
    const st = priceStats(prices)
    out.push({ ym, stats: st && { ...st, mean: mean(prices)! }, reporting: daysBetween(monthEnd, today) <= 30 })
  }
  return out
}

/** 반기 번호(2006 상반기 = 0). DB half_of() 와 같다. */
export function halfOf(ym: string): number {
  const { y, m } = parseIso(`${ym}-01`)
  return (y - 2006) * 2 + (m >= 7 ? 1 : 0)
}

export function halfLabel(half: number): string {
  return `${2006 + (half >> 1)} ${half % 2 === 0 ? '상반기' : '하반기'}`
}

/** 월별 값 → 반기 값(최고·최저·건수 합). 장기 차트와 값 맞춤 확인용(QA D-62). 중앙값은 월별로 못 합치므로 원본에서. */
export function halfFromMonths(points: readonly MonthPoint[], half: number): { count: number; min: number; max: number } | null {
  let count = 0
  let min = Infinity
  let max = -Infinity
  for (const p of points) {
    if (!p.stats || halfOf(p.ym) !== half) continue
    count += p.stats.count
    min = Math.min(min, p.stats.min)
    max = Math.max(max, p.stats.max)
  }
  return count === 0 ? null : { count, min, max }
}

/** 오늘 기준 n개월 범위의 시작 월(이번 달 포함 n개월). */
export function rangeStartYm(today: string, months: number): string {
  return addMonths(`${today.slice(0, 7)}-01`, -(months - 1)).slice(0, 7)
}
