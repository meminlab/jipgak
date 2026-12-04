import { describe, expect, it } from 'vitest'
import { countOf, decideCounts, parkingOf, type TitleRows } from './counts.ts'
import { parseLedgerEnvelope, xmlTag } from './ledger.ts'
import { lookupRatios, type RatioPage, RECAP_PATH, ratioRowFromItem, type RatioRow, TITLE_PATH } from './ratio.ts'

/** 총괄 행: 용적률·건폐율은 있다고 두고 세대수·주차만 바꾼다 */
const R = (households: number, parking: number, far = '200', bcr = '20'): RatioRow => ({ far, bcr, households, parking })
/** 표제부 행(주용도 기본 공동주택) */
const T = (households: number, parking: number, main = true, purpose: string | null = '공동주택'): RatioRow => ({ far: '200', bcr: '20', main, households, parking, purpose })
const title = (rows: RatioRow[], total = rows.length): TitleRows => ({ rows, total, complete: rows.length >= total })
const hp = (d: ReturnType<typeof decideCounts>) => [d.households.value, d.parking.value, d.households.source, d.parking.source]

describe('세대수·주차 고르기 (BANB-123)', () => {
  it('총괄 1개 → 그 값(recap)', () => {
    expect(hp(decideCounts([R(732, 1222)], null, false))).toEqual([732, 1222, 'recap', 'recap'])
  })
  it('총괄 여러 개, 0 을 뺀 값이 모두 같으면 씀', () => {
    expect(hp(decideCounts([R(500, 0), R(500, 400), R(0, 400)], null, false))).toEqual([500, 400, 'recap', 'recap'])
  })
  it('총괄 여러 개, 값이 다르면 미확인(conflict) — 표제부로 넘어가지 않음', () => {
    const d = decideCounts([R(300, 200), R(500, 200)], title([T(800, 0)]), false)
    expect(hp(d)).toEqual([null, 200, 'conflict', 'recap'])
  })
  it('총괄 0 이고 표제부를 부르지 않았으면 미확인(title_skipped, 호출 안 늘림)', () => {
    expect(hp(decideCounts([R(0, 0)], null, false))).toEqual([null, null, 'title_skipped', 'title_skipped'])
  })
  it('총괄 0 → 표제부: 세대수는 주건축물 합, 주차는 전체 행(부속 주차장 포함) 합', () => {
    const t = title([T(120, 30), T(80, 20), T(0, 150, false)])
    expect(hp(decideCounts([R(0, 0, '0', '0')], t, false))).toEqual([200, 200, 'title', 'title'])
  })
  it('총괄 0건 → 표제부 합', () => {
    expect(hp(decideCounts([], title([T(90, 38)]), false))).toEqual([90, 38, 'title', 'title'])
  })
  it('표제부를 끝 쪽까지 못 받았으면 미확인(incomplete)', () => {
    const t: TitleRows = { rows: [T(100, 10), T(100, 10)], total: 150, complete: false }
    expect(hp(decideCounts([], t, false))).toEqual([null, null, 'incomplete', 'incomplete'])
  })
  it('표제부 합이 0 이면 미확인(no_value), 주차 0 도 미확인', () => {
    expect(hp(decideCounts([], title([T(0, 0, true, '제1종근린생활시설'), T(0, 0, false)]), false))).toEqual([null, null, 'no_value', 'no_value'])
    expect(hp(decideCounts([R(300, 0)], title([T(300, 0)]), false))).toEqual([300, null, 'recap', 'no_value'])
  })
  it('총괄·표제부 모두 0건이면 not_registered', () => {
    expect(hp(decideCounts([], title([], 0), false))).toEqual([null, null, 'not_registered', 'not_registered'])
  })
  it('같은 지번을 2개 이상 단지가 쓰면 값이 있어도 미확인(shared_lot)', () => {
    expect(hp(decideCounts([R(732, 1222)], null, true))).toEqual([null, null, 'shared_lot', 'shared_lot'])
  })
  it('세대수·주차는 따로 판정(세대수 총괄, 주차 표제부)', () => {
    expect(hp(decideCounts([R(400, 0, '0', '0')], title([T(400, 120)]), false))).toEqual([400, 120, 'recap', 'title'])
  })
})

// QA tc-households-chart-v1.1 H·P
describe('QA H 대장 세대수', () => {
  it('H-01·H-02·H-03 총괄 1230 / 1230·1230 / 1230·0 → 1230', () => {
    expect(decideCounts([R(1230, 0)], null, false).households.value).toBe(1230)
    expect(decideCounts([R(1230, 0), R(1230, 0)], null, false).households.value).toBe(1230)
    expect(decideCounts([R(1230, 0), R(0, 0)], null, false).households.value).toBe(1230)
  })
  it('H-04 총괄 1230·880 → 미확인', () => expect(decideCounts([R(1230, 0), R(880, 0)], null, false).households.source).toBe('conflict'))
  it('H-05 총괄 0, 표제부 안 부름 → 미확인', () => expect(decideCounts([R(0, 0)], null, false).households.value).toBeNull())
  it('H-06 표제부 주건축물 400·400·430 + 부속 5 → 1230(부속 제외)', () => {
    expect(decideCounts([], title([T(400, 0), T(400, 0), T(430, 0), T(5, 0, false)]), false).households.value).toBe(1230)
  })
  it('H-07a 비주거(근린생활시설) 0세대 주건축물은 빼고 합 → 830', () => {
    const t = title([T(400, 0, true, '공동주택'), T(430, 0, true, '공동주택'), T(0, 0, true, '제1종근린생활시설')])
    expect(decideCounts([], t, false).households).toEqual({ value: 830, source: 'title' })
  })
  it('H-07b 주거 용도 주건축물이 0세대 → 미확인(residential_zero)', () => {
    const t = title([T(400, 0, true, '공동주택'), T(0, 0, true, '공동주택'), T(430, 0, true, '공동주택')])
    expect(decideCounts([], t, false).households).toEqual({ value: null, source: 'residential_zero' })
  })
  it('H-07d 주용도 빈 값 + 0세대는 주거로 보고 미확인, 단독주택·아파트도 주거', () => {
    for (const p of [null, '', '단독주택', '아파트', '연립주택']) {
      expect(decideCounts([], title([T(400, 0, true), T(0, 0, true, p)]), false).households.source).toBe('residential_zero')
    }
    // 업무·판매시설은 세대가 있으면 더하고, 0세대면 비주거로 뺀다
    expect(decideCounts([], title([T(400, 0), T(20, 0, true, '업무시설'), T(0, 0, true, '판매시설')]), false).households.value).toBe(420)
  })
  it('H-08 표제부 주건축물 모두 0 → 미확인', () => expect(decideCounts([], title([T(0, 0, true, '제1종근린생활시설')]), false).households.value).toBeNull())
  it('H-09 표제부 끝까지 못 받음 → 미확인(받은 만큼 더하지 않음)', () => {
    expect(decideCounts([], { rows: [T(400, 0)], total: 120, complete: false }, false).households.value).toBeNull()
  })
  it('H-10 표제부 0건 → 미확인', () => expect(decideCounts([], title([], 0), false).households.value).toBeNull())
  it('H-11 hhldCnt 0 · hoCnt 1230 → 미확인(hoCnt 안 씀)', () => {
    const xml = `<item><hhldCnt>0</hhldCnt><hoCnt>1230</hoCnt><vlRat>200</vlRat><bcRat>20</bcRat></item>`
    expect(decideCounts([ratioRowFromItem(xml, xmlTag, false)], null, false).households.value).toBeNull()
  })
  it('H-12 "1230" / " 1230 " / "" / 누락 → 1230 / 1230 / 미확인 / 미확인', () => {
    const row = (v: string | null) => ratioRowFromItem(`<item>${v === null ? '' : `<hhldCnt>${v}</hhldCnt>`}<vlRat>200</vlRat></item>`, xmlTag, false)
    expect(['1230', ' 1230 ', '', null].map((v) => decideCounts([row(v)], null, false).households.value)).toEqual([1230, 1230, null, null])
  })
  it('H-13 같은 지번 공유 → 미확인 + 사유', () => expect(decideCounts([R(1230, 1000)], null, true).households.source).toBe('shared_lot'))
})

describe('QA P 대장 주차', () => {
  const item = (cells: Record<string, string>) =>
    ratioRowFromItem(`<item>${Object.entries(cells).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}<vlRat>200</vlRat><bcRat>20</bcRat></item>`, xmlTag, false)
  it('P-01 800+0+150+50 → 1000', () => {
    const r = item({ indrAutoUtcnt: '800', indrMechUtcnt: '0', oudrAutoUtcnt: '150', oudrMechUtcnt: '50' })
    expect(decideCounts([r], null, false).parking.value).toBe(1000)
  })
  it('P-02 4칸 모두 0 → 미확인', () => {
    const r = item({ indrAutoUtcnt: '0', indrMechUtcnt: '0', oudrAutoUtcnt: '0', oudrMechUtcnt: '0' })
    expect(decideCounts([r], null, false).parking.value).toBeNull()
  })
  it('P-03 빈 칸은 0 으로 더함 → 800', () => {
    expect(decideCounts([item({ indrAutoUtcnt: '800', oudrAutoUtcnt: '' })], null, false).parking.value).toBe(800)
  })
  it('P-04 총괄 2개 1000·1000 / 1000·0 / 1000·700', () => {
    expect(decideCounts([R(0, 1000), R(0, 1000)], null, false).parking.value).toBe(1000)
    expect(decideCounts([R(0, 1000), R(0, 0)], null, false).parking.value).toBe(1000)
    expect(decideCounts([R(0, 1000), R(0, 700)], null, false).parking.source).toBe('conflict')
  })
  it('P-05 표제부 전체 행 합(주·부속) 600 + 부속 지하주차장 400 → 1000', () => {
    expect(decideCounts([], title([T(300, 350), T(300, 250), T(0, 400, false, '자동차관련시설')]), false).parking.value).toBe(1000)
  })
  it('P-07 총주차 totPkngCnt 는 쓰지 않고 4칸 합', () => {
    expect(decideCounts([item({ indrAutoUtcnt: '300', totPkngCnt: '999' })], null, false).parking.value).toBe(300)
  })
  it('P-09 세대수 미확인이어도 주차는 저장', () => {
    expect(hp(decideCounts([R(0, 500)], null, false))).toEqual([null, 500, 'title_skipped', 'recap'])
  })
})

describe('응답 숫자 해석', () => {
  it('countOf: 정수·"12.0" 만, 빈 값·음수·소수는 0', () => {
    expect([countOf('90'), countOf(' 12.0 '), countOf(''), countOf(null), countOf('-3'), countOf('1.5'), countOf('x')]).toEqual([90, 12, 0, 0, 0, 0, 0])
  })
  it('parkingOf: 네 값 합', () => {
    expect(parkingOf(['10', null, '5', ''])).toBe(15)
  })
  it('총괄표제부 item → 세대수·주차(옥내·옥외 자주식·기계식 합, totPkngCnt 는 쓰지 않음)', () => {
    const xml = `<response><header><resultCode>00</resultCode></header><body><items><item><bcRat>38.95</bcRat><hhldCnt>90</hhldCnt><hoCnt>0</hoCnt>
<indrAutoUtcnt>12</indrAutoUtcnt><indrMechUtcnt>0</indrMechUtcnt><oudrAutoUtcnt>26</oudrAutoUtcnt><oudrMechUtcnt>3</oudrMechUtcnt><totPkngCnt>38</totPkngCnt><vlRat>185.74</vlRat></item></items><totalCount>1</totalCount></body></response>`
    const env = parseLedgerEnvelope(xml)
    if (!env.ok) throw new Error('parse')
    expect(env.items.map((i) => ratioRowFromItem(i, xmlTag, false))).toEqual([{ far: '185.74', bcr: '38.95', households: 90, parking: 41 }])
    // 표제부는 주용도도 읽음
    const t = ratioRowFromItem('<item><mainAtchGbCd>0</mainAtchGbCd><mainPurpsCdNm>제1종근린생활시설</mainPurpsCdNm><hhldCnt>0</hhldCnt></item>', xmlTag, true)
    expect([t.main, t.purpose, t.households]).toEqual([true, '제1종근린생활시설', 0])
  })
})

describe('lookupRatios 가 같은 응답으로 세대수·주차도 고름(호출 수 그대로)', () => {
  const fake = (pages: Record<string, RatioPage>) => {
    const calls: string[] = []
    return {
      calls,
      fn: async (path: string, pageNo: number) => {
        calls.push(`${path}:${pageNo}`)
        const p = pages[`${path}:${pageNo}`]
        if (!p) throw new Error('no page')
        return p
      },
    }
  }
  it('용적률이 총괄에서 정해지면 세대수가 없어도 표제부를 부르지 않음(1회)', async () => {
    const f = fake({ [`${RECAP_PATH}:1`]: { total: 1, rows: [R(0, 0)] } })
    const d = await lookupRatios(f.fn)
    expect(f.calls).toEqual([`${RECAP_PATH}:1`])
    expect(hp(d.counts)).toEqual([null, null, 'title_skipped', 'title_skipped'])
  })
  it('용적률 때문에 표제부를 불렀으면 그 응답으로 세대수·주차', async () => {
    const f = fake({
      [`${RECAP_PATH}:1`]: { total: 0, rows: [] },
      [`${TITLE_PATH}:1`]: { total: 2, rows: [T(150, 40), T(0, 90, false)] },
    })
    const d = await lookupRatios(f.fn)
    expect(f.calls.length).toBe(2)
    expect(hp(d.counts)).toEqual([150, 130, 'title', 'title'])
  })
  it('주건축물 2동이 보여 표제부를 끝까지 안 받았으면(용적률 multi_main) 세대수도 미확인', async () => {
    const atch = Array.from({ length: 99 }, () => T(0, 0, false))
    const f = fake({
      [`${RECAP_PATH}:1`]: { total: 0, rows: [] },
      [`${TITLE_PATH}:1`]: { total: 250, rows: [T(100, 10), ...atch] },
      [`${TITLE_PATH}:2`]: { total: 250, rows: [T(100, 10), ...atch] },
    })
    const d = await lookupRatios(f.fn)
    expect(f.calls.length).toBe(3)
    expect(hp(d.counts)).toEqual([null, null, 'incomplete', 'incomplete'])
  })
  it('같은 지번 공유는 호출 결과와 상관없이 미확인', async () => {
    const f = fake({ [`${RECAP_PATH}:1`]: { total: 1, rows: [R(732, 1222)] } })
    expect(hp((await lookupRatios(f.fn, true)).counts)).toEqual([null, null, 'shared_lot', 'shared_lot'])
  })
})
