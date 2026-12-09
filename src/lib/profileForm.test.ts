import { describe, expect, it } from 'vitest'
import {
  EMPTY_FORM,
  formatMoneyInput,
  formatRateInput,
  formFromRow,
  parseManwon,
  setHouseCount,
  setSpouseIncome,
  validateForm,
  type ProfileRow,
} from './profileForm'

const ROW: ProfileRow = {
  seed_money: 50000,
  annual_income: 9000,
  spouse_income: 4000,
  include_spouse_income: false,
  existing_annual_debt: 0,
  house_count: 0,
  is_first_time_buyer: true,
  interest_rate: 4.2,
  loan_term_years: 30,
  repayment_type: 'annuity',
  include_moving_cost: true,
  moving_cost: 200,
  lender_type: 'bank',
}

describe('금액 입력', () => {
  it('숫자만 남기고 천 단위 쉼표, 앞자리 0 제거', () => {
    expect(formatMoneyInput('50000')).toBe('50,000')
    expect(formatMoneyInput('05,0000')).toBe('50,000')
    expect(formatMoneyInput('')).toBe('')
    expect(formatMoneyInput('0')).toBe('0')
  })
  it('7자리(999억 9,999만)까지만', () => {
    expect(formatMoneyInput('123456789')).toBe('1,234,567')
  })
  it('parseManwon', () => {
    expect(parseManwon('50,000')).toBe(50000)
    expect(parseManwon('')).toBeNull()
    expect(parseManwon('1.5')).toBeNaN()
    expect(parseManwon('-300')).toBeNaN()
  })
  it('D2: 소수점·음수·문자가 섞이면 다른 값으로 바꾸지 않고 그대로 둔다', () => {
    expect(formatMoneyInput('1.5')).toBe('1.5')
    expect(formatMoneyInput('-300')).toBe('-300')
    expect(formatMoneyInput('5억')).toBe('5억')
  })
  it('D2: 정수가 아닌 금액은 저장을 막고 해당 필드에 문구', () => {
    for (const bad of ['1.5', '-300', '5억']) {
      const r = validateForm({ ...EMPTY_FORM, annualIncome: bad, includeMovingCost: true, movingCost: bad })
      expect(!r.ok && r.errors).toEqual({
        movingCost: '만원 단위 0 이상 정수로 입력해 주세요',
        annualIncome: '만원 단위 0 이상 정수로 입력해 주세요',
      })
    }
  })
  it('금리 입력: 소수점 하나, 둘째 자리까지', () => {
    expect(formatRateInput('4.25')).toBe('4.25')
    expect(formatRateInput('4.125')).toBe('4.12')
    expect(formatRateInput('4..2567')).toBe('4.25')
    expect(formatRateInput('a4%')).toBe('4')
  })
  it('음수 부호는 지우지 않고 남겨 저장을 막는다(BANB-65 QA D3 이관 결함)', () => {
    expect(formatRateInput('-1')).toBe('-1')
    expect(formatRateInput('-')).toBe('-')
    const r = validateForm({ ...EMPTY_FORM, interestRate: formatRateInput('-1') })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.interestRate).toBe('0~20% 사이, 소수 둘째 자리까지 입력해 주세요')
  })
})

describe('주택 수와 생애최초 (Q10)', () => {
  it('1주택 이상으로 바꾸면 생애최초 자동 해제, 무주택으로 돌아와도 다시 켜지지 않음', () => {
    const on = { ...EMPTY_FORM, isFirstTimeBuyer: true }
    const one = setHouseCount(on, 1)
    expect(one.isFirstTimeBuyer).toBe(false)
    expect(setHouseCount(one, 0).isFirstTimeBuyer).toBe(false)
  })
  it('저장값도 무주택일 때만 생애최초', () => {
    const r = validateForm({ ...EMPTY_FORM, houseCount: 2, isFirstTimeBuyer: true })
    expect(r.ok && r.values.is_first_time_buyer).toBe(false)
  })
})

describe('검증', () => {
  it('BANB-90: 종잣돈은 자산 목록으로 옮겨 이 폼에서 받지 않는다(빈 폼도 저장 가능)', () => {
    expect(validateForm(EMPTY_FORM).ok).toBe(true)
  })
  it('연소득 비우면 null(DSR 계산 불가), 금리 비우면 null(설정 기본값)', () => {
    const r = validateForm(EMPTY_FORM)
    expect(r).toEqual({
      ok: true,
      values: {
        annual_income: null,
        spouse_income: null,
        include_spouse_income: true,
        house_count: 0,
        is_first_time_buyer: false,
        interest_rate: null,
        loan_term_years: 30,
        repayment_type: 'annuity',
        include_moving_cost: false,
        moving_cost: 0,
        lender_type: 'bank',
      },
    })
  })
  it('D1: 금리 0.00~20.00%, 소수 둘째 자리까지 (기획 확정 Q15)', () => {
    const rate = (t: string) => validateForm({ ...EMPTY_FORM, interestRate: t })
    for (const [t, v] of [['0', 0], ['0.00', 0], ['4.25', 4.25], ['20', 20], ['20.00', 20], ['3.', 3]] as const) {
      const r = rate(t)
      expect(r.ok && r.values.interest_rate).toBe(v)
    }
    for (const t of ['20.01', '20.5', '25', '4.125', '-1', '.5', 'abc']) {
      const r = rate(t)
      expect(!r.ok && r.errors.interestRate).toBe('0~20% 사이, 소수 둘째 자리까지 입력해 주세요')
    }
  })
  it('만기 범위', () => {
    const r = validateForm({ ...EMPTY_FORM, loanTermYears: '51' })
    expect(!r.ok && r.errors).toEqual({ loanTermYears: '1~50년으로 입력해 주세요' })
  })
  it('이사비 포함이면 금액 필수, 끄면 0으로 저장', () => {
    const on = validateForm({ ...EMPTY_FORM, includeMovingCost: true })
    expect(!on.ok && on.errors.movingCost).toBe('이사비를 입력하거나 이사비 포함을 꺼 주세요')
    const off = validateForm({ ...EMPTY_FORM, includeMovingCost: false, movingCost: '300' })
    expect(off.ok && off.values.moving_cost).toBe(0)
  })
})

describe('행 ↔ 폼 ↔ 엔진', () => {
  it('저장된 행을 폼으로 되살리고 다시 검증하면 같은 값', () => {
    const form = formFromRow(ROW)
    const r = validateForm(form)
    // 옛 seed_money·existing_annual_debt 는 저장 값에 넣지 않는다(컬럼 유지, 덮어쓰지 않음)
    const { seed_money: _s, existing_annual_debt: _e, ...rest } = ROW
    expect(r.ok && r.values).toEqual(rest)
  })
  it('행이 없으면 빈 폼(만기 30년·은행 기본)', () => {
    expect(formFromRow(null)).toEqual(EMPTY_FORM)
  })
})

describe('부부합산 소득 폼 (BANB-147, QA I-12·I-14·I-18)', () => {
  it('배우자 칸에 처음 값을 넣으면 합산 체크가 켜진 채로', () => {
    const f = setSpouseIncome({ ...EMPTY_FORM, includeSpouseIncome: false }, '4000')
    expect(f.spouseIncome).toBe('4,000')
    expect(f.includeSpouseIncome).toBe(true)
  })
  it('값이 있는 동안 끈 체크는 고쳐 써도 유지', () => {
    const f = setSpouseIncome({ ...EMPTY_FORM, spouseIncome: '4,000', includeSpouseIncome: false }, '45000')
    expect(f.includeSpouseIncome).toBe(false)
  })
  it('배우자 칸을 비우고 저장하면 null + 체크 기본값(true)', () => {
    const r = validateForm({ ...EMPTY_FORM, annualIncome: '6,000', spouseIncome: '', includeSpouseIncome: false })
    expect(r.ok && [r.values.annual_income, r.values.spouse_income, r.values.include_spouse_income]).toEqual([6000, null, true])
  })
  it('배우자 값·체크 끔 저장 → 다시 불러와도 같음(I-18)', () => {
    const r = validateForm({ ...EMPTY_FORM, annualIncome: '6,000', spouseIncome: '4,000', includeSpouseIncome: false })
    expect(r.ok && [r.values.spouse_income, r.values.include_spouse_income]).toEqual([4000, false])
    const f = formFromRow({ ...ROW, spouse_income: 4000, include_spouse_income: false })
    expect([f.spouseIncome, f.includeSpouseIncome]).toEqual(['4,000', false])
  })
  it('배우자 0 허용, 정수가 아니면 배우자 칸에 문구(I-10)', () => {
    expect(validateForm({ ...EMPTY_FORM, spouseIncome: '0' }).ok).toBe(true)
    const r = validateForm({ ...EMPTY_FORM, spouseIncome: '1.5' })
    expect(!r.ok && r.errors).toEqual({ spouseIncome: '만원 단위 0 이상 정수로 입력해 주세요' })
  })
  it('옛 행(배우자 null)은 빈 칸 + 체크 켬', () => {
    const f = formFromRow({ ...ROW, spouse_income: null, include_spouse_income: false })
    expect([f.spouseIncome, f.includeSpouseIncome]).toEqual(['', true])
  })
})
