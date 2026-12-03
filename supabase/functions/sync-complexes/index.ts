// 단지 동기화 Edge Function — BANB-67 (명세 3절)
//
// 호출: POST /functions/v1/sync-complexes   헤더 x-cron-secret: <CRON_SECRET>
//   body { "mode": "auto" }   (기본) 아래 세 단계를 남은 시간 안에서 차례로 한다. pg_cron 이 10분마다 부른다.
//     1. kapt    : 이번 달 K-apt 동기화가 안 끝났으면 이어서 한다.
//                  시군구별 단지 목록 → 단지마다 기본·상세 정보(2회 호출) → 받은 만큼 match_complexes(1,000행씩 나눠 호출)
//     2. match   : 새 실거래 단지(pending)가 있으면 매칭한다(K-apt 정보가 하나라도 들어온 뒤부터).
//     3. geocode : 좌표 없는 단지를 카카오 주소검색으로 변환한다(단지당 1회, 실패는 30일 뒤 다시).
//     1-2. heating : 이번 달 K-apt 동기화가 끝났으면, 난방(codeHeatNm)이 없는 단지의 기본정보만 다시 받는다(BANB-94, 한 번만).
//                  난방 컬럼이 생기기 전에 받은 단지를 채우는 일이다. 같은 basis 하루 상한을 쓰고, 다 하면 complete 로 끝낸다.
//   "mode": "kapt" | "match" | "geocode" 로 한 단계만 돌릴 수 있다.
//   선택: "codes": ["11680"]   K-apt 를 특정 시군구만(수동 확인용, run = manual:날짜, 완료 처리 안 함)
//         "budgetMs": 110000  한 번 호출에서 쓸 시간(무료 플랜 wall clock 150초 안)
//         "maxKapt": 400      한 번 호출에서 기본·상세를 받을 단지 수(무료 플랜 CPU 2초 안)
//         "maxGeocode": 1500  한 번 호출에서 좌표 변환할 단지 수
//         "dailyCap": 8000    K-apt API별 하루 호출 상한(기본 KAPT_DAILY_CAP). 실패 호출도 센다.
//
// 진행 상태는 ops_metrics 에 남긴다(일이 있었을 때만).
//   kapt_sync    detail = { run: 'YYYY-MM', done: ['list:11680', …], info_saved, failed, stopped, complete?,
//                           calls_by_api: { list, basis } }  ← 하루 상한 계산에 쓴다(수동 호출 포함)
//                detail = { run: 'heating-backfill', cursor, tried, saved, no_value, failed, stopped, complete?, calls_by_api }
//                         ← 난방 재조회. 같은 job 이라 하루 상한을 함께 센다.
//   complex_match detail = match_complexes() 결과
//   geocode      detail = { tried, found, not_found, stopped }
// 한도 초과(22·429)·인증 오류·하루 상한(daily_cap)이면 그 단계는 멈추고, 같은 날(서울 기준) 다시 시도하지 않는다.
// 첫 동기화(약 1만 단지 × 2회)는 하루 상한 안에서 여러 날에 나눠 받는다(남은 것부터 이어 받기).
//
// 필요한 secrets: DATA_GO_KR_KEY, KAKAO_REST_KEY, CRON_SECRET (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 기본 제공)

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  buildKaptUrl,
  KAPT_BASIC_PATH,
  KAPT_DETAIL_PATH,
  KAPT_LIST_PATH,
  KAPT_DAILY_CAP,
  KAPT_PAGE_SIZE,
  type KaptApi,
  type KaptCalls,
  type KaptEnvelope,
  type KaptErrorKind,
  type KaptHeatingRow,
  type KaptInfoRow,
  type KaptListRow,
  kaptRunId,
  kaptRunStartUtc,
  normalizeKaptHeating,
  normalizeKaptInfo,
  normalizeKaptList,
  parseKaptResponse,
  redactSecrets,
  remainingDailyCalls,
} from '../_shared/kapt.ts'
import {
  buildKakaoUrl,
  geocodeQueries,
  type GeocodeTarget,
  type KakaoErrorKind,
  parseKakaoResponse,
} from '../_shared/kakao.ts'
import { seoulToday } from '../_shared/rtms.ts'

const DEFAULT_BUDGET_MS = 110_000
const DEFAULT_MAX_KAPT = 400
const DEFAULT_MAX_GEOCODE = 1_500
const AUTO_GEOCODE_RESERVE_MS = 40_000
// match_complexes 한 번에 고치는 행 수. 첫 매칭(약 1.9만 행)도 여러 번에 나눠 8초 제한 안에서 끝낸다.
const MATCH_BATCH = 1_000
const FETCH_TIMEOUT_MS = 20_000
// K-apt 게이트웨이는 짧은 시간에 80회쯤 부르면 몇 분 동안 모든 요청에 04(HTTP_ERROR)를 돌려준다(2026-12-01 실측:
// 0.3초 간격 → 80회 뒤 전부 실패 / 1초 간격 90회 → 69% 성공, 끊김 없음). 그래서 호출 간격을 1.2초 이상 둔다.
const KAPT_MIN_INTERVAL_MS = 1_200
// 04 는 간격을 두고 다시 보내면 대개 성공한다. 그래도 안 되면 이 단지는 다음 호출로 미룬다.
const KAPT_TRANSIENT_RETRIES = 8
const KAPT_RATE_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000]
// 연속으로 이만큼(목록·단지 합산) 못 받으면 상위 장애로 보고 이번 호출을 멈추고(stopped=upstream),
// 다음 15분은 K-apt 단계를 건너뛴다(04 가 몇 분씩 이어지는 구간에 호출 수 낭비 방지).
const KAPT_MAX_CONSECUTIVE_FAILURES = 3
const KAPT_UPSTREAM_COOLDOWN_MS = 15 * 60_000
const KAPT_INFO_BATCH = 50
// 난방 재조회(BANB-94) 기록의 run 값. 월 회차('YYYY-MM')·수동('manual:…')과 겹치지 않는다.
const HEATING_RUN = 'heating-backfill'
// 카카오 초당 한도는 문서에 없어 보수적으로 초당 10회. auto 의 40초 몫으로 호출 1번에 약 350단지, 하루 수만 건 여유.
const KAKAO_MIN_INTERVAL_MS = 100
const GEOCODE_BATCH = 100

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class StopError extends Error {
  constructor(
    public kind: KaptErrorKind | KakaoErrorKind | 'daily_cap',
    message: string,
  ) {
    super(message)
  }
}

/** 재시도해도 안 된 일시 오류(게이트웨이 04 등) */
class TransientError extends Error {}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

interface Ctx {
  db: SupabaseClient
  today: string
  started: number
  budgetMs: number
  codes: string[] | null
  maxKapt: number
  dailyCap: KaptCalls
}

const timeLeft = (c: Ctx) => c.budgetMs - (Date.now() - c.started)

/** since 이후 같은 job 기록 중 stopped 가 kinds 인 것이 있으면 true */
async function stoppedSince(db: SupabaseClient, job: string, kinds: string[], since: string): Promise<boolean> {
  const { data, error } = await db
    .from('ops_metrics')
    .select('id')
    .eq('job', job)
    .gte('recorded_at', since)
    .in('detail->>stopped', kinds)
    .limit(1)
  if (error) throw new Error(error.message)
  return (data ?? []).length > 0
}

const seoulDayStartUtc = (today: string) => new Date(Date.parse(`${today}T00:00:00+09:00`)).toISOString()

/** 한도 초과·인증 오류·하루 상한은 그날(서울) 다시 시도하지 않는다 */
const stoppedToday = (db: SupabaseClient, job: string, today: string) =>
  stoppedSince(db, job, ['limit', 'auth', 'daily_cap'], seoulDayStartUtc(today))

// ---------------------------------------------------------------------------
// 1. K-apt
// ---------------------------------------------------------------------------
let kaptLastCallAt = 0
const kaptStats = { calls: 0, transient: 0 }
/** 이번 호출에서 API별로 쓴 수 / 오늘 남은 수(runKapt 시작 때 ops_metrics 로 계산) */
const kaptUsed: KaptCalls = { list: 0, basis: 0 }
let kaptRemaining: KaptCalls = { list: Infinity, basis: Infinity }

async function fetchKapt(url: string, api: KaptApi): Promise<KaptEnvelope> {
  let transient = 0
  let rate = 0
  for (;;) {
    if (kaptUsed[api] >= kaptRemaining[api]) {
      throw new StopError('daily_cap', `${api} 하루 상한 도달`)
    }
    const wait = kaptLastCallAt + KAPT_MIN_INTERVAL_MS - Date.now()
    if (wait > 0) await sleep(wait)
    kaptLastCallAt = Date.now()
    kaptStats.calls++
    kaptUsed[api]++
    let env: KaptEnvelope
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      env = parseKaptResponse(await res.text(), res.status)
    } catch (e) {
      const message = redactSecrets(e instanceof Error ? e.message : String(e))
      env = { ok: false, code: '', message, errorKind: 'transient', body: null }
    }
    if (env.ok) return env
    if (env.errorKind === 'transient') {
      kaptStats.transient++
      if (++transient > KAPT_TRANSIENT_RETRIES) return env
      continue // 다음 시도는 KAPT_MIN_INTERVAL_MS 뒤
    }
    if (env.errorKind === 'rate') {
      if (rate >= KAPT_RATE_RETRY_DELAYS_MS.length) throw new StopError('rate', `${env.code} ${env.message}`.trim())
      await sleep(KAPT_RATE_RETRY_DELAYS_MS[rate++])
      continue
    }
    if (env.errorKind === 'auth' || env.errorKind === 'limit') {
      throw new StopError(env.errorKind, `${env.code} ${env.message}`.trim())
    }
    return env
  }
}

async function kaptList(key: string, code: string): Promise<KaptListRow[]> {
  const rows: KaptListRow[] = []
  let seen = 0
  for (let page = 1; ; page++) {
    const env = await fetchKapt(
      buildKaptUrl(KAPT_LIST_PATH, key, { sigunguCode: code, pageNo: String(page), numOfRows: String(KAPT_PAGE_SIZE) }),
      'list',
    )
    if (!env.ok) {
      const msg = `list ${code} p${page}: ${env.code} ${env.message}`.trim()
      throw env.errorKind === 'transient' ? new TransientError(msg) : new Error(msg)
    }
    const r = normalizeKaptList(env.body, code)
    rows.push(...r.rows)
    seen += r.pageItems
    if (r.pageItems < KAPT_PAGE_SIZE || seen >= r.totalCount) break
  }
  return rows
}

/** 기본+상세를 받는다. 일시 오류로 끝내 못 받으면 null(다음 호출에서 다시). */
async function kaptInfo(key: string, kaptCode: string): Promise<KaptInfoRow | null> {
  const basic = await fetchKapt(buildKaptUrl(KAPT_BASIC_PATH, key, { kaptCode }), 'basis')
  if (!basic.ok) return null
  const detail = await fetchKapt(buildKaptUrl(KAPT_DETAIL_PATH, key, { kaptCode }), 'basis')
  if (!detail.ok) return null
  const item = (b: KaptEnvelope) => (b.body?.item ?? null) as Record<string, unknown> | null
  return normalizeKaptInfo(kaptCode, item(basic), item(detail))
}

/** reserveMs: auto 모드에서 뒤 단계(좌표)에 남겨 둘 시간. 첫 동기화가 며칠 걸려도 좌표 변환이 같이 진행되게 한다. */
async function runKapt(c: Ctx, key: string, reserveMs = 0): Promise<Record<string, unknown>> {
  const left = () => timeLeft(c) - reserveMs
  const manual = !!c.codes?.length
  const run = manual ? `manual:${c.today}` : kaptRunId(c.today)
  const runStart = kaptRunStartUtc(c.today)
  const { db } = c

  const { data: prior, error: priorErr } = await db
    .from('ops_metrics')
    .select('detail')
    .eq('job', 'kapt_sync')
    .eq('detail->>run', run)
  if (priorErr) throw new Error(priorErr.message)
  const monthlyDone = prior.some((r) => r.detail?.complete === true)
  // 이번 달 동기화가 끝났으면 난방 재조회(한 번만)를 한다. 그것도 끝났으면 바로 끝낸다.
  let heatingPrior: Record<string, unknown>[] = []
  if (monthlyDone) {
    if (manual) return { run, complete: true, skipped: true }
    const { data, error } = await db.from('ops_metrics').select('detail').eq('job', 'kapt_sync').eq('detail->>run', HEATING_RUN).order('id')
    if (error) throw new Error(error.message)
    heatingPrior = data.map((r) => r.detail as Record<string, unknown>)
    if (heatingPrior.some((d) => d?.complete === true)) return { run, complete: true, skipped: true, heating: 'complete' }
  }
  if (!manual && (await stoppedToday(db, 'kapt_sync', c.today))) return { run, skipped: 'stopped_today' }

  // 오늘(서울) 이미 쓴 호출 수 → 남은 상한. 수동 호출(run=manual:…)도 같은 키·같은 한도라 함께 센다.
  const { data: todayRows, error: todayErr } = await db
    .from('ops_metrics')
    .select('detail')
    .eq('job', 'kapt_sync')
    .gte('recorded_at', seoulDayStartUtc(c.today))
  if (todayErr) throw new Error(todayErr.message)
  kaptRemaining = remainingDailyCalls(todayRows.map((r) => r.detail), c.dailyCap)
  kaptUsed.list = 0
  kaptUsed.basis = 0
  if (kaptRemaining.list <= 0 && kaptRemaining.basis <= 0) return { run, skipped: 'daily_cap' }
  if (
    !manual &&
    (await stoppedSince(db, 'kapt_sync', ['upstream'], new Date(Date.now() - KAPT_UPSTREAM_COOLDOWN_MS).toISOString()))
  ) {
    return { run, skipped: 'upstream_cooldown' }
  }
  if (monthlyDone) return await runHeatingBackfill(c, key, left, heatingPrior)

  let codes = c.codes
  if (!codes?.length) {
    const { data, error } = await db.from('sigungu_codes').select('code').eq('is_collected', true).order('code')
    if (error) throw new Error(error.message)
    codes = data.map((r) => r.code as string)
  }
  const done = new Set<string>(prior.flatMap((r) => (r.detail?.done as string[] | undefined) ?? []))

  const doneNow: string[] = []
  const failed: string[] = []
  let stopped: string | null = null
  let infoSaved = 0
  let complete = false
  let consecutive = 0
  let fatal: unknown = null
  const calls0 = kaptStats.calls
  const transient0 = kaptStats.transient

  try {
    // 목록
    for (const code of codes) {
      const k = `list:${code}`
      if (done.has(k)) continue
      if (left() < 10_000) {
        stopped = 'budget'
        break
      }
      try {
        const rows = await kaptList(key, code)
        const { error } = await db.rpc('upsert_kapt_list', { p_sigungu_code: code, p_rows: rows })
        if (error) throw new Error(`upsert_kapt_list: ${error.message}`)
        doneNow.push(k)
        done.add(k)
        consecutive = 0
      } catch (e) {
        if (e instanceof StopError) throw e
        failed.push(`${k}: ${e instanceof Error ? e.message : String(e)}`)
        if (e instanceof TransientError && ++consecutive >= KAPT_MAX_CONSECUTIVE_FAILURES) {
          stopped = 'upstream'
          break
        }
      }
    }
    const listDone = codes.every((code) => done.has(`list:${code}`))

    // 기본·상세
    if (listDone && !stopped) {
      let q = db
        .from('kapt_complexes')
        .select('kapt_code')
        .gte('listed_at', runStart)
        .or(`info_synced_at.is.null,info_synced_at.lt.${runStart}`)
        .order('kapt_code')
        .limit(c.maxKapt)
      if (manual) q = q.in('sigungu_code', codes)
      const { data: pending, error } = await q
      if (error) throw new Error(error.message)

      if (pending.length === 0) {
        complete = !manual
      } else {
        const batch: KaptInfoRow[] = []
        const flush = async () => {
          if (batch.length === 0) return
          const { data, error: e } = await db.rpc('upsert_kapt_info', { p_rows: batch })
          if (e) throw new Error(`upsert_kapt_info: ${e.message}`)
          infoSaved += (data as number | null) ?? 0
          batch.length = 0
        }
        try {
          for (const r of pending) {
            if (left() < 8_000) {
              stopped = 'budget'
              break
            }
            const row = await kaptInfo(key, r.kapt_code as string)
            if (row === null) {
              failed.push(`info:${r.kapt_code}`)
              if (++consecutive >= KAPT_MAX_CONSECUTIVE_FAILURES) {
                stopped = 'upstream'
                break
              }
              continue
            }
            consecutive = 0
            batch.push(row)
            if (batch.length >= KAPT_INFO_BATCH) await flush()
          }
        } finally {
          await flush()
        }
        if (!stopped && pending.length >= c.maxKapt) stopped = 'item_budget'
      }
    }
  } catch (e) {
    if (e instanceof StopError) {
      stopped = e.kind
      failed.push(e.message)
    } else {
      // DB 오류 등으로 끝나도 쓴 호출 수는 남겨야 하루 상한 계산이 맞다(QA 경미 1). 기록한 뒤 다시 던진다.
      fatal = e
      stopped = 'error'
      failed.push(redactSecrets(e instanceof Error ? e.message : String(e)))
    }
  }

  // 받은 만큼 바로 매칭한다. 동기화가 며칠 걸려도 받은 단지부터 화면에 나온다.
  let match: unknown = null
  if (!fatal && (complete || infoSaved > 0)) {
    try {
      match = await matchLoop(c, true)
    } catch (e) {
      fatal = e
      failed.push(e instanceof Error ? e.message : String(e))
    }
  }

  const detail = {
    run,
    done: doneNow,
    info_saved: infoSaved,
    failed_count: failed.length,
    failed: failed.slice(0, 20),
    stopped,
    calls: kaptStats.calls - calls0,
    calls_by_api: { ...kaptUsed },
    remaining_today: { list: kaptRemaining.list - kaptUsed.list, basis: kaptRemaining.basis - kaptUsed.basis },
    transient_errors: kaptStats.transient - transient0,
    ...(complete ? { complete: true } : {}),
    ...(match ? { match } : {}),
  }
  if (doneNow.length || infoSaved || failed.length || complete || stopped) {
    await db.rpc('log_ops_metric', {
      p_job: 'kapt_sync',
      p_fetched_count: infoSaved,
      p_upserted_count: infoSaved,
      p_error_count: failed.length,
      p_detail: detail,
    })
  }
  if (fatal) throw fatal
  return detail
}

// ---------------------------------------------------------------------------
// 1-2. 난방 재조회 (BANB-94)
// ---------------------------------------------------------------------------
/**
 * 이미 받은 단지 중 heating_type 이 없는 단지의 기본정보만 다시 받아 난방을 채운다(상세 호출 없음).
 * kapt_code 순서로 돌고 cursor(마지막으로 끝낸 단지)를 기록에 남긴다. 다음 호출은 cursor 뒤부터 이어서 하므로
 * K-apt 에 난방 값이 없는 단지를 다시 부르지 않는다. 일시 오류로 못 받은 단지가 있으면 cursor 를 그 앞에서 멈춰 다음에 다시 받는다.
 * cursor 뒤에 남은 단지가 없으면 complete 로 끝낸다. 월 동기화가 새로 받는 단지는 upsert_kapt_info 가 난방도 저장한다.
 */
async function runHeatingBackfill(
  c: Ctx,
  key: string,
  left: () => number,
  prior: Record<string, unknown>[],
): Promise<Record<string, unknown>> {
  const { db } = c
  const cursor0 = prior.reduce<string>((m, d) => {
    const v = typeof d?.cursor === 'string' ? d.cursor : ''
    return v > m ? v : m
  }, '')

  const { data: targets, error } = await db
    .from('kapt_complexes')
    .select('kapt_code')
    .not('info_synced_at', 'is', null)
    .is('heating_type', null)
    .gt('kapt_code', cursor0)
    .order('kapt_code')
    .limit(c.maxKapt)
  if (error) throw new Error(error.message)

  let cursor = cursor0
  let blocked = false // 일시 오류로 못 받은 단지가 나오면 cursor 를 더 밀지 않는다
  let tried = 0
  let saved = 0
  let noValue = 0
  let consecutive = 0
  let stopped: string | null = null
  let complete = false
  let fatal: unknown = null
  const failed: string[] = []
  const calls0 = kaptStats.calls
  const transient0 = kaptStats.transient
  const batch: KaptHeatingRow[] = []
  const flush = async () => {
    if (batch.length === 0) return
    const { data, error: e } = await db.rpc('save_kapt_heating', { p_rows: batch })
    if (e) throw new Error(`save_kapt_heating: ${e.message}`)
    saved += (data as number | null) ?? 0
    batch.length = 0
  }

  try {
    if (targets.length === 0) {
      complete = true
    } else {
      try {
        for (const t of targets) {
          const code = t.kapt_code as string
          if (left() < 8_000) {
            stopped = 'budget'
            break
          }
          tried++
          const env = await fetchKapt(buildKaptUrl(KAPT_BASIC_PATH, key, { kaptCode: code }), 'basis')
          if (!env.ok) {
            failed.push(`heating:${code}: ${env.code} ${env.message}`.trim())
            // 일시 오류(04 등)만 다음에 다시 받는다. 그 밖의 오류(없는 단지 등)는 지나간다 — 끝없이 다시 부르지 않게.
            if (env.errorKind === 'transient') blocked = true
            else if (!blocked) cursor = code
            if (++consecutive >= KAPT_MAX_CONSECUTIVE_FAILURES) {
              stopped = 'upstream'
              break
            }
            continue
          }
          consecutive = 0
          const row = normalizeKaptHeating(code, (env.body?.item ?? null) as Record<string, unknown> | null)
          if (row.heating_type === null) noValue++
          else batch.push(row)
          if (!blocked) cursor = code
          if (batch.length >= KAPT_INFO_BATCH) await flush()
        }
      } finally {
        await flush()
      }
      if (!stopped && targets.length >= c.maxKapt) stopped = 'item_budget'
    }
  } catch (e) {
    if (e instanceof StopError) {
      stopped = e.kind
      failed.push(e.message)
    } else {
      fatal = e
      stopped = 'error'
      failed.push(redactSecrets(e instanceof Error ? e.message : String(e)))
    }
  }

  // 채운 난방을 complexes 로 복사한다(match_complexes 가 바뀐 행만 고침)
  let match: unknown = null
  if (!fatal && saved > 0) {
    try {
      match = await matchLoop(c, true)
    } catch (e) {
      fatal = e
      failed.push(e instanceof Error ? e.message : String(e))
    }
  }

  const detail = {
    run: HEATING_RUN,
    cursor,
    tried,
    saved,
    no_value: noValue,
    failed_count: failed.length,
    failed: failed.slice(0, 20),
    stopped,
    calls: kaptStats.calls - calls0,
    calls_by_api: { ...kaptUsed },
    remaining_today: { list: kaptRemaining.list - kaptUsed.list, basis: kaptRemaining.basis - kaptUsed.basis },
    transient_errors: kaptStats.transient - transient0,
    ...(complete ? { complete: true } : {}),
    ...(match ? { match } : {}),
  }
  await db.rpc('log_ops_metric', {
    p_job: 'kapt_sync',
    p_fetched_count: tried,
    p_upserted_count: saved,
    p_error_count: failed.length,
    p_detail: detail,
  })
  if (fatal) throw fatal
  return detail
}

// ---------------------------------------------------------------------------
// 2. 매칭 (새 실거래 단지)
// ---------------------------------------------------------------------------
/**
 * match_complexes 를 바뀌는 행이 없을 때까지(more=false) 나눠 부른다. 한 번에 MATCH_BATCH 행만 고쳐서
 * PostgREST statement_timeout(8초)과 긴 트랜잭션을 피한다(2026-12-02 운영 장애). 시간이 모자라면 다음 호출로 넘긴다.
 */
async function matchLoop(c: Ctx, force: boolean): Promise<Record<string, unknown> | null> {
  let last: Record<string, unknown> | null = null
  let changed = 0
  let calls = 0
  for (;;) {
    const { data, error } = await c.db.rpc('match_complexes', { p_force: force, p_max_changes: MATCH_BATCH })
    calls++
    if (error) throw new Error(`match_complexes: ${error.message}`)
    last = data as Record<string, unknown> | null
    if (last?.skipped) return last
    changed += Number(last?.changed ?? 0)
    if (!last?.more) break
    if (timeLeft(c) < 15_000) {
      last = { ...last, stopped: 'budget' }
      break
    }
    force = true
  }
  return { ...last, changed, calls }
}

async function runMatch(c: Ctx): Promise<unknown> {
  const { data: ever, error: e1 } = await c.db
    .from('kapt_complexes')
    .select('kapt_code')
    .not('info_synced_at', 'is', null)
    .limit(1)
  if (e1) throw new Error(e1.message)
  if (!ever.length) return { skipped: 'kapt_not_synced_yet' }
  const data = await matchLoop(c, false)
  if (!data?.skipped) {
    await c.db.rpc('log_ops_metric', { p_job: 'complex_match', p_detail: data })
  }
  return data
}

// ---------------------------------------------------------------------------
// 3. 좌표 변환
// ---------------------------------------------------------------------------
let kakaoLastCallAt = 0

async function geocodeOne(
  restKey: string,
  t: GeocodeTarget,
  counter: { calls: number },
): Promise<{ lat: number; lng: number } | null | 'error'> {
  for (const query of geocodeQueries(t)) {
    for (let attempt = 0; ; attempt++) {
      const wait = kakaoLastCallAt + KAKAO_MIN_INTERVAL_MS - Date.now()
      if (wait > 0) await sleep(wait)
      kakaoLastCallAt = Date.now()
      counter.calls++
      let r
      try {
        const res = await fetch(buildKakaoUrl(query), {
          headers: { Authorization: `KakaoAK ${restKey}` },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        })
        r = parseKakaoResponse(res.status, await res.text(), t.sigungu_code)
      } catch (e) {
        r = { ok: false, errorKind: 'transient' as const, message: redactSecrets(String(e)), point: null }
      }
      if (r.ok) {
        if (r.point) return r.point
        break // 다음 후보 주소
      }
      if (r.errorKind === 'auth') throw new StopError('auth', r.message)
      if (r.errorKind === 'limit') {
        if (attempt >= 2) throw new StopError('limit', r.message)
        await sleep(1_000 * (attempt + 1))
        continue
      }
      if (r.errorKind === 'transient' && attempt < 2) {
        await sleep(500)
        continue
      }
      return 'error'
    }
  }
  return null
}

async function runGeocode(c: Ctx, restKey: string | undefined, maxGeocode: number): Promise<unknown> {
  if (!restKey) return { skipped: 'KAKAO_REST_KEY not set' }
  if (timeLeft(c) < 10_000) return { skipped: 'budget' }
  if (await stoppedToday(c.db, 'geocode', c.today)) return { skipped: 'stopped_today' }

  const { data: targets, error } = await c.db.rpc('complexes_to_geocode', { p_limit: maxGeocode })
  if (error) throw new Error(`complexes_to_geocode: ${error.message}`)
  if (!targets?.length) return { skipped: 'nothing_to_do' }

  const counter = { calls: 0 }
  const batch: { id: number; lat?: number; lng?: number }[] = []
  let found = 0
  let notFound = 0
  let errors = 0
  let stopped: string | null = null
  let lastError = ''
  const flush = async () => {
    if (!batch.length) return
    const { error: e } = await c.db.rpc('save_geocodes', { p_rows: batch })
    if (e) throw new Error(`save_geocodes: ${e.message}`)
    batch.length = 0
  }
  try {
    for (const t of targets as GeocodeTarget[]) {
      if (timeLeft(c) < 5_000) {
        stopped = 'budget'
        break
      }
      const p = await geocodeOne(restKey, t, counter)
      if (p === 'error') {
        errors++
        continue
      }
      if (p) {
        found++
        batch.push({ id: t.id, lat: p.lat, lng: p.lng })
      } else {
        notFound++
        batch.push({ id: t.id })
      }
      if (batch.length >= GEOCODE_BATCH) await flush()
    }
  } catch (e) {
    if (!(e instanceof StopError)) throw e
    stopped = e.kind
    lastError = e.message
  } finally {
    await flush()
  }

  const detail = {
    tried: found + notFound + errors,
    found,
    not_found: notFound,
    errors,
    stopped,
    ...(lastError ? { error: lastError } : {}),
    calls: counter.calls,
  }
  await c.db.rpc('log_ops_metric', {
    p_job: 'geocode',
    p_fetched_count: found + notFound,
    p_upserted_count: found,
    p_error_count: errors + (stopped === 'auth' || stopped === 'limit' ? 1 : 0),
    p_detail: detail,
  })
  return detail
}

// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) {
    return json(401, { error: 'unauthorized' })
  }
  const dataKey = Deno.env.get('DATA_GO_KR_KEY')
  const kakaoKey = Deno.env.get('KAKAO_REST_KEY')

  const body = (await req.json().catch(() => ({}))) as {
    mode?: 'auto' | 'kapt' | 'match' | 'geocode'
    codes?: string[]
    budgetMs?: number
    maxKapt?: number
    maxGeocode?: number
    dailyCap?: number
  }
  const mode = body.mode ?? 'auto'
  const ctx: Ctx = {
    db: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false },
    }),
    today: seoulToday(),
    started: Date.now(),
    budgetMs: Math.min(Math.max(body.budgetMs ?? DEFAULT_BUDGET_MS, 5_000), 140_000),
    codes: body.codes?.length ? body.codes : null,
    maxKapt: Math.max(body.maxKapt ?? DEFAULT_MAX_KAPT, 1),
    dailyCap:
      typeof body.dailyCap === 'number' && body.dailyCap >= 0
        ? { list: body.dailyCap, basis: body.dailyCap }
        : KAPT_DAILY_CAP,
  }
  const maxGeocode = Math.max(body.maxGeocode ?? DEFAULT_MAX_GEOCODE, 1)

  // 단계마다 따로 잡는다. 한 단계가 실패해도 다음 단계(특히 좌표)는 돈다(2026-12-02: 매칭 실패가 좌표를 막음).
  // 실패가 하나라도 있으면 500 으로 돌려준다 → net._http_response 로 알아챌 수 있다(docs/ops-complexes.md).
  const out: Record<string, unknown> = { mode }
  const errors: string[] = []
  // kapt 는 runKapt 가 실패도 직접 기록한다. match·geocode 는 여기서 stopped=error 로 남겨
  // net._http_response(6시간 보관)가 지워진 뒤에도 ops_metrics 점검 쿼리로 찾을 수 있게 한다(QA 제안, 2026-12-02).
  const errorJob: Record<string, string> = { match: 'complex_match', geocode: 'geocode' }
  const phase = async (name: string, fn: () => Promise<unknown>) => {
    try {
      out[name] = await fn()
    } catch (e) {
      const msg = redactSecrets(e instanceof Error ? e.message : String(e))
      out[name] = { error: msg }
      errors.push(`${name}: ${msg}`)
      if (errorJob[name]) {
        await ctx.db
          .rpc('log_ops_metric', {
            p_job: errorJob[name],
            p_error_count: 1,
            p_detail: { stopped: 'error', failed: [msg] },
          })
          .then(
            () => undefined,
            () => undefined,
          )
      }
    }
  }
  if (mode === 'auto' || mode === 'kapt') {
    await phase('kapt', async () =>
      dataKey
        ? await runKapt(ctx, dataKey, mode === 'auto' && kakaoKey ? AUTO_GEOCODE_RESERVE_MS : 0)
        : { skipped: 'DATA_GO_KR_KEY not set' },
    )
  }
  if (mode === 'auto' || mode === 'match') await phase('match', () => runMatch(ctx))
  if (mode === 'auto' || mode === 'geocode') await phase('geocode', () => runGeocode(ctx, kakaoKey, maxGeocode))
  out.elapsed_ms = Date.now() - ctx.started
  if (errors.length) {
    out.error = errors.join(' | ')
    return json(500, out)
  }
  return json(200, out)
})
