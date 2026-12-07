import { describe, expect, it } from 'vitest'
import {
  averagePoint,
  buildTransitUrl,
  MAX_PAIRS,
  overallStatus,
  type Pair,
  parsePairs,
  parseTransitResponse,
  type Point,
  RUN_BUDGET_MS,
  type RunDeps,
  runPairs,
  secondsToMinutes,
  seoulClock,
  TRANSIT_DAILY_CAP,
} from './commute.ts'

// 카카오 문서의 응답 형식(값은 예시, 원문 아님)
const routes = (...secs: (number | null)[]) =>
  JSON.stringify({ status: 'OK', properties: { total: secs.length }, routes: secs.map((t) => ({ properties: { type: 'BUS', totalTime: t } })) })
const QUOTA = JSON.stringify({ code: -10, msg: 'API limit has been exceeded.' })

describe('seoulClock (QA Q-09~Q-12, CQ4)', () => {
  const at = (iso: string) => seoulClock(new Date(iso))
  it('밤 = 00:00:00 이상 05:30:00 미만(KST)', () => {
    expect(at('2026-12-07T15:00:00Z')).toEqual({ day: '2026-12-08', night: true }) // KST 00:00:00
    expect(at('2026-12-07T20:29:59Z').night).toBe(true) // 05:29:59
    expect(at('2026-12-07T20:30:00Z').night).toBe(false) // 05:30:00
    expect(at('2026-12-07T14:59:59Z')).toEqual({ day: '2026-12-07', night: false }) // 23:59:59
  })
  it('날짜 키는 KST 기준으로 바뀐다(Q-11·Q-12)', () => {
    expect(at('2026-12-07T14:59:59Z').day).toBe('2026-12-07')
    expect(at('2026-12-07T15:00:00Z').day).toBe('2026-12-08')
  })
})

describe('parsePairs (QA X-03~X-06)', () => {
  it('좌표 칸은 읽지 않고 단지 ID·근무지만 남긴다', () => {
    const r = parsePairs({ pairs: [{ complexId: 1, work: { station: '0222' }, lat: 1, lng: 2, start_x: 3, end_y: 4 }] })
    expect(r).toEqual({ ok: true, pairs: [{ complexId: 1, work: { station: '0222' } }] })
  })
  it('근무지 안 좌표·다른 칸도 버린다', () => {
    const r = parsePairs({ pairs: [{ complexId: 1, work: { sigungu: '11650', umd: '10800', lat: 37, lng: 127 } }] })
    expect(r).toEqual({ ok: true, pairs: [{ complexId: 1, work: { sigungu: '11650', umd: '10800' } }] })
  })
  it('같은 쌍 반복 → 1개(X-06)', () => {
    const r = parsePairs({ pairs: Array.from({ length: 10 }, () => ({ complexId: 7, work: { station: '0222' } })) })
    expect(r.ok && r.pairs.length).toBe(1)
  })
  it('형식이 틀린 쌍(구만·역 ID 규칙 위반·음수 단지)은 뺀다(X-04)', () => {
    const r = parsePairs({
      pairs: [
        { complexId: 1, work: { sigungu: '11650' } },
        { complexId: 1, work: { station: 'gangnam!' } },
        { complexId: -1, work: { station: '0222' } },
        { complexId: 1.5, work: { station: '0222' } },
        { complexId: 2, work: { station: '0222' } },
      ],
    })
    expect(r).toEqual({ ok: true, pairs: [{ complexId: 2, work: { station: '0222' } }] })
  })
  it('중복을 뺀 뒤 11쌍 이상이면 오류(X-05)', () => {
    const many = Array.from({ length: MAX_PAIRS + 1 }, (_, i) => ({ complexId: i + 1, work: { station: '0222' } }))
    expect(parsePairs({ pairs: many }).ok).toBe(false)
    expect(parsePairs({ pairs: many.slice(0, MAX_PAIRS) }).ok).toBe(true)
  })
  it('본문 형식이 틀리면 오류', () => {
    expect(parsePairs(null).ok).toBe(false)
    expect(parsePairs({ pairs: 'x' }).ok).toBe(false)
  })
})

describe('secondsToMinutes · parseTransitResponse (QA D-06·D-07·D-10·F-05·Q-01·Q-08)', () => {
  it('초 → 분 올림', () => {
    expect(secondsToMinutes(2461)).toBe(42)
    expect(secondsToMinutes(2460)).toBe(41)
    expect(secondsToMinutes(3541)).toBe(60)
    expect(secondsToMinutes(0)).toBeNull()
    expect(secondsToMinutes(-5)).toBeNull()
    expect(secondsToMinutes(null)).toBeNull()
    expect(secondsToMinutes('2520')).toBe(42)
  })
  it('경로 중 가장 짧은 totalTime', () => {
    expect(parseTransitResponse(200, routes(3000, 2500, 2800))).toEqual({ kind: 'ok', minutes: 42 })
  })
  it('쓸 수 있는 totalTime 이 없거나 status 가 OK 가 아니면 경로 없음', () => {
    expect(parseTransitResponse(200, routes(0, null))).toEqual({ kind: 'no_route' })
    expect(parseTransitResponse(200, JSON.stringify({ status: 'NO_RESULTS' }))).toEqual({ kind: 'no_route' })
    expect(parseTransitResponse(200, JSON.stringify({ status: 'EQUAL_POINTS' }))).toEqual({ kind: 'no_route' })
  })
  it('400 / -10 → quota', () => {
    expect(parseTransitResponse(400, QUOTA)).toEqual({ kind: 'quota' })
    expect(parseTransitResponse(400, JSON.stringify({ msg: 'API limit has been exceeded.' }))).toEqual({ kind: 'quota' })
  })
  it('-10 이 아닌 400·500·JSON 아님 → error(원문 없이 상태·코드만)', () => {
    expect(parseTransitResponse(400, JSON.stringify({ code: -2, msg: 'bad x' }))).toEqual({ kind: 'error', reason: 'HTTP 400 code -2' })
    expect(parseTransitResponse(500, '<html>')).toEqual({ kind: 'error', reason: 'HTTP 500' })
    expect(parseTransitResponse(200, 'not json')).toEqual({ kind: 'error', reason: 'not json' })
    expect(parseTransitResponse(401, JSON.stringify({ code: -401, msg: 'wrong appKey(SECRET123)' })).kind).toBe('error')
    expect(JSON.stringify(parseTransitResponse(401, JSON.stringify({ code: -401, msg: 'wrong appKey(SECRET123)' })))).not.toContain('SECRET123')
  })
})

describe('averagePoint · buildTransitUrl (QA G-02·G-03)', () => {
  it('동 중심 = 좌표 있는 단지 평균(없는 단지 뺌)', () => {
    expect(averagePoint([{ lat: 37.5, lng: 127.0 }, { lat: 37.52, lng: 127.02 }, { lat: null, lng: null }])).toEqual({ lat: 37.51, lng: 127.01 })
    expect(averagePoint([{ lat: '37.5', lng: '127' }])).toEqual({ lat: 37.5, lng: 127 })
    expect(averagePoint([{ lat: null, lng: 127 }])).toBeNull()
  })
  it('start_x = 경도, start_y = 위도(뒤바뀜 없음), 키 없음', () => {
    const u = new URL(buildTransitUrl({ lat: 37.1, lng: 127.2 }, { lat: 37.3, lng: 127.4 }))
    expect(u.origin + u.pathname).toBe('https://dapi.kakao.com/v2/routing/publictraffic')
    expect(Object.fromEntries(u.searchParams)).toEqual({ start_x: '127.2', start_y: '37.1', end_x: '127.4', end_y: '37.3' })
  })
})

describe('overallStatus', () => {
  it('quota > cap > ok', () => {
    expect(overallStatus([{ state: 'ok' }, { state: 'cap' }, { state: 'quota' }])).toBe('quota')
    expect(overallStatus([{ state: 'ok' }, { state: 'cap' }])).toBe('cap')
    expect(overallStatus([{ state: 'error' }, { state: 'no_route' }])).toBe('ok')
  })
  it('호출 수 기록 DB 오류로 멈췄으면 error(BANB-136). 카카오 쌍별 오류만으로는 ok', () => {
    expect(overallStatus([{ state: 'ok' }, { state: 'error' }], true)).toBe('error')
    expect(overallStatus([{ state: 'error' }], false)).toBe('ok')
  })
})

// ---------------------------------------------------------------------------
// runPairs: fetch·DB 모킹
// ---------------------------------------------------------------------------

interface Fake {
  deps: RunDeps
  urls: string[]
  counter: { calls: number; quotaAt: boolean }
}

function fake(opts: {
  calls?: number
  respond?: (url: string, i: number) => { status: number; text: string } | Error
  origins?: Record<number, Point>
  dests?: Record<string, Point | null>
  clock?: () => number
}): Fake {
  const counter = { calls: opts.calls ?? 0, quotaAt: false }
  const urls: string[] = []
  const origins = opts.origins ?? { 1: { lat: 37.1, lng: 127.1 }, 2: { lat: 37.2, lng: 127.2 }, 3: { lat: 37.3, lng: 127.3 } }
  const dests = opts.dests ?? { 'station:0222': { lat: 37.49, lng: 127.02 }, 'station:0201': { lat: 37.56, lng: 126.97 } }
  return {
    urls,
    counter,
    deps: {
      origins: async (ids) => new Map(ids.filter((id) => origins[id]).map((id) => [id, origins[id]])),
      destination: async (w) => dests['station' in w ? `station:${w.station}` : `umd:${w.sigungu}${w.umd}`] ?? null,
      // DB claim_api_call 과 같은 규칙
      claim: async () => {
        if (counter.quotaAt) return { granted: false, reason: 'quota' }
        if (counter.calls >= TRANSIT_DAILY_CAP) return { granted: false, reason: 'cap' }
        counter.calls++
        return { granted: true, reason: null }
      },
      markQuota: async () => {
        counter.quotaAt = true
      },
      fetchTransit: async (url) => {
        urls.push(url)
        const r = (opts.respond ?? (() => ({ status: 200, text: routes(2520) })))(url, urls.length - 1)
        if (r instanceof Error) throw r
        return r
      },
      nowMs: opts.clock ?? (() => 0),
    },
  }
}

const P = (complexId: number, station = '0222'): Pair => ({ complexId, work: { station } })

describe('runPairs (QA Q-01·Q-02·Q-04~Q-06·G-03·S-10·S-11·F-05)', () => {
  it('정상: 쌍마다 1번, 분 반환, 단지→역 좌표로 부른다', async () => {
    const f = fake({})
    const r = await runPairs([P(1), P(2, '0201')], f.deps)
    expect(r.results).toEqual([
      { complexId: 1, work: { station: '0222' }, state: 'ok', minutes: 42 },
      { complexId: 2, work: { station: '0201' }, state: 'ok', minutes: 42 },
    ])
    expect(r.calls).toBe(2)
    expect(f.counter.calls).toBe(2)
    const q = Object.fromEntries(new URL(f.urls[0]).searchParams)
    expect(q).toEqual({ start_x: '127.1', start_y: '37.1', end_x: '127.02', end_y: '37.49' })
  })

  it('좌표 없는 단지·도착지 없는 근무지는 부르지 않고 no_route(S-10·S-11)', async () => {
    const f = fake({ origins: { 1: { lat: 37.1, lng: 127.1 } }, dests: { 'station:0222': { lat: 37.49, lng: 127.02 } } })
    const r = await runPairs([P(9), { complexId: 1, work: { sigungu: '11650', umd: '10800' } }, P(1)], f.deps)
    expect(r.results.map((x) => x.state)).toEqual(['no_route', 'no_route', 'ok'])
    expect(f.urls).toHaveLength(1)
    expect(f.counter.calls).toBe(1)
  })

  it('카카오 -10 → 그 쌍 quota, 소진 표시, 남은 쌍은 부르지 않음(Q-01) → 같은 날 새 요청은 호출 0(Q-02)', async () => {
    const f = fake({ respond: (_u, i) => (i === 1 ? { status: 400, text: QUOTA } : { status: 200, text: routes(2520) }) })
    const r = await runPairs([P(1), P(2), P(3)], f.deps)
    expect(r.results.map((x) => x.state)).toEqual(['ok', 'quota', 'quota'])
    expect(f.urls).toHaveLength(2)
    expect(f.counter.quotaAt).toBe(true)
    expect(overallStatus(r.results)).toBe('quota')

    const again = await runPairs([P(1)], f.deps)
    expect(again.results[0].state).toBe('quota')
    expect(f.urls).toHaveLength(2)
    expect(f.counter.calls).toBe(2) // -10 받은 호출까지 센 값 그대로
  })

  it('calls 799 → 1건 부르고 800(Q-04), 800 → cap·그대로(Q-05)', async () => {
    const f = fake({ calls: 799 })
    expect((await runPairs([P(1)], f.deps)).results[0].state).toBe('ok')
    expect(f.counter.calls).toBe(800)
    const r = await runPairs([P(2)], f.deps)
    expect(r.results[0].state).toBe('cap')
    expect(f.counter.calls).toBe(800)
    expect(f.urls).toHaveLength(1)
  })

  it('호출 수 기록 DB 오류 → 카카오 호출 0건, 모든 쌍 error, 요청 상태 error(cap 아님, BANB-136)', async () => {
    const f = fake({})
    f.deps.claim = async () => ({ granted: false, reason: 'error' })
    const r = await runPairs([P(1), P(2, '0201'), P(3)], f.deps)
    expect(r.results.map((x) => x.state)).toEqual(['error', 'error', 'error'])
    expect(f.urls).toHaveLength(0)
    expect(r.calls).toBe(0)
    expect(r.dbError).toBe(true)
    expect(overallStatus(r.results, r.dbError)).toBe('error')
  })

  it('중간에 DB 오류 → 앞 쌍 값은 그대로, 남은 쌍은 부르지 않고 error(BANB-136)', async () => {
    const f = fake({})
    let n = 0
    f.deps.claim = async () => (n++ === 0 ? { granted: true, reason: null } : { granted: false, reason: 'error' })
    const r = await runPairs([P(1), P(2), P(3)], f.deps)
    expect(r.results.map((x) => x.state)).toEqual(['ok', 'error', 'error'])
    expect(f.urls).toHaveLength(1)
    expect(overallStatus(r.results, r.dbError)).toBe('error')
  })

  it('calls 795 + 10쌍 → 5쌍만 부르고 나머지 cap(Q-06)', async () => {
    const origins = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [i + 1, { lat: 37 + i / 100, lng: 127 }]))
    const f = fake({ calls: 795, origins })
    const pairs = [1, 2, 3, 4, 5].flatMap((id) => [P(id, '0222'), P(id, '0201')])
    const r = await runPairs(pairs, f.deps)
    expect(r.results.filter((x) => x.state === 'ok')).toHaveLength(5)
    expect(r.results.filter((x) => x.state === 'cap')).toHaveLength(5)
    expect(f.counter.calls).toBe(800)
    expect(overallStatus(r.results)).toBe('cap')
  })

  it('HTTP 500·타임아웃·JSON 아님 → 그 쌍만 error, 다른 쌍 정상(F-05), 소진 표시 안 함(Q-08)', async () => {
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' })
    const f = fake({
      respond: (_u, i) => [{ status: 500, text: 'x' }, timeout, { status: 200, text: 'nope' }, { status: 400, text: JSON.stringify({ code: -2 }) }, { status: 200, text: routes(600) }][i] as never,
      origins: Object.fromEntries([1, 2, 3, 4, 5].map((i) => [i, { lat: 37, lng: 127 }])),
    })
    const r = await runPairs([P(1), P(2), P(3), P(4), P(5)], f.deps)
    expect(r.results.map((x) => x.state)).toEqual(['error', 'error', 'error', 'error', 'ok'])
    expect(r.errors).toEqual(['HTTP 500', 'timeout', 'not json', 'HTTP 400 code -2'])
    expect(f.counter.quotaAt).toBe(false)
    expect(f.counter.calls).toBe(5) // 실패 호출도 센다
  })

  it('전체 시간 제한을 넘으면 남은 쌍은 부르지 않고 error', async () => {
    let t = 0
    const f = fake({ clock: () => t, respond: () => ((t += RUN_BUDGET_MS), { status: 200, text: routes(600) }) })
    const r = await runPairs([P(1), P(2)], f.deps)
    expect(r.results.map((x) => x.state)).toEqual(['ok', 'error'])
    expect(f.urls).toHaveLength(1)
  })

  it('응답에 키·카카오 원문(경로 구간·좌표)이 없다(X-07)', async () => {
    const f = fake({ respond: () => ({ status: 200, text: JSON.stringify({ status: 'OK', routes: [{ properties: { totalTime: 2520 }, steps: [{ path: { points: [[127.123456, 37.654321]] } }] }] }) }) })
    const out = JSON.stringify((await runPairs([P(1)], f.deps)).results)
    expect(out).not.toMatch(/KakaoAK|steps|points|127\.123456/)
  })
})
