/**
 * 추천 결과 카드(시안 BANB-125 ⑥, 기획 확정 12-04) — 순수 함수.
 *
 *   - 근거 칩: 켜진 선호 중 아쉬운 점을 뺀 나머지에서 점수 높은 2개(같으면 앞 순위) + 시장 지표 칩(시장 점수가 있을 때만)
 *   - 아쉬운 점 칩: 켜진 선호가 2개 이상이면 그중 가장 낮은 것, 아니면 시장 지표 세 항목(값 있는 것) 중 가장 낮은 것.
 *     같으면 뒤 순위. 그 점수가 100이거나 고를 것이 없으면 숨긴다.
 *     시장 점수가 없으면(세 항목 중 값 있는 것이 1개 이하, R1b) 시장 지표 쪽 아쉬운 점은 `거래 정보 부족`.
 *     아쉬운 점이 학군이면 두 하위 항목 중 점수가 낮은 쪽 사실값(동점이면 학원, BANB-131 범위 6).
 *   - 값 없는 선호 항목은 계산에서 0점(서버와 같음), 칩에는 "역 정보 없음"처럼 쓴다.
 */
import type { PrefKey, Who } from './settings'
import { PREF_LABEL, WHO_LABEL } from './settings'

// ---------------------------------------------------------------------------
// 서버 응답(recommend_complexes)
// ---------------------------------------------------------------------------

/** 추천 결과 1개 = 평형 그룹 1개(BANB-144). id = 대표 타입 id, 면적·최근가·전세가율·시장 지표 = 그룹 값 */
export interface RecommendItem {
  id: number
  /** 그룹 구성 타입 id(비교 담기 상태). 옛 응답이면 없음 */
  typeIds?: number[]
  complexId: number
  name: string
  sigunguCode: string
  umdName: string | null
  /** 그룹 최소 전용 */
  exclusiveArea: number
  /** 그룹 최대 전용(타입 2개 이상이면 범위 표기) */
  exclusiveMax?: number
  supplyArea: number | null
  latestPrice: number | null
  latestDate: string | null
  households: number | null
  approvedOn: string | null
  buildYear: number | null
  jeonseRatio: number | null
  hasCoord: boolean
  pref: number
  band: number
  station: { score: number | null; done: boolean; walk: number | null; name: string | null; lines: string[] | null; distance: number | null }
  school: {
    score: number | null
    elementaryScore: number | null
    academyPct: number | null
    academies: number | null
    elementary: string | null
    elementaryDistance: number | null
  }
  region: number
  commute: { score: number | null; each: (number | null)[] }
  /** 시장 점수: 세 항목 중 2개 이상 값이 있을 때만(R1b). null = 구간 맨 뒤·칩 없음 */
  market: number | null
  /** 시장 점수 있는 후보(marketCandidates) 안 상위 % */
  topPct: number | null
  defense: { ratio: number | null; pct: number | null; current: number | null; peak: number | null; trades12: number }
  turnover: { value: number | null; pct: number | null; trades12: number }
  facility: {
    avg: number | null
    pct: number | null
    elementary: number | null
    hospital: number | null
    mart: number | null
    park: number | null
    elementaryDistance: number | null
    martDistance: number | null
    parkDistance: number | null
    hospitals: number | null
  }
}

export interface RecommendResult {
  /** 거르기 뒤 후보 수(평형) */
  candidates: number
  /** 그중 시장 점수가 있는 후보 수 — `시장 지표 상위 N%(후보 M개 중)`의 M */
  marketCandidates: number
  metricsAt: string | null
  items: RecommendItem[]
}

// ---------------------------------------------------------------------------
// 점수 설정(policy_rules recommend.scoring) — 화면 문구용(가중치·구간 설명)
// ---------------------------------------------------------------------------

export interface ScoringView {
  weights: number[]
  walk: { maxMin: number; score: number }[]
  thinMinTrades: number
  /** 세대수가 이보다 적은 단지는 회전율을 뺀다(R1b) */
  turnoverMinHouseholds: number
  /** RPC 가 돌려주는 결과 최대 개수(recommend.scoring limit) */
  limit: number
}

export const DEFAULT_SCORING: ScoringView = {
  weights: [4, 3, 2, 1],
  walk: [
    { maxMin: 5, score: 100 },
    { maxMin: 10, score: 70 },
    { maxMin: 15, score: 40 },
  ],
  thinMinTrades: 2,
  turnoverMinHouseholds: 100,
  limit: 100,
}

export function parseScoring(value: unknown): ScoringView {
  const v = value as {
    weights?: unknown
    station?: { walk?: unknown }
    market?: { thin_min_trades?: unknown }
    turnover_min_households?: unknown
    limit?: unknown
  } | null
  const weights = Array.isArray(v?.weights) && v.weights.every((w) => typeof w === 'number') ? (v.weights as number[]) : DEFAULT_SCORING.weights
  const walkRaw = v?.station?.walk
  const walk = Array.isArray(walkRaw)
    ? walkRaw
        .filter((b): b is { max_min: number; score: number } => typeof b?.max_min === 'number' && typeof b?.score === 'number')
        .map((b) => ({ maxMin: b.max_min, score: b.score }))
    : DEFAULT_SCORING.walk
  const thin = v?.market?.thin_min_trades
  const hh = v?.turnover_min_households
  const limit = v?.limit
  return {
    weights,
    walk: walk.length ? walk : DEFAULT_SCORING.walk,
    thinMinTrades: typeof thin === 'number' ? thin : DEFAULT_SCORING.thinMinTrades,
    turnoverMinHouseholds: typeof hh === 'number' ? hh : DEFAULT_SCORING.turnoverMinHouseholds,
    limit: typeof limit === 'number' && limit > 0 ? limit : DEFAULT_SCORING.limit,
  }
}

/**
 * 결과 머리 요약 `N개`(BANB-140): 뺀 단지를 제외한 후보 수.
 * RPC 결과가 limit 보다 적게 왔으면 후보가 전부 온 것이라 보이는 수(뺀 단지 제외)가 정확한 수다.
 * limit 개 꽉 찼으면 앱만으로는 정확한 수를 몰라 `candidates`(빼기 전)를 그대로 쓴다.
 * 적은 결과 안내 줄(`N곳`·1~9 판정)도 이 수를 쓴다.
 */
export function resultCount(candidates: number, received: number, shown: number, limit: number): number {
  return received < limit ? shown : candidates
}

// ---------------------------------------------------------------------------
// 칩
// ---------------------------------------------------------------------------

export type MarketPart = 'defense' | 'turnover' | 'facility'
export const MARKET_LABEL: Record<MarketPart, string> = { defense: '가격 방어', turnover: '거래 회전율', facility: '주변 시설' }

/** 선호 점수(값 없음 = null) */
export function prefScore(it: RecommendItem, key: PrefKey): number | null {
  switch (key) {
    case 'station':
      return it.station.score
    case 'school':
      return it.school.score
    case 'region':
      return it.region
    case 'commute':
      return it.commute.score
  }
}

export function marketScore(it: RecommendItem, part: MarketPart): number | null {
  return it[part].pct
}

/** 거래 적음 = 12개월 유효 거래가 기준(2건) 미만이라 가격 방어가 빠짐 */
export function isThin(it: RecommendItem, thinMinTrades = DEFAULT_SCORING.thinMinTrades): boolean {
  return it.defense.trades12 < thinMinTrades
}

export type CardChip = { kind: 'pref'; key: PrefKey; score: number | null } | { kind: 'market' }
export type WeakChip =
  | { kind: 'pref'; key: PrefKey; score: number | null }
  | { kind: 'market'; part: MarketPart; score: number }
  /** 시장 점수 없음(R1b) → `거래 정보 부족` */
  | { kind: 'market-none' }

export interface CardChips {
  evidence: CardChip[]
  weak: WeakChip | null
}

/** prefs = 계산에 쓴 선호(중요한 순) */
export function cardChips(it: RecommendItem, prefs: readonly PrefKey[]): CardChips {
  let weak: WeakChip | null = null
  let rest = [...prefs]
  if (prefs.length >= 2) {
    // 가장 낮은 것, 같으면 뒤 순위(값 없음 = 0점)
    let at = 0
    prefs.forEach((k, i) => {
      if ((prefScore(it, k) ?? 0) <= (prefScore(it, prefs[at]) ?? 0)) at = i
    })
    const k = prefs[at]
    const sc = prefScore(it, k)
    if ((sc ?? 0) < 100) {
      weak = { kind: 'pref', key: k, score: sc }
      rest = prefs.filter((_, i) => i !== at)
    }
  } else if (it.market === null) {
    weak = { kind: 'market-none' }
  } else {
    let best: { part: MarketPart; score: number } | null = null
    for (const part of ['defense', 'turnover', 'facility'] as const) {
      const sc = marketScore(it, part)
      if (sc === null) continue
      if (best === null || sc <= best.score) best = { part, score: sc }
    }
    if (best && best.score < 100) weak = { kind: 'market', ...best }
  }
  // 나머지에서 점수 높은 2개(같으면 앞 순위)
  const top = rest
    .map((key, i) => ({ key, i, score: prefScore(it, key) }))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.i - b.i)
    .slice(0, 2)
    .map(({ key, score }) => ({ kind: 'pref' as const, key, score }))
  return { evidence: it.market === null ? top : [...top, { kind: 'market' }], weak }
}

// ---------------------------------------------------------------------------
// 문구
// ---------------------------------------------------------------------------

export function km(m: number): string {
  return m < 1000 ? `${Math.round(m).toLocaleString('ko-KR')}m` : `${(Math.round(m / 100) / 10).toFixed(1)}km`
}

const FAR = '3km 안에 없음'

/** 출퇴근 한 사람의 점수 → 짧은 말(같은 구 100 · 옆 구 60 · 그 밖 0) */
function commuteShort(score: number | null): string {
  return score === 100 ? '같은 구' : score === null || score === 0 ? '먼 구' : '옆 구'
}
/** 칩 문구: "근무지와 같은 구" / "근무지 옆 구" / "근무지에서 먼 구" */
function commuteWord(score: number | null): string {
  const w = commuteShort(score)
  return w === '같은 구' ? '근무지와 같은 구' : w === '옆 구' ? '근무지 옆 구' : '근무지에서 먼 구'
}

/** 선호 칩 문구 */
export function prefFact(it: RecommendItem, key: PrefKey, commuters: readonly Who[]): string {
  switch (key) {
    case 'station':
      if (it.station.walk !== null) return `역 도보 약 ${it.station.walk}분`
      return it.station.done ? `역 ${FAR}` : '역 정보 없음'
    case 'school': {
      const d = it.school.elementaryDistance
      if (d !== null) return `초등학교 ${km(d)}`
      if (it.school.elementaryScore !== null) return `초등학교 ${FAR}`
      return it.school.academies !== null ? `1km 안 학원 ${it.school.academies.toLocaleString('ko-KR')}곳` : '학군 정보 없음'
    }
    case 'region':
      return it.region >= 100 ? '선호 지역 안' : '선호 지역 밖'
    case 'commute': {
      const each = it.commute.each
      if (each.length === 2 && commuters.length === 2) {
        if (commuteWord(each[0]) === commuteWord(each[1])) return `출퇴근 둘 다 ${commuteWord(each[0])}`
        return `출퇴근 ${WHO_LABEL[commuters[0]]} ${commuteShort(each[0])} · ${WHO_LABEL[commuters[1]]} ${commuteShort(each[1])}`
      }
      return `출퇴근 ${WHO_LABEL[commuters[0] ?? 'me']} ${commuteWord(each[0] ?? it.commute.score)}`
    }
  }
}

/** 시장 지표 항목 문구(아쉬운 점 칩) */
export function marketFact(it: RecommendItem, part: MarketPart): string {
  if (part === 'defense') return it.defense.ratio !== null ? `전고점 대비 ${Math.round(it.defense.ratio * 100)}%` : '가격 방어 빠짐'
  if (part === 'turnover') return `최근 12개월 거래 ${it.turnover.trades12.toLocaleString('ko-KR')}건`
  // 주변 시설: 가장 낮은 하위 항목(같으면 뒤: 초등 → 병원 → 마트 → 공원 순서에서 뒤)
  const f = it.facility
  const subs: { score: number | null; text: string }[] = [
    { score: f.elementary, text: f.elementaryDistance !== null ? `초등학교 ${km(f.elementaryDistance)}` : `초등학교 ${FAR}` },
    { score: f.hospital, text: `1km 안 병원 ${(f.hospitals ?? 0).toLocaleString('ko-KR')}곳` },
    { score: f.mart, text: f.martDistance !== null ? `대형마트 ${km(f.martDistance)}` : `대형마트 ${FAR}` },
    { score: f.park, text: f.parkDistance !== null ? `공원 ${km(f.parkDistance)}` : `공원 ${FAR}` },
  ]
  let low: { score: number; text: string } | null = null
  for (const s of subs) if (s.score !== null && (low === null || s.score <= low.score)) low = { score: s.score, text: s.text }
  return low?.text ?? '주변 시설 정보 없음'
}

export const MARKET_NONE_TEXT = '거래 정보 부족'

/** 아쉬운 점(학군): 초등학교 거리 점수와 학원 수 백분위 중 낮은 쪽(동점이면 학원). 근거 칩(prefFact)은 좋은 면 그대로 */
export function schoolWeakFact(it: RecommendItem): string {
  const e = it.school.elementaryScore
  const a = it.school.academyPct
  if (e === null && a === null) return '학군 정보 없음'
  if (a !== null && (e === null || a <= e)) return `학원 1km 안 ${(it.school.academies ?? 0).toLocaleString('ko-KR')}곳`
  const d = it.school.elementaryDistance
  return d !== null ? `초등학교 ${km(d)}` : `초등학교 ${FAR}`
}

/** 아쉬운 점 칩 문구 */
export function weakFact(it: RecommendItem, weak: WeakChip, commuters: readonly Who[]): string {
  if (weak.kind === 'pref') return weak.key === 'school' ? schoolWeakFact(it) : prefFact(it, weak.key, commuters)
  if (weak.kind === 'market') return marketFact(it, weak.part)
  return MARKET_NONE_TEXT
}

/** "시장 지표 상위 18%(후보 85개 중)". marketCandidates = 시장 점수 있는 후보 수(R1b). 칩은 시장 점수가 있을 때만 붙는다 */
export function marketChipText(it: RecommendItem, marketCandidates: number): string {
  if (it.topPct === null) return '시장 지표 정보 없음'
  return `시장 지표 상위 ${it.topPct}%(후보 ${marketCandidates.toLocaleString('ko-KR')}개 중)`
}

// ---------------------------------------------------------------------------
// 기여 막대(근거 칩을 누르면 펼침)
// ---------------------------------------------------------------------------

export interface BarRow {
  label: string
  sub: string
  /** 0~100, 값 없음 = null("빠짐") */
  value: number | null
  muted?: boolean
}

/** 고른 기준별 점수: 선호(순위 × 가중치) + 시장 지표(같은 구간 안) */
export function prefBars(it: RecommendItem, prefs: readonly PrefKey[], weights: readonly number[]): BarRow[] {
  return [
    ...prefs.map((k, i) => ({ label: PREF_LABEL[k], sub: `${i + 1}순위 ×${weights[i] ?? 1}`, value: prefScore(it, k) })),
    { label: '시장 지표', sub: prefs.length ? '같은 구간 안' : '후보 안 백분위', value: it.market, muted: true },
  ]
}

/** 시장 지표 세 항목 */
export function marketBars(it: RecommendItem): BarRow[] {
  return (['defense', 'turnover', 'facility'] as const).map((p) => ({ label: MARKET_LABEL[p], sub: '', value: marketScore(it, p) }))
}

function walkBandText(walk: number, bands: ScoringView['walk']): string {
  const b = bands.find((x) => walk <= x.maxMin)
  if (b) return `${b.maxMin}분 안 ${b.score}`
  const last = bands.at(-1)
  return last ? `${last.maxMin}분 넘음 0` : ''
}

/** 펼친 상자 아래 설명 한 줄 */
export function prefExplain(
  it: RecommendItem,
  prefs: readonly PrefKey[],
  commuters: readonly { who: Who; place: string }[],
  scoring: ScoringView,
): string {
  const parts: string[] = []
  for (const k of prefs) {
    if (k === 'station') {
      if (it.station.walk !== null && it.station.name) {
        parts.push(`역세권: ${it.station.name} 도보 약 ${it.station.walk}분(${walkBandText(it.station.walk, scoring.walk)})`)
      } else parts.push(`역세권: ${it.station.done ? `${FAR} → 0` : '역 정보가 아직 없어 0점'}`)
    } else if (k === 'school') {
      const e = it.school.elementaryScore
      const a = it.school.academyPct
      if (e === null && a === null) parts.push('학군: 정보가 아직 없어 0점')
      else {
        const bits = [
          e !== null ? `초등학교 ${it.school.elementaryDistance !== null ? km(it.school.elementaryDistance) : FAR} ${e}` : null,
          a !== null ? `1km 안 학원 ${(it.school.academies ?? 0).toLocaleString('ko-KR')}곳(후보 안 백분위) ${Math.round(a)}` : null,
        ].filter(Boolean)
        parts.push(`학군: ${bits.join(' · ')}${bits.length > 1 ? ` → 평균 ${Math.round(it.school.score ?? 0)}` : ''}`)
      }
    } else if (k === 'region') {
      parts.push(`선호 지역: ${it.region >= 100 ? '고른 구 안 100' : '고른 구 밖 0'}`)
    } else if (k === 'commute') {
      const each = it.commute.each
      const bits = commuters.map((c, i) => `${WHO_LABEL[c.who]} ${c.place} ${commuteShort(each[i] ?? null)} ${each[i] ?? 0}`)
      parts.push(`출퇴근: ${bits.join(' · ')}${bits.length > 1 ? ` → 낮은 쪽 ${it.commute.score ?? 0}` : ''}`)
    }
  }
  const tail = prefs.includes('station') || prefs.includes('school') ? ' 거리는 직선거리 기준 추정이에요.' : ''
  return parts.length ? `${parts.join('. ')}.${tail}` : ''
}

/** 시장 지표 상자 설명 */
export function marketExplain(it: RecommendItem, thinMinTrades = DEFAULT_SCORING.thinMinTrades): string {
  const have = (['defense', 'turnover', 'facility'] as const).filter((p) => marketScore(it, p) !== null)
  const missing = (['defense', 'turnover', 'facility'] as const).filter((p) => marketScore(it, p) === null)
  if (have.length === 0) return '세 항목 모두 정보가 없어 시장 지표를 계산하지 못했어요.'
  const reasons: string[] = []
  if (missing.includes('defense') && isThin(it, thinMinTrades)) reasons.push(`최근 12개월 거래 ${it.defense.trades12}건`)
  if (missing.length === 0) return '세 항목을 후보 안에서 비교한 백분위의 평균을 다시 백분위로 바꾼 값이에요.'
  const names = missing.map((p) => MARKET_LABEL[p]).join('·')
  const rest = have.length === 1 ? `${MARKET_LABEL[have[0]]}만으로` : `${have.length === 2 ? '두' : '세'} 항목 평균으로`
  return `${reasons.length ? `${reasons.join(', ')} → ` : ''}${names}${names.endsWith('율') ? '을' : '를'} 빼고 ${rest} 계산했어요.`
}
