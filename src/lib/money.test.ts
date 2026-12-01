import { describe, expect, it } from 'vitest'
import { formatManwon, formatMarkerPrice } from './money'

describe('formatManwon', () => {
  it.each([
    [73500, '7억 3,500만'],
    [70000, '7억'],
    [3500, '3,500만'],
    [9999, '9,999만'],
    [10000, '1억'],
    [10001, '1억 1만'],
    [1234567, '123억 4,567만'],
    [0, '0원'],
    [-1200, '-1,200만'],
    [-150000, '-15억'],
    [3500.4, '3,500만'],
  ])('%d만원 → %s', (input, expected) => {
    expect(formatManwon(input)).toBe(expected)
  })

  it('rejects non-finite values', () => {
    expect(() => formatManwon(Number.NaN)).toThrow(RangeError)
    expect(() => formatManwon(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('formatMarkerPrice (지도 마커 축약)', () => {
  it.each([
    [87000, '8.7억'],
    [73500, '7.4억'], // 7.35억 → 반올림
    [73499, '7.3억'],
    [135000, '13.5억'],
    [100000, '10억'],
    [99999, '10억'],
    [10000, '1억'],
    [14950, '1.5억'],
    [9999, '9,999만'],
    [8500, '8,500만'],
    [12345670, '1,234.6억'],
  ])('%d만원 → %s', (input, expected) => {
    expect(formatMarkerPrice(input)).toBe(expected)
  })

  it('rejects non-finite values', () => {
    expect(() => formatMarkerPrice(Number.NaN)).toThrow(RangeError)
  })
})
