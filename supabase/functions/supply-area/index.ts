// 공급면적 지연 수집 Edge Function — BANB-69 (명세 3절)
//
// 호출: POST /functions/v1/supply-area   body { "complexId": 123 }
//   단지 상세를 처음 열 때 화면이 부른다(로그인 사용자 JWT, verify_jwt = true).
//   공급면적을 아직 모르는 평형(area_types.supply_area_source = null)이 있을 때만 건축물대장을 조회한다.
//   이미 다 조회된 단지는 API 를 부르지 않고 바로 끝난다(두 번째 열기부터 재호출 없음, QA D-07).
//
// 흐름
//   1. claim_supply_area_target(단지) : 미조회 평형을 잠그고 주소를 받는다(3분 잠금, 동시 열기 중복 호출 방지)
//   2. 주소 → 대장 조회 키. 블록 지번(본번 없음)은 조회 없이 not_found
//   3. 1쪽으로 전체 건수 확인 → 나머지 쪽을 고르게 골라 최대 10쪽. 모든 평형이 정확히 나오면 일찍 멈춘다.
//   4. 호실별 전유 + 주거공용 → 같은 전용끼리 최빈값 → 평형(±0.5㎡)에 연결 → save_supply_areas
//   5. 호출이 있었으면 ops_metrics(job = supply_area)에 기록: { complex_id, calls, pages, total_rows, units, filled, not_found, reason, stopped }
//
// 실패
//   - 1쪽을 끝내 못 받으면 저장하지 않는다(잠금이 풀리는 3분 뒤 다음 열기 때 다시).
//   - 한도 초과(22)·인증 오류면 그날(서울) 다시 시도하지 않는다. 하루 상한 8,000건(실패 호출 포함, LEDGER_DAILY_CAP).
//     용적률·건폐율 수집(ratio_collect, BANB-107)의 호출·멈춤도 같이 센다(같은 키).
//
// 필요한 secrets: DATA_GO_KR_KEY (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 기본 제공)

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  allExactlyCovered,
  assignSupply,
  buildLedgerUrl,
  LEDGER_DAILY_CAP,
  LEDGER_MAX_PAGES,
  type LedgerPage,
  type LedgerRow,
  ledgerTarget,
  pagePlan,
  parseLedgerXml,
  remainingLedgerCalls,
  supplyGroups,
  toCm2,
  unitAreas,
} from '../_shared/ledger.ts'
import { redactSecrets } from '../_shared/kapt.ts'
import { seoulToday } from '../_shared/rtms.ts'

const JOB = 'supply_area'
// 용적률·건폐율 수집(BANB-107)과 같은 건축HUB 키라 하루 상한 8,000건을 합쳐 센다(그쪽은 6,000건까지만 쓴다).
const RATIO_JOB = 'ratio_collect'
const FETCH_TIMEOUT_MS = 15_000
// 0.3초 간격에서는 빈 본문·503 이 약 40% 나왔다(2026-12-01 실측). 간격을 넓히고 몇 번 다시 보낸다.
const MIN_INTERVAL_MS = 700
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000]

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const seoulDayStartUtc = (today: string) => new Date(Date.parse(`${today}T00:00:00+09:00`)).toISOString()

interface Claim {
  status: 'claimed' | 'done' | 'busy' | 'no_complex'
  complex?: {
    id: number
    sigungu_code: string
    umd_code: string | null
    jibun: string | null
    bonbun: number | null
    bubun: number | null
  }
  areas?: { id: number; exclusive_area: number | string }[]
}

class StopError extends Error {
  constructor(public kind: 'limit' | 'auth' | 'daily_cap' | 'fatal', message: string) {
    super(message)
  }
}

async function todayUsage(db: SupabaseClient, today: string): Promise<{ remaining: number; stopped: boolean }> {
  const { data, error } = await db
    .from('ops_metrics')
    .select('detail')
    .in('job', [JOB, RATIO_JOB])
    .gte('recorded_at', seoulDayStartUtc(today))
  if (error) throw new Error(error.message)
  const details = (data ?? []).map((r) => r.detail as Record<string, unknown> | null)
  const stopped = details.some((d) => d?.stopped === 'limit' || d?.stopped === 'auth')
  return { remaining: remainingLedgerCalls(details, LEDGER_DAILY_CAP), stopped }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' })

  const body = (await req.json().catch(() => ({}))) as { complexId?: unknown }
  const complexId = Number(body.complexId)
  if (!Number.isInteger(complexId) || complexId <= 0) return json(400, { error: 'complexId required' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  const { data: claimData, error: claimError } = await db.rpc('claim_supply_area_target', { p_complex_id: complexId })
  if (claimError) return json(500, { error: claimError.message })
  const claim = claimData as Claim
  if (claim.status !== 'claimed' || !claim.complex || !claim.areas) return json(200, { status: claim.status, calls: 0 })

  const areas = claim.areas.map((a) => ({ id: a.id, exclusiveCm2: toCm2(String(a.exclusive_area)) ?? 0 }))
  const save = async (results: { id: number; supplyCm2: number | null }[]) => {
    const { data, error } = await db.rpc('save_supply_areas', {
      p_complex_id: complexId,
      p_results: results.map((r) => ({ id: r.id, supply_cm2: r.supplyCm2 })),
    })
    if (error) throw new Error(error.message)
    return Number(data)
  }

  // 조회할 수 없는 주소: API 호출 없이 not_found
  const target = ledgerTarget(claim.complex)
  if (typeof target === 'string') {
    const saved = await save(areas.map((a) => ({ id: a.id, supplyCm2: null })))
    return json(200, { status: 'not_found', reason: target, calls: 0, saved })
  }

  const dataKey = Deno.env.get('DATA_GO_KR_KEY')
  if (!dataKey) return json(500, { error: 'DATA_GO_KR_KEY not set' })

  const today = seoulToday()
  const usage = await todayUsage(db, today)
  if (usage.stopped || usage.remaining <= 0) {
    return json(200, { status: 'deferred', reason: usage.stopped ? 'stopped_today' : 'daily_cap', calls: 0 })
  }

  let calls = 0
  let lastCallAt = 0
  const fetchPage = async (pageNo: number): Promise<LedgerPage & { ok: true }> => {
    let last = ''
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (calls >= usage.remaining) throw new StopError('daily_cap', '하루 상한 도달')
      const wait = lastCallAt + MIN_INTERVAL_MS - Date.now()
      if (wait > 0) await sleep(wait)
      lastCallAt = Date.now()
      calls++
      let page: LedgerPage
      try {
        const res = await fetch(buildLedgerUrl(dataKey, target, pageNo), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        page = parseLedgerXml(await res.text(), res.status)
      } catch (e) {
        page = { ok: false, kind: 'transient', code: 'fetch', message: redactSecrets(String(e)) }
      }
      if (page.ok) return page
      last = `${page.code} ${page.message}`
      if (page.kind === 'quota') throw new StopError('limit', last)
      if (page.kind === 'auth') throw new StopError('auth', last)
      if (page.kind === 'fatal') throw new StopError('fatal', last)
      if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt])
    }
    throw new Error(`page ${pageNo}: ${last}`)
  }

  const detail: Record<string, unknown> = { complex_id: complexId, areas: areas.length }
  let status = 'done'
  try {
    const first = await fetchPage(1)
    const rows: LedgerRow[] = [...first.rows]
    const plan = pagePlan(first.total, LEDGER_MAX_PAGES)
    const exclusives = areas.map((a) => a.exclusiveCm2)
    let fetched = 1
    let failedPages = 0
    for (const p of plan.slice(1)) {
      if (allExactlyCovered(exclusives, supplyGroups(unitAreas(rows).values()))) break
      try {
        rows.push(...(await fetchPage(p)).rows)
        fetched++
      } catch (e) {
        if (e instanceof StopError) throw e
        failedPages++ // 1쪽이 아니면 건너뛰고 받은 쪽으로 계산한다
      }
    }
    const units = unitAreas(rows)
    const results = assignSupply(areas, supplyGroups(units.values()))
    const filled = results.filter((r) => r.supplyCm2 !== null).length
    const saved = await save(results)
    Object.assign(detail, {
      total_rows: first.total,
      pages: fetched,
      failed_pages: failedPages,
      units: units.size,
      filled,
      not_found: results.length - filled,
      saved,
      reason: first.total === 0 ? 'not_registered' : undefined,
    })
  } catch (e) {
    status = 'error'
    detail.stopped = e instanceof StopError ? e.kind : 'error'
    detail.error = redactSecrets(e instanceof Error ? e.message : String(e))
  }
  detail.calls = calls
  await db.rpc('log_ops_metric', {
    p_job: JOB,
    p_fetched_count: calls,
    p_upserted_count: (detail.saved as number | undefined) ?? 0,
    p_error_count: status === 'error' ? 1 : 0,
    p_detail: detail,
  })
  return json(200, { status, ...detail })
})
