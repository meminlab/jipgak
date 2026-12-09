/**
 * 내 자금 화면(BANB-84 S3·S4, BANB-87 A안 "결과 먼저 + 바텀시트 편집", BANB-90 보완 1~8).
 * 스크롤 순서: 요약 카드 → 자산 → 대출 → 소득·대출 조건 → [조건 저장하기] → 고지 → DB 사용량 → 계정(BANB-101).
 * PC(≥768)는 2열: 왼쪽 목록·조건, 오른쪽 요약 카드 고정. 시트는 가운데 모달.
 * - 자산·대출은 시트의 [저장]으로 바로 저장한다(user_assets·user_loans). 자산 행의 체크(매수에 사용)도 바로 저장.
 * - 아래 [조건 저장하기]는 소득·대출 조건 카드(user_profile) 전용.
 * - 요약 카드는 저장된 값으로 계산한다(지도·목록·상세와 같은 입력).
 * - 보유 주택(BANB-148): 자산 행에 체크 대신 계획 표시, 대출 행에 연결 표시, 보유 주택이 있으면 주택 수 선택 잠금,
 *   기타 자산이 있으면 "보유 주택으로 바꾸세요" 1회 안내.
 */
import { ChevronRight, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Banner, Disclaimer, MoneyField, Segmented, Toggle } from '../components/ui'
import type { HouseCount, LenderType } from '../lib/calc/engine'
import {
  ASSET_KIND_LABEL,
  dsrLoans,
  existingLoanRule,
  FUNDS_MAX_ITEMS,
  loanAnnualDsrWon,
  LOAN_KIND_LABEL,
  monthlyWon,
  type AssetKind,
  type ExistingLoanRule,
  type LoanKind,
} from '../lib/calc/funds'
import { disclaimerText } from '../lib/calc/notices'
import { buildPolicy, defaultInterestRatePct, type Policy } from '../lib/calc/policy'
import { dbUsageView } from '../lib/dbUsage'
import { formatManwon } from '../lib/money'
import {
  assetFromRow,
  fundsSummary,
  householdIncome,
  houseStateOf,
  loanFromRow,
  needsIncomeSplitNotice,
  needsOtherAssetNotice,
  type AssetRow,
  type FundsData,
  type FundsSummary,
  type LoanRow,
} from '../lib/myFunds'
import { loadIncomeSplitDismissed, loadOtherAssetDismissed, saveIncomeSplitDismissed, saveOtherAssetDismissed } from '../lib/prefs'
import {
  formatMoneyInput,
  formatRateInput,
  formFromRow,
  setHouseCount,
  setSpouseIncome,
  validateForm,
  type ProfileErrors,
  type ProfileForm,
} from '../lib/profileForm'
import { fetchDbUsage, fetchFunds, fetchPolicyRules, fundsErrorText, saveAsset, saveProfile } from '../lib/repo'
import AccountCard from './funds/AccountCard'
import AssetSheet from './funds/AssetSheet'
import CalcStepsCard from './funds/CalcStepsCard'
import LoanSheet from './funds/LoanSheet'
import SummaryCard from './funds/SummaryCard'

const HOUSE_OPTIONS = [
  { value: 0, label: '무주택' },
  { value: 1, label: '1주택' },
  { value: 2, label: '2주택 이상' },
] as const
const LENDER_OPTIONS = [
  { value: 'bank', label: '은행' },
  { value: 'non_bank', label: '2금융권' },
] as const

type Load =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; policy: Policy | null; defaultRate: number | null }

type Usage =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; usage: { bytes: number; recordedAt: string } | null }

type Save = { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'error'; message: string }

type Sheet = { type: 'asset'; row: AssetRow | null } | { type: 'loan'; row: LoanRow | null; presetAssetId?: number } | null

/** 보유 주택 행 아래 줄: 계획 + (팔 집이면) 매도 대금 받는 때 */
function homeSub(a: AssetRow): string {
  if (a.home_plan !== 'sell') return '계속 보유 · 추가 구입'
  return a.sale_before_closing === false ? '팔고 갈아타기 · 먼저 사고 6개월 안에 매도' : '팔고 갈아타기 · 잔금 전 매도'
}

/** 주택 수 잠금 안내(H-50) */
function houseLockCaption(addOn: boolean, count: number): string {
  const what = count >= 2 ? '2주택 이상' : addOn ? '1주택 보유하며 추가 구입' : '1주택 처분조건부'
  return `보유 주택 자산에서 정해져요 · ${what}`
}

function today(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function rateText(rate: number | null): string {
  if (rate === null) return ''
  return Number.isInteger(rate) ? rate.toFixed(1) : String(rate)
}

function savedLabel(updatedAt: string | undefined): string {
  if (!updatedAt) return '조건 저장 전'
  const d = new Date(updatedAt)
  return `저장됨 ${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`
}

const ceilManwon = (won: number) => Math.ceil(won / 10000)

type Loaded = { state: 'ready'; data: FundsData; policy: Policy | null } | { state: 'error' }

async function loadFunds(): Promise<Loaded> {
  try {
    const [data, rules] = await Promise.all([fetchFunds(), fetchPolicyRules()])
    let policy: Policy | null = null
    try {
      policy = buildPolicy(rules, today())
    } catch {
      policy = null
    }
    return { state: 'ready', data, policy }
  } catch {
    return { state: 'error' }
  }
}

/** DB 사용량: ops_metrics 최신값. 실패해도 내 자금 입력은 그대로 쓸 수 있게 따로 불러온다. */
function DbUsage() {
  const [usage, setUsage] = useState<Usage>({ state: 'loading' })
  useEffect(() => {
    let alive = true
    fetchDbUsage()
      .then((u) => alive && setUsage({ state: 'ready', usage: u }))
      .catch(() => alive && setUsage({ state: 'error' }))
    return () => {
      alive = false
    }
  }, [])

  if (usage.state === 'loading') return null
  if (usage.state === 'error' || usage.usage === null) {
    return (
      <p className="usage-note">
        {usage.state === 'error' ? 'DB 사용량을 불러오지 못했어요.' : 'DB 사용량 기록이 아직 없어요.'}
      </p>
    )
  }
  const v = dbUsageView(usage.usage.bytes, usage.usage.recordedAt)
  return (
    <div className={`usage ${v.level}`}>
      <div className="usage-row">
        <span id="db-usage-label">DB 사용량</span>
        <span>
          <b>{v.mb.toLocaleString('ko-KR')} MB</b> / 500MB
        </span>
      </div>
      <div
        className="usage-bar"
        role="meter"
        aria-labelledby="db-usage-label"
        aria-valuemin={0}
        aria-valuemax={500}
        aria-valuenow={v.mb}
        aria-valuetext={`${v.mb}MB / 500MB`}
      >
        <div style={{ width: `${v.percent}%` }} />
      </div>
      {v.message && (
        <p className="usage-msg" role="status">
          {v.message}
        </p>
      )}
      <p className="usage-note">{v.recordedLabel}</p>
    </div>
  )
}

/** 목록 머리: 제목 + [+ 추가](20건이면 비활성 + "최대 20건까지예요", 보완 7) */
function ListHead({ id, title, sub, count, onAdd }: { id: string; title: string; sub: string; count: number; onAdd: () => void }) {
  const full = count >= FUNDS_MAX_ITEMS
  return (
    <div className="funds-head">
      <h2 id={id}>
        {title} <span className="caption">{sub}</span>
      </h2>
      <div className="funds-add">
        {full && <span className="caption">최대 20건까지예요</span>}
        <button type="button" className="addbtn" onClick={onAdd} disabled={full} aria-label={`${title} 추가`}>
          <Plus aria-hidden size={16} strokeWidth={2} />
          추가
        </button>
      </div>
    </div>
  )
}

function loanSub(row: LoanRow): string {
  const l = loanFromRow(row)
  const parts = [
    ...(l.kind === 'overdraft' && l.creditLimit !== null ? [`한도 ${formatManwon(l.creditLimit)}`] : []),
    `${rateText(l.ratePct)}%`,
    `${l.remainingMonths}개월`,
    `월 ${formatManwon(ceilManwon(monthlyWon(l)))}`,
  ]
  return parts.join(' · ')
}

interface FundsScreenProps {
  userId: string
  /** 로그인한 이메일(계정 카드) */
  email: string | null
  /** [로그아웃] 확인 후 성공했을 때 */
  onSignedOut: () => void
}

export default function FundsScreen({ userId, email, onSignedOut }: FundsScreenProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [funds, setFunds] = useState<FundsData>({ profile: null, assets: [], loans: [] })
  const [form, setForm] = useState<ProfileForm>(() => formFromRow(null))
  const [errors, setErrors] = useState<ProfileErrors>({})
  const [save, setSave] = useState<Save>({ state: 'idle' })
  const [sheet, setSheet] = useState<Sheet>(null)
  /** 자산 행 체크(매수에 사용) 저장 실패 안내 */
  const [rowError, setRowError] = useState<string | null>(null)
  /** 옛 사용자 "부부 합산 나눠 주세요" 안내를 닫았는지(기기 저장, BANB-147) */
  const [splitDismissed, setSplitDismissed] = useState<boolean>(() => loadIncomeSplitDismissed())
  /** "기타 → 보유 주택" 안내를 닫았는지(기기 저장, BANB-148 H-53) */
  const [otherDismissed, setOtherDismissed] = useState<boolean>(() => loadOtherAssetDismissed())

  const apply = useCallback((r: Loaded) => {
    if (r.state === 'ready') {
      setFunds(r.data)
      setForm(formFromRow(r.data.profile))
      setLoad({ state: 'ready', policy: r.policy, defaultRate: r.policy ? defaultInterestRatePct(r.policy) : null })
    } else {
      setLoad({ state: 'error' })
    }
  }, [])

  useEffect(() => {
    let alive = true
    loadFunds().then((r) => alive && apply(r))
    return () => {
      alive = false
    }
  }, [apply])

  const reload = () => {
    setLoad({ state: 'loading' })
    void loadFunds().then(apply)
  }

  const policy = load.state === 'ready' ? load.policy : null
  const rule = useMemo<ExistingLoanRule | null>(() => {
    if (!policy) return null
    try {
      return existingLoanRule(policy)
    } catch {
      return null
    }
  }, [policy])
  const summary = useMemo<FundsSummary | null>(() => {
    if (!policy) return null
    try {
      return fundsSummary(funds, policy)
    } catch {
      return null
    }
  }, [funds, policy])

  const update = (patch: Partial<ProfileForm>) => {
    setForm((f) => ({ ...f, ...patch }))
    const keys = Object.keys(patch) as (keyof ProfileForm)[]
    setErrors((e) => {
      const next = { ...e }
      for (const k of keys) delete next[k]
      return next
    })
    if (save.state !== 'saving') setSave({ state: 'idle' })
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const result = validateForm(form)
    if (!result.ok) {
      setErrors(result.errors)
      setSave({ state: 'idle' })
      return
    }
    setSave({ state: 'saving' })
    try {
      const row = await saveProfile(userId, result.values)
      setForm(formFromRow(row))
      setFunds((f) => ({ ...f, profile: row }))
      setSave({ state: 'saved' })
    } catch {
      setSave({ state: 'error', message: '연결을 확인하고 다시 저장해 주세요. 입력한 값은 그대로 있어요.' })
    }
  }

  /** 자산 행 체크: 바로 저장(실패하면 되돌리고 안내) */
  const toggleUse = async (row: AssetRow) => {
    const next = { ...row, use_for_purchase: !row.use_for_purchase }
    setRowError(null)
    setFunds((f) => ({ ...f, assets: f.assets.map((a) => (a.id === row.id ? next : a)) }))
    try {
      const { id: _id, ...values } = next
      const saved = await saveAsset(row.id, values)
      setFunds((f) => ({ ...f, assets: f.assets.map((a) => (a.id === row.id ? saved : a)) }))
    } catch (e) {
      setFunds((f) => ({ ...f, assets: f.assets.map((a) => (a.id === row.id ? row : a)) }))
      setRowError(fundsErrorText(e))
    }
  }

  const upsert = <T extends { id: number }>(list: T[], row: T) =>
    list.some((x) => x.id === row.id) ? list.map((x) => (x.id === row.id ? row : x)) : [...list, row]

  const usedCount = funds.assets.filter((a) => a.use_for_purchase).length
  const houseState = houseStateOf(funds)
  const homes = funds.assets.filter((a) => a.kind === 'home')
  /** 대출 행 DSR 표시: 팔 집 연결 대출은 매도 시점 규칙(dsrLoans) */
  const loansForDsr = useMemo(() => dsrLoans(funds.assets.map(assetFromRow), funds.loans.map(loanFromRow)), [funds])
  const mergeLoans = (list: LoanRow[], changed: LoanRow[]) =>
    changed.length === 0 ? list : list.map((l) => changed.find((c) => c.id === l.id) ?? l)

  return (
    <section className="screen funds-screen" aria-labelledby="funds-title">
      <header className="appbar">
        <h1 id="funds-title">내 자금</h1>
        {load.state === 'ready' && <span className="caption">{savedLabel(funds.profile?.updated_at)}</span>}
      </header>

      {load.state === 'loading' && (
        <p className="loading" role="status" aria-live="polite">
          내 자금을 불러오는 중이에요…
        </p>
      )}

      {load.state === 'error' && (
        <div className="stack">
          <Banner kind="danger" title="불러오지 못했어요">
            내 자금을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.
          </Banner>
          <button type="button" className="btn secondary" onClick={reload}>
            다시 시도
          </button>
        </div>
      )}

      {load.state === 'ready' && (
        <div className="funds-grid">
          <div className="funds-aside">
            {summary && policy && summary.hasAssets && (
              <CalcStepsCard data={funds} summary={summary} policy={policy} income={householdIncome(funds.profile)} />
            )}
            {summary ? (
              <SummaryCard summary={summary} onAddAsset={() => setSheet({ type: 'asset', row: null })} />
            ) : (
              <Banner kind="danger" title="계산하지 못했어요">
                규제·세율 설정값을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.
              </Banner>
            )}
          </div>

          <div className="funds-main stack">
            <section className="card" aria-labelledby="assets-title">
              <ListHead
                id="assets-title"
                title="자산"
                sub={funds.assets.length > 0 ? `${usedCount}/${funds.assets.length} 매수에 사용` : ''}
                count={funds.assets.length}
                onAdd={() => setSheet({ type: 'asset', row: null })}
              />
              {funds.assets.length === 0 ? (
                <p className="caption funds-empty">아직 자산이 없어요. [+ 추가]로 넣어 주세요.</p>
              ) : (
                <ul className="funds-list">
                  {funds.assets.map((a) => (
                    <li key={a.id} className={`funds-item${a.kind === 'home' || a.use_for_purchase ? '' : ' off'}`}>
                      {a.kind === 'home' ? (
                        // 보유 주택은 "매수에 사용" 대신 계획(H-58)
                        <span className="chk-space" aria-hidden />
                      ) : (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={a.use_for_purchase}
                          aria-label={`${ASSET_KIND_LABEL[a.kind as AssetKind] ?? '기타'} 매수에 사용`}
                          className={`chk${a.use_for_purchase ? ' on' : ''}`}
                          onClick={() => void toggleUse(a)}
                        />
                      )}
                      <button type="button" className="funds-row" onClick={() => setSheet({ type: 'asset', row: a })}>
                        <span className="nm">
                          <b>{ASSET_KIND_LABEL[a.kind as AssetKind] ?? '기타'}</b>
                          {a.kind === 'home' ? (
                            <span className="caption">{homeSub(a)}</span>
                          ) : (
                            !a.use_for_purchase && <span className="caption">매수에 안 씀</span>
                          )}
                        </span>
                        <span className="amt num">{formatManwon(a.amount)}</span>
                        <ChevronRight aria-hidden size={16} strokeWidth={1.75} className="chev" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {rowError && (
                <p className="help error" role="alert">
                  {rowError}
                </p>
              )}
              {needsOtherAssetNotice(funds) && !otherDismissed && (
                <div className="notice-line" role="note">
                  <span>집을 '기타'로 넣으셨다면 '보유 주택'으로 바꾸면 매도 비용·주택 수가 자동으로 반영돼요.</span>
                  <button
                    type="button"
                    className="linkbtn"
                    onClick={() => {
                      saveOtherAssetDismissed()
                      setOtherDismissed(true)
                    }}
                  >
                    닫기
                  </button>
                </div>
              )}
            </section>

            <section className="card" aria-labelledby="loans-title">
              <ListHead
                id="loans-title"
                title="대출"
                sub={funds.loans.length > 0 ? `${funds.loans.length}건` : ''}
                count={funds.loans.length}
                onAdd={() => setSheet({ type: 'loan', row: null })}
              />
              {funds.loans.length === 0 ? (
                <p className="caption funds-empty">대출이 없으면 비워 두세요.</p>
              ) : (
                <ul className="funds-list">
                  {funds.loans.map((row, i) => {
                    const l = loanFromRow(row)
                    const dsr = rule ? ceilManwon(loanAnnualDsrWon(rule, loansForDsr[i])) : null
                    const home = row.asset_id == null ? undefined : homes.find((h) => h.id === row.asset_id)
                    return (
                      <li key={row.id} className="funds-item">
                        <button type="button" className="funds-row" onClick={() => setSheet({ type: 'loan', row })}>
                          <span className="nm">
                            <b>
                              {LOAN_KIND_LABEL[row.kind as LoanKind] ?? '기타'}
                              {home ? (
                                <span className="tag t-gray">{home.home_plan === 'sell' ? '팔 집 대출' : '보유 주택 대출'}</span>
                              ) : (
                                l.repayBeforePurchase && <span className="tag t-gray">매수 전 상환</span>
                              )}
                              {l.monthlyOverrideWon !== null && <span className="tag t-warn">직접 입력</span>}
                            </b>
                            <span className="caption num">{loanSub(row)}</span>
                          </span>
                          <span className="amt num">
                            {formatManwon(l.balance)}
                            {dsr !== null && <small>DSR {dsr === 0 ? '0' : formatManwon(dsr)}</small>}
                          </span>
                          <ChevronRight aria-hidden size={16} strokeWidth={1.75} className="chev" />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <form className="stack" onSubmit={onSubmit} noValidate>
              <div className="card stack">
                <h2 className="card-title">소득·대출 조건</h2>
                <MoneyField
                  label="본인 연소득 (세전)"
                  value={form.annualIncome}
                  onChange={(t) => update({ annualIncome: formatMoneyInput(t) })}
                  error={errors.annualIncome}
                  hint={form.annualIncome === '' && form.spouseIncome === '' ? '비우면 DSR은 계산 불가로 표시돼요' : undefined}
                  placeholder="비워도 돼요"
                />
                {needsIncomeSplitNotice(funds.profile) && !splitDismissed && (
                  <div className="notice-line" role="note">
                    <span>예전에 부부 합산으로 넣으셨다면 본인 몫만 남기고 배우자 칸으로 나눠 주세요.</span>
                    <button
                      type="button"
                      className="linkbtn"
                      onClick={() => {
                        saveIncomeSplitDismissed()
                        setSplitDismissed(true)
                      }}
                    >
                      닫기
                    </button>
                  </div>
                )}
                <MoneyField
                  label="배우자 연소득 (선택)"
                  value={form.spouseIncome}
                  onChange={(t) => {
                    setForm((f) => setSpouseIncome(f, t))
                    setErrors((e) => {
                      const next = { ...e }
                      delete next.spouseIncome
                      return next
                    })
                    if (save.state !== 'saving') setSave({ state: 'idle' })
                  }}
                  error={errors.spouseIncome}
                  placeholder="비워도 돼요"
                />
                {form.spouseIncome !== '' && (
                  <>
                    <Toggle
                      label="배우자 소득 합산 (공동 차주)"
                      checked={form.includeSpouseIncome}
                      onChange={(v) => update({ includeSpouseIncome: v })}
                    />
                    {form.includeSpouseIncome && (
                      <p className="caption">
                        배우자 소득을 합치면 배우자 대출도 대출 목록에 넣어야 정확해요. 부부 합산 인정 여부는 은행마다 달라요.
                      </p>
                    )}
                  </>
                )}
                {/* 보유 주택이 있으면 잠그고 판정값을 보여 준다. 저장된 수동 값은 덮지 않는다(H-50·H-51, Q4 A) */}
                <Segmented<HouseCount>
                  label="우리 가구(본인·배우자) 보유 주택 수"
                  options={HOUSE_OPTIONS}
                  value={houseState ? houseState.houseCount : form.houseCount}
                  disabled={houseState !== null}
                  caption={houseState ? houseLockCaption(houseState.addOnPurchase, houseState.houseCount) : undefined}
                  onChange={(v) => {
                    setForm((f) => setHouseCount(f, v))
                    if (save.state !== 'saving') setSave({ state: 'idle' })
                  }}
                />
                <Toggle
                  label="본인·배우자 모두 집을 가진 적 없음"
                  caption="생애최초 구입 · 무주택일 때만 선택 가능"
                  checked={houseState ? false : form.isFirstTimeBuyer}
                  disabled={houseState !== null || form.houseCount !== 0}
                  onChange={(v) => update({ isFirstTimeBuyer: v })}
                />
                <Segmented<LenderType>
                  label="금융권"
                  options={LENDER_OPTIONS}
                  value={form.lenderType}
                  onChange={(v) => update({ lenderType: v })}
                />
                <div className="grid2">
                  <div className="field">
                    <label htmlFor="rate">금리</label>
                    <div className={`input${errors.interestRate ? ' invalid' : ''}`}>
                      <input
                        id="rate"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder={rateText(load.defaultRate)}
                        value={form.interestRate}
                        onChange={(e) => update({ interestRate: formatRateInput(e.target.value) })}
                        aria-invalid={errors.interestRate ? true : undefined}
                        aria-describedby="rate-help"
                      />
                      <span className="u">%</span>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="term">만기</label>
                    <div className={`input${errors.loanTermYears ? ' invalid' : ''}`}>
                      <input
                        id="term"
                        inputMode="numeric"
                        autoComplete="off"
                        value={form.loanTermYears}
                        onChange={(e) => update({ loanTermYears: e.target.value.replace(/\D/g, '').slice(0, 2) })}
                        aria-invalid={errors.loanTermYears ? true : undefined}
                        aria-describedby="rate-help"
                      />
                      <span className="u">년</span>
                    </div>
                  </div>
                </div>
                <p id="rate-help" className={errors.interestRate || errors.loanTermYears ? 'help error' : 'help'}>
                  {errors.interestRate ??
                    errors.loanTermYears ??
                    (form.interestRate === '' && load.defaultRate !== null
                      ? `비우면 기본값 ${rateText(load.defaultRate)}% (설정값)`
                      : '스트레스 금리는 계산할 때 자동으로 더해요')}
                </p>
                {/* 누를 수 있는 칸처럼 보이지 않게 평문 값(BANB-90 디자인 리뷰 경미 3) */}
                <p className="plain-row">
                  <span className="field-label">상환 방식</span>
                  <span>원리금균등</span>
                </p>
                <Toggle label="이사비 포함" checked={form.includeMovingCost} onChange={(v) => update({ includeMovingCost: v })} />
                {form.includeMovingCost && (
                  <MoneyField
                    label="이사비"
                    inlineLabel="이사비"
                    value={form.movingCost}
                    onChange={(t) => update({ movingCost: formatMoneyInput(t) })}
                    error={errors.movingCost}
                  />
                )}
              </div>

              {save.state === 'saved' && <Banner kind="ok" title="저장했어요" />}
              {save.state === 'error' && (
                <Banner kind="danger" title="저장하지 못했어요">
                  {save.message}
                </Banner>
              )}
              {Object.keys(errors).length > 0 && (
                <p className="help error" role="alert">
                  빨간 칸을 확인해 주세요.
                </p>
              )}

              <button type="submit" className="btn primary" disabled={save.state === 'saving'}>
                {save.state === 'saving' ? '저장하는 중…' : '조건 저장하기'}
              </button>
              <p className="caption">자산·대출은 시트의 [저장]으로 바로 저장돼요. 이 버튼은 소득·대출 조건만 저장해요.</p>

              <Disclaimer>
                {disclaimerText(policy?.regulationDate ?? null)}
                <br />
                전용 85㎡ 초과는 농특세만큼 조금 줄어요.
              </Disclaimer>
            </form>
          </div>
        </div>
      )}

      {load.state !== 'loading' && <DbUsage />}

      {/* 불러오기 실패 때도 로그아웃 수단이 남아 있어야 한다(BANB-101) */}
      {load.state !== 'loading' && <AccountCard email={email} onSignedOut={onSignedOut} />}

      {sheet?.type === 'asset' && (
        <AssetSheet
          row={sheet.row}
          loans={funds.loans}
          onClose={() => setSheet(null)}
          onSaved={(row, changed) => {
            setFunds((f) => ({ ...f, assets: upsert(f.assets, row), loans: mergeLoans(f.loans, changed) }))
            setSheet(null)
          }}
          onAddLoan={(row, changed) => {
            setFunds((f) => ({ ...f, assets: upsert(f.assets, row), loans: mergeLoans(f.loans, changed) }))
            setSheet({ type: 'loan', row: null, presetAssetId: row.id })
          }}
          onDeleted={(id) => {
            // DB 는 on delete set null — 화면 상태도 연결을 끊는다(H-67)
            setFunds((f) => ({
              ...f,
              assets: f.assets.filter((a) => a.id !== id),
              loans: f.loans.map((l) => (l.asset_id === id ? { ...l, asset_id: null } : l)),
            }))
            setSheet(null)
          }}
        />
      )}
      {sheet?.type === 'loan' && (
        <LoanSheet
          row={sheet.row}
          homes={homes}
          presetAssetId={sheet.presetAssetId ?? null}
          rule={rule}
          onClose={() => setSheet(null)}
          onSaved={(row) => {
            setFunds((f) => ({ ...f, loans: upsert(f.loans, row) }))
            setSheet(null)
          }}
          onDeleted={(id) => {
            setFunds((f) => ({ ...f, loans: f.loans.filter((l) => l.id !== id) }))
            setSheet(null)
          }}
        />
      )}
    </section>
  )
}
