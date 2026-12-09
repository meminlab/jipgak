/**
 * 대출 추가·수정 시트(BANB-84 S3, BANB-87 A안 A-2 + BANB-90 보완 5·6).
 * 종류 칩 5개를 고르면 칸이 바뀐다: 마이너스통장 = 사용액 + 약정 한도, 전세대출 = "1주택·수도권·규제지역" 토글.
 * 월 상환액은 자동 계산하고, 고치면 "직접 입력" 배지 + "자동값으로 되돌리기"(직접 입력 값은 잔액·금리·기간을 바꿔도 유지).
 * 보유 주택(BANB-148): 보유 주택이 있으면 "담보로 잡힌 보유 주택" 칩. 팔 집에 연결하면 "매수 전 상환"은 숨기고
 *   (매도 대금으로 갚음) DSR 반영액은 매도 대금 받는 때에 따라 0 / 반영으로 미리 보여 준다.
 */
import { useId, useMemo, useState } from 'react'
import { MoneyField, Segmented, Toggle } from '../../components/ui'
import { Info } from 'lucide-react'
import {
  dsrIgnoresMonthly,
  dsrMethodText,
  loanAnnualDsrWon,
  LOAN_KIND_LABEL,
  needsManualMonthlyHint,
  REPAYMENT_LABEL,
  type ExistingLoanRule,
  type LoanKind,
  type Repayment,
} from '../../lib/calc/funds'
import { loanFormFromRow, NEW_LOAN, previewAutoMonthlyWon, validateLoan, type LoanErrors, type LoanForm } from '../../lib/fundsForm'
import { formatManwon } from '../../lib/money'
import { loanFromRow, type AssetRow, type LoanRow } from '../../lib/myFunds'
import { formatMoneyInput, formatRateInput } from '../../lib/profileForm'
import { deleteLoan, fundsErrorText, saveLoan } from '../../lib/repo'
import FundsSheet, { KindChips, type SheetSave } from './FundsSheet'

const KINDS = (Object.keys(LOAN_KIND_LABEL) as LoanKind[]).map((k) => ({ value: k, label: LOAN_KIND_LABEL[k] }))
const REPAYMENTS = (Object.keys(REPAYMENT_LABEL) as Repayment[]).map((k) => ({ value: k, label: REPAYMENT_LABEL[k] }))

const ceilManwon = (won: number) => Math.ceil(won / 10000)

interface Props {
  row: LoanRow | null
  /** 보유 주택 자산(연결 선택지). 없으면 연결 칸을 숨긴다 */
  homes: AssetRow[]
  /** 새 대출을 이 보유 주택에 연결한 채로 연다(보유 주택 시트의 "이 집 대출 새로 추가") */
  presetAssetId?: number | null
  /** dsr.existing_loan 설정값(못 읽었으면 null → DSR 반영액 미리보기만 숨김) */
  rule: ExistingLoanRule | null
  onSaved: (row: LoanRow) => void
  onDeleted: (id: number) => void
  onClose: () => void
}

function homeLabel(h: AssetRow): string {
  const plan = h.home_plan === 'keep' ? '계속 보유' : h.sale_before_closing === false ? '먼저 사고 팔 집' : '팔 집'
  return `${plan} ${formatManwon(h.amount)}`
}

export default function LoanSheet({ row, homes, presetAssetId = null, rule, onSaved, onDeleted, onClose }: Props) {
  const rateId = useId()
  const monthsId = useId()
  const monthlyId = useId()
  const [form, setForm] = useState<LoanForm>(() => (row ? loanFormFromRow(row) : { ...NEW_LOAN, assetId: presetAssetId }))
  const linkedHome = homes.find((h) => h.id === form.assetId) ?? null
  /** 팔 집에 연결: 잔금 전 매도 = DSR 0, 먼저 사고 = DSR 반영(매수 전 상환과 관계없음) */
  const sellLink = linkedHome && linkedHome.home_plan === 'sell' ? (linkedHome.sale_before_closing === false ? 'later' : 'now') : null
  const [errors, setErrors] = useState<LoanErrors>({})
  const [save, setSave] = useState<SheetSave>({ state: 'idle' })

  const update = (patch: Partial<LoanForm>, clear: (keyof LoanErrors)[] = []) => {
    setForm((f) => ({ ...f, ...patch }))
    if (clear.length > 0)
      setErrors((e) => {
        const next = { ...e }
        for (const k of clear) delete next[k]
        return next
      })
    if (save.state === 'error') setSave({ state: 'idle' })
  }

  const autoWon = previewAutoMonthlyWon(form)
  const monthlyText = form.monthlyManual ? form.monthly : autoWon === null ? '' : ceilManwon(autoWon).toLocaleString('ko-KR')
  const isOverdraft = form.kind === 'overdraft'

  // DSR 반영액 미리보기(입력이 맞을 때만)
  const dsrPreview = useMemo(() => {
    if (!rule) return null
    const r = validateLoan(form)
    if (!r.ok) return null
    const l = loanFromRow({ id: 0, ...r.values })
    if (sellLink) l.repayBeforePurchase = sellLink === 'now'
    return ceilManwon(loanAnnualDsrWon(rule, l))
  }, [form, rule, sellLink])

  const submit = async () => {
    const r = validateLoan(form)
    if (!r.ok) {
      setErrors(r.errors)
      return
    }
    setSave({ state: 'saving' })
    try {
      onSaved(await saveLoan(row?.id ?? null, r.values))
    } catch (e) {
      setSave({ state: 'error', message: fundsErrorText(e) })
    }
  }

  const remove = async () => {
    if (!row) return
    setSave({ state: 'saving' })
    try {
      await deleteLoan(row.id)
      onDeleted(row.id)
    } catch (e) {
      setSave({ state: 'error', message: fundsErrorText(e) })
    }
  }

  return (
    <FundsSheet
      title={row ? '대출 수정' : '대출 추가'}
      canDelete={row !== null}
      what="이 대출"
      save={save}
      onSubmit={() => void submit()}
      onDelete={() => void remove()}
      onClose={onClose}
    >
      <KindChips label="종류" options={KINDS} value={form.kind} onChange={(kind) => update({ kind }, ['balance', 'creditLimit'])} />

      <div className={isOverdraft ? 'grid2' : undefined}>
        <MoneyField
          label={isOverdraft ? '사용액' : '잔액'}
          value={form.balance}
          onChange={(t) => update({ balance: formatMoneyInput(t) }, ['balance'])}
          error={errors.balance}
        />
        {isOverdraft && (
          <MoneyField
            label="약정 한도"
            value={form.creditLimit}
            onChange={(t) => update({ creditLimit: formatMoneyInput(t) }, ['creditLimit', 'balance'])}
            error={errors.creditLimit}
          />
        )}
      </div>
      {isOverdraft && <p className="help">DSR은 사용액이 아니라 한도로 계산해요</p>}

      <div className="grid2">
        <div className="field">
          <label htmlFor={rateId}>금리</label>
          <div className={`input${errors.rate ? ' invalid' : ''}`}>
            <input
              id={rateId}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.0"
              value={form.rate}
              onChange={(e) => update({ rate: formatRateInput(e.target.value) }, ['rate'])}
              aria-invalid={errors.rate ? true : undefined}
              aria-describedby={`${rateId}-help`}
            />
            <span className="u">%</span>
          </div>
          <p id={`${rateId}-help`} className={errors.rate ? 'help error' : 'help'}>
            {errors.rate ?? '연 0~20%'}
          </p>
        </div>
        <div className="field">
          <label htmlFor={monthsId}>남은 기간</label>
          <div className={`input${errors.months ? ' invalid' : ''}`}>
            <input
              id={monthsId}
              inputMode="numeric"
              autoComplete="off"
              placeholder="0"
              value={form.months}
              onChange={(e) => update({ months: e.target.value.replace(/\D/g, '').slice(0, 3) }, ['months'])}
              aria-invalid={errors.months ? true : undefined}
              aria-describedby={`${monthsId}-help`}
            />
            <span className="u">개월</span>
          </div>
          <p id={`${monthsId}-help`} className={errors.months ? 'help error' : 'help'}>
            {errors.months ?? '1~600개월'}
          </p>
        </div>
      </div>

      <Segmented<Repayment> label="상환 방식" options={REPAYMENTS} value={form.repayment} onChange={(repayment) => update({ repayment })} />

      <div className="field">
        <label htmlFor={monthlyId}>
          월 상환액
          {form.monthlyManual && <span className="tag t-warn">직접 입력</span>}
        </label>
        <div className={`input${errors.monthly ? ' invalid' : ''}`}>
          <input
            id={monthlyId}
            inputMode="numeric"
            autoComplete="off"
            placeholder="자동 계산"
            value={monthlyText}
            onChange={(e) => update({ monthlyManual: true, monthly: formatMoneyInput(e.target.value) }, ['monthly'])}
            aria-invalid={errors.monthly ? true : undefined}
            aria-describedby={`${monthlyId}-help`}
          />
          <span className="u">만원</span>
        </div>
        <p id={`${monthlyId}-help`} className={errors.monthly ? 'help error' : 'help'}>
          {errors.monthly ??
            (form.monthlyManual ? (
              <>
                자동 계산 {autoWon === null ? '—' : formatManwon(ceilManwon(autoWon))}
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => update({ monthlyManual: false, monthly: '', loadedMonthlyWon: null }, ['monthly'])}
                >
                  자동값으로 되돌리기
                </button>
              </>
            ) : (
              '잔액·금리·기간으로 자동 계산해요. 고치면 직접 입력이 돼요'
            ))}
        </p>
        {/* 마통은 사용액 아래 한 줄만 남긴다(BANB-90 디자인 리뷰 경미 1) */}
        {dsrIgnoresMonthly(form.kind) && !isOverdraft && <p className="help">DSR은 잔액(한도) 기준으로 따로 계산해요</p>}
      </div>
      {needsManualMonthlyHint(form) && (
        <p className="warnline">실제 반영액은 금융기관마다 달라요. 월 원리금을 직접 넣어 주세요</p>
      )}

      {homes.length > 0 && (
        <KindChips<string>
          label="담보로 잡힌 보유 주택"
          options={[{ value: '', label: '없음' }, ...homes.map((h) => ({ value: String(h.id), label: homeLabel(h) }))]}
          value={form.assetId === null ? '' : String(form.assetId)}
          onChange={(v) => update({ assetId: v === '' ? null : Number(v) })}
        />
      )}
      {sellLink ? (
        <p className="help">
          {sellLink === 'now'
            ? '팔 집 대출이라 매도 대금으로 갚아요. 가용 현금은 매도 순수령액에서 계산하고 DSR에선 빼요'
            : '먼저 사고 나중에 파는 집 대출이라 잔금 때 남아 있어요. DSR에 넣고, 가용 현금에선 빼지 않아요'}
        </p>
      ) : (
        <Toggle
          label="매수 전 상환"
          caption="켜면 가용 현금에서 빼고 DSR에선 제외해요"
          checked={form.repayBeforePurchase}
          onChange={(repayBeforePurchase) => update({ repayBeforePurchase })}
        />
      )}
      {form.kind === 'jeonse' && (
        <Toggle
          label="1주택 보유 중 수도권·규제지역 전세대출"
          caption="켜면 이자를 DSR에 넣어요"
          checked={form.jeonseRegulated}
          onChange={(jeonseRegulated) => update({ jeonseRegulated })}
        />
      )}

      {/* 시안대로 warn-50 안내 줄 + 계산 방식(BANB-90 디자인 리뷰 경미 2) */}
      {dsrPreview !== null && rule && (
        <p className="warnline num" role="status">
          <Info aria-hidden size={16} strokeWidth={2} />
          <span>
            DSR 반영 연 <b>{dsrPreview === 0 ? '0원' : formatManwon(dsrPreview)}</b>
            <br />
            {sellLink === 'now'
              ? '팔 집 대출이라 DSR에 넣지 않아요'
              : dsrMethodText(rule, { ...form, repayBeforePurchase: sellLink === 'later' ? false : form.repayBeforePurchase, remainingMonths: Number(form.months) || 0 })}
          </span>
        </p>
      )}
    </FundsSheet>
  )
}
