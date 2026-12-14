/** 추천 설정 모델(QA tc-recommend-v1 RU·RS·RP-C) */
import { describe, expect, it } from 'vitest'
import {
  effectivePrefs,
  DEFAULT_MIN_HOUSEHOLDS,
  emptySettings,
  excludeComplex,
  fewResultsLine,
  filterSummary,
  householdShort,
  MAX_REGIONS,
  movePref,
  parseSettings,
  pickPref,
  prefChips,
  recommendParams,
  regionsLine,
  searchStations,
  serializeSettings,
  setPrefOn,
  togglePref,
  toggleRegion,
  type RecommendSettings,
  type StationOption,
} from './settings'

const stations = new Map<string, StationOption>([['0222', { id: '0222', name: '강남역', lines: ['2호선'], sigungu: '11680' }]])
const adjacency = { '11680': ['11650', '11710'], '11650': ['11680'] }
// 구 코드 10개(서울 종로구~도봉구)
const TEN = ['11110', '11140', '11170', '11200', '11215', '11230', '11260', '11290', '11305', '11320']
const base = (over: Partial<RecommendSettings> = {}): RecommendSettings => ({ ...emptySettings(), ...over })

describe('parseSettings / serializeSettings', () => {
  it('행이 없으면 null(시작 카드)', () => {
    expect(parseSettings(null)).toBeNull()
  })

  it('저장 → 읽기 왕복(RU-06 다시 열면 그대로)', () => {
    const s = base({
      buckets: ['p30', 'p20'],
      priceMin: 40000,
      priceMax: null,
      commuters: [
        { who: 'me', mode: 'transit', work: { station: '0222' } },
        { who: 'spouse', mode: 'car', work: { sigungu: '11650', umd: '10100' } },
      ],
      order: ['commute', 'station'],
      off: ['region'],
      regions: ['11200'],
      excluded: [3, 1],
    })
    const row = serializeSettings(s)
    expect(row.filters).toEqual({ buckets: ['p20', 'p30'], price_min: 40000, price_max: null, min_households: 300 })
    expect(parseSettings(row)).toEqual({ ...s, buckets: ['p20', 'p30'] })
  })

  it('근무지 없는 카드는 저장하지 않음', () => {
    const row = serializeSettings(base({ commuters: [{ who: 'me', mode: 'transit', work: null }] }))
    expect(row.commuters).toEqual([])
  })

  it('형식이 어긋난 값은 버림(주소·자유 문자열·같은 사람 두 번·없는 키)', () => {
    const s = parseSettings({
      filters: { buckets: ['p30', 'p60', 'p30'], budget: 'yes' },
      commuters: [
        { who: 'me', mode: 'transit', work: { address: '서울 강남구' } },
        { who: 'me', mode: 'car', work: { sigungu: '11680' } },
        { who: 'me', mode: 'car', work: { sigungu: '11650' } },
        { who: 'spouse', mode: 'walk', work: { sigungu: '11650' } },
      ],
      preferences: { order: ['station', 'rooms', 'station'], off: ['station', 'school'], regions: ['11680', 'x', '1', '11650'] },
      excluded_complex_ids: [5, -1, 5, 1.5],
    })!
    expect(s.buckets).toEqual(['p30'])
    expect(s.priceMax).toBe('budget')
    expect(s.priceMin).toBeNull()
    expect(s.commuters).toEqual([{ who: 'me', mode: 'car', work: { sigungu: '11680' } }])
    expect(s.order).toEqual(['station'])
    expect(s.off).toEqual(['school'])
    expect(s.regions).toEqual(['11680', '11650'])
    expect(s.excluded).toEqual([5])
  })
})

describe('선호 켜고 끄기·순서', () => {
  it('질문 3단계: 누른 순서대로 번호, 다시 누르면 빠짐', () => {
    let s = pickPref(base(), 'station')
    s = pickPref(s, 'commute')
    expect(s.order).toEqual(['station', 'commute'])
    expect(pickPref(s, 'station').order).toEqual(['commute'])
  })

  it('결과 칩: 끄면 취소선(끈 목록), 다시 켜면 맨 뒤', () => {
    const s = base({ order: ['commute', 'station', 'region'] })
    const off = togglePref(s, 'station')
    expect(off.order).toEqual(['commute', 'region'])
    expect(off.off).toEqual(['station'])
    expect(prefChips(off)).toEqual([
      { key: 'commute', on: true, rank: 1 },
      { key: 'region', on: true, rank: 2 },
      { key: 'station', on: false, rank: 3 },
    ])
    expect(togglePref(off, 'station').order).toEqual(['commute', 'region', 'station'])
  })

  it('순서 시트: 고르지 않은 것을 켜면 맨 뒤, 끄기', () => {
    const s = base({ order: ['station'] })
    expect(setPrefOn(s, 'school', true).order).toEqual(['station', 'school'])
    expect(setPrefOn(s, 'station', false)).toMatchObject({ order: [], off: ['station'] })
    expect(setPrefOn(s, 'school', false)).toBe(s)
  })

  it('끌어서 순서 바꾸기', () => {
    const s = base({ order: ['commute', 'station', 'region'] })
    expect(movePref(s, 2, 0).order).toEqual(['region', 'commute', 'station'])
    expect(movePref(s, 0, 5)).toBe(s)
  })

  it('계산에 쓰는 선호: 근무지 없으면 출퇴근, 구가 없으면 선호 지역은 빠짐(RP-C9)', () => {
    const s = base({ order: ['commute', 'region', 'station'] })
    expect(effectivePrefs(s)).toEqual(['station'])
    expect(effectivePrefs({ ...s, regions: ['11680'], commuters: [{ who: 'me', mode: 'car', work: { sigungu: '11680' } }] })).toEqual([
      'commute',
      'region',
      'station',
    ])
  })

  it('선호 지역 10개까지(RP-S6, BANB-155)', () => {
    expect(MAX_REGIONS).toBe(10)
    let s = base({ regions: TEN.slice(0, 9) })
    s = toggleRegion(s, TEN[9]).next
    expect(s.regions).toHaveLength(10)
    const r = toggleRegion(s, '11740')
    expect(r.full).toBe(true)
    expect(r.next.regions).toEqual(TEN)
    expect(toggleRegion(s, '11110').next.regions).not.toContain('11110')
  })

  it('선호 지역 읽기·저장은 10개까지 자름(BANB-155)', () => {
    const row = (regions: string[]) => ({ filters: {}, commuters: [], preferences: { regions }, excluded_complex_ids: [] })
    expect(parseSettings(row([...TEN, '11740', '11710']))?.regions).toEqual(TEN)
    expect(serializeSettings(base({ regions: [...TEN, '11740'] })).preferences.regions).toEqual(TEN)
    // 5개 이하로 저장된 옛 설정은 그대로
    expect(parseSettings(row(TEN.slice(0, 5)))?.regions).toEqual(TEN.slice(0, 5))
  })

  it('선호 지역 카드 설명: 3개까지 이름, 넘으면 앞 3개 외 N곳(BANB-155)', () => {
    expect(regionsLine([])).toBe('')
    expect(regionsLine(['강남구', '서초구', '송파구'])).toBe('강남구 · 서초구 · 송파구')
    expect(regionsLine(['강남구', '서초구', '송파구', '강동구'])).toBe('강남구 · 서초구 · 송파구 외 1곳')
    expect(regionsLine(['강남구', '서초구', '송파구', '강동구', 'a', 'b', 'c', 'd', 'e', 'f'])).toBe('강남구 · 서초구 · 송파구 외 7곳')
  })

  it('뺀 단지 100곳까지(RU-13)', () => {
    const s = base({ excluded: Array.from({ length: 100 }, (_, i) => i + 1) })
    expect(excludeComplex(s, 101)).toEqual({ next: s, full: true })
    expect(excludeComplex(base(), 7).next.excluded).toEqual([7])
  })
})

describe('recommendParams', () => {
  it('출퇴근: 사람마다 같은 구·옆 구(역은 역이 속한 구)', () => {
    const s = base({
      order: ['commute'],
      commuters: [
        { who: 'me', mode: 'transit', work: { station: '0222' } },
        { who: 'spouse', mode: 'car', work: { sigungu: '11650', umd: '10100' } },
      ],
    })
    expect(recommendParams(s, null, stations, adjacency).p_commuters).toEqual([
      { same: '11680', adjacent: ['11650', '11710'] },
      { same: '11650', adjacent: ['11680'] },
    ])
  })

  it('역 목록에서 사라진 역이면 그 사람은 빠지고, 아무도 없으면 출퇴근 선호도 빠짐', () => {
    const s = base({ order: ['commute', 'station'], commuters: [{ who: 'me', mode: 'transit', work: { station: 'ZZ99' } }] })
    const p = recommendParams(s, null, stations, adjacency)
    expect(p.p_prefs).toEqual(['station'])
    expect(p.p_commuters).toEqual([])
  })

  it('상한이 예산이 아니면 예산 인자 없음, 평형은 정해진 순서', () => {
    const budget = { area_over: 85, limits: { '11680': [100000, 90000] as [number, number] } }
    const s = base({ buckets: ['p30', 'u10'], priceMax: null, excluded: [9] })
    expect(recommendParams(s, budget, stations, adjacency)).toEqual({
      p_buckets: ['u10', 'p30'],
      p_budget: null,
      p_prefs: [],
      p_regions: [],
      p_commuters: [],
      p_excluded: [9],
      p_min_households: 300,
      p_price_min: null,
      p_price_max: null,
    })
    expect(recommendParams({ ...s, priceMax: 'budget' }, budget, stations, adjacency).p_budget).toBe(budget)
  })
})

describe('filterSummary', () => {
  it('결과 머리 한 줄', () => {
    const off = { minHouseholds: 0 }
    expect(filterSummary(base({ ...off, buckets: ['p20', 'p30'] }), true)).toBe('20·30평대 · ~예산 안')
    expect(filterSummary(base(off), false)).toBe('전체 평형')
    expect(filterSummary(base({ ...off, buckets: ['u10', 'p20', 'o50'] }), false)).toBe('10평대 이하 · 20평대 · 50평대+')
    expect(filterSummary(base({ ...off, buckets: ['u10', 'p20', 'p30', 'p40', 'o50'] }), false)).toBe('전체 평형')
  })

  it('세대수가 켜져 있으면 끝에 짧은 형식(HU-06), 제한 없음이면 생략', () => {
    expect(filterSummary(base({ buckets: ['p20', 'p30'] }), true)).toBe('20·30평대 · ~예산 안 · 300세대+')
    expect(filterSummary(base({ minHouseholds: 1000 }), false)).toBe('전체 평형 · 1,000세대+')
    expect(filterSummary(base({ minHouseholds: 0, buckets: ['p30'] }), true)).toBe('30평대 · ~예산 안')
  })
})

describe('최소 세대수(BANB-138)', () => {
  const row = (filters: unknown) => ({ filters, commuters: [], preferences: {}, excluded_complex_ids: [] })

  it('키 없는 옛 행·행 없음 시작·emptySettings 는 300(HS-01·HS-05)', () => {
    expect(DEFAULT_MIN_HOUSEHOLDS).toBe(300)
    expect(parseSettings(row({ buckets: ['p30'], budget: true }))!.minHouseholds).toBe(300)
    expect(emptySettings().minHouseholds).toBe(300)
  })

  it('0 = 제한 없음, 허용 값은 그대로(HS-02·HS-03)', () => {
    for (const v of [0, 100, 300, 500, 1000, 2000]) expect(parseSettings(row({ min_households: v }))!.minHouseholds).toBe(v)
  })

  it('허용 밖 값은 300, 다른 필드는 영향 없음(HS-04)', () => {
    for (const v of [250, -1, 300.5, '300', null, true]) {
      const s = parseSettings(row({ buckets: ['p20'], budget: false, min_households: v }))!
      expect(s.minHouseholds).toBe(300)
      expect(s.buckets).toEqual(['p20'])
      expect(s.priceMax).toBeNull()
    }
  })

  it('저장할 때 키를 늘 쓰고, 왕복해도 같음(HS-06·HS-07)', () => {
    for (const v of [0, 300, 2000]) {
      const s = base({ minHouseholds: v })
      const r = serializeSettings(s)
      expect(r.filters.min_households).toBe(v)
      expect(parseSettings(r)).toEqual(s)
    }
  })

  it('RPC 인자로 그대로 넘김(0 = 거르기 없음)', () => {
    expect(recommendParams(base({ minHouseholds: 0 }), null, stations, adjacency).p_min_households).toBe(0)
    expect(recommendParams(base({ minHouseholds: 500 }), null, stations, adjacency).p_min_households).toBe(500)
  })

  it('짧은 형식은 지도 세대수 칩과 같은 문자열', () => {
    expect(householdShort(300)).toBe('300세대+')
    expect(householdShort(1000)).toBe('1,000세대+')
    expect(householdShort(0)).toBeNull()
  })

  it('적은 결과 줄: 1~9개만, 세대수 켜져 있을 때(HU-07·HU-08·HU-09)', () => {
    const t = (min: number, n: number) => fewResultsLine(min, false, n)?.text ?? null
    expect(t(300, 9)).toBe('300세대 이상 후보가 9곳이에요.')
    expect(t(300, 1)).toBe('300세대 이상 후보가 1곳이에요.')
    expect(t(300, 10)).toBeNull()
    expect(t(300, 0)).toBeNull()
    expect(t(0, 3)).toBeNull()
    expect(t(1000, 5)).toBe('1,000세대 이상 후보가 5곳이에요.')
  })
})

describe('searchStations', () => {
  const list: StationOption[] = [
    { id: '0730', name: '강남구청역', lines: ['7호선'], sigungu: '11680' },
    { id: '0222', name: '강남역', lines: ['2호선'], sigungu: '11680' },
    { id: '0333', name: '신강남역', lines: ['9호선'], sigungu: '11650' },
    { id: '0444', name: '서울역', lines: ['1호선'], sigungu: '11140' },
  ]
  it('시작하는 역 먼저, 포함하는 역 다음, "역"·공백 무시', () => {
    expect(searchStations(list, '강남').map((s) => s.id)).toEqual(['0730', '0222', '0333'])
    expect(searchStations(list, ' 강남역 ').map((s) => s.id)).toEqual(['0730', '0222', '0333'])
    expect(searchStations(list, '서울').map((s) => s.id)).toEqual(['0444'])
  })
  it('빈 검색어는 없음, 개수 제한', () => {
    expect(searchStations(list, '  ')).toEqual([])
    expect(searchStations(list, '강', 2)).toHaveLength(2)
  })
})
