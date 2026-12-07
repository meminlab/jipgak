/**
 * 추천 카드 출퇴근 시간(BANB-134, 명세 BANB-133 "기획 명세 v1") — 화면과 무관한 계산·조회 규칙.
 *
 *   - 대상 사람: 출퇴근 수단이 대중교통이고 근무지가 역 또는 동인 사람(최대 2명, 나 → 배우자 순). 자차·구만 고른 사람은 조회하지 않는다.
 *   - 대상 카드: 지금 화면 순서의 위 5개 카드. 좌표 없는 단지 카드는 자리를 그대로 차지하고 조회만 안 한다(6위가 올라오지 않음, QA CQ1).
 *   - 쌍 = (단지, 근무지). 두 사람 근무지가 같으면 1쌍(CQ2). 결과가 1초 동안 그대로일 때 아직 모르는 쌍만 서버에 묻는다.
 *   - 메모리 캐시(앱을 연 동안만): ok·경로 없음만 남긴다. 오류·quota·cap·night 는 남기지 않아 다음 결과 변경 때 다시 묻는다(CQ5).
 *   - 시간은 순위·점수에 쓰지 않는다(이 모듈은 추천 계산과 연결되지 않는다).
 */
import type { RecommendSettings, Who } from './settings'
import { WHO_LABEL } from './settings'

export const TOP_N = 5
/** 결과가 이 시간 동안 그대로이면 조회 */
export const SETTLE_MS = 1000
/** 서버가 이 시간 안에 답하지 않으면 그 요청의 쌍은 실패로 보고 줄을 숨긴다(QA L-05) */
export const REQUEST_TIMEOUT_MS = 20_000

export type TransitWork = { station: string } | { sigungu: string; umd: string }

export interface CommuteTarget {
  who: Who
  work: TransitWork
  key: string
}

/** 서버(commute-time)와 같은 형식이지만 화면 안에서만 쓰는 키 */
export function workKey(w: TransitWork): string {
  return 'station' in w ? `station:${w.station}` : `umd:${w.sigungu}${w.umd}`
}
export const pairKey = (complexId: number, wk: string) => `${complexId}|${wk}`

const WHO_ORDER: Record<Who, number> = { me: 0, spouse: 1 }

/** 조회 대상 사람(나 → 배우자 순, CQ6) */
export function commuteTargets(s: RecommendSettings): CommuteTarget[] {
  const out: CommuteTarget[] = []
  for (const c of s.commuters) {
    if (c.mode !== 'transit' || !c.work) continue
    let work: TransitWork | null = null
    if ('station' in c.work) work = { station: c.work.station }
    else if (c.work.umd) work = { sigungu: c.work.sigungu, umd: c.work.umd }
    if (work) out.push({ who: c.who, work, key: workKey(work) })
  }
  return out.sort((a, b) => WHO_ORDER[a.who] - WHO_ORDER[b.who])
}

/** 대중교통인데 근무지를 구만 고른 사람이 있는지(안내 `근무지를 역이나 동으로…`) */
export function hasGuOnlyTransit(s: RecommendSettings): boolean {
  return s.commuters.some((c) => c.mode === 'transit' && c.work !== null && !('station' in c.work) && !c.work.umd)
}

/** 위 5개 카드 중 좌표가 있는 단지(중복 없이, 화면 순서) */
export function topComplexIds(items: readonly { complexId: number; hasCoord: boolean }[], n = TOP_N): number[] {
  const out: number[] = []
  for (const it of items.slice(0, n)) if (it.hasCoord && !out.includes(it.complexId)) out.push(it.complexId)
  return out
}

/** 위 5개 카드인지(줄을 그릴 자리) — 6위 아래 카드에는 줄 자체가 없다 */
export const isTopCard = (index: number, n = TOP_N) => index < n

// ---------------------------------------------------------------------------
// 문구
// ---------------------------------------------------------------------------

/** 분 → `42분` / `1시간` / `1시간 12분` (CQ3) */
export function formatMinutes(m: number): string {
  if (m < 60) return `${m}분`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r === 0 ? `${h}시간` : `${h}시간 ${r}분`
}

/** 역 이름은 끝 `역` 하나(QA D-05) */
export const stationLabel = (name: string) => (name.endsWith('역') ? name : `${name}역`)

/** 근무지 이름: 역 = `강남역`, 동 = `여의도동`. 모르면 null */
export type PlaceName = (t: CommuteTarget) => string | null

export type Cell = { state: 'ok'; minutes: number } | { state: 'no_route' | 'error' | 'quota' | 'cap' | 'night' } | { state: 'loading' }

export type CommuteLine = { kind: 'loading' } | { kind: 'text'; text: string } | null

/**
 * 카드 한 줄. 대상 사람이 없거나 이 단지를 조회하지 않으면 null.
 *   - 한 사람이라도 아직 불러오는 중이면 loading(회색 `출퇴근 시간 확인 중…`)
 *   - 1명: `출퇴근 강남역까지 대중교통 42분` / 동: `출퇴근 여의도동 중심까지 대중교통 38분`
 *   - 2명: `출퇴근 나 강남역 42분 · 배우자 시청역 55분`. 한 사람이 실패하면 그 부분만 뺀다(이름 붙인 형식 유지, CQ6)
 *   - 모두 실패(경로 없음·오류·한도·밤) → null(오류 문구를 카드에 쓰지 않는다)
 */
export function commuteLine(cells: readonly (Cell | undefined)[], targets: readonly CommuteTarget[], placeName: PlaceName): CommuteLine {
  if (targets.length === 0 || cells.length !== targets.length) return null
  if (cells.some((c) => c === undefined || c.state === 'loading')) return { kind: 'loading' }
  const ok = targets
    .map((t, i) => ({ t, c: cells[i] as Cell }))
    .filter((x): x is { t: CommuteTarget; c: { state: 'ok'; minutes: number } } => x.c.state === 'ok')
  if (ok.length === 0) return null
  if (targets.length === 1) {
    const { t, c } = ok[0]
    const name = placeName(t) ?? ('station' in t.work ? '근무지 역' : '근무지 동')
    const dest = 'station' in t.work ? stationLabel(name) : `${name} 중심`
    return { kind: 'text', text: `출퇴근 ${dest}까지 대중교통 ${formatMinutes(c.minutes)}` }
  }
  const parts = ok.map(({ t, c }) => {
    const name = placeName(t) ?? '근무지'
    return `${WHO_LABEL[t.who]} ${'station' in t.work ? stationLabel(name) : name} ${formatMinutes(c.minutes)}`
  })
  return { kind: 'text', text: `출퇴근 ${parts.join(' · ')}` }
}

export const NOTICE_BASE = '출퇴근 시간: 카카오맵 대중교통 길찾기, 조회한 시각 기준 가장 빠른 경로(걷는 시간 포함). 위 5곳만 보여 주고 순위·점수에는 쓰지 않아요.'
export const NOTICE_LIMIT = '오늘은 출퇴근 시간 조회 한도를 다 써서 숨겼어요.'
export const NOTICE_NIGHT = '밤 0시~5시 30분에는 대중교통 시간을 보여 주지 않아요.'
export const NOTICE_GU = '근무지를 역이나 동으로 고르면 위 5곳에 대중교통 시간이 보여요.'

/** 결과 아래 안내(조회 대상 사람이 있을 때 기본 안내 + 상태, 구만 고른 대중교통 사람이 있으면 그 안내) */
export function commuteNotices(o: { targets: number; guOnly: boolean; limited: boolean; night: boolean }): string[] {
  const out: string[] = []
  if (o.targets > 0) {
    out.push(NOTICE_BASE)
    if (o.limited) out.push(NOTICE_LIMIT)
    if (o.night) out.push(NOTICE_NIGHT)
  }
  if (o.guOnly) out.push(NOTICE_GU)
  return out
}

// ---------------------------------------------------------------------------
// 조회(1초 모으기 · 메모리 캐시 · 진행 중 중복 방지) — React 와 무관하게 테스트한다
// ---------------------------------------------------------------------------

export interface PairReq {
  complexId: number
  work: TransitWork
}
export interface CommuteResponse {
  /** error = 서버의 호출 수 기록 DB 오류(BANB-136). 한도가 아니므로 한도 안내를 띄우지 않고 그 쌍만 숨긴다 */
  status: 'ok' | 'quota' | 'cap' | 'night' | 'error'
  results: { complexId: number; work: TransitWork; state: 'ok' | 'no_route' | 'error' | 'quota' | 'cap'; minutes?: number }[]
}
export type Memory = Map<string, { state: 'ok'; minutes: number } | { state: 'no_route' }>

interface Timers {
  set: (fn: () => void, ms: number) => unknown
  clear: (id: unknown) => void
}
const defaultTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) }

/**
 * 화면이 지금 위 5곳·대상 사람을 알려 주면(view), 1초 그대로일 때 모르는 쌍만 묻는다.
 * 늦게 온 응답도 쌍 키로 넣으므로 다른 단지 카드에 잘못 붙지 않는다(QA C-05).
 */
export class CommuteLookup {
  private cells = new Map<string, Cell>()
  private inflight = new Set<string>()
  private timer: unknown = null
  private listeners = new Set<() => void>()
  private complexIds: number[] = []
  private targets: CommuteTarget[] = []
  /** 마지막으로 끝난 요청이 한도·밤이었는지(결과 아래 안내) */
  limited = false
  night = false
  version = 0

  private readonly memory: Memory
  private readonly request: (pairs: PairReq[]) => Promise<CommuteResponse>
  private readonly timers: Timers
  private readonly settleMs: number
  private readonly timeoutMs: number

  constructor(memory: Memory, request: (pairs: PairReq[]) => Promise<CommuteResponse>, timers: Timers = defaultTimers, settleMs = SETTLE_MS, timeoutMs = REQUEST_TIMEOUT_MS) {
    this.memory = memory
    this.request = request
    this.timers = timers
    this.settleMs = settleMs
    this.timeoutMs = timeoutMs
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    this.version++
    for (const fn of this.listeners) fn()
  }

  /** 지금 화면(위 5곳 단지, 대상 사람). 같으면 아무것도 안 한다 */
  setView(complexIds: readonly number[], targets: readonly CommuteTarget[]) {
    const same =
      complexIds.length === this.complexIds.length &&
      complexIds.every((id, i) => id === this.complexIds[i]) &&
      targets.length === this.targets.length &&
      targets.every((t, i) => t.key === this.targets[i].key)
    if (same) return
    this.complexIds = [...complexIds]
    this.targets = [...targets]
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = null
    if (this.missing().length > 0) this.timer = this.timers.set(() => this.flush(), this.settleMs)
    this.emit()
  }

  /** 아직 모르는(메모리에 없고 진행 중도 아닌) 쌍 */
  private missing(): PairReq[] {
    const out: PairReq[] = []
    const seen = new Set<string>()
    for (const complexId of this.complexIds) {
      for (const t of this.targets) {
        const k = pairKey(complexId, t.key)
        if (seen.has(k) || this.memory.has(k) || this.inflight.has(k)) continue
        seen.add(k)
        out.push({ complexId, work: t.work })
      }
    }
    return out
  }

  private flush() {
    this.timer = null
    const pairs = this.missing()
    if (pairs.length === 0) return
    const keys = pairs.map((p) => pairKey(p.complexId, workKey(p.work)))
    for (const k of keys) {
      this.inflight.add(k)
      this.cells.set(k, { state: 'loading' })
    }
    this.emit()
    let done = false
    let timeoutId: unknown = null
    const finish = (res: CommuteResponse | null) => {
      if (done) return
      done = true
      if (timeoutId !== null) this.timers.clear(timeoutId)
      for (const k of keys) this.inflight.delete(k)
      const got = new Set<string>()
      for (const r of res?.results ?? []) {
        const k = pairKey(r.complexId, workKey(r.work))
        got.add(k)
        if (r.state === 'ok' && typeof r.minutes === 'number') {
          this.memory.set(k, { state: 'ok', minutes: r.minutes })
          this.cells.delete(k)
        } else if (r.state === 'no_route') {
          this.memory.set(k, { state: 'no_route' })
          this.cells.delete(k)
        } else this.cells.set(k, { state: r.state === 'ok' ? 'error' : r.state })
      }
      const rest: Cell = { state: res?.status === 'night' ? 'night' : 'error' }
      for (const k of keys) if (!got.has(k)) this.cells.set(k, rest)
      if (res) {
        this.limited = res.status === 'quota' || res.status === 'cap'
        this.night = res.status === 'night'
      }
      this.emit()
    }
    timeoutId = this.timers.set(() => finish(null), this.timeoutMs)
    this.request(pairs).then(finish, () => finish(null))
  }

  /** 카드 한 단지의 사람별 칸(대상 사람 순서) */
  cellsFor(complexId: number): (Cell | undefined)[] {
    if (!this.complexIds.includes(complexId)) return this.targets.map(() => undefined)
    return this.targets.map((t) => {
      const k = pairKey(complexId, t.key)
      return this.memory.get(k) ?? this.cells.get(k) ?? { state: 'loading' }
    })
  }

  /** 이 단지를 조회 대상으로 보고 있는지 */
  watches(complexId: number): boolean {
    return this.targets.length > 0 && this.complexIds.includes(complexId)
  }

  /** 화면을 떠날 때: 기다리던 1초 조회를 취소하고 보던 화면을 잊는다(다시 setView 하면 새로 시작). 진행 중 응답은 메모리에 들어간다 */
  dispose() {
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = null
    this.complexIds = []
    this.targets = []
  }
}
