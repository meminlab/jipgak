// 실거래 수집 Edge Function — BANB-66 (명세 3·4·6·7절)
//
// 호출: POST /functions/v1/collect-trades   헤더 x-cron-secret: <CRON_SECRET>
//   body { "mode": "daily" }     매일 최근 3개월(이번 달 포함)을 다시 받아 신규·해제 반영
//   body { "mode": "backfill" }  최초 7년(84개월) 적재. 끊어서 여러 번 호출하면 남은 것부터 이어 받는다.
//   body { "mode": "history" }   2006-01~2019-12 백필(BANB-71). 반기 요약만 남기고 원본은 버린다. 아래 조건을 모두 만족할 때만 돈다.
//         - 7년 적재(trades_backfill run=init)가 끝남(기존 평형에 매칭하므로)
//         - 오늘(서울) 일일 수집이 끝남(일일 수집 호출을 먼저 확보)
//         - 오늘 RTMS 호출 합계(일일·7년·백필, 실패 포함) < dailyCap(기본 8,000)
//         - 백필 누적 호출 < totalCap(기본 14,000). 넘으면 멈추고 보고한다.
//         선택: "pageSize": 1000 (한 페이지 행 수), "dailyCap", "totalCap"
//   body { "mode": "rent_backfill" } 전월세(RTMSDataSvcAptRent) 최초 7개월 적재(BANB-98). BANB-71 백필 완료 + 오늘 일일 수집 완료 뒤에만.
//   body { "mode": "rent_daily" }    전월세 최근 3개월 재조회. 전월세 최초 적재 완료 + 오늘 일일 수집 완료 뒤에만.
//         전월세 호출 상한은 매매와 따로 센다(job = rents_backfill | rents_daily, 하루 8,000건). 자세한 조건은 runRent 주석.
//   선택: "codes": ["11680"], "months": ["202610"]  (특정 시군구·월만, 1개월 실측용)
//         "budgetMs": 110000  (한 번 호출에서 쓸 시간. 무료 플랜 wall clock 150초 안)
//         "maxItems": 25000   (한 번 호출에서 처리할 거래 수. 무료 플랜 CPU 2초 안 — 1,000건 파싱 약 13ms 실측)
//
// 진행 상태는 ops_metrics 에 남긴다. job = trades_daily | trades_backfill | trades_history | rents_backfill | rents_daily,
//   detail = { run, done: [시군구:월…], failed: [{key, error}], stopped }
//   run 은 daily 면 서울 날짜(YYYY-MM-DD), backfill 이면 'init'. 같은 run 의 done 은 다시 받지 않는다.
// 오류 처리(명세 6절): 한도 초과·인증 오류면 즉시 멈추고 기록한다. 다음 cron 호출(또는 다음 날)이 남은 것부터 다시 시도한다.
//
// 필요한 secrets: DATA_GO_KR_KEY, CRON_SECRET (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 기본 제공)

import { createClient } from '@supabase/supabase-js'
import {
  buildRtmsUrl,
  type CollectMode,
  completedHalves,
  HISTORY_TOTAL_CALL_CAP,
  historyMonths,
  MONTHS_BY_MODE,
  normalizeTrade,
  PAGE_SIZE,
  parseRtmsResponse,
  pendingTasks,
  recentMonths,
  RTMS_DAILY_CALL_CAP,
  RTMS_ENDPOINT,
  type RtmsErrorKind,
  seoulDayStartIso,
  seoulToday,
  toHistoryRow,
  type TradeRow,
} from '../_shared/rtms.ts'
import { normalizeRent, RENT_DAILY_CALL_CAP, RENT_ENDPOINT, rentMonths, type RentMode, type RentRow } from '../_shared/rent.ts'

const DEFAULT_BUDGET_MS = 110_000
const DEFAULT_MAX_ITEMS = 25_000
const FETCH_TIMEOUT_MS = 20_000
// 초당 요청 제한(23) 대응: 호출 사이 최소 간격 + 제한에 걸리면 같은 페이지를 늘어나는 간격으로 재시도
const MIN_CALL_INTERVAL_MS = 60
const RATE_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000]

// 로컬 테스트용 모의 서버 주소(운영에서는 설정하지 않는다)
const ENDPOINT = Deno.env.get('RTMS_ENDPOINT') || RTMS_ENDPOINT
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let lastCallAt = 0

class StopError extends Error {
  constructor(
    public kind: RtmsErrorKind | 'daily_cap' | 'total_cap',
    message: string,
  ) {
    super(message)
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * 시군구×월 전체 페이지를 받는다. API 호출 수는 오류가 나도 세도록 counter 에 바로 더한다(일 10,000건 한도 추적).
 * beforeCall 은 호출 직전마다 부른다(백필의 호출 상한 확인. 넘으면 StopError 를 던진다).
 */
async function fetchMonth<T = TradeRow>(
  serviceKey: string,
  code: string,
  ym: string,
  counter: { calls: number },
  opts: {
    pageSize?: number
    beforeCall?: () => void
    /** 다른 API(전월세)를 부를 때 주소와 행 변환. 기본은 매매. */
    endpoint?: string
    normalize?: (item: Record<string, string>) => T | null
  } = {},
): Promise<{ rows: T[]; fetched: number }> {
  const pageSize = opts.pageSize ?? PAGE_SIZE
  const endpoint = opts.endpoint ?? ENDPOINT
  const normalize = opts.normalize ?? (normalizeTrade as unknown as (item: Record<string, string>) => T | null)
  const rows: T[] = []
  let fetched = 0
  for (let page = 1; ; page++) {
    let parsed
    for (let attempt = 0; ; attempt++) {
      opts.beforeCall?.()
      const wait = lastCallAt + MIN_CALL_INTERVAL_MS - Date.now()
      if (wait > 0) await sleep(wait)
      lastCallAt = Date.now()
      counter.calls++
      const res = await fetch(buildRtmsUrl(serviceKey, code, ym, page, pageSize, endpoint), {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      const text = await res.text()
      if (!res.ok && !text.includes('<')) {
        throw new Error(`HTTP ${res.status}`)
      }
      parsed = parseRtmsResponse(text)
      if (parsed.errorKind !== 'rate') break
      if (attempt >= RATE_RETRY_DELAYS_MS.length) {
        throw new StopError('rate', `${parsed.code} ${parsed.message}`.trim())
      }
      await sleep(RATE_RETRY_DELAYS_MS[attempt])
    }
    if (!parsed.ok) {
      const msg = `${parsed.code} ${parsed.message}`.trim()
      if (parsed.errorKind === 'auth' || parsed.errorKind === 'limit') throw new StopError(parsed.errorKind, msg)
      throw new Error(msg)
    }
    fetched += parsed.items.length
    for (const item of parsed.items) {
      const row = normalize(item)
      if (row) rows.push(row)
    }
    if (parsed.items.length < pageSize || fetched >= parsed.totalCount) break
  }
  return { rows, fetched }
}

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) {
    return json(401, { error: 'unauthorized' })
  }
  const serviceKey = Deno.env.get('DATA_GO_KR_KEY')
  if (!serviceKey) return json(500, { error: 'DATA_GO_KR_KEY not set' })

  const body = (await req.json().catch(() => ({}))) as {
    mode?: CollectMode | 'history' | RentMode
    codes?: string[]
    months?: string[]
    budgetMs?: number
    maxItems?: number
    pageSize?: number
    dailyCap?: number
    totalCap?: number
    force?: boolean
  }
  const budgetMs = Math.min(Math.max(body.budgetMs ?? DEFAULT_BUDGET_MS, 5_000), 140_000)
  const maxItems = Math.max(body.maxItems ?? DEFAULT_MAX_ITEMS, 1_000)
  const started = Date.now()
  const today = seoulToday()

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  if (body.mode === 'history') {
    return runHistory(db, serviceKey, body, { budgetMs, maxItems, started, today })
  }
  if (body.mode === 'rent_backfill' || body.mode === 'rent_daily') {
    return runRent(db, serviceKey, body.mode, body, { budgetMs, maxItems, started, today })
  }

  const mode: CollectMode = body.mode === 'backfill' ? 'backfill' : 'daily'
  const job = mode === 'daily' ? 'trades_daily' : 'trades_backfill'
  const run = body.months?.length ? `manual:${today}` : mode === 'daily' ? today : 'init'

  // 대상 시군구
  let codes = body.codes
  if (!codes?.length) {
    const { data, error } = await db.from('sigungu_codes').select('code').eq('is_collected', true)
    if (error) return json(500, { error: error.message })
    codes = data.map((r) => r.code as string)
  }
  const months = body.months?.length ? body.months : recentMonths(today, MONTHS_BY_MODE[mode])

  // 같은 run 에서 이미 끝난 작업
  const { data: prior, error: priorErr } = await db
    .from('ops_metrics')
    .select('detail')
    .eq('job', job)
    .eq('detail->>run', run)
  if (priorErr) return json(500, { error: priorErr.message })
  const done = new Set<string>(prior.flatMap((r) => (r.detail?.done as string[] | undefined) ?? []))
  const tasks = pendingTasks(codes, months, done)

  if (tasks.length === 0) {
    const alreadyComplete = prior.some((r) => r.detail?.complete === true)
    if (!alreadyComplete) {
      await db.rpc('log_ops_metric', { p_job: job, p_detail: { run, complete: true, done: [] } })
    }
    return json(200, { run, complete: true })
  }

  const doneNow: string[] = []
  const failed: { key: string; error: string }[] = []
  let stopped: string | null = null
  let fetched = 0
  let upserted = 0
  const counter = { calls: 0 }

  for (const t of tasks) {
    if (fetched >= maxItems) {
      stopped = 'item_budget'
      break
    }
    if (Date.now() - started > budgetMs) {
      stopped = 'budget'
      break
    }
    try {
      const r = await fetchMonth(serviceKey, t.code, t.ym, counter)
      fetched += r.fetched
      if (r.rows.length > 0) {
        const { data, error } = await db.rpc('ingest_trades', {
          p_sigungu_code: t.code,
          p_rows: r.rows,
          p_today: today,
        })
        if (error) throw new Error(`ingest: ${error.message}`)
        upserted += (data as { upserted?: number } | null)?.upserted ?? 0
      }
      doneNow.push(t.key)
    } catch (e) {
      if (e instanceof StopError) {
        stopped = e.kind
        failed.push({ key: t.key, error: e.message })
        break
      }
      failed.push({ key: t.key, error: e instanceof Error ? e.message : String(e) })
    }
  }

  // 최초 적재 중에는 24개월 지난 달이 trades_recent 에 쌓이므로 호출마다 압축 이관한다.
  let archive: unknown = null
  if (mode === 'backfill' && doneNow.length > 0) {
    const { data, error } = await db.rpc('archive_trades', { p_today: today })
    archive = error ? { error: error.message } : data
  }

  const remaining = tasks.length - doneNow.length
  const detail = {
    run,
    done: doneNow,
    failed,
    stopped,
    remaining,
    calls: counter.calls,
    elapsed_ms: Date.now() - started,
    ...(archive ? { archive } : {}),
  }
  await db.rpc('log_ops_metric', {
    p_job: job,
    p_fetched_count: fetched,
    p_upserted_count: upserted,
    p_error_count: failed.length,
    p_detail: detail,
  })

  return json(failed.length > 0 && doneNow.length === 0 ? 502 : 200, detail)
})

// ---------------------------------------------------------------------------
// 2006~2019 백필 (BANB-71)
// ---------------------------------------------------------------------------
type Db = ReturnType<typeof createClient>
const RTMS_JOBS = ['trades_daily', 'trades_backfill', 'trades_history']

async function sumCalls(db: Db, jobs: string[], sinceIso?: string): Promise<number> {
  let q = db.from('ops_metrics').select('detail').in('job', jobs)
  if (sinceIso) q = q.gte('recorded_at', sinceIso)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data.reduce((n, r) => n + (Number((r.detail as { calls?: number } | null)?.calls) || 0), 0)
}

async function isComplete(db: Db, job: string, run: string): Promise<boolean> {
  const { data, error } = await db
    .from('ops_metrics')
    .select('id')
    .eq('job', job)
    .eq('detail->>run', run)
    .eq('detail->>complete', 'true')
    .limit(1)
  if (error) throw new Error(error.message)
  return data.length > 0
}

async function runHistory(
  db: Db,
  serviceKey: string,
  body: { codes?: string[]; pageSize?: number; dailyCap?: number; totalCap?: number },
  ctx: { budgetMs: number; maxItems: number; started: number; today: string },
): Promise<Response> {
  const job = 'trades_history'
  const run = 'history'
  const dailyCap = body.dailyCap ?? RTMS_DAILY_CALL_CAP
  const totalCap = body.totalCap ?? HISTORY_TOTAL_CALL_CAP
  const pageSize = Math.min(Math.max(body.pageSize ?? PAGE_SIZE, 100), 10_000)

  // 조건 확인. 기다리는 동안은 ops_metrics 에 남기지 않는다(5분마다 행이 쌓이지 않게).
  try {
    if (!(await isComplete(db, 'trades_backfill', 'init'))) return json(200, { run, skipped: 'waiting_7y_load' })
    if (!(await isComplete(db, 'trades_daily', ctx.today))) return json(200, { run, skipped: 'waiting_daily' })
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : String(e) })
  }
  let usedToday: number
  let usedTotal: number
  try {
    usedToday = await sumCalls(db, RTMS_JOBS, seoulDayStartIso(ctx.today))
    usedTotal = await sumCalls(db, [job])
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : String(e) })
  }
  if (usedToday >= dailyCap) return json(200, { run, skipped: 'daily_cap', usedToday, dailyCap })
  if (usedTotal >= totalCap) return json(200, { run, skipped: 'total_cap', usedTotal, totalCap })

  let codes = body.codes
  if (!codes?.length) {
    const { data, error } = await db.from('sigungu_codes').select('code').eq('is_collected', true)
    if (error) return json(500, { error: error.message })
    codes = data.map((r) => r.code as string)
  }

  const { data: prior, error: priorErr } = await db
    .from('ops_metrics')
    .select('detail')
    .eq('job', job)
    .eq('detail->>run', run)
  if (priorErr) return json(500, { error: priorErr.message })
  const done = new Set<string>(prior.flatMap((r) => (r.detail?.done as string[] | undefined) ?? []))
  const finalized = new Set<number>(prior.flatMap((r) => (r.detail?.finalized as number[] | undefined) ?? []))
  const tasks = pendingTasks(codes, historyMonths(), done)
  if (tasks.length === 0 && completedHalves(codes, done, finalized).length === 0) {
    if (!prior.some((r) => r.detail?.complete === true)) {
      await db.rpc('log_ops_metric', { p_job: job, p_detail: { run, complete: true, done: [], calls: 0 } })
    }
    return json(200, { run, complete: true })
  }

  const counter = { calls: 0 }
  const beforeCall = () => {
    if (usedToday + counter.calls >= dailyCap) throw new StopError('daily_cap', `daily cap ${dailyCap}`)
    if (usedTotal + counter.calls >= totalCap) throw new StopError('total_cap', `total cap ${totalCap}`)
  }

  const doneNow: string[] = []
  const failed: { key: string; error: string }[] = []
  const counts = { rows: 0, out_of_range: 0, unmatched: 0, rebuild_excluded: 0, build_year_unknown: 0, cancelled: 0, staged: 0 }
  let stopped: string | null = null
  let fetched = 0

  for (const t of tasks) {
    if (fetched >= ctx.maxItems) {
      stopped = 'item_budget'
      break
    }
    if (Date.now() - ctx.started > ctx.budgetMs) {
      stopped = 'budget'
      break
    }
    try {
      const r = await fetchMonth(serviceKey, t.code, t.ym, counter, { pageSize, beforeCall })
      fetched += r.fetched
      if (r.rows.length > 0) {
        const { data, error } = await db.rpc('ingest_history_trades', { p_rows: r.rows.map(toHistoryRow) })
        if (error) throw new Error(`ingest: ${error.message}`)
        for (const k of Object.keys(counts) as (keyof typeof counts)[]) {
          counts[k] += Number((data as Record<string, number> | null)?.[k]) || 0
        }
      }
      doneNow.push(t.key)
    } catch (e) {
      if (e instanceof StopError) {
        stopped = e.kind
        if (e.kind !== 'daily_cap' && e.kind !== 'total_cap') failed.push({ key: t.key, error: e.message })
        break
      }
      failed.push({ key: t.key, error: e instanceof Error ? e.message : String(e) })
    }
  }

  // 모든 시군구 × 6개월을 받은 반기는 요약으로 옮기고 원본(임시 보관)을 지운다
  const allDone = new Set([...done, ...doneNow])
  const finalizedNow: number[] = []
  const finalizeResults: unknown[] = []
  for (const h of completedHalves(codes, allDone, finalized)) {
    const { data, error } = await db.rpc('finalize_history_half', { p_half: h, p_today: ctx.today })
    if (error) {
      failed.push({ key: `finalize:${h}`, error: error.message })
      continue
    }
    finalizedNow.push(h)
    finalizeResults.push(data)
  }

  const remaining = tasks.length - doneNow.length
  const complete = remaining === 0 && completedHalves(codes, allDone, new Set([...finalized, ...finalizedNow])).length === 0
  const detail = {
    run,
    done: doneNow,
    finalized: finalizedNow,
    failed,
    stopped,
    remaining,
    calls: counter.calls,
    page_size: pageSize,
    used_today_before: usedToday,
    elapsed_ms: Date.now() - ctx.started,
    counts,
    ...(finalizeResults.length ? { finalize: finalizeResults } : {}),
    ...(complete ? { complete: true } : {}),
  }
  await db.rpc('log_ops_metric', {
    p_job: job,
    p_fetched_count: fetched,
    p_upserted_count: counts.staged,
    p_error_count: failed.length,
    p_detail: detail,
  })

  return json(failed.length > 0 && doneNow.length === 0 ? 502 : 200, detail)
}

// ---------------------------------------------------------------------------
// 전월세 (BANB-98) — RTMSDataSvcAptRent. 매매와 한도가 따로다(하루 10,000건, 상한 8,000건).
//   rent_backfill : 이번 달 포함 7개월 최초 적재(run=init). BANB-71 백필 완료 기록 + 오늘 매매 일일 수집 완료 뒤에만 돈다.
//   rent_daily    : 최근 3개월 재조회(run=서울 날짜). 최초 적재 완료 + 오늘 매매 일일 수집 완료 뒤에만 돈다.
//   조건이 안 되면 API 를 부르지 않고 바로 끝나며 ops_metrics 에도 남기지 않는다(15분마다 행이 쌓이지 않게).
//   "months" 를 주면 수동 실행(run = manual:날짜, 1개월 실측용). 수동도 조건을 지키고, "force": true 일 때만 조건을 건너뛴다.
//   하루 호출 상한(dailyCap, 기본 8,000)은 수동·force 에도 적용한다. 실패·재시도 호출도 센다.
// ---------------------------------------------------------------------------
const RENT_JOBS = ['rents_backfill', 'rents_daily']
// 로컬 테스트용 모의 서버 주소(운영에서는 설정하지 않는다)
const RENT_URL = Deno.env.get('RENT_ENDPOINT') || RENT_ENDPOINT

type RentCounts = Record<string, number>

async function runRent(
  db: Db,
  serviceKey: string,
  mode: RentMode,
  body: { codes?: string[]; months?: string[]; dailyCap?: number; force?: boolean },
  ctx: { budgetMs: number; maxItems: number; started: number; today: string },
): Promise<Response> {
  const job = mode === 'rent_backfill' ? 'rents_backfill' : 'rents_daily'
  const manual = !!body.months?.length
  const run = manual ? `manual:${ctx.today}` : mode === 'rent_backfill' ? 'init' : ctx.today
  const dailyCap = body.dailyCap ?? RENT_DAILY_CALL_CAP

  let usedToday: number
  try {
    if (!body.force) {
      if (mode === 'rent_backfill' && !(await isComplete(db, 'trades_history', 'history'))) {
        return json(200, { run, skipped: 'waiting_history' })
      }
      if (mode === 'rent_daily' && !(await isComplete(db, 'rents_backfill', 'init'))) {
        return json(200, { run, skipped: 'waiting_rent_init' })
      }
      if (!(await isComplete(db, 'trades_daily', ctx.today))) return json(200, { run, skipped: 'waiting_daily' })
    }
    usedToday = await sumCalls(db, RENT_JOBS, seoulDayStartIso(ctx.today))
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : String(e) })
  }
  if (usedToday >= dailyCap) return json(200, { run, skipped: 'daily_cap', usedToday, dailyCap })

  let codes = body.codes
  if (!codes?.length) {
    const { data, error } = await db.from('sigungu_codes').select('code').eq('is_collected', true)
    if (error) return json(500, { error: error.message })
    codes = data.map((r) => r.code as string)
  }
  const months = manual ? body.months! : rentMonths(ctx.today, mode)

  const { data: prior, error: priorErr } = await db
    .from('ops_metrics')
    .select('detail')
    .eq('job', job)
    .eq('detail->>run', run)
  if (priorErr) return json(500, { error: priorErr.message })
  const done = new Set<string>(prior.flatMap((r) => (r.detail?.done as string[] | undefined) ?? []))
  const tasks = pendingTasks(codes, months, done)
  if (tasks.length === 0) {
    if (!prior.some((r) => r.detail?.complete === true)) {
      await db.rpc('log_ops_metric', { p_job: job, p_detail: { run, complete: true, done: [], calls: 0 } })
    }
    return json(200, { run, complete: true })
  }

  const counter = { calls: 0 }
  const beforeCall = () => {
    if (usedToday + counter.calls >= dailyCap) throw new StopError('daily_cap', `daily cap ${dailyCap}`)
  }
  const doneNow: string[] = []
  const failed: { key: string; error: string }[] = []
  const counts: RentCounts = {}
  const otherValues: RentCounts = {}
  let stopped: string | null = null
  let fetched = 0

  for (const t of tasks) {
    if (fetched >= ctx.maxItems) {
      stopped = 'item_budget'
      break
    }
    if (Date.now() - ctx.started > ctx.budgetMs) {
      stopped = 'budget'
      break
    }
    try {
      const r = await fetchMonth<RentRow>(serviceKey, t.code, t.ym, counter, {
        beforeCall,
        endpoint: RENT_URL,
        normalize: normalizeRent,
      })
      fetched += r.fetched
      counts.invalid = (counts.invalid ?? 0) + (r.fetched - r.rows.length)
      if (r.rows.length > 0) {
        const { data, error } = await db.rpc('ingest_rent_trades', {
          p_sigungu_code: t.code,
          p_ym: t.ym,
          p_rows: r.rows,
          p_today: ctx.today,
        })
        if (error) throw new Error(`ingest: ${error.message}`)
        for (const [k, v] of Object.entries((data ?? {}) as Record<string, unknown>)) {
          if (typeof v === 'number') counts[k] = (counts[k] ?? 0) + v
          else if (k === 'kind_other_values' && v && typeof v === 'object') {
            for (const [raw, n] of Object.entries(v as Record<string, number>)) otherValues[raw] = (otherValues[raw] ?? 0) + n
          }
        }
      }
      doneNow.push(t.key)
    } catch (e) {
      if (e instanceof StopError) {
        stopped = e.kind
        if (e.kind !== 'daily_cap') failed.push({ key: t.key, error: e.message })
        break
      }
      failed.push({ key: t.key, error: e instanceof Error ? e.message : String(e) })
    }
  }

  const remaining = tasks.length - doneNow.length
  const detail = {
    run,
    done: doneNow,
    failed,
    stopped,
    remaining,
    calls: counter.calls,
    used_today_before: usedToday,
    elapsed_ms: Date.now() - ctx.started,
    counts,
    ...(Object.keys(otherValues).length ? { kind_other_values: otherValues } : {}),
    ...(remaining === 0 ? { complete: true } : {}),
  }
  await db.rpc('log_ops_metric', {
    p_job: job,
    p_fetched_count: fetched,
    p_upserted_count: counts.upserted ?? 0,
    p_error_count: failed.length,
    p_detail: detail,
  })

  return json(failed.length > 0 && doneNow.length === 0 ? 502 : 200, detail)
}
