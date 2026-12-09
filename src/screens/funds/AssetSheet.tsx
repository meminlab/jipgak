/**
 * 자산 추가·수정 시트(BANB-84 S3, BANB-87 A안): 종류 칩 + 금액 + "매수에 사용". [저장]으로 바로 저장한다.
 * 보유 주택(BANB-148): 시세 / 계획(팔고 갈아타기·계속 보유, 설명 같이) / 이 집 담보 대출 연결(기존 고르기·새로 추가) /
 *   기타 매도 비용·매도 대금 받는 때(팔고 갈아타기만). "매수에 사용"은 보이지 않는다(계획으로 대신).
 */
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { MoneyField, Toggle } from '../../components/ui'
import { ASSET_KIND_LABEL, HOME_PLAN_LABEL, LOAN_KIND_LABEL, type AssetKind, type HomePlan, type LoanKind } from '../../lib/calc/funds'
import { assetFormFromRow, NEW_ASSET, validateAsset, type AssetErrors, type AssetForm } from '../../lib/fundsForm'
import { formatManwon } from '../../lib/money'
import type { AssetRow, LoanRow } from '../../lib/myFunds'
import { formatMoneyInput } from '../../lib/profileForm'
import { deleteAsset, fundsErrorText, linkLoansToHome, saveAsset } from '../../lib/repo'
import FundsSheet, { KindChips, type SheetSave } from './FundsSheet'

const KINDS = (Object.keys(ASSET_KIND_LABEL) as AssetKind[]).map((k) => ({ value: k, label: ASSET_KIND_LABEL[k] }))

/** 계획 선택지 설명(12-09 클라이언트 답: 오해 없게 두 설명을 항상 같이 보임, H-56b) */
const PLAN_OPTIONS: { value: HomePlan; label: string; desc: string }[] = [
  { value: 'sell', label: HOME_PLAN_LABEL.sell, desc: '새 집 대출 실행 후 6개월 안에 이 집을 파는 약정 → 무주택과 같은 비율로 대출 가능' },
  { value: 'keep', label: HOME_PLAN_LABEL.keep, desc: '이 집을 팔지 않고 한 채 더 사요 → 수도권·규제지역은 주택담보대출 불가, 조정지역 취득세 8%' },
]

/** 매도 대금 받는 때(H-56c): 기본 = 잔금 전 */
const TIMING_OPTIONS: { value: boolean; label: string; desc: string }[] = [
  { value: true, label: '잔금 전에 판다(기본)', desc: '매도 순수령액을 가용 현금에 넣고, 이 집 대출은 DSR에서 빼요' },
  {
    value: false,
    label: '먼저 사고 6개월 안에 판다',
    desc: '잔금 때는 매도 대금이 없어 가용 현금에 넣지 않고, 이 집 대출은 DSR에 넣어요',
  },
]

function OptionCards<T extends string | boolean>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string; desc: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      <div className="plan-opts" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className={value === o.value ? 'plan-opt on' : 'plan-opt'}
            onClick={() => onChange(o.value)}
          >
            <b>{o.label}</b>
            <span>{o.desc}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}

interface Props {
  row: AssetRow | null
  /** 지금 대출 목록(보유 주택 "이 집 담보 대출 연결"에 씀) */
  loans: LoanRow[]
  onSaved: (row: AssetRow, changedLoans: LoanRow[]) => void
  onDeleted: (id: number) => void
  /** 보유 주택을 저장한 뒤 이 집에 연결할 새 대출 시트를 연다 */
  onAddLoan: (row: AssetRow, changedLoans: LoanRow[]) => void
  onClose: () => void
}

function loanLabel(l: LoanRow): string {
  return `${LOAN_KIND_LABEL[l.kind as LoanKind] ?? '기타'} ${formatManwon(l.balance)}`
}

export default function AssetSheet({ row, loans, onSaved, onDeleted, onAddLoan, onClose }: Props) {
  const [form, setForm] = useState<AssetForm>(() => (row ? assetFormFromRow(row) : NEW_ASSET))
  const [errors, setErrors] = useState<AssetErrors>({})
  const [save, setSave] = useState<SheetSave>({ state: 'idle' })
  /** 이 집에 연결할 대출 id(처음엔 지금 연결된 것) */
  const [linked, setLinked] = useState<Set<number>>(
    () => new Set(row ? loans.filter((l) => l.asset_id === row.id).map((l) => l.id) : []),
  )
  const isHome = form.kind === 'home'
  const isSell = isHome && form.homePlan === 'sell'

  const update = (patch: Partial<AssetForm>) => {
    setForm((f) => ({ ...f, ...patch }))
    if ('amount' in patch || 'sellExtraCost' in patch) setErrors({})
    if (save.state === 'error') setSave({ state: 'idle' })
  }

  const toggleLink = (id: number) =>
    setLinked((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  /** 자산 저장 + (보유 주택이면) 대출 연결 반영. 실패하면 null */
  const persist = async (): Promise<{ saved: AssetRow; changed: LoanRow[] } | null> => {
    const r = validateAsset(form)
    if (!r.ok) {
      setErrors(r.errors)
      return null
    }
    setSave({ state: 'saving' })
    try {
      const saved = await saveAsset(row?.id ?? null, r.values)
      let changed: LoanRow[] = []
      if (saved.kind === 'home') {
        const link = loans.filter((l) => linked.has(l.id) && l.asset_id !== saved.id).map((l) => l.id)
        const unlink = loans.filter((l) => !linked.has(l.id) && l.asset_id === saved.id).map((l) => l.id)
        changed = await linkLoansToHome(saved.id, link, unlink)
      } else if (row) {
        // home 에서 다른 종류로 바꾸면 DB 가 연결을 끊는다 — 화면 상태도 맞춘다
        changed = loans.filter((l) => l.asset_id === row.id).map((l) => ({ ...l, asset_id: null }))
      }
      return { saved, changed }
    } catch (e) {
      setSave({ state: 'error', message: fundsErrorText(e) })
      return null
    }
  }

  const submit = async () => {
    const r = await persist()
    if (r) onSaved(r.saved, r.changed)
  }

  const addLoan = async () => {
    const r = await persist()
    if (r) onAddLoan(r.saved, r.changed)
  }

  const remove = async () => {
    if (!row) return
    setSave({ state: 'saving' })
    try {
      await deleteAsset(row.id)
      onDeleted(row.id)
    } catch (e) {
      setSave({ state: 'error', message: fundsErrorText(e) })
    }
  }

  return (
    <FundsSheet
      title={row ? '자산 수정' : '자산 추가'}
      canDelete={row !== null}
      what="이 자산"
      save={save}
      onSubmit={() => void submit()}
      onDelete={() => void remove()}
      onClose={onClose}
    >
      <KindChips label="종류" options={KINDS} value={form.kind} onChange={(kind) => update({ kind })} />
      <MoneyField
        label={isHome ? '시세' : '금액'}
        value={form.amount}
        onChange={(t) => update({ amount: formatMoneyInput(t) })}
        error={errors.amount}
        hint={isHome ? '지금 팔면 받을 수 있는 금액을 직접 넣어 주세요' : undefined}
      />

      {!isHome && (
        <Toggle
          label="매수에 사용"
          caption="끄면 가용 현금에서 빼요(순자산에는 들어가요)"
          checked={form.useForPurchase}
          onChange={(useForPurchase) => update({ useForPurchase })}
        />
      )}

      {isHome && (
        <>
          <OptionCards<HomePlan> label="계획" options={PLAN_OPTIONS} value={form.homePlan} onChange={(homePlan) => update({ homePlan })} />

          <fieldset className="field">
            <legend>이 집 담보 대출 연결</legend>
            {loans.length === 0 ? (
              <p className="caption">대출 목록이 비어 있어요. 아래에서 새로 추가할 수 있어요.</p>
            ) : (
              <ul className="link-list">
                {loans.map((l) => {
                  const other = l.asset_id != null && l.asset_id !== row?.id && !linked.has(l.id)
                  return (
                    <li key={l.id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={linked.has(l.id)}
                        className={`link-row${linked.has(l.id) ? ' on' : ''}`}
                        onClick={() => toggleLink(l.id)}
                      >
                        <span className={`chk${linked.has(l.id) ? ' on' : ''}`} aria-hidden />
                        <span className="num">{loanLabel(l)}</span>
                        {other && <span className="caption">다른 집에 연결됨</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <button type="button" className="addbtn" onClick={() => void addLoan()} disabled={save.state === 'saving'}>
              <Plus aria-hidden size={16} strokeWidth={2} />이 집 대출 새로 추가
            </button>
            <p className="help">연결한 대출은 {isSell ? '매도 대금으로 갚는 것으로 계산해요' : '지금 규칙대로 DSR에 넣어요'}</p>
          </fieldset>

          {isSell && (
            <>
              <MoneyField
                label="기타 매도 비용 (선택)"
                value={form.sellExtraCost}
                onChange={(t) => update({ sellExtraCost: formatMoneyInput(t) })}
                error={errors.sellExtraCost}
                placeholder="비워도 돼요"
                hint="1세대 1주택 비과세 여부·양도세는 세무사·홈택스 모의계산으로 확인 후 '기타 매도 비용'에 넣어 주세요."
              />
              <OptionCards<boolean>
                label="매도 대금 받는 때"
                options={TIMING_OPTIONS}
                value={form.saleBeforeClosing}
                onChange={(saleBeforeClosing) => update({ saleBeforeClosing })}
              />
            </>
          )}
        </>
      )}
    </FundsSheet>
  )
}
