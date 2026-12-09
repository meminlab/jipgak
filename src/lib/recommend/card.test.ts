/** 추천 카드 칩·문구(기획 확정 12-04: 근거 칩·아쉬운 점 고르기, 시안 BANB-125 ⑥·⑧E) */
import { describe, expect, it } from 'vitest'
import {
  cardChips,
  isThin,
  km,
  marketBars,
  marketChipText,
  marketExplain,
  marketFact,
  parseScoring,
  resultCount,
  prefBars,
  prefExplain,
  prefFact,
  weakFact,
  DEFAULT_SCORING,
  type RecommendItem,
} from './card'
import { fewResultsLine } from './settings'

function item(over: Partial<RecommendItem> = {}): RecommendItem {
  return {
    id: 1,
    complexId: 10,
    name: '방배 숲속마을',
    sigunguCode: '11650',
    umdName: '방배동',
    exclusiveArea: 59.9,
    supplyArea: 82.6,
    latestPrice: 114000,
    latestDate: '2026-11-08',
    households: 612,
    approvedOn: '2013-05-01',
    buildYear: 2013,
    jeonseRatio: 58,
    hasCoord: true,
    pref: 0,
    band: 0,
    station: { score: 70, done: true, walk: 6, name: '방배역', lines: ['2호선'], distance: 300 },
    school: { score: 70, elementaryScore: 60, academyPct: 80, academies: 40, elementary: '방배초', elementaryDistance: 400 },
    region: 0,
    commute: { score: 60, each: [60, 100] },
    market: 82,
    topPct: 18,
    defense: { ratio: 0.82, pct: 40, current: 114000, peak: 139000, trades12: 5 },
    turnover: { value: 0.02, pct: 55, trades12: 12 },
    facility: {
      avg: 70,
      pct: 68,
      elementary: 60,
      hospital: 50,
      mart: 50,
      park: 100,
      elementaryDistance: 400,
      martDistance: 2400,
      parkDistance: 200,
      hospitals: 3,
    },
    ...over,
  }
}

describe('cardChips', () => {
  it('선호 2개 이상: 가장 낮은 선호 = 아쉬운 점, 나머지 높은 2개 + 시장 지표 = 근거(시안 ⑥)', () => {
    const c = cardChips(item(), ['commute', 'station'])
    expect(c.weak).toEqual({ kind: 'pref', key: 'commute', score: 60 })
    expect(c.evidence).toEqual([{ kind: 'pref', key: 'station', score: 70 }, { kind: 'market' }])
  })

  it('아쉬운 점 동점이면 뒤 순위, 근거 동점이면 앞 순위', () => {
    const it2 = item({ station: { ...item().station, score: 70 }, school: { ...item().school, score: 70 }, region: 70 as number })
    const c = cardChips(it2, ['station', 'school', 'region'])
    expect(c.weak).toMatchObject({ key: 'region' })
    expect(c.evidence.map((e) => (e.kind === 'pref' ? e.key : 'market'))).toEqual(['station', 'school', 'market'])
  })

  it('근거는 점수 높은 순(순위와 다를 수 있음), 최대 2개', () => {
    const it2 = item({ region: 100 })
    const c = cardChips(it2, ['station', 'school', 'region', 'commute'])
    expect(c.weak).toMatchObject({ key: 'commute' })
    expect(c.evidence.map((e) => (e.kind === 'pref' ? e.key : 'market'))).toEqual(['region', 'station', 'market'])
  })

  it('가장 낮은 선호가 100이면 아쉬운 점 숨김(근거는 그대로 2개)', () => {
    const it2 = item({ station: { ...item().station, score: 100 }, region: 100 })
    const c = cardChips(it2, ['station', 'region'])
    expect(c.weak).toBeNull()
    expect(c.evidence).toHaveLength(3)
  })

  it('값 없는 선호는 0점으로 아쉬운 점', () => {
    const it2 = item({ station: { score: null, done: false, walk: null, name: null, lines: null, distance: null } })
    expect(cardChips(it2, ['station', 'school']).weak).toEqual({ kind: 'pref', key: 'station', score: null })
  })

  it('선호 1개 이하: 아쉬운 점은 시장 지표 세 항목(값 있는 것) 중 가장 낮은 것', () => {
    expect(cardChips(item(), ['station']).weak).toEqual({ kind: 'market', part: 'defense', score: 40 })
    expect(cardChips(item(), ['station']).evidence).toEqual([{ kind: 'pref', key: 'station', score: 70 }, { kind: 'market' }])
    const thin = item({ defense: { ratio: null, pct: null, current: null, peak: 100000, trades12: 1 } })
    expect(cardChips(thin, []).weak).toEqual({ kind: 'market', part: 'turnover', score: 55 })
    expect(cardChips(thin, []).evidence).toEqual([{ kind: 'market' }])
  })

  it('시장 지표 항목 모두 100이면 숨김', () => {
    const top = item({ defense: { ...item().defense, pct: 100 }, turnover: { ...item().turnover, pct: 100 }, facility: { ...item().facility, pct: 100 } })
    expect(cardChips(top, []).weak).toBeNull()
  })

  it('RB-02 시장 점수 없음(항목 1개 이하): 시장 지표 칩 없음, 선호 1개 이하면 아쉬운 점 = 거래 정보 부족', () => {
    const one = item({
      market: null,
      topPct: null,
      defense: { ratio: null, pct: null, current: null, peak: null, trades12: 0 },
      turnover: { value: null, pct: null, trades12: 0 },
    })
    const c1 = cardChips(one, ['station'])
    expect(c1.evidence).toEqual([{ kind: 'pref', key: 'station', score: 70 }])
    expect(c1.weak).toEqual({ kind: 'market-none' })
    expect(weakFact(one, c1.weak!, ['me'])).toBe('거래 정보 부족')
    // 선호 없음: 근거 칩 0개, 아쉬운 점만
    expect(cardChips(one, [])).toEqual({ evidence: [], weak: { kind: 'market-none' } })
    // 세 항목 모두 빠짐도 같음
    const none = item({ ...one, facility: { ...item().facility, pct: null } })
    expect(cardChips(none, []).weak).toEqual({ kind: 'market-none' })
  })

  it('RB-12 아쉬운 점이 학군이면 낮은 하위 항목 사실값(동점이면 학원), 근거 칩은 그대로', () => {
    const school = (elementaryScore: number | null, academyPct: number | null, elementaryDistance: number | null = 111, academies = 3) =>
      item({ school: { score: 0, elementaryScore, academyPct, academies, elementary: '방배초', elementaryDistance } })
    const w = { kind: 'pref', key: 'school', score: 0 } as const
    // 초등 111m 100점 · 학원 3곳 10 → 학원
    expect(weakFact(school(100, 10), w, [])).toBe('학원 1km 안 3곳')
    expect(prefFact(school(100, 10), 'school', [])).toBe('초등학교 111m')
    // 초등 450m 60점 · 학원 80 → 초등학교
    expect(weakFact(school(60, 80, 450), w, [])).toBe('초등학교 450m')
    // 동점 → 학원
    expect(weakFact(school(60, 60, 450, 12), w, [])).toBe('학원 1km 안 12곳')
    // 하나만 있음 / 3km 안에 없음 / 둘 다 없음
    expect(weakFact(school(null, 40), w, [])).toBe('학원 1km 안 3곳')
    expect(weakFact(school(0, null, null), w, [])).toBe('초등학교 3km 안에 없음')
    expect(weakFact(school(null, null, null), w, [])).toBe('학군 정보 없음')
  })

  it('RB-12 QA 재현: 선호 역세권·학군, 역 100 · 학군 60(초등 111m 100 · 학원 3곳 20) → 아쉬운 점 학원 1km 안 3곳', () => {
    const it2 = item({
      station: { ...item().station, score: 100 },
      school: { score: 60, elementaryScore: 100, academyPct: 20, academies: 3, elementary: '방배초', elementaryDistance: 111 },
    })
    const c = cardChips(it2, ['station', 'school'])
    expect(c.weak).toEqual({ kind: 'pref', key: 'school', score: 60 })
    expect(weakFact(it2, c.weak!, ['me'])).toBe('학원 1km 안 3곳')
    // 근거 칩(좋은 면)은 그대로
    expect(prefFact(it2, 'station', ['me'])).toBe('역 도보 약 6분')
    expect(prefFact(it2, 'school', ['me'])).toBe('초등학교 111m')
  })

  it('RB-02 시장 점수 없어도 선호 2개 이상이면 선호 쪽 아쉬운 점 규칙 그대로', () => {
    const one = item({ market: null, topPct: null })
    const c = cardChips(one, ['commute', 'station'])
    expect(c.weak).toEqual({ kind: 'pref', key: 'commute', score: 60 })
    expect(c.evidence).toEqual([{ kind: 'pref', key: 'station', score: 70 }])
    expect(weakFact(one, c.weak!, ['me'])).toBe('출퇴근 나 근무지 옆 구')
  })
})

describe('문구', () => {
  it('km', () => {
    expect(km(450)).toBe('450m')
    expect(km(2400)).toBe('2.4km')
    expect(km(1000)).toBe('1.0km')
  })

  it('역세권: 도보 / 3km 안에 없음 / 정보 없음', () => {
    expect(prefFact(item(), 'station', ['me'])).toBe('역 도보 약 6분')
    expect(prefFact(item({ station: { score: 0, done: true, walk: null, name: null, lines: null, distance: null } }), 'station', ['me'])).toBe(
      '역 3km 안에 없음',
    )
    expect(prefFact(item({ station: { score: null, done: false, walk: null, name: null, lines: null, distance: null } }), 'station', ['me'])).toBe(
      '역 정보 없음',
    )
  })

  it('출퇴근: 한 사람 / 둘 다 같음 / 사람마다', () => {
    expect(prefFact(item({ commute: { score: 60, each: [60] } }), 'commute', ['me'])).toBe('출퇴근 나 근무지 옆 구')
    expect(prefFact(item({ commute: { score: 100, each: [100] } }), 'commute', ['spouse'])).toBe('출퇴근 배우자 근무지와 같은 구')
    expect(prefFact(item({ commute: { score: 60, each: [60, 60] } }), 'commute', ['me', 'spouse'])).toBe('출퇴근 둘 다 근무지 옆 구')
    expect(prefFact(item({ commute: { score: 60, each: [60, 100] } }), 'commute', ['me', 'spouse'])).toBe('출퇴근 나 옆 구 · 배우자 같은 구')
    expect(prefFact(item({ commute: { score: 0, each: [0] } }), 'commute', ['me'])).toBe('출퇴근 나 근무지에서 먼 구')
  })

  it('선호 지역·학군', () => {
    expect(prefFact(item({ region: 100 }), 'region', [])).toBe('선호 지역 안')
    expect(prefFact(item(), 'region', [])).toBe('선호 지역 밖')
    expect(prefFact(item(), 'school', [])).toBe('초등학교 400m')
  })

  it('아쉬운 점(시장 지표): 전고점 대비 % / 12개월 거래 N건 / 가장 낮은 시설', () => {
    expect(marketFact(item(), 'defense')).toBe('전고점 대비 82%')
    expect(marketFact(item(), 'turnover')).toBe('최근 12개월 거래 12건')
    // 병원 50 · 마트 50 동점 → 뒤(마트)
    expect(marketFact(item(), 'facility')).toBe('대형마트 2.4km')
    expect(marketFact(item({ facility: { ...item().facility, mart: 0, martDistance: null } }), 'facility')).toBe('대형마트 3km 안에 없음')
  })

  it('시장 지표 칩: 상위 %(후보 N개 중, N = 시장 점수 있는 후보 수)', () => {
    expect(marketChipText(item(), 85)).toBe('시장 지표 상위 18%(후보 85개 중)')
    expect(marketChipText(item(), 1234)).toBe('시장 지표 상위 18%(후보 1,234개 중)')
  })

  it('거래 적음 = 12개월 유효 2건 미만', () => {
    expect(isThin(item({ defense: { ...item().defense, trades12: 1 } }))).toBe(true)
    expect(isThin(item({ defense: { ...item().defense, trades12: 2 } }))).toBe(false)
  })
})

describe('기여 막대·설명', () => {
  it('선호마다 순위 × 가중치, 시장 지표는 마지막(흐린 막대)', () => {
    expect(prefBars(item(), ['commute', 'station'], [4, 3, 2, 1])).toEqual([
      { label: '출퇴근', sub: '1순위 ×4', value: 60 },
      { label: '역세권', sub: '2순위 ×3', value: 70 },
      { label: '시장 지표', sub: '같은 구간 안', value: 82, muted: true },
    ])
  })

  it('시장 지표 세 항목(빠진 항목 = null)', () => {
    const thin = item({ defense: { ratio: null, pct: null, current: null, peak: null, trades12: 1 } })
    expect(marketBars(thin).map((b) => b.value)).toEqual([null, 55, 68])
    expect(marketExplain(thin)).toBe('최근 12개월 거래 1건 → 가격 방어를 빼고 두 항목 평균으로 계산했어요.')
  })

  it('설명 한 줄(시안 ⑥)', () => {
    const text = prefExplain(
      item(),
      ['station', 'commute'],
      [
        { who: 'me', place: '강남구' },
        { who: 'spouse', place: '서초구' },
      ],
      DEFAULT_SCORING,
    )
    expect(text).toBe('역세권: 방배역 도보 약 6분(10분 안 70). 출퇴근: 나 강남구 옆 구 60 · 배우자 서초구 같은 구 100 → 낮은 쪽 60. 거리는 직선거리 기준 추정이에요.')
  })

  it('점수 설정 읽기(없으면 기본값)', () => {
    expect(parseScoring(null)).toEqual(DEFAULT_SCORING)
    expect(
      parseScoring({ weights: [5, 3], station: { walk: [{ max_min: 7, score: 90 }] }, market: { thin_min_trades: 3 }, turnover_min_households: 150 }),
    ).toEqual({
      weights: [5, 3],
      walk: [{ maxMin: 7, score: 90 }],
      thinMinTrades: 3,
      turnoverMinHouseholds: 150,
      limit: 100,
    })
    expect(parseScoring({}).turnoverMinHouseholds).toBe(100)
    expect(parseScoring({ limit: 50 }).limit).toBe(50)
    expect(parseScoring({ limit: 0 }).limit).toBe(100)
  })
})

describe('결과 요약 수(BANB-140)', () => {
  const few = (n: number) => fewResultsLine(300, false, n)?.text ?? null
  it('9개에서 1곳 빼기 → 요약 8개·안내 8곳', () => {
    const n = resultCount(9, 9, 8, 100)
    expect(n).toBe(8)
    expect(few(n)).toBe('300세대 이상 후보가 8곳이에요.')
  })
  it('10개에서 1곳 빼기 → 요약 9개·안내 9곳', () => {
    expect(few(resultCount(10, 10, 10, 100))).toBeNull()
    const n = resultCount(10, 10, 9, 100)
    expect(n).toBe(9)
    expect(few(n)).toBe('300세대 이상 후보가 9곳이에요.')
  })
  it('다시 불러온 뒤(RPC 가 뺀 단지를 이미 제외)도 같은 수', () => {
    expect(resultCount(9, 8, 8, 100)).toBe(8)
  })
  it('결과 100개 꽉 참 → candidates 유지·안내 줄 없음', () => {
    expect(resultCount(250, 100, 99, 100)).toBe(250)
    expect(few(resultCount(250, 100, 5, 100))).toBeNull()
  })
  it('뺀 단지 되살리기 → 원래 수', () => {
    expect(resultCount(9, 9, 9, 100)).toBe(9)
  })
  it('limit 은 설정값을 따른다', () => {
    expect(resultCount(80, 50, 49, 50)).toBe(80)
    expect(resultCount(80, 49, 48, 50)).toBe(48)
  })
})
