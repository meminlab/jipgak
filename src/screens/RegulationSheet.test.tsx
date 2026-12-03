/** 규제 배지·안내 시트 카드 렌더(QA B·B-S, BANB-105). 판정 자체는 lib/regulation.test.ts */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { currentPolicy } from '../lib/calc/__fixtures__/seedPolicy'
import { regulationOf, regulationSources as sourcesOf } from '../lib/regulation'
import { ComplexCard, RegionCard, RegulationBadges } from './RegulationSheet'

const REG = regulationOf(currentPolicy(), () => undefined)!
const noop = () => undefined

describe('RegulationBadges', () => {
  it('B-01 강남: 두 배지, 누를 수 있는 버튼(aria-haspopup=dialog)', () => {
    const html = renderToStaticMarkup(<RegulationBadges regulation={REG} code="11680" today="2026-12-03" onOpen={noop} />)
    expect(html.match(/<button/g)).toHaveLength(2)
    expect(html).toContain('투기과열·조정')
    expect(html).toContain('토지거래허가')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).not.toContain('checking')
  })

  it('B-04 확인 중 배지는 점선 모양(checking)', () => {
    const html = renderToStaticMarkup(<RegulationBadges regulation={REG} code="11680" today="2027-01-01" onOpen={noop} />)
    expect(html).toContain('토지거래허가 확인 중')
    expect(html).toContain('reg-badge checking')
  })

  it('B-05·B-12 해당 없음·설정값 없음 → 아무것도 그리지 않음', () => {
    expect(renderToStaticMarkup(<RegulationBadges regulation={REG} code="41113" today="2026-12-03" onOpen={noop} />)).toBe('')
    expect(renderToStaticMarkup(<RegulationBadges regulation={null} code="11680" today="2026-12-03" onOpen={noop} />)).toBe('')
  })
})

describe('안내 시트 카드', () => {
  it('이 단지: 규제지역은 시작일 없이 "정해진 끝 날짜 없음", 토허는 기간·지정 주체(B-S03)', () => {
    const html = renderToStaticMarkup(<ComplexCard regulation={REG} code="11440" place="서울 마포구" today="2026-12-03" />)
    expect(html).toContain('이 단지 · 서울 마포구')
    expect(html).toContain('투기과열지구·조정대상지역 · 정해진 끝 날짜 없음')
    expect(html).not.toContain('2025-10-16')
    expect(html).toContain('2025-10-20 ~ 2026-12-31')
    expect(html).toContain('국토교통부')
  })

  it('이 단지 · 확인 중: 확인 중 알약 + 점선 견본', () => {
    const html = renderToStaticMarkup(<ComplexCard regulation={REG} code="11440" place={null} today="2027-01-01" />)
    expect(html).toContain('reg-pill checking')
    expect(html).toContain('reg-sw dash')
    expect(html).toContain('기한이 지나 새 고시를 확인 중이에요')
  })

  it('지도 ⓘ 지역 카드: 개수·묶음별 기한(데이터에서 만듦)', () => {
    const groups = [{ name: '경기도', short: '경기', sigungus: [{ code: '41597', name: '화성시 동탄구' }] }]
    const html = renderToStaticMarkup(<RegionCard regulation={REG} groups={groups} today="2026-12-03" />)
    expect(html).toContain('규제지역 40곳')
    expect(html).toContain('토지거래허가구역 40곳')
    expect(html).toContain('~2026-12-31')
    expect(html).toContain('~2027-12-31')
  })

  it('지도 ⓘ 지역 카드 토허 견본: 지정 중 묶음이 있으면 실선, 모두 기한 지남이면 점선(BANB-106)', () => {
    const groups = [{ name: '서울특별시', short: '서울', sigungus: [] }]
    const mixed = renderToStaticMarkup(<RegionCard regulation={REG} groups={groups} today="2027-01-01" />)
    expect(mixed).toContain('reg-sw line')
    expect(mixed).not.toContain('reg-sw dash')
    const expired = renderToStaticMarkup(<RegionCard regulation={REG} groups={groups} today="2028-01-01" />)
    expect(expired).toContain('reg-sw dash')
    expect(expired).not.toContain('reg-sw line')
  })

  it('출처 링크: 단지는 규제·토허 출처, 하나뿐이면 "고시 출처 보기"', () => {
    expect(sourcesOf(REG, { kind: 'complex', code: '11440' }, '2026-12-03').map((s) => s.label)).toEqual([
      '규제지역 출처',
      '토지거래허가 출처',
    ])
    const one = { ...REG, regulatedCodes: new Set<string>() }
    expect(sourcesOf(one, { kind: 'complex', code: '11440' }, '2026-12-03').map((s) => s.label)).toEqual(['고시 출처 보기'])
  })
})
