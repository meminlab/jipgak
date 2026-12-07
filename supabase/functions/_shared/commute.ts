// 출퇴근 시간(카카오맵 대중교통 길찾기) — 순수 함수만 둔다(BANB-134, 명세 BANB-133 "기획 명세 v1").
// 문서: https://developers.kakao.com/docs/ko/kakaomap/rest-api (대중교통 길찾기)
//   GET https://dapi.kakao.com/v2/routing/publictraffic?start_x=경도&start_y=위도&end_x=경도&end_y=위도   헤더 Authorization: KakaoAK {REST 키}
//   200 응답: { status: 'OK' | 'NO_RESULTS' | 'STARTNODES_NULL' | 'ENDNODES_NULL' | 'EQUAL_POINTS' | 'INVALID_REQUEST',
//               routes?: [{ properties: { totalTime: 초, … } }] }
//   무료 쿼터 소진: HTTP 400 + 코드 -10 ("API limit has been exceeded.")
// 출발 시각을 지정하는 값이 없어 조회한 시각 기준 결과가 나온다 → 밤 0:00~5:30(KST)에는 부르지 않는다.

export const KAKAO_TRANSIT_URL = 'https://dapi.kakao.com/v2/routing/publictraffic'
export const TRANSIT_API = 'kakao_transit'
/** 앱 하루 상한(무료 1,000건의 80%). KST 날짜, 실패 호출 포함 */
export const TRANSIT_DAILY_CAP = 800
/** 요청 1번 최대 쌍(단지 5 × 사람 2) */
export const MAX_PAIRS = 10
/** 밤 끝(분, KST). 0:00 ≤ 시각 < 5:30 이면 밤 */
export const NIGHT_END_MIN = 5 * 60 + 30

export type Work = { station: string } | { sigungu: string; umd: string }

export interface Pair {
  complexId: number
  work: Work
}

/** 쌍별 결과. quota·cap = 이번 요청에서 부르지 못함 */
export type PairState = 'ok' | 'no_route' | 'error' | 'quota' | 'cap'

export interface PairResult extends Pair {
  state: PairState
  /** state = ok 일 때만 */
  minutes?: number
}

/**
 * 요청 전체 상태: 한 쌍이라도 quota 면 quota, 아니고 cap 이 있으면 cap, 밤이면 night.
 * error = 호출 수 기록 DB(claim_api_call)가 오류라 부르지 못함(BANB-136) — 화면은 한도 안내를 띄우지 않는다
 */
export type OverallStatus = 'ok' | 'quota' | 'cap' | 'night' | 'error'

// ---------------------------------------------------------------------------
// 시각
// ---------------------------------------------------------------------------

/** 서울 날짜(YYYY-MM-DD)와 밤 여부. 서버 시계(UTC)를 받아 +9시간 */
export function seoulClock(now: Date): { day: string; night: boolean } {
  const kst = new Date(now.getTime() + 9 * 3600_000)
  const minutes = kst.getUTCHours() * 60 + kst.getUTCMinutes()
  return { day: kst.toISOString().slice(0, 10), night: minutes < NIGHT_END_MIN }
}

// ---------------------------------------------------------------------------
// 요청 검증 — 브라우저가 보낸 좌표 등 다른 칸은 읽지 않는다(QA X-03)
// ---------------------------------------------------------------------------

const STATION_ID = /^[A-Z0-9]{2,8}$/
const CODE5 = /^\d{5}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 근무지 → 역 또는 동만(구만 고른 근무지는 대상이 아니다). 형식이 틀리면 null */
export function parseWork(v: unknown): Work | null {
  if (!isObj(v)) return null
  if (typeof v.station === 'string' && STATION_ID.test(v.station)) return { station: v.station }
  if (typeof v.sigungu === 'string' && CODE5.test(v.sigungu) && typeof v.umd === 'string' && CODE5.test(v.umd)) return { sigungu: v.sigungu, umd: v.umd }
  return null
}

export function workKey(w: Work): string {
  return 'station' in w ? `station:${w.station}` : `umd:${w.sigungu}${w.umd}`
}

export const pairKey = (p: Pair) => `${p.complexId}|${workKey(p.work)}`

/**
 * 요청 본문 → 쌍 목록(같은 쌍은 1번만, QA X-06·CQ2). 형식이 틀린 쌍은 뺀다.
 * 중복을 뺀 뒤 MAX_PAIRS 를 넘으면 오류(QA X-05). 본문 형식 자체가 틀려도 오류.
 */
export function parsePairs(body: unknown): { ok: true; pairs: Pair[] } | { ok: false; error: string } {
  if (!isObj(body) || !Array.isArray(body.pairs)) return { ok: false, error: 'pairs required' }
  const seen = new Set<string>()
  const pairs: Pair[] = []
  for (const raw of body.pairs) {
    if (!isObj(raw)) continue
    const complexId = raw.complexId
    const work = parseWork(raw.work)
    if (typeof complexId !== 'number' || !Number.isInteger(complexId) || complexId <= 0 || !work) continue
    const p = { complexId, work }
    const k = pairKey(p)
    if (seen.has(k)) continue
    seen.add(k)
    pairs.push(p)
  }
  if (pairs.length > MAX_PAIRS) return { ok: false, error: `too many pairs (max ${MAX_PAIRS})` }
  return { ok: true, pairs }
}

// ---------------------------------------------------------------------------
// 좌표
// ---------------------------------------------------------------------------

export interface Point {
  lat: number
  lng: number
}

/** 동 중심 = 그 동 단지 좌표 평균(소수 6자리). 좌표 없는 단지는 뺀다. 없으면 null. src/lib/recommend/geo.ts centerOf 와 같은 규칙 */
export function averagePoint(points: readonly { lat: number | string | null; lng: number | string | null }[]): Point | null {
  let lat = 0
  let lng = 0
  let n = 0
  for (const p of points) {
    if (p.lat === null || p.lng === null) continue
    const a = Number(p.lat)
    const b = Number(p.lng)
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue
    lat += a
    lng += b
    n++
  }
  if (n === 0) return null
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6
  return { lat: r6(lat / n), lng: r6(lng / n) }
}

/** x = 경도, y = 위도(WGS84 기본). 키는 헤더로만 보낸다(URL 에 넣지 않음) */
export function buildTransitUrl(from: Point, to: Point): string {
  const q = new URLSearchParams({ start_x: String(from.lng), start_y: String(from.lat), end_x: String(to.lng), end_y: String(to.lat) })
  return `${KAKAO_TRANSIT_URL}?${q.toString()}`
}

// ---------------------------------------------------------------------------
// 응답
// ---------------------------------------------------------------------------

/** 초 → 분 올림. 0 이하·숫자 아님은 null(경로 없음, CQ3) */
export function secondsToMinutes(sec: unknown): number | null {
  const n = typeof sec === 'number' ? sec : typeof sec === 'string' && sec.trim() !== '' ? Number(sec) : NaN
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.ceil(n / 60)
}

export type TransitOutcome = { kind: 'ok'; minutes: number } | { kind: 'no_route' } | { kind: 'quota' } | { kind: 'error'; reason: string }

/**
 * 카카오 응답 → 결과. 원문은 돌려주지 않는다(reason 은 HTTP 상태·코드·status 값만, 로그용).
 *   - 200 + status OK + routes 중 가장 짧은 totalTime → ok(분 올림). totalTime 이 하나도 쓸 수 없으면 no_route
 *   - 200 + status 가 OK 가 아님(NO_RESULTS·STARTNODES_NULL·ENDNODES_NULL·EQUAL_POINTS 등) → no_route
 *   - 400 + 코드 -10(또는 "limit has been exceeded") → quota
 *   - 그 밖(4xx·5xx·JSON 아님) → error
 */
export function parseTransitResponse(httpStatus: number, text: string): TransitOutcome {
  let j: Record<string, unknown> | null = null
  try {
    const v = JSON.parse(text)
    j = isObj(v) ? v : null
  } catch {
    j = null
  }
  if (httpStatus !== 200) {
    const code = Number(j?.code)
    const msg = typeof j?.msg === 'string' ? j.msg : typeof j?.message === 'string' ? j.message : ''
    if (httpStatus === 400 && (code === -10 || /limit has been exceeded/i.test(msg))) return { kind: 'quota' }
    return { kind: 'error', reason: `HTTP ${httpStatus}${Number.isFinite(code) ? ` code ${code}` : ''}` }
  }
  if (!j) return { kind: 'error', reason: 'not json' }
  const status = typeof j.status === 'string' ? j.status : ''
  if (status !== 'OK') return status ? { kind: 'no_route' } : { kind: 'error', reason: 'no status' }
  const routes = Array.isArray(j.routes) ? j.routes : []
  let best: number | null = null
  for (const r of routes) {
    const m = secondsToMinutes(isObj(r) && isObj(r.properties) ? r.properties.totalTime : undefined)
    if (m !== null && (best === null || m < best)) best = m
  }
  return best === null ? { kind: 'no_route' } : { kind: 'ok', minutes: best }
}

/** 쌍별 결과 → 요청 전체 상태. dbError = 호출 수 기록 DB 오류로 멈췄는지(RunSummary.dbError) */
export function overallStatus(results: readonly { state: PairState }[], dbError = false): OverallStatus {
  if (results.some((r) => r.state === 'quota')) return 'quota'
  if (results.some((r) => r.state === 'cap')) return 'cap'
  if (dbError) return 'error'
  return 'ok'
}

// ---------------------------------------------------------------------------
// 실행 흐름(의존성을 받아서 — 테스트는 fetch·DB 를 모킹한다)
// ---------------------------------------------------------------------------

export interface RunDeps {
  /** 단지 ID → 좌표(좌표 없는 단지·없는 단지는 빠짐) */
  origins(ids: number[]): Promise<Map<number, Point>>
  /** 근무지 → 도착 좌표(없는 역·좌표 있는 단지 없는 동은 null) */
  destination(work: Work): Promise<Point | null>
  /** 부르기 전에 1건 받기(DB claim_api_call). DB 오류면 reason = error(셀 수 없으니 부르지 않는다) */
  claim(): Promise<{ granted: boolean; reason: 'quota' | 'cap' | 'error' | null }>
  /** -10 을 받았을 때 그날 소진 표시 */
  markQuota(): Promise<void>
  /** 카카오 호출. 타임아웃·네트워크 오류는 throw */
  fetchTransit(url: string): Promise<{ status: number; text: string }>
  /** 현재 시각(ms) — 전체 시간 제한 판정용 */
  nowMs(): number
}

/** 요청 하나에서 카카오를 부르는 데 쓰는 최대 시간. 넘으면 남은 쌍은 부르지 않고 error(화면은 줄을 숨김) */
export const RUN_BUDGET_MS = 12_000

export interface RunSummary {
  results: PairResult[]
  calls: number
  errors: string[]
  /** 호출 수 기록 DB 오류로 멈췄는지(→ overallStatus 가 error) */
  dbError: boolean
}

/**
 * 쌍을 하나씩(순서대로) 부른다. 동시에 부르지 않는 이유: `-10` 을 받으면 같은 요청의 남은 쌍을 부르지 않기 위해(QA Q-01).
 *   - 출발(단지)·도착 좌표가 없는 쌍 → no_route, 호출 없음(QA S-10·S-11·X-04)
 *   - claim 이 quota/cap → 그 쌍과 남은 쌍 모두 같은 상태(호출 없음, QA Q-02·Q-05·Q-06)
 *   - claim 이 DB 오류 → 그 쌍과 남은 쌍 모두 error, dbError = true(호출 없음, BANB-136)
 *   - 카카오 -10 → 그 쌍 quota + 소진 표시 + 남은 쌍 quota
 */
export async function runPairs(pairs: readonly Pair[], deps: RunDeps): Promise<RunSummary> {
  const started = deps.nowMs()
  const results: PairResult[] = []
  const errors: string[] = []
  let calls = 0
  let dbError = false
  if (pairs.length === 0) return { results, calls, errors, dbError }
  const origins = await deps.origins([...new Set(pairs.map((p) => p.complexId))])
  const dests = new Map<string, Point | null>()
  for (const p of pairs) {
    const k = workKey(p.work)
    if (!dests.has(k)) dests.set(k, await deps.destination(p.work))
  }
  let stop: 'quota' | 'cap' | 'error' | null = null
  for (const p of pairs) {
    const from = origins.get(p.complexId)
    const to = dests.get(workKey(p.work)) ?? null
    if (!from || !to) {
      results.push({ ...p, state: 'no_route' })
      continue
    }
    if (stop) {
      results.push({ ...p, state: stop })
      continue
    }
    if (deps.nowMs() - started >= RUN_BUDGET_MS) {
      results.push({ ...p, state: 'error' })
      continue
    }
    const c = await deps.claim()
    if (!c.granted) {
      stop = c.reason ?? 'cap'
      if (stop === 'error') {
        dbError = true
        errors.push('db claim')
      }
      results.push({ ...p, state: stop })
      continue
    }
    calls++
    let out: TransitOutcome
    try {
      const res = await deps.fetchTransit(buildTransitUrl(from, to))
      out = parseTransitResponse(res.status, res.text)
    } catch (e) {
      out = { kind: 'error', reason: e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'fetch failed' }
    }
    if (out.kind === 'quota') {
      stop = 'quota'
      await deps.markQuota()
      results.push({ ...p, state: 'quota' })
    } else if (out.kind === 'ok') results.push({ ...p, state: 'ok', minutes: out.minutes })
    else if (out.kind === 'no_route') results.push({ ...p, state: 'no_route' })
    else {
      errors.push(out.reason)
      results.push({ ...p, state: 'error' })
    }
  }
  return { results, calls, errors, dbError }
}
