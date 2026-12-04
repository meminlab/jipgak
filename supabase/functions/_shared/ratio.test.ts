import { describe, expect, it } from 'vitest'
import { buildLedgerUrl, parseLedgerEnvelope, xmlTag } from './ledger.ts'
import {
  classifyRatio,
  decideRatios,
  FAR_RANGE,
  lookupRatios,
  type RatioPage,
  needsTitle,
  RECAP_PATH,
  ratioRowFromItem,
  remainingRatioCalls,
  TITLE_PATH,
  type RatioRow,
} from './ratio.ts'

const R = (far: string | null, bcr: string | null): RatioRow => ({ far, bcr })
const T = (far: string | null, bcr: string | null, main = true): RatioRow => ({ far, bcr, main })
const pickOf = (d: ReturnType<typeof decideRatios>) => [d.far.value, d.bcr.value, d.far.source, d.bcr.source]

// QA tc-map-filter-sheet-v1 F7 공통 표본 V1~V14
describe('값 고르는 규칙 (QA F7-V)', () => {
  it('V-01 V1 총괄 1개 → 원값 그대로(반올림·내림 없이)', () => {
    expect(pickOf(decideRatios([R('245.37', '18.9')], null))).toEqual(['245.37', '18.9', 'recap', 'recap'])
  })
  it('V-02 V2 총괄 여러 개, 값 같음 → 씀(245 와 245.0 도 같은 값)', () => {
    expect(pickOf(decideRatios([R('245', '18'), R('245.0', '18')], null))).toEqual(['245', '18', 'recap', 'recap'])
  })
  it('V-03·V-04 V3 용적률만 다름 → 용적률 미확인(표제부로 넘어가지 않음), 건폐율은 씀', () => {
    const recap = [R('245', '18'), R('260', '18')]
    expect(needsTitle(recap)).toBe(false)
    expect(pickOf(decideRatios(recap, null))).toEqual([null, '18', 'conflict', 'recap'])
    // 표제부를 받아 와도 용적률은 그대로 미확인(Q17)
    expect(decideRatios(recap, [T('210', '22')], 1).far).toEqual({ value: null, source: 'conflict' })
  })
  it('V-05 총괄 2개 중 하나가 0 → 0은 빼고 남은 값을 씀(Q18)', () => {
    expect(pickOf(decideRatios([R('245', '18'), R('0', '0')], null))).toEqual(['245', '18', 'recap', 'recap'])
  })
  it('V-06 V4 총괄 0 → 주건축물 1동 표제부', () => {
    const recap = [R('0', '0')]
    expect(needsTitle(recap)).toBe(true)
    expect(pickOf(decideRatios(recap, [T('210', '22')], 1))).toEqual(['210', '22', 'title', 'title'])
  })
  it('V-07 V5 부속건축물은 동 수에도 값에도 넣지 않음', () => {
    const title = [T('199.9', '15'), T('0', '0', false), T('50', '60', false)]
    expect(pickOf(decideRatios([], title, 3))).toEqual(['199.9', '15', 'title', 'title'])
  })
  it('V-08 V6 주건축물 2동(값 다름) → 미확인', () => {
    expect(pickOf(decideRatios([R('0', '0')], [T('66.4', '12'), T('85.5', '14')], 2))).toEqual([
      null,
      null,
      'multi_main',
      'multi_main',
    ])
  })
  it('V-09 V7 주건축물 2동은 값이 같아도 미확인', () => {
    expect(pickOf(decideRatios([R('0', '0')], [T('200', '20'), T('200', '20')], 2)).slice(0, 2)).toEqual([null, null])
  })
  it('V-10 V8 표제부 1동도 0 / V9 표제부 0건 → 미확인(값 없음)', () => {
    expect(pickOf(decideRatios([R('0', '0')], [T('0', '0')], 1))).toEqual([null, null, 'no_value', 'no_value'])
    expect(pickOf(decideRatios([R('0', '0')], [], 0))).toEqual([null, null, 'no_value', 'no_value'])
  })
  it('총괄·표제부 모두 0건 → not_registered', () => {
    expect(pickOf(decideRatios([], [], 0))).toEqual([null, null, 'not_registered', 'not_registered'])
  })
  it('V-11 V10 상한 포함 / V11 상한 바로 위 → 미확인 + 범위 밖 2건(총괄)', () => {
    expect(pickOf(decideRatios([R('1500', '100')], null))).toEqual(['1500', '100', 'recap', 'recap'])
    const d = decideRatios([R('1500.01', '100.01')], [], 0)
    expect(pickOf(d)).toEqual([null, null, 'out_of_range', 'out_of_range'])
    expect([d.oorRecap, d.oorTitle]).toEqual([2, 0])
  })
  it('V-12 V12 −5 / 0.5 → 둘 다 범위 밖(1 미만은 미확인, Q19)', () => {
    const d = decideRatios([R('-5', '0.5')], [], 0)
    expect(pickOf(d)).toEqual([null, null, 'out_of_range', 'out_of_range'])
    expect(d.oorRecap).toBe(2)
  })
  it('하한 1 포함: 1 / 1 → 씀', () => {
    expect(pickOf(decideRatios([R('1', '1')], null)).slice(0, 2)).toEqual(['1', '1'])
  })
  it('V13 245 / 0 → 용적률만, 건폐율은 표제부도 없으면 미확인', () => {
    const recap = [R('245', '0')]
    expect(needsTitle(recap)).toBe(true)
    expect(pickOf(decideRatios(recap, [], 0))).toEqual(['245', null, 'recap', 'no_value'])
    // 건폐율만 표제부 1동에서 채움(따로 판정)
    expect(pickOf(decideRatios(recap, [T('230', '19')], 1))).toEqual(['245', '19', 'recap', 'title'])
  })
  it('V-13 총괄 범위 밖(2,000) → 못 구함으로 보고 표제부 1동 230 을 씀(Q21)', () => {
    const d = decideRatios([R('2000', '18')], [T('230', '20')], 1)
    expect(pickOf(d)).toEqual(['230', '18', 'title', 'recap'])
    expect(d.oorRecap).toBe(1)
  })
  it('표제부 1동 값이 범위 밖 → 미확인 + 범위 밖(표제부) 1건', () => {
    const d = decideRatios([], [T('1600', '20')], 1)
    expect(pickOf(d)).toEqual([null, '20', 'out_of_range', 'title'])
    expect([d.oorRecap, d.oorTitle]).toEqual([0, 1])
  })
  it('총괄이 범위 밖이고 표제부도 0 → 사유는 범위 밖', () => {
    expect(decideRatios([R('2000', '18')], [T('0', '0')], 1).far.source).toBe('out_of_range')
  })
  it('V-14 문자열·빈 문자열·필드 없음 → 숫자로 읽음 / 미확인 / 미확인(멈추지 않음)', () => {
    expect(classifyRatio(' 245.37 ', FAR_RANGE)).toEqual({ kind: 'ok', value: '245.37' })
    expect(classifyRatio('', FAR_RANGE)).toEqual({ kind: 'none' })
    expect(classifyRatio(null, FAR_RANGE)).toEqual({ kind: 'none' })
    expect(classifyRatio('abc', FAR_RANGE)).toEqual({ kind: 'none' })
    expect(pickOf(decideRatios([R(null, '')], [], 0))).toEqual([null, null, 'no_value', 'no_value'])
  })
})

// 형식은 2026-12-03 BANB-95 표본 호출 응답과 같다. 값은 바꿨다.
const RECAP_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items>
<item><bcRat>18.9</bcRat><bjdongCd>10100</bjdongCd><bldNm>표본아파트</bldNm><mgmBldrgstPk>11710-100000001</mgmBldrgstPk><platGbCd>0</platGbCd><sigunguCd>11710</sigunguCd><vlRat>245.37</vlRat></item>
</items><numOfRows>100</numOfRows><pageNo>1</pageNo><totalCount>1</totalCount></body></response>`
const TITLE_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items>
<item><bcRat>15</bcRat><dongNm>101동</dongNm><mainAtchGbCd>0</mainAtchGbCd><vlRat>199.9</vlRat></item>
<item><bcRat>0</bcRat><dongNm>관리동</dongNm><mainAtchGbCd>1</mainAtchGbCd><vlRat>0</vlRat></item>
</items><numOfRows>100</numOfRows><pageNo>1</pageNo><totalCount>2</totalCount></body></response>`

describe('응답 해석', () => {
  it('총괄표제부 item → 행', () => {
    const env = parseLedgerEnvelope(RECAP_XML)
    expect(env.ok && env.total).toBe(1)
    if (!env.ok) return
    expect(env.items.map((i) => ratioRowFromItem(i, xmlTag, false))).toEqual([{ far: '245.37', bcr: '18.9', households: 0, parking: 0 }])
  })
  it('표제부 item → 행(주건축물 여부)', () => {
    const env = parseLedgerEnvelope(TITLE_XML)
    if (!env.ok) throw new Error('parse')
    const rows = env.items.map((i) => ratioRowFromItem(i, xmlTag, true))
    expect(rows).toEqual([
      { far: '199.9', bcr: '15', main: true, households: 0, parking: 0, purpose: null },
      { far: '0', bcr: '0', main: false, households: 0, parking: 0, purpose: null },
    ])
    expect(pickOf(decideRatios([], rows, env.total))).toEqual(['199.9', '15', 'title', 'title'])
  })
  it('오류 분류: 빈 본문·5xx 다시 / 22 한도 / 30 인증', () => {
    expect(parseLedgerEnvelope('', 200)).toMatchObject({ ok: false, kind: 'transient' })
    expect(parseLedgerEnvelope('<html/>', 503)).toMatchObject({ ok: false, kind: 'transient' })
    const gw = (c: string) =>
      `<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>${c}</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`
    expect(parseLedgerEnvelope(gw('22'))).toMatchObject({ ok: false, kind: 'quota' })
    expect(parseLedgerEnvelope(gw('30'))).toMatchObject({ ok: false, kind: 'auth' })
  })
  it('URL: 같은 주소 키로 경로만 바뀜', () => {
    const t = { sigunguCd: '11710', bjdongCd: '10100', platGbCd: '0' as const, bun: '0019', ji: '0000' }
    expect(buildLedgerUrl('k', t, 1, RECAP_PATH)).toContain('/BldRgstHubService/getBrRecapTitleInfo?')
    expect(buildLedgerUrl('k', t, 2, TITLE_PATH)).toMatch(/getBrTitleInfo\?.*bun=0019&ji=0000.*pageNo=2/)
  })
})

describe('하루 호출 상한 (QA E7-06)', () => {
  it('이 수집 6,000건, 공급면적과 합쳐 8,000건', () => {
    expect(remainingRatioCalls(0, 0)).toBe(6000)
    expect(remainingRatioCalls(5990, 0)).toBe(10)
    expect(remainingRatioCalls(6000, 0)).toBe(0)
    expect(remainingRatioCalls(1000, 6500)).toBe(500) // 합계 8,000 이 먼저 닿음
    expect(remainingRatioCalls(0, 9000)).toBe(0)
  })
})

describe('단지 1곳 조회 순서 lookupRatios', () => {
  const fake = (pages: Record<string, RatioPage | Error>) => {
    const calls: string[] = []
    const fn = async (path: string, pageNo: number) => {
      const key = `${path}:${pageNo}`
      calls.push(key)
      const p = pages[key]
      if (!p) throw new Error(`no page ${key}`)
      if (p instanceof Error) throw p
      return p
    }
    return { fn, calls }
  }
  it('총괄표제부로 둘 다 정해지면 표제부를 부르지 않음(1회)', async () => {
    const f = fake({ [`${RECAP_PATH}:1`]: { total: 1, rows: [R('245', '18')] } })
    const d = await lookupRatios(f.fn)
    expect(f.calls).toEqual([`${RECAP_PATH}:1`])
    expect([d.far.value, d.bcr.value, d.titleCalled]).toEqual(['245', '18', false])
  })
  it('총괄 0 → 표제부 1쪽(2회)', async () => {
    const f = fake({
      [`${RECAP_PATH}:1`]: { total: 1, rows: [R('0', '0')] },
      [`${TITLE_PATH}:1`]: { total: 1, rows: [T('210', '22')] },
    })
    const d = await lookupRatios(f.fn)
    expect(f.calls.length).toBe(2)
    expect([d.far.source, d.titleCalled]).toEqual(['title', true])
  })
  it('표제부가 여러 쪽이면 주건축물 2동이 보일 때까지만 더 받음', async () => {
    const atch = Array.from({ length: 100 }, () => T('0', '0', false))
    const f = fake({
      [`${RECAP_PATH}:1`]: { total: 0, rows: [] },
      [`${TITLE_PATH}:1`]: { total: 250, rows: [T('200', '20'), ...atch.slice(1)] },
      [`${TITLE_PATH}:2`]: { total: 250, rows: [T('210', '21'), ...atch.slice(1)] },
    })
    const d = await lookupRatios(f.fn)
    expect(f.calls).toEqual([`${RECAP_PATH}:1`, `${TITLE_PATH}:1`, `${TITLE_PATH}:2`])
    expect(d.far.source).toBe('multi_main')
  })
  it('QA 경미 1: 표제부가 TITLE_MAX_PAGES 를 넘어 끝까지 못 받았고 주건축물이 1동만 보이면 미확인(multi_main)', async () => {
    const atch = Array.from({ length: 100 }, () => T('0', '0', false))
    const f = fake({
      [`${RECAP_PATH}:1`]: { total: 0, rows: [] },
      [`${TITLE_PATH}:1`]: { total: 350, rows: [T('200', '20'), ...atch.slice(1)] },
      [`${TITLE_PATH}:2`]: { total: 350, rows: atch },
      [`${TITLE_PATH}:3`]: { total: 350, rows: atch },
    })
    const d = await lookupRatios(f.fn)
    expect(f.calls.length).toBe(4) // 총괄 1 + 표제부 3쪽에서 멈춤
    expect(pickOf(d)).toEqual([null, null, 'multi_main', 'multi_main'])
  })
  it('표제부를 끝까지 받았으면(2쪽, 주건축물 1동) 그 값을 씀', async () => {
    const atch = Array.from({ length: 100 }, () => T('0', '0', false))
    const f = fake({
      [`${RECAP_PATH}:1`]: { total: 0, rows: [] },
      [`${TITLE_PATH}:1`]: { total: 150, rows: [T('200', '20'), ...atch.slice(1)] },
      [`${TITLE_PATH}:2`]: { total: 150, rows: atch.slice(0, 50) },
    })
    expect(pickOf(await lookupRatios(f.fn)).slice(0, 2)).toEqual(['200', '20'])
  })
  it('호출 오류는 그대로 던짐(확인함으로 기록하지 않게, E7-05)', async () => {
    const f = fake({ [`${RECAP_PATH}:1`]: { total: 1, rows: [R('0', '0')] }, [`${TITLE_PATH}:1`]: new Error('http_503') })
    await expect(lookupRatios(f.fn)).rejects.toThrow('http_503')
  })
})
