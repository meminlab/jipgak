/** 자산 추가·수정 시트(BANB-84 S3, BANB-87 A안): 종류 칩 4개 + 금액 + "매수에 사용". [저장]으로 바로 저장한다. */
import { useState } from 'react'
import { MoneyField, Toggle } from '../../components/ui'
import { ASSET_KIND_LABEL, type AssetKind } from '../../lib/calc/funds'
import { assetFormFromRow, NEW_ASSET, validateAsset, type AssetErrors, type AssetForm } from '../../lib/fundsForm'
import type { AssetRow } from '../../lib/myFunds'
import { formatMoneyInput } from '../../lib/profileForm'
import { deleteAsset, fundsErrorText, saveAsset } from '../../lib/repo'
import FundsSheet, { KindChips, type SheetSave } from './FundsSheet'

const KINDS = (Object.keys(ASSET_KIND_LABEL) as AssetKind[]).map((k) => ({ value: k, label: ASSET_KIND_LABEL[k] }))

interface Props {
  row: AssetRow | null
  onSaved: (row: AssetRow) => void
  onDeleted: (id: number) => void
  onClose: () => void
}

export default function AssetSheet({ row, onSaved, onDeleted, onClose }: Props) {
  const [form, setForm] = useState<AssetForm>(() => (row ? assetFormFromRow(row) : NEW_ASSET))
  const [errors, setErrors] = useState<AssetErrors>({})
  const [save, setSave] = useState<SheetSave>({ state: 'idle' })
  const update = (patch: Partial<AssetForm>) => {
    setForm((f) => ({ ...f, ...patch }))
    if ('amount' in patch) setErrors({})
    if (save.state === 'error') setSave({ state: 'idle' })
  }

  const submit = async () => {
    const r = validateAsset(form)
    if (!r.ok) {
      setErrors(r.errors)
      return
    }
    setSave({ state: 'saving' })
    try {
      onSaved(await saveAsset(row?.id ?? null, r.values))
    } catch (e) {
      setSave({ state: 'error', message: fundsErrorText(e) })
    }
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
        label="금액"
        value={form.amount}
        onChange={(t) => update({ amount: formatMoneyInput(t) })}
        error={errors.amount}
      />
      <Toggle
        label="매수에 사용"
        caption="끄면 가용 현금에서 빼요(순자산에는 들어가요)"
        checked={form.useForPurchase}
        onChange={(useForPurchase) => update({ useForPurchase })}
      />
    </FundsSheet>
  )
}
