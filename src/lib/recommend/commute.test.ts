import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Cell,
  commuteLine,
  commuteNotices,
  type CommuteResponse,
  type CommuteTarget,
  commuteTargets,
  CommuteLookup,
  formatMinutes,
  hasGuOnlyTransit,
  isTopCard,
  type Memory,
  NOTICE_BASE,
  NOTICE_GU,
  NOTICE_LIMIT,
  NOTICE_NIGHT,
  type PairReq,
  REQUEST_TIMEOUT_MS,
  topComplexIds,
  workKey,
} from './commute'
import { emptySettings, type Commuter, type RecommendSettings } from './settings'

const S = (commuters: Commuter[]): RecommendSettings => ({ ...emptySettings(), commuters })
const T = (who: 'me' | 'spouse', work: CommuteTarget['work']): CommuteTarget => ({ who, work, key: workKey(work) })
const GANGNAM = T('me', { station: '0222' })
const CITYHALL = T('spouse', { station: '0201' })
const YEOUIDO = T('spouse', { sigungu: '11560', umd: '11000' })
const NAMES: Record<string, string> = { 'station:0222': '강남역', 'station:0201': '시청역', 'umd:1156011000': '여의도동' }
const place = (t: CommuteTarget) => NAMES[t.key] ?? null
const ok = (sec: number): Cell => ({ state: 'ok', minutes: Math.ceil(sec / 60) })

describe('commuteTargets · hasGuOnlyTransit (QA S-05~S-09, D-12)', () => {
  it('대중교통 + 역/동만, 나 → 배우자 순', () => {
    const s = S([
      { who: 'spouse', mode: 'transit', work: { station: '0201' } },
      { who: 'me', mode: 'transit', work: { sigungu: '11560', umd: '11000' } },
    ])
    expect(commuteTargets(s).map((t) => [t.who, t.key])).toEqual([
      ['me', 'umd:1156011000'],
      ['spouse', 'station:0201'],
    ])
  })
  it('자차·구만·근무지 없음은 빠진다', () => {
    expect(commuteTargets(S([{ who: 'me', mode: 'transit', work: { station: '0222' } }, { who: 'spouse', mode: 'car', work: { station: '0201' } }])).length).toBe(1)
    expect(commuteTargets(S([{ who: 'me', mode: 'transit', work: { sigungu: '11680' } }, { who: 'spouse', mode: 'car', work: null }]))).toEqual([])
    expect(commuteTargets(S([]))).toEqual([])
  })
  it('대중교통인데 구만 고른 사람', () => {
    expect(hasGuOnlyTransit(S([{ who: 'me', mode: 'transit', work: { sigungu: '11680' } }]))).toBe(true)
    expect(hasGuOnlyTransit(S([{ who: 'me', mode: 'car', work: { sigungu: '11680' } }]))).toBe(false)
    expect(hasGuOnlyTransit(S([{ who: 'me', mode: 'transit', work: { sigungu: '11680', umd: '10100' } }]))).toBe(false)
  })
})

describe('topComplexIds · isTopCard (QA S-01~S-03, S-10, CQ1)', () => {
  const items = (n: number, noCoord: number[] = []) => Array.from({ length: n }, (_, i) => ({ complexId: i + 1, hasCoord: !noCoord.includes(i + 1) }))
  it('위 5개 카드만', () => {
    expect(topComplexIds(items(8))).toEqual([1, 2, 3, 4, 5])
    expect(topComplexIds(items(3))).toEqual([1, 2, 3])
    expect(topComplexIds([])).toEqual([])
  })
  it('좌표 없는 3위는 자리를 차지한 채 빠지고 6위는 올라오지 않는다', () => {
    expect(topComplexIds(items(8, [3]))).toEqual([1, 2, 4, 5])
  })
  it('같은 단지 다른 평형 카드는 1번만', () => {
    expect(topComplexIds([{ complexId: 7, hasCoord: true }, { complexId: 7, hasCoord: true }, { complexId: 8, hasCoord: true }])).toEqual([7, 8])
  })
  it('6위 아래 카드에는 줄 자리가 없다', () => {
    expect([0, 4, 5].map((i) => isTopCard(i))).toEqual([true, true, false])
  })
})

describe('formatMinutes (QA D-06~D-09, CQ3)', () => {
  it.each([
    [41, '41분'],
    [59, '59분'],
    [60, '1시간'],
    [72, '1시간 12분'],
    [120, '2시간'],
    [121, '2시간 1분'],
  ])('%i → %s', (m, s) => expect(formatMinutes(m)).toBe(s))
})

describe('commuteLine (QA D-01~D-05, D-11, F-01~F-04, L-01, L-03)', () => {
  it('1명 역 / 1명 동', () => {
    expect(commuteLine([ok(2520)], [GANGNAM], place)).toEqual({ kind: 'text', text: '출퇴근 강남역까지 대중교통 42분' })
    expect(commuteLine([ok(2280)], [T('me', YEOUIDO.work)], place)).toEqual({ kind: 'text', text: '출퇴근 여의도동 중심까지 대중교통 38분' })
  })
  it('2명(역·역 / 역·동)', () => {
    expect(commuteLine([ok(2520), ok(3300)], [GANGNAM, CITYHALL], place)).toEqual({ kind: 'text', text: '출퇴근 나 강남역 42분 · 배우자 시청역 55분' })
    expect(commuteLine([ok(2520), ok(2280)], [GANGNAM, YEOUIDO], place)).toEqual({ kind: 'text', text: '출퇴근 나 강남역 42분 · 배우자 여의도동 38분' })
  })
  it('역 이름 끝 `역` 은 한 번만(D-05)', () => {
    const p = () => '강남'
    expect(commuteLine([ok(2520)], [GANGNAM], p)).toEqual({ kind: 'text', text: '출퇴근 강남역까지 대중교통 42분' })
    expect(commuteLine([ok(2520)], [GANGNAM], () => '서울역')).toEqual({ kind: 'text', text: '출퇴근 서울역까지 대중교통 42분' })
  })
  it('60분 이상(D-07·D-08)', () => {
    expect(commuteLine([ok(3600)], [GANGNAM], place)).toEqual({ kind: 'text', text: '출퇴근 강남역까지 대중교통 1시간' })
    expect(commuteLine([ok(4320), ok(4320)], [GANGNAM, CITYHALL], place)).toEqual({ kind: 'text', text: '출퇴근 나 강남역 1시간 12분 · 배우자 시청역 1시간 12분' })
  })
  it('한 사람 실패 → 그 부분만 빼고 이름 붙인 형식 유지(F-01·F-02, CQ6)', () => {
    expect(commuteLine([ok(2520), { state: 'no_route' }], [GANGNAM, CITYHALL], place)).toEqual({ kind: 'text', text: '출퇴근 나 강남역 42분' })
    expect(commuteLine([{ state: 'error' }, ok(3300)], [GANGNAM, CITYHALL], place)).toEqual({ kind: 'text', text: '출퇴근 배우자 시청역 55분' })
  })
  it('모두 실패 → 줄 숨김(F-03·F-04), 문구에 오류 단어 없음(F-07)', () => {
    for (const st of ['no_route', 'error', 'quota', 'cap', 'night'] as const) {
      expect(commuteLine([{ state: st }], [GANGNAM], place)).toBeNull()
      expect(commuteLine([{ state: st }, { state: 'error' }], [GANGNAM, CITYHALL], place)).toBeNull()
    }
  })
  it('불러오는 중이 하나라도 있으면 loading(L-01)', () => {
    expect(commuteLine([{ state: 'loading' }], [GANGNAM], place)).toEqual({ kind: 'loading' })
    expect(commuteLine([ok(2520), { state: 'loading' }], [GANGNAM, CITYHALL], place)).toEqual({ kind: 'loading' })
  })
  it('대상 사람 없음 → 줄 없음', () => {
    expect(commuteLine([], [], place)).toBeNull()
  })
})

describe('commuteNotices (QA Q-13~Q-18, S-06·S-07, CQ11)', () => {
  it('대상 있음 → 기본 안내 + 상태', () => {
    expect(commuteNotices({ targets: 1, guOnly: false, limited: false, night: false })).toEqual([NOTICE_BASE])
    expect(commuteNotices({ targets: 2, guOnly: false, limited: true, night: false })).toEqual([NOTICE_BASE, NOTICE_LIMIT])
    expect(commuteNotices({ targets: 1, guOnly: false, limited: false, night: true })).toEqual([NOTICE_BASE, NOTICE_NIGHT])
  })
  it('한 사람은 대상, 다른 사람은 구만 → 둘 다(S-06)', () => {
    expect(commuteNotices({ targets: 1, guOnly: true, limited: false, night: false })).toEqual([NOTICE_BASE, NOTICE_GU])
  })
  it('대상 0명 + 구만 → 구 안내만(CQ11), 둘 다 자차 → 없음(S-07)', () => {
    expect(commuteNotices({ targets: 0, guOnly: true, limited: false, night: false })).toEqual([NOTICE_GU])
    expect(commuteNotices({ targets: 0, guOnly: false, limited: true, night: true })).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// CommuteLookup — 가짜 타이머
// ---------------------------------------------------------------------------

function setup() {
  const memory: Memory = new Map()
  const calls: PairReq[][] = []
  const pending: ((r: CommuteResponse) => void)[] = []
  const rejects: ((e: unknown) => void)[] = []
  const request = (pairs: PairReq[]) => {
    calls.push(pairs)
    return new Promise<CommuteResponse>((res, rej) => {
      pending.push(res)
      rejects.push(rej)
    })
  }
  const lk = new CommuteLookup(memory, request)
  const answerAll = (i: number, minutes = 42, status: CommuteResponse['status'] = 'ok') =>
    pending[i]({ status, results: calls[i].map((p) => ({ ...p, state: 'ok' as const, minutes })) })
  return { memory, calls, pending, rejects, lk, answerAll }
}
const ids = (pairs: PairReq[]) => pairs.map((p) => `${p.complexId}|${workKey(p.work)}`)
const flushPromises = () => vi.advanceTimersByTimeAsync(0)

describe('CommuteLookup (QA C-01~C-08, L-04, L-05, S-04, S-12, Q-16)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('1초 그대로일 때 1번, 2명이면 최대 10쌍을 한 요청에(S-04)', () => {
    const { lk, calls } = setup()
    lk.setView([1, 2, 3, 4, 5], [GANGNAM, CITYHALL])
    vi.advanceTimersByTime(999)
    expect(calls).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toHaveLength(10)
  })

  it('1초 안에 다시 바뀌면 중간 결과는 묻지 않는다(C-03·C-04)', () => {
    const { lk, calls } = setup()
    lk.setView([1, 2, 3], [GANGNAM])
    vi.advanceTimersByTime(500)
    lk.setView([4, 5, 6], [GANGNAM])
    vi.advanceTimersByTime(999)
    expect(calls).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(calls.map(ids)).toEqual([['4|station:0222', '5|station:0222', '6|station:0222']])
  })

  it('불러오는 동안 loading, 받은 뒤 값. 칩 변경 뒤 새 단지만 묻고 본 쌍은 바로(C-01·L-04)', async () => {
    const { lk, calls, answerAll } = setup()
    lk.setView([1, 2, 3, 4, 5], [GANGNAM])
    expect(lk.cellsFor(1)).toEqual([{ state: 'loading' }])
    vi.advanceTimersByTime(1000)
    answerAll(0)
    await flushPromises()
    expect(lk.cellsFor(1)).toEqual([{ state: 'ok', minutes: 42 }])
    lk.setView([1, 3, 6, 2, 7], [GANGNAM])
    expect(lk.cellsFor(1)).toEqual([{ state: 'ok', minutes: 42 }])
    expect(lk.cellsFor(6)).toEqual([{ state: 'loading' }])
    vi.advanceTimersByTime(1000)
    expect(calls.map(ids)[1]).toEqual(['6|station:0222', '7|station:0222'])
  })

  it('순서만 바뀌면 묻지 않는다(C-02)', async () => {
    const { lk, calls, answerAll } = setup()
    lk.setView([1, 2, 3], [GANGNAM])
    vi.advanceTimersByTime(1000)
    answerAll(0)
    await flushPromises()
    lk.setView([3, 1, 2], [GANGNAM])
    vi.advanceTimersByTime(5000)
    expect(calls).toHaveLength(1)
  })

  it('두 사람 근무지가 같은 역이면 단지당 1쌍(S-12)', () => {
    const { lk, calls } = setup()
    lk.setView([1, 2], [GANGNAM, T('spouse', { station: '0222' })])
    vi.advanceTimersByTime(1000)
    expect(calls[0]).toHaveLength(2)
  })

  it('늦게 온 이전 응답은 쌍 키로 들어가고, 진행 중인 쌍은 다시 묻지 않는다(C-05)', async () => {
    const { lk, calls, answerAll } = setup()
    lk.setView([1, 2], [GANGNAM])
    vi.advanceTimersByTime(1000)
    lk.setView([2, 3], [GANGNAM])
    vi.advanceTimersByTime(1000)
    expect(calls.map(ids)).toEqual([['1|station:0222', '2|station:0222'], ['3|station:0222']])
    answerAll(0, 30)
    await flushPromises()
    expect(lk.cellsFor(2)).toEqual([{ state: 'ok', minutes: 30 }])
    expect(lk.cellsFor(3)).toEqual([{ state: 'loading' }])
    expect(lk.cellsFor(1)).toEqual([undefined]) // 화면에서 빠진 단지
  })

  it('근무지를 바꾸면 새 쌍으로 묻는다(C-06)', async () => {
    const { lk, calls, answerAll } = setup()
    lk.setView([1], [GANGNAM])
    vi.advanceTimersByTime(1000)
    answerAll(0)
    await flushPromises()
    lk.setView([1], [T('me', { station: '0201' })])
    expect(lk.cellsFor(1)).toEqual([{ state: 'loading' }])
    vi.advanceTimersByTime(1000)
    expect(calls.map(ids)[1]).toEqual(['1|station:0201'])
  })

  it('ok·no_route 는 메모리에 남고, error·quota·cap·night 는 다음 결과 변경 때 다시 묻는다(C-07·C-08)', async () => {
    const { lk, calls, pending, memory } = setup()
    lk.setView([1, 2, 3], [GANGNAM])
    vi.advanceTimersByTime(1000)
    pending[0]({
      status: 'quota',
      results: [
        { complexId: 1, work: GANGNAM.work, state: 'ok', minutes: 40 },
        { complexId: 2, work: GANGNAM.work, state: 'no_route' },
        { complexId: 3, work: GANGNAM.work, state: 'quota' },
      ],
    })
    await flushPromises()
    expect([...memory.keys()]).toEqual(['1|station:0222', '2|station:0222'])
    expect(lk.cellsFor(3)).toEqual([{ state: 'quota' }])
    expect(lk.limited).toBe(true)
    lk.setView([1, 2, 3, 4], [GANGNAM])
    vi.advanceTimersByTime(1000)
    expect(calls.map(ids)[1]).toEqual(['3|station:0222', '4|station:0222'])
  })

  it('밤 응답 → 새 쌍은 숨김(night), 이미 본 쌍은 계속 표시(Q-16, CQ10)', async () => {
    const { lk, pending, answerAll } = setup()
    lk.setView([1], [GANGNAM])
    vi.advanceTimersByTime(1000)
    answerAll(0)
    await flushPromises()
    lk.setView([1, 2], [GANGNAM])
    vi.advanceTimersByTime(1000)
    pending[1]({ status: 'night', results: [] })
    await flushPromises()
    expect(lk.cellsFor(1)).toEqual([{ state: 'ok', minutes: 42 }])
    expect(lk.cellsFor(2)).toEqual([{ state: 'night' }])
    expect(lk.night).toBe(true)
  })

  it('서버 status error(호출 수 기록 DB 오류) → 그 쌍은 숨김, 한도 안내 없음(BANB-136)', async () => {
    const { lk, pending, answerAll } = setup()
    lk.setView([1], [GANGNAM])
    vi.advanceTimersByTime(1000)
    answerAll(0)
    await flushPromises()
    lk.setView([1, 2, 3], [GANGNAM, CITYHALL])
    vi.advanceTimersByTime(1000)
    pending[1]({
      status: 'error',
      results: [
        { complexId: 1, work: CITYHALL.work, state: 'ok', minutes: 55 },
        { complexId: 2, work: GANGNAM.work, state: 'error' },
        { complexId: 2, work: CITYHALL.work, state: 'error' },
        { complexId: 3, work: GANGNAM.work, state: 'error' },
        { complexId: 3, work: CITYHALL.work, state: 'error' },
      ],
    })
    await flushPromises()
    expect(lk.limited).toBe(false)
    expect(lk.night).toBe(false)
    expect(lk.cellsFor(2)).toEqual([{ state: 'error' }, { state: 'error' }])
    expect(commuteLine(lk.cellsFor(2), [GANGNAM, CITYHALL], () => '강남')).toBeNull()
    expect(commuteNotices({ targets: 2, guOnly: false, limited: lk.limited, night: lk.night })).toEqual([NOTICE_BASE])
  })

  it('서버 실패(네트워크·500) → 그 쌍은 error, 안내 상태는 그대로(F-06)', async () => {
    const { lk, rejects } = setup()
    lk.setView([1], [GANGNAM])
    vi.advanceTimersByTime(1000)
    rejects[0](new Error('500'))
    await flushPromises()
    expect(lk.cellsFor(1)).toEqual([{ state: 'error' }])
    expect(lk.limited).toBe(false)
  })

  it('응답이 오지 않으면 정한 시간 뒤 error(L-05), 늦게 온 응답은 무시', async () => {
    const { lk, answerAll } = setup()
    lk.setView([1], [GANGNAM])
    vi.advanceTimersByTime(1000)
    vi.advanceTimersByTime(REQUEST_TIMEOUT_MS)
    expect(lk.cellsFor(1)).toEqual([{ state: 'error' }])
    answerAll(0)
    await flushPromises()
    expect(lk.cellsFor(1)).toEqual([{ state: 'error' }])
  })

  it('대상 사람이 없으면 묻지 않는다(S-07)', () => {
    const { lk, calls } = setup()
    lk.setView([1, 2, 3], [])
    vi.advanceTimersByTime(5000)
    expect(calls).toHaveLength(0)
    expect(lk.watches(1)).toBe(false)
  })
})
