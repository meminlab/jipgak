import { describe, expect, it } from 'vitest'
import {
  COMPARE_KEY,
  inCompare,
  mergeSameGroup,
  parseCompare,
  pruneCompare,
  prunedText,
  removeCompare,
  replaceCompareArea,
  serializeCompare,
  toggleCompare,
  type CompareItem,
} from './store'

const a1: CompareItem = { complexId: 1, areaTypeId: 11 }
const a2: CompareItem = { complexId: 1, areaTypeId: 12 }
const b1: CompareItem = { complexId: 2, areaTypeId: 21 }
const c1: CompareItem = { complexId: 3, areaTypeId: 31 }
const d1: CompareItem = { complexId: 4, areaTypeId: 41 }

describe('비교함 읽기 jipgak.compare.v1 (QA CS)', () => {
  it('키 이름(CS-09)', () => expect(COMPARE_KEY).toBe('jipgak.compare.v1'))

  it('CS-01 정상값 2개 — 순서 유지, 저장·읽기 왕복', () => {
    const raw = '[{"complexId":1,"areaTypeId":11},{"complexId":2,"areaTypeId":21}]'
    expect(parseCompare(raw)).toEqual([a1, b1])
    expect(parseCompare(serializeCompare([a1, b1]))).toEqual([a1, b1])
    expect(serializeCompare([a1, b1])).toBe(raw)
  })

  it('CS-02 키 없음 → 빈 비교함', () => expect(parseCompare(null)).toEqual([]))

  it.each(['not json', '{}', '"abc"', 'null', '123', '', 'true'])('CS-03 깨진 값 %j → 빈 비교함', (raw) => {
    expect(parseCompare(raw)).toEqual([])
  })

  it('CS-04 일부 원소만 깨짐 → 그 원소만 뺌', () => {
    expect(parseCompare('[{"complexId":1,"areaTypeId":11},{"complexId":"x"},null,7,[1,2]]')).toEqual([a1])
  })

  it('CS-05 문자열 숫자·소수·음수·0 id 는 잘못된 원소', () => {
    const raw = JSON.stringify([
      { complexId: '1', areaTypeId: '11' },
      { complexId: 1.5, areaTypeId: 11 },
      { complexId: 1, areaTypeId: -11 },
      { complexId: 0, areaTypeId: 11 },
      { complexId: 1, areaTypeId: 0 },
      { complexId: 2, areaTypeId: 21 },
    ])
    expect(parseCompare(raw)).toEqual([b1])
  })

  it('CS-06 같은 평형 두 번 → 앞의 것 1개', () => {
    expect(parseCompare(JSON.stringify([a1, b1, a1]))).toEqual([a1, b1])
  })

  it('CS-07 5개 이상 → 앞 4개(담은 순서)', () => {
    const e1 = { complexId: 5, areaTypeId: 51 }
    expect(parseCompare(JSON.stringify([a1, a2, b1, c1, d1, e1]))).toEqual([a1, a2, b1, c1])
  })

  it('중복·깨진 원소를 뺀 뒤 4개까지 채운다', () => {
    expect(parseCompare(JSON.stringify([a1, a1, { complexId: 'x' }, b1, c1, d1]))).toEqual([a1, b1, c1, d1])
  })

  it('불필요한 키는 저장 때 버린다', () => {
    expect(serializeCompare([{ ...a1, extra: 1 } as CompareItem])).toBe('[{"complexId":1,"areaTypeId":11}]')
  })
})

describe('담기·빼기 (QA CB)', () => {
  it('CB-01 빈 비교함에 담기', () => expect(toggleCompare([], a1)).toEqual({ items: [a1], result: 'added' }))
  it('CB-02 다시 누르면 빠짐', () => expect(toggleCompare([a1], a1)).toEqual({ items: [], result: 'removed' }))
  it('CB-03 같은 단지 다른 평형은 따로', () => expect(toggleCompare([a1], a2).items).toEqual([a1, a2]))

  it('CB-04 5개째는 막고 그대로', () => {
    const cur = [a1, a2, b1, c1]
    const r = toggleCompare(cur, d1)
    expect(r.result).toBe('full')
    expect(r.items).toEqual(cur)
  })

  it('CB-05 4개일 때 담긴 것을 누르면 빠짐(상한 안내 없음)', () => {
    expect(toggleCompare([a1, a2, b1, c1], b1)).toEqual({ items: [a1, a2, c1], result: 'removed' })
  })

  it('CB-06 뺐다가 다시 담으면 맨 뒤', () => {
    const r1 = toggleCompare([a1, b1, c1], b1)
    expect(toggleCompare(r1.items, b1).items).toEqual([a1, c1, b1])
  })

  it('CH-03 × 로 그 열만 빠지고 순서 유지', () => expect(removeCompare([a1, b1, c1], 21)).toEqual([a1, c1]))
})

describe('평형 바꾸기 (QA CH-04·CH-05)', () => {
  it('같은 자리에서 평형만 바뀜', () => {
    expect(replaceCompareArea([b1, a1, c1], 11, 13)).toEqual([b1, { complexId: 1, areaTypeId: 13 }, c1])
  })
  it('이미 담긴 평형으로는 바꾸지 않음(중복 열 금지)', () => {
    expect(replaceCompareArea([a1, a2], 11, 12)).toEqual([a1, a2])
  })
})

describe('없어진 단지·평형 (QA CR)', () => {
  it('CR-01 없어진 평형만 빼고 순서 유지, N = 뺀 수', () => {
    const x1 = { complexId: 9, areaTypeId: 91 }
    const r = pruneCompare([a1, x1, b1], (i) => i.areaTypeId !== 91)
    expect(r).toEqual({ items: [a1, b1], removed: 1 })
    expect(prunedText(r.removed)).toBe('없어진 단지·평형 1개를 뺐어요')
  })
  it('CR-03 단지째 없어지면 그 단지 평형 2개 → N = 2', () => {
    const x1 = { complexId: 9, areaTypeId: 91 }
    const x2 = { complexId: 9, areaTypeId: 92 }
    expect(pruneCompare([x1, a1, x2], (i) => i.complexId !== 9)).toEqual({ items: [a1], removed: 2 })
  })
  it('CR-05 모두 없어짐 → 빈 비교함', () => expect(pruneCompare([a1, b1], () => false)).toEqual({ items: [], removed: 2 }))
})

// ---------------------------------------------------------------------------
// 평형 그룹(BANB-144, QA tc-area-group-v1 AC-01~03)
// ---------------------------------------------------------------------------
describe('비교 — 평형 그룹 단위', () => {
  // 그룹 G = 타입 10(59.99)·11(60.00), 대표 11
  const G = [10, 11]

  it('AC-01 같은 그룹 다른 타입이 담겨 있으면 이미 담김', () => {
    expect(inCompare([{ complexId: 1, areaTypeId: 10 }], G)).toBe(true)
    expect(inCompare([{ complexId: 1, areaTypeId: 10 }], 11)).toBe(false)
  })

  it('AC-01 담기 버튼: 그룹 안 타입이 담겨 있으면 그 열을 빼고(새로 담지 않음)', () => {
    const r = toggleCompare([{ complexId: 1, areaTypeId: 10 }, { complexId: 2, areaTypeId: 30 }], { complexId: 1, areaTypeId: 11 }, G)
    expect(r.result).toBe('removed')
    expect(r.items).toEqual([{ complexId: 2, areaTypeId: 30 }])
  })

  it('담겨 있지 않으면 대표 id 로 담는다', () => {
    const r = toggleCompare([{ complexId: 2, areaTypeId: 30 }], { complexId: 1, areaTypeId: 11 }, G)
    expect(r.items).toEqual([{ complexId: 2, areaTypeId: 30 }, { complexId: 1, areaTypeId: 11 }])
  })

  it('평형 바꾸기: 다른 열에 같은 그룹이 있으면 바꾸지 않음, 같은 그룹으로 바꾸기는 그대로', () => {
    const items = [{ complexId: 1, areaTypeId: 10 }, { complexId: 1, areaTypeId: 40 }]
    expect(replaceCompareArea(items, 40, 11, G)).toEqual(items)
    expect(replaceCompareArea(items, 10, 11, G)).toEqual(items)
    expect(replaceCompareArea(items, 40, 50, [50])).toEqual([{ complexId: 1, areaTypeId: 10 }, { complexId: 1, areaTypeId: 50 }])
  })

  it('AC-02 기기 저장에 같은 그룹 타입 2개 → 먼저 담긴 1열(위치·저장 id 그대로)', () => {
    const groupOf = (id: number) => (G.includes(id) ? 10 : id === 99 ? undefined : id)
    const r = mergeSameGroup(
      [{ complexId: 2, areaTypeId: 30 }, { complexId: 1, areaTypeId: 11 }, { complexId: 1, areaTypeId: 10 }, { complexId: 3, areaTypeId: 99 }],
      groupOf,
    )
    expect(r.items).toEqual([{ complexId: 2, areaTypeId: 30 }, { complexId: 1, areaTypeId: 11 }, { complexId: 3, areaTypeId: 99 }])
    expect(r.merged).toBe(1)
  })
})
