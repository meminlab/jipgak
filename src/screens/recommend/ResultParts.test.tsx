/** 추천 카드 출퇴근 줄 위치·문구(BANB-134 QA D-13·L-01). 실제 화면 높이·줄바꿈은 수동 확인 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SCORING, type RecommendItem } from '../../lib/recommend/card'
import type { CommuteLine } from '../../lib/recommend/commute'
import { ResultCard } from './ResultParts'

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

const noop = () => undefined
const render = (commute?: CommuteLine) =>
  renderToStaticMarkup(
    <ResultCard it={item()} prefs={['station']} commuters={[]} marketCandidates={100} scoring={DEFAULT_SCORING} unit="pyeong" todayYear={2026} place="서초구" commute={commute} onOpenDetail={noop} onExclude={noop} />,
  )

describe('ResultCard 출퇴근 줄', () => {
  it('값: 가격 줄 아래, 근거 칩 위', () => {
    const html = render({ kind: 'text', text: '출퇴근 강남역까지 대중교통 42분' })
    const at = html.indexOf('출퇴근 강남역까지 대중교통 42분')
    expect(at).toBeGreaterThan(html.indexOf('rc-price'))
    expect(at).toBeLessThan(html.indexOf('rc-evs'))
  })
  it('불러오는 중: 같은 자리 회색 문구', () => {
    const html = render({ kind: 'loading' })
    expect(html).toContain('class="rc-commute loading"')
    expect(html).toContain('출퇴근 시간 확인 중…')
  })
  it('줄이 없으면(6위 아래·모두 실패) 자리도 없다', () => {
    expect(render(undefined)).not.toContain('rc-commute')
    expect(render(null)).not.toContain('rc-commute')
  })
})
