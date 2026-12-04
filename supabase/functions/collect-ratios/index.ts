// 용적률·건폐율 수집 Edge Function — BANB-107 (명세 BANB-92 F7)
//
// 호출: POST /functions/v1/collect-ratios   헤더 x-cron-secret: <CRON_SECRET>
//   body { "mode": "backfill" }  전체 단지 1회 수집(cron 15분마다). 조회 전 단지가 남지 않으면 complete 를 기록 → cron 이 스스로 해제.
//   body { "mode": "daily" }     새 단지 + 오류로 남은 단지(하루 1번 다시). 전체 수집 뒤에도 남는 경로.
//   선택: "budgetMs": 100000 (한 번 호출에서 쓸 시간, 무료 플랜 wall clock 150초 안), "limit": 300 (한 번에 볼 단지 수)
//
// 단지 1곳: 총괄표제부 1회 → 규칙 1로 못 정한 값이 있으면 표제부 1회(드물게 2~3쪽). 값 고르는 규칙은 _shared/ratio.ts.
//   같은 응답으로 세대수·주차도 고른다(BANB-123, _shared/counts.ts). 세대수 때문에 호출을 늘리지 않는다.
//   용적률을 이미 확인한 단지(ratio_done)는 세대수만 다시 확인한다(같은 순서로 부르고 용적률은 덮어쓰지 않음).
//   같은 지번을 다른 단지도 쓰면(shared_lot) 세대수·주차는 미확인이고, 용적률까지 확인한 단지면 부르지 않는다.
//   - 확인한 단지(미확인 포함)는 다시 부르지 않는다(ratio_checked_at). 주소 연결 실패는 호출 없이 확인함(사유 no_address·block_jibun).
//   - 호출 오류(HTTP·시간 초과·API 오류 코드, 재시도 3번 뒤)는 확인함으로 기록하지 않는다. 오늘은 다시 부르지 않고 다음 날 다시 부른다.
//     서로 다른 날 3번째 오류면 사유 error 로 확인함(record_ratio_errors).
//   - 한도 초과(22·429)·인증 오류면 그날(서울) 다시 시도하지 않는다. 공급면적 지연 수집(supply_area)과 같은 키라 서로의 멈춤도 본다.
//
// 하루 상한(실패·재시도 포함): 이 수집 6,000건, 공급면적 지연 수집과 합쳐 8,000건(_shared/ratio.ts remainingRatioCalls).
// 기록: 호출이 있었던 실행마다 ops_metrics(job = ratio_collect) 1행.
//   detail = { mode, calls, complexes, saved, far: {출처별 수}, bcr: {출처별 수}, oor_recap, oor_title, title_calls_complexes,
//              hh: {출처별 수}, pk: {출처별 수}, hh_filled, pk_filled, recheck, errors, error_final, stopped?, error?, pending, complete? }
//   far·bcr 는 이번에 용적률을 확인한 단지만, hh·pk 는 세대수를 확인한 모든 단지(recheck = 그중 용적률은 이미 확인한 단지)
//
// 필요한 secrets: DATA_GO_KR_KEY, CRON_SECRET (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 기본 제공)

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { buildLedgerUrl, LEDGER_DAILY_CAP, ledgerTarget, parseLedgerEnvelope, xmlTag } from '../_shared/ledger.ts'
import {
  lookupRatios,
  type RatioPage,
  ratioRowFromItem,
  type RatioSource,
  remainingRatioCalls,
  TITLE_PATH,
} from '../_shared/ratio.ts'
import type { CountSource } from '../_shared/counts.ts'
import { redactSecrets } from '../_shared/kapt.ts'
import { seoulToday } from '../_shared/rtms.ts'

const JOB = 'ratio_collect'
const SUPPLY_JOB = 'supply_area'
const FETCH_TIMEOUT_MS = 15_000
// 공급면적과 같은 간격·재시도(빨리 부르면 빈 본문·503 이 자주 옴, docs/ops-supply-area.md)
const MIN_INTERVAL_MS = 700
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000]
const DEFAULT_BUDGET_MS = 100_000
const DEFAULT_LIMIT = 300
/** 이만큼 단지가 잇달아 호출 오류면 이번 실행을 멈춘다(장애 때 한도를 덜 쓰게) */
const ERROR_STREAK_STOP = 5
/** 저장을 몇 단지마다 모아서 할지(끊겨도 잃는 결과를 줄임) */
const FLUSH_EVERY = 10

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const seoulDayStartUtc = (today: string) => new Date(Date.parse(`${today}T00:00:00+09:00`)).toISOString()

class StopError extends Error {
  constructor(
    public kind: 'limit' | 'auth' | 'daily_cap' | 'budget',
    message: string,
  ) {
    super(message)
  }
}
class CallError extends Error {}

interface Target {
  id: number
  sigungu_code: string
  umd_code: string | null
  jibun: string | null
  bonbun: number | null
  bubun: number | null
  /** 용적률은 이미 확인함 → 세대수·주차만 저장 */
  ratio_done: boolean
  /** 같은 지번을 다른 단지도 씀 → 세대수·주차 미확인 */
  shared_lot: boolean
}

/** 용적률 칸은 ratio_done 이 아닐 때만 보낸다(save_ratios 는 키가 없는 쪽을 건드리지 않음) */
interface SaveRow {
  id: number
  far?: string | null
  bcr?: string | null
  far_source?: RatioSource
  bcr_source?: RatioSource
  hh: number | null
  pk: number | null
  hh_source: CountSource
  pk_source: CountSource
}

/** 오늘(서울) 두 수집의 호출 수와 멈춤 여부 */
async function todayUsage(db: SupabaseClient, today: string) {
  const { data, error } = await db
    .from('ops_metrics')
    .select('job, detail')
    .in('job', [JOB, SUPPLY_JOB])
    .gte('recorded_at', seoulDayStartUtc(today))
  if (error) throw new Error(error.message)
  let ratio = 0
  let supply = 0
  let stopped = false
  for (const r of data ?? []) {
    const d = r.detail as Record<string, unknown> | null
    const calls = Number(d?.calls) || 0
    if (r.job === JOB) ratio += calls
    else supply += calls
    if (d?.stopped === 'limit' || d?.stopped === 'auth') stopped = true
  }
  return { ratio, supply, stopped }
}

async function alreadyComplete(db: SupabaseClient): Promise<boolean> {
  const { data, error } = await db.from('ops_metrics').select('id').eq('job', JOB).eq('detail->>complete', 'true').limit(1)
  if (error) throw new Error(error.message)
  return (data ?? []).length > 0
}

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) return json(401, { error: 'unauthorized' })
  const dataKey = Deno.env.get('DATA_GO_KR_KEY')
  if (!dataKey) return json(500, { error: 'DATA_GO_KR_KEY not set' })

  const body = (await req.json().catch(() => ({}))) as { mode?: string; budgetMs?: number; limit?: number }
  const mode = body.mode === 'daily' ? 'daily' : 'backfill'
  const budgetMs = Math.min(Math.max(body.budgetMs ?? DEFAULT_BUDGET_MS, 5_000), 120_000)
  const limit = Math.min(Math.max(body.limit ?? DEFAULT_LIMIT, 1), 1_000)
  const started = Date.now()
  const today = seoulToday()

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  const usage = await todayUsage(db, today)
  const remaining = remainingRatioCalls(usage.ratio, usage.supply, LEDGER_DAILY_CAP)
  if (usage.stopped || remaining <= 0) {
    return json(200, { status: 'deferred', reason: usage.stopped ? 'stopped_today' : 'daily_cap', calls: 0 })
  }

  const { data: tdata, error: terr } = await db.rpc('ratio_targets', { p_today: today, p_limit: limit })
  if (terr) return json(500, { error: terr.message })
  const targets = ((tdata as { targets: Target[] }).targets ?? []) as Target[]
  const pendingBefore = Number((tdata as { pending: number }).pending) || 0

  if (targets.length === 0) {
    // 조회 전이면서 오류 없는 단지가 없으면 전체 1회 수집 완료(오류 단지는 daily 가 다음 날 다시 부른다)
    if (mode === 'backfill' && pendingBefore === 0 && !(await alreadyComplete(db))) {
      await db.rpc('log_ops_metric', { p_job: JOB, p_detail: { mode, complete: true, calls: 0, pending: 0 } })
      return json(200, { status: 'complete', calls: 0 })
    }
    return json(200, { status: 'idle', calls: 0, pending: pendingBefore })
  }

  let calls = 0
  let lastCallAt = 0
  const fetchPage = async (t: Parameters<typeof buildLedgerUrl>[1], path: string, pageNo: number): Promise<RatioPage> => {
    let last = ''
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (calls >= remaining) throw new StopError('daily_cap', '하루 상한 도달')
      if (Date.now() - started > budgetMs) throw new StopError('budget', '시간 예산 도달')
      const wait = lastCallAt + MIN_INTERVAL_MS - Date.now()
      if (wait > 0) await sleep(wait)
      lastCallAt = Date.now()
      calls++
      let env: ReturnType<typeof parseLedgerEnvelope>
      try {
        const res = await fetch(buildLedgerUrl(dataKey, t, pageNo, path), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        env = parseLedgerEnvelope(await res.text(), res.status)
      } catch (e) {
        env = { ok: false, kind: 'transient', code: 'fetch', message: redactSecrets(String(e)) }
      }
      if (env.ok) {
        return { total: env.total, rows: env.items.map((i) => ratioRowFromItem(i, xmlTag, path === TITLE_PATH)) }
      }
      last = `${env.code} ${env.message}`
      if (env.kind === 'quota') throw new StopError('limit', last)
      if (env.kind === 'auth') throw new StopError('auth', last)
      if (env.kind === 'fatal') break // 모르는 API 오류 코드: 다시 보내지 않고 이 단지만 오류로 둔다
      if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt])
    }
    throw new CallError(last)
  }

  const far: Record<string, number> = {}
  const bcr: Record<string, number> = {}
  const hh: Record<string, number> = {}
  const pk: Record<string, number> = {}
  let hhFilled = 0
  let pkFilled = 0
  let recheck = 0
  let oorRecap = 0
  let oorTitle = 0
  let titleComplexes = 0
  let saved = 0
  let processed = 0
  const errorIds: number[] = []
  let errorStreak = 0
  let stopped: string | undefined
  let lastError: string | undefined
  let buffer: SaveRow[] = []

  const flush = async () => {
    if (buffer.length === 0) return
    const { data, error } = await db.rpc('save_ratios', { p_rows: buffer })
    if (error) throw new Error(error.message)
    saved += Number(data) || 0
    buffer = []
  }
  const keep = (c: Target, row: SaveRow) => {
    if (c.ratio_done) {
      delete row.far
      delete row.bcr
      delete row.far_source
      delete row.bcr_source
      recheck++
    } else {
      far[row.far_source!] = (far[row.far_source!] ?? 0) + 1
      bcr[row.bcr_source!] = (bcr[row.bcr_source!] ?? 0) + 1
    }
    buffer.push(row)
    hh[row.hh_source] = (hh[row.hh_source] ?? 0) + 1
    pk[row.pk_source] = (pk[row.pk_source] ?? 0) + 1
    if (row.hh !== null) hhFilled++
    if (row.pk !== null) pkFilled++
  }

  try {
    for (const c of targets) {
      const t = ledgerTarget(c)
      if (typeof t === 'string') {
        keep(c, { id: c.id, far: null, bcr: null, far_source: t, bcr_source: t, hh: null, pk: null, hh_source: t, pk_source: t })
      } else if (c.ratio_done && c.shared_lot) {
        // 용적률은 확인했고 세대수는 어차피 미확인 → 부르지 않는다
        keep(c, { id: c.id, hh: null, pk: null, hh_source: 'shared_lot', pk_source: 'shared_lot' })
      } else {
        try {
          const d = await lookupRatios((path, pageNo) => fetchPage(t, path, pageNo), c.shared_lot)
          keep(c, {
            id: c.id,
            far: d.far.value,
            bcr: d.bcr.value,
            far_source: d.far.source,
            bcr_source: d.bcr.source,
            hh: d.counts.households.value,
            pk: d.counts.parking.value,
            hh_source: d.counts.households.source,
            pk_source: d.counts.parking.source,
          })
          if (!c.ratio_done) {
            oorRecap += d.oorRecap
            oorTitle += d.oorTitle
          }
          if (d.titleCalled) titleComplexes++
          errorStreak = 0
        } catch (e) {
          if (e instanceof StopError) throw e
          errorIds.push(c.id)
          lastError = redactSecrets(e instanceof Error ? e.message : String(e))
          if (++errorStreak >= ERROR_STREAK_STOP) {
            stopped = 'error_streak'
            processed++
            break
          }
        }
      }
      processed++
      if (buffer.length >= FLUSH_EVERY) await flush()
    }
  } catch (e) {
    if (e instanceof StopError) stopped = e.kind
    else {
      stopped = 'error'
      lastError = redactSecrets(e instanceof Error ? e.message : String(e))
    }
  }

  let errorFinal = 0
  try {
    await flush()
    if (errorIds.length > 0) {
      const { data, error } = await db.rpc('record_ratio_errors', { p_ids: errorIds, p_today: today })
      if (error) throw new Error(error.message)
      errorFinal = Number(data) || 0
    }
  } catch (e) {
    stopped = stopped ?? 'error'
    lastError = redactSecrets(e instanceof Error ? e.message : String(e))
  }

  const detail: Record<string, unknown> = {
    mode,
    calls,
    complexes: processed,
    saved,
    far,
    bcr,
    oor_recap: oorRecap,
    oor_title: oorTitle,
    title_calls_complexes: titleComplexes,
    hh,
    pk,
    hh_filled: hhFilled,
    pk_filled: pkFilled,
    recheck,
    errors: errorIds.length,
    error_final: errorFinal,
    remaining_before: remaining,
    pending: Math.max(pendingBefore - saved, 0),
  }
  if (stopped) detail.stopped = stopped
  if (lastError) detail.error = lastError
  if (calls > 0 || saved > 0) {
    await db.rpc('log_ops_metric', {
      p_job: JOB,
      p_fetched_count: calls,
      p_upserted_count: saved,
      p_error_count: errorIds.length,
      p_detail: detail,
    })
  }
  return json(200, { status: stopped ?? 'done', ...detail })
})
