// 추천 카드 출퇴근 시간 Edge Function — BANB-134 (명세 BANB-133 "기획 명세 v1")
//
// 호출: POST /functions/v1/commute-time   body { "pairs": [{ "complexId": 123, "work": {"station":"0222"} | {"sigungu":"11650","umd":"10800"} }] }
//   추천 결과 위 5곳 카드가 부른다(로그인 사용자 JWT). 한 번에 최대 10쌍(중복은 1번만).
//   좌표는 받지 않는다 — 단지 좌표는 complexes, 역은 station-points.json(build-geo.mjs 가 만듦), 동은 그 동 단지 좌표 평균.
//
// 응답 200 { "status": "ok"|"quota"|"cap"|"night"|"error", "results": [{ complexId, work, state: ok|no_route|error|quota|cap, minutes? }] }
//   status error = 호출 수 기록 DB(claim_api_call) 오류라 부르지 못함(BANB-136). 한도(cap)와 구분해 화면이 한도 안내를 띄우지 않게 한다
//   401 = 로그인 토큰 아님(anon 키만, 만료·위조), 400 = 본문 형식·11쌍 이상
//
// 지키는 것
//   - 밤 0:00~5:30(KST) → 부르지 않고 night (DB 도 건드리지 않음)
//   - 부르기 전에 api_daily_calls 에서 1건 받는다(claim_api_call, 하루 800건, KST). 상한이면 cap, 그날 -10 을 받았으면 quota, DB 오류면 error(부르지 않음)
//   - 카카오 -10 → 소진 표시(mark_api_quota_exhausted) 후 남은 쌍은 부르지 않음
//   - 결과 시간은 저장하지 않는다(응답으로만). 키·카카오 응답 원문은 응답·로그에 남기지 않는다
//
// 필요한 secrets: KAKAO_REST_KEY (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 기본 제공)

import { createClient } from '@supabase/supabase-js'
import {
  averagePoint,
  overallStatus,
  parsePairs,
  type Point,
  runPairs,
  seoulClock,
  TRANSIT_API,
  TRANSIT_DAILY_CAP,
} from '../_shared/commute.ts'
import stationPoints from './station-points.json' with { type: 'json' }

const FETCH_TIMEOUT_MS = 4_000
const STATIONS = (stationPoints as { points: Record<string, [number, number]> }).points

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  // 로그인 사용자만: anon 키도 JWT 라 게이트(verify_jwt)를 지나므로 사용자 토큰인지 한 번 더 본다(QA X-01·X-02)
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: auth, error: authError } = token ? await db.auth.getUser(token) : { data: null, error: true }
  if (authError || !auth?.user) return json(401, { error: 'login required' })

  const parsed = parsePairs(await req.json().catch(() => null))
  if (!parsed.ok) return json(400, { error: parsed.error })
  const pairs = parsed.pairs

  const clock = seoulClock(new Date())
  if (clock.night) return json(200, { status: 'night', results: [] })

  const key = Deno.env.get('KAKAO_REST_KEY')
  if (!key) return json(500, { error: 'KAKAO_REST_KEY not set' })

  const summary = await runPairs(pairs, {
    async origins(ids) {
      const { data, error } = await db.from('complexes').select('id, lat, lng').in('id', ids)
      if (error) throw new Error(error.message)
      const out = new Map<number, Point>()
      for (const r of data ?? []) {
        const p = averagePoint([r])
        if (p) out.set(r.id as number, p)
      }
      return out
    },
    async destination(work) {
      if ('station' in work) {
        const p = STATIONS[work.station]
        return p ? { lat: p[0], lng: p[1] } : null
      }
      const { data, error } = await db
        .from('complexes')
        .select('lat, lng')
        .eq('sigungu_code', work.sigungu)
        .eq('umd_code', work.umd)
        .not('lat', 'is', null)
        .not('lng', 'is', null)
        .limit(5000)
      if (error) throw new Error(error.message)
      return averagePoint(data ?? [])
    },
    async claim() {
      const { data, error } = await db.rpc('claim_api_call', { p_api: TRANSIT_API, p_day: clock.day, p_cap: TRANSIT_DAILY_CAP })
      if (error) return { granted: false, reason: 'error' } // 셀 수 없으면 부르지 않는다(한도가 아니므로 cap 이 아님)
      const r = data as { granted: boolean; reason: 'quota' | 'cap' | null }
      return { granted: r.granted === true, reason: r.reason }
    },
    async markQuota() {
      await db.rpc('mark_api_quota_exhausted', { p_api: TRANSIT_API, p_day: clock.day })
    },
    async fetchTransit(url) {
      const res = await fetch(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      return { status: res.status, text: await res.text() }
    },
    nowMs: () => Date.now(),
  }).catch((e: unknown) => {
    // DB 조회 실패(단지·동 좌표). 카카오 응답·키는 여기 오지 않는다(카카오 오류는 runPairs 안에서 쌍별 error 로 끝남)
    console.error(JSON.stringify({ job: 'commute_time', error: e instanceof Error ? e.message.slice(0, 200) : 'unknown' }))
    return null
  })
  if (!summary) return json(500, { error: 'lookup failed' })

  const status = overallStatus(summary.results, summary.dbError)
  // 로그: 개수·상태·오류 종류만(키·URL·응답 원문·분 없음)
  console.log(
    JSON.stringify({ job: 'commute_time', day: clock.day, pairs: pairs.length, calls: summary.calls, status, errors: summary.errors, db_error: summary.dbError || undefined }),
  )
  return json(200, { status, results: summary.results })
})
