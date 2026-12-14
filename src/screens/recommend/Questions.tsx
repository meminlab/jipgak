/**
 * 추천 질문 3단계(시안 BANB-125 ③·④·⑤) — 탭 위를 덮는 전체 화면.
 *   1/3 거르기: 평형 칩(여러 개) + 세대수 칩(하나, BANB-138) + 금액 범위(지도와 같은 슬라이더 + "내 예산까지"·"내 예산의 70%부터" 칩, BANB-149)
 *   2/3 출퇴근(선택): 사람 카드(최대 2명) · 대중교통/자차 · 근무지(역 또는 구·동)
 *   3/3 중요한 순서(선택): 누른 순서대로 번호, 손잡이로 순서 바꾸기, 선호 지역 구 칩(최대 MAX_REGIONS)
 * 아래 고정 [이전][다음 · 후보 N개]. 마지막은 [결과 보기 N개]. 건너뛰기 = 지금까지 고른 것으로 바로 결과.
 */
import { BusFront, CarFront, Check, ChevronLeft, ChevronRight, GripVertical, Info, Plus, X, ChartColumn } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import RangeSlider from '../../components/RangeSlider'
import { BUCKETS, type PriceUpper } from '../../lib/map/filter'
import { posToPrice, PRICE_SCALE, PRICE_TICKS, priceLowerText, priceRangeText, priceToPos, priceUpperText } from '../../lib/map/range'
import type { SidoGroup } from '../../lib/map/regions'
import { formatManwon } from '../../lib/money'
import {
  activeCommuters,
  budgetFloorLabel,
  HOUSEHOLD_MIN_OPTIONS,
  MAX_COMMUTERS,
  MAX_REGIONS,
  pickPref,
  PREF_KEYS,
  PREF_LABEL,
  settingsPriceError,
  toggleRegion,
  WHO_LABEL,
  type Commuter,
  type PrefKey,
  type RecommendSettings,
  type StationOption,
  type Who,
} from '../../lib/recommend/settings'
import RegionSheet from './RegionSheet'
import { useReorder } from './useReorder'
import WorkplaceSheet, { WorkplaceText } from './WorkplaceSheet'

export interface GeoData {
  stations: Map<string, StationOption>
  stationList: StationOption[]
  adjacency: Record<string, string[]>
  groups: SidoGroup[]
  /** 시군구 코드 → "서울 강남구" / 구 이름 */
  place: Map<string, { sido: string; name: string }>
}

interface Props {
  initial: RecommendSettings
  /** 가용 현금(만원). 내 자금이 없으면 null → "내 예산까지" 칩을 켤 수 없음(저장값은 그대로, 적용만 빠짐) */
  seedMoney: number | null
  /** "내 예산의 70%부터" 칩 값(만원, budgetFloor). null 이면 칩 숨김 */
  budgetFloor: number | null
  /** 열 때 그 항목으로 스크롤("금액 범위 바꾸기") */
  focus?: 'price'
  geo: GeoData | null
  /** 거르기만 적용한 후보 수(디바운스는 부모가) */
  countOf: (s: RecommendSettings) => Promise<number>
  onOpenConditions: () => void
  onClose: () => void
  onDone: (s: RecommendSettings) => void
}

const STEP_TITLE = ['거르기', '출퇴근 (선택)', '중요한 순서 (선택)']
const PREF_SUB: Record<Exclude<PrefKey, 'commute' | 'region'>, string> = {
  station: '가까운 역까지 걸어서 몇 분인지',
  school: '초등학교 거리 · 1km 안 학원 수',
}

export default function Questions({ initial, seedMoney, budgetFloor, focus, geo, countOf, onOpenConditions, onClose, onDone }: Props) {
  const [step, setStep] = useState(0)
  const [s, setS] = useState<RecommendSettings>(() => ({
    ...initial,
    // 처음이면 "나" 카드 하나를 열어 둔다
    commuters: initial.commuters.length ? initial.commuters : [{ who: 'me', mode: 'transit', work: null }],
  }))
  const [count, setCount] = useState<number | null | 'error'>(null)
  const [picking, setPicking] = useState<Who | null>(null)
  const [regionSheet, setRegionSheet] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const budgetOk = seedMoney !== null
  const priceError = settingsPriceError(s)
  /** "내 예산까지"를 켠 동안 상한 슬라이더 값을 기억했다가 끄면 되돌린다(지도 시트와 같음) */
  const [keptUpper, setKeptUpper] = useState<number | null>(typeof initial.priceMax === 'number' ? initial.priceMax : null)
  const priceRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (focus === 'price') priceRef.current?.scrollIntoView({ block: 'start' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 열 때 한 번
  }, [])

  // 후보 수: 평형·세대수·금액 범위가 바뀔 때만 다시 센다(하한 > 상한이면 세지 않음)
  const countKey = `${s.buckets.join(',')}|${s.minHouseholds}|${s.priceMin}|${s.priceMax === 'budget' ? `budget:${budgetOk}` : s.priceMax}`
  useEffect(() => {
    let alive = true
    const id = window.setTimeout(() => {
      if (priceError) {
        setCount('error')
        return
      }
      setCount(null)
      countOf(s)
        .then((n) => alive && setCount(n))
        .catch(() => alive && setCount('error'))
    }, 250)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- countKey 가 평형·세대수·예산을 담는다
  }, [countKey])

  // 뒤로 가기(브라우저·안드로이드)로 닫기. 열 때 기록을 하나 쌓고, 닫거나 끝낼 때 그 기록을 되돌린다
  const finished = useRef(false)
  useEffect(() => {
    window.history.pushState({ jipgakRecommendQ: true }, '')
    const onPop = () => {
      if (!finished.current) onClose()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [onClose])
  const close = () => window.history.back()
  const finish = (next: RecommendSettings) => {
    finished.current = true
    onDone(next)
    if ((window.history.state as { jipgakRecommendQ?: boolean } | null)?.jipgakRecommendQ) window.history.back()
  }
  useEffect(() => {
    if (!note) return
    const id = window.setTimeout(() => setNote(null), 2500)
    return () => window.clearTimeout(id)
  }, [note])
  const done = () => {
    if (priceError) {
      setStep(0)
      return
    }
    finish({ ...s, commuters: s.commuters.filter((c) => c.work !== null) })
  }

  // ---- 금액(지도 상세 필터와 같은 규칙: lib/map/range) ----
  /** 화면에서 "내 예산까지"가 켜진 것으로 보이나. 내 자금이 없으면 저장값이 'budget' 이어도 적용되지 않으므로 꺼진 것으로 보인다 */
  const budgetOn = s.priceMax === 'budget' && budgetOk
  const upperNum = typeof s.priceMax === 'number' ? s.priceMax : s.priceMax === 'budget' && budgetOk ? keptUpper : null
  const pricePos = priceToPos(s.priceMin, upperNum)
  const setPrice = (min: number | null, max: PriceUpper) => setS((cur) => ({ ...cur, priceMin: min, priceMax: max }))
  const onSlide = (p: { lo: number; hi: number }) => {
    const v = posToPrice(p)
    if (budgetOn) setPrice(v.min, 'budget')
    else setPrice(v.min, v.max)
  }
  const toggleBudget = () => {
    if (budgetOn) setPrice(s.priceMin, keptUpper)
    else {
      setKeptUpper(typeof s.priceMax === 'number' ? s.priceMax : null)
      setPrice(s.priceMin, 'budget')
    }
  }
  const floorOn = budgetFloor !== null && s.priceMin === budgetFloor

  const countText = count === null ? '…' : count === 'error' ? '' : `${count.toLocaleString('ko-KR')}개`
  const last = step === 2

  return createPortal(
    <div className="rq" role="dialog" aria-modal="true" aria-label="추천 조건 고르기">
      <div className="rq-inner">
        <div className="rq-top">
          <button type="button" className="iconbtn" onClick={step === 0 ? close : () => setStep(step - 1)} aria-label={step === 0 ? '닫기' : '이전 질문'}>
            {step === 0 ? <X aria-hidden size={22} strokeWidth={1.75} /> : <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />}
          </button>
          <button type="button" className="btn text rq-skip" onClick={done}>
            건너뛰기
          </button>
        </div>
        <div className="rq-progress" aria-hidden>
          {[0, 1, 2].map((i) => (
            <i key={i} className={i <= step ? 'on' : undefined} />
          ))}
        </div>
        <p className="rq-step num">
          {step + 1}/3 · {STEP_TITLE[step]}
        </p>

        {step === 0 && (
          <section className="rq-body">
            <h2>어떤 단지만 볼까요?</h2>
            <p className="rq-lead">여기서 고른 조건 밖의 단지는 결과에 나오지 않아요.</p>
            <div className="rq-sec">
              <h3>평형</h3>
              <span className="caption">여러 개 고를 수 있어요</span>
            </div>
            <div className="rq-chips" role="group" aria-label="평형">
              {BUCKETS.map((b) => {
                const on = s.buckets.includes(b.key)
                return (
                  <button
                    key={b.key}
                    type="button"
                    className={on ? 'rq-chip on' : 'rq-chip'}
                    aria-pressed={on}
                    onClick={() => setS({ ...s, buckets: on ? s.buckets.filter((k) => k !== b.key) : [...s.buckets, b.key] })}
                  >
                    {on && <Check aria-hidden size={16} strokeWidth={2.25} />}
                    {b.pyeong}
                  </button>
                )
              })}
            </div>
            <p className="caption rq-hint">안 고르면 모든 평형을 봐요.</p>
            <div className="rq-sec">
              <h3 id="rq-hh">세대수</h3>
              <span className="caption">고른 세대수 이상만 봐요</span>
            </div>
            <div className="rq-chips" role="radiogroup" aria-labelledby="rq-hh">
              {HOUSEHOLD_MIN_OPTIONS.map((v) => {
                const on = s.minHouseholds === v
                return (
                  <button key={v} type="button" role="radio" aria-checked={on} className={on ? 'rq-chip on' : 'rq-chip'} onClick={() => setS({ ...s, minHouseholds: v })}>
                    {on && <Check aria-hidden size={16} strokeWidth={2.25} />}
                    {v === 0 ? '제한 없음' : v.toLocaleString('ko-KR')}
                  </button>
                )
              })}
            </div>
            {s.minHouseholds > 0 && <p className="caption rq-hint">세대수를 모르는 단지는 빠져요.</p>}
            <div className="rq-sec" ref={priceRef}>
              <h3 id="rq-price">금액</h3>
              <span className="caption">최근 실거래가 기준</span>
            </div>
            <p className={`rq-price-sum num${s.priceMin !== null || upperNum !== null || budgetOn ? ' on' : ''}`} aria-live="polite">
              {priceRangeText(s.priceMin, upperNum, budgetOn)}
            </p>
            <RangeSlider
              label="금액"
              scale={PRICE_SCALE}
              value={pricePos}
              onChange={onSlide}
              ticks={PRICE_TICKS}
              upperDisabled={budgetOn}
              valueText={(p, t) => (t === 'lo' ? priceLowerText(p) : budgetOn ? '내 예산까지' : priceUpperText(p))}
            />
            <div className="rq-chips rq-price-chips" role="group" aria-labelledby="rq-price">
              <button type="button" className={budgetOn ? 'rq-chip on' : 'rq-chip'} aria-pressed={budgetOn} disabled={!budgetOk} onClick={toggleBudget}>
                {budgetOn && <Check aria-hidden size={16} strokeWidth={2.25} />}내 예산까지
              </button>
              {budgetFloor !== null && (
                <span className="rq-chip-wrap">
                  <button
                    type="button"
                    className={floorOn ? 'rq-chip on' : 'rq-chip'}
                    aria-pressed={floorOn}
                    aria-describedby="rq-floor-now"
                    onClick={() => setPrice(floorOn ? null : budgetFloor, s.priceMax)}
                  >
                    {floorOn && <Check aria-hidden size={16} strokeWidth={2.25} />}내 예산의 70%부터
                  </button>
                  <span id="rq-floor-now" className="caption num">
                    {budgetFloorLabel(budgetFloor)}
                  </span>
                </span>
              )}
            </div>
            {priceError && (
              <p className="help error rq-hint" role="alert">
                {priceError}
              </p>
            )}
            {budgetOk ? (
              <p className="caption rq-hint num">
                내 예산 = 가용 현금 <b>{formatManwon(seedMoney)}</b> 기준 · 지도 "내 예산까지"와 같은 계산(규제 반영)
              </p>
            ) : (
              <p className="caption rq-hint">
                내 자금을 넣으면 "내 예산까지"를 켤 수 있어요 ·{' '}
                <button type="button" className="linkbtn brand" onClick={onOpenConditions}>
                  내 자금 입력 ›
                </button>
              </p>
            )}
          </section>
        )}

        {step === 1 && (
          <section className="rq-body">
            <h2>누가 어디로 출퇴근하나요?</h2>
            <p className="rq-lead">근무지와 같은 구, 붙어 있는 구 순으로 봐요. 두 사람이면 둘 다 무리 없는 곳을 앞에 둬요.</p>
            {s.commuters.map((c, i) => (
              <CommuterCard
                key={c.who}
                c={c}
                geo={geo}
                onMode={(mode) => setS({ ...s, commuters: s.commuters.map((x, j) => (j === i ? { ...x, mode } : x)) })}
                onPick={() => setPicking(c.who)}
                onRemove={() => setS({ ...s, commuters: s.commuters.filter((_, j) => j !== i) })}
              />
            ))}
            {s.commuters.length < MAX_COMMUTERS && (
              <button
                type="button"
                className="rq-add"
                onClick={() => {
                  const who: Who = s.commuters.some((c) => c.who === 'me') ? 'spouse' : 'me'
                  setS({ ...s, commuters: [...s.commuters, { who, mode: 'transit' as const, work: null }].sort((a, b) => (a.who === 'me' ? -1 : b.who === 'me' ? 1 : 0)) })
                }}
              >
                <Plus aria-hidden size={18} strokeWidth={2} />
                {s.commuters.some((c) => c.who === 'me') ? '배우자 출퇴근 추가' : '내 출퇴근 추가'}
              </button>
            )}
            <p className="rq-info">
              <Info aria-hidden size={16} strokeWidth={1.75} />
              주소나 회사 이름은 받지 않아요. 근무지는 내 계정에만 저장되고, 결과 화면 맨 아래에서 언제든 지울 수 있어요.
            </p>
          </section>
        )}

        {step === 2 && (
          <PrefStep
            s={s}
            geo={geo}
            onChange={setS}
            onMoreRegions={() => setRegionSheet(true)}
            onFull={() => setNote(`선호 지역은 ${MAX_REGIONS}개까지 고를 수 있어요`)}
          />
        )}
      </div>

      {/* 스크롤 영역 밖(버튼 바로 위)에 둬서 본문 캡션과 겹치지 않게(BANB-156) */}
      {note && (
        <p className="help error rq-note" role="alert">
          {note}
        </p>
      )}
      <div className="rq-foot">
        <button type="button" className="btn secondary rq-prev" onClick={step === 0 ? close : () => setStep(step - 1)}>
          이전
        </button>
        <button type="button" className="btn primary" disabled={!!priceError} onClick={last ? done : () => setStep(step + 1)}>
          {last ? '결과 보기' : '다음'}
          {(step === 0 || last) && countText && <span className="rq-count num">{step === 0 ? `후보 ${countText}` : countText}</span>}
        </button>
      </div>

      {picking && geo && (
        <WorkplaceSheet
          who={picking}
          geo={geo}
          current={s.commuters.find((c) => c.who === picking)?.work ?? null}
          onClose={() => setPicking(null)}
          onPick={(work) => {
            setS({ ...s, commuters: s.commuters.map((c) => (c.who === picking ? { ...c, work } : c)) })
            setPicking(null)
          }}
        />
      )}
      {regionSheet && geo && (
        <RegionSheet
          groups={geo.groups}
          selected={s.regions}
          max={MAX_REGIONS}
          onClose={() => setRegionSheet(false)}
          onToggle={(code) => {
            const r = toggleRegion(s, code)
            if (r.full) setNote(`선호 지역은 ${MAX_REGIONS}개까지 고를 수 있어요`)
            setS(r.next)
          }}
        />
      )}
    </div>,
    document.body,
  )
}

function CommuterCard({
  c,
  geo,
  onMode,
  onPick,
  onRemove,
}: {
  c: Commuter
  geo: GeoData | null
  onMode: (m: Commuter['mode']) => void
  onPick: () => void
  onRemove: () => void
}) {
  return (
    <div className="rq-card">
      <div className="rq-card-head">
        <h3>{WHO_LABEL[c.who]}</h3>
        <button type="button" className="iconbtn" onClick={onRemove} aria-label={`${WHO_LABEL[c.who]} 출퇴근 빼기`}>
          <X aria-hidden size={20} strokeWidth={1.75} />
        </button>
      </div>
      <div className="seg" role="radiogroup" aria-label={`${WHO_LABEL[c.who]} 출퇴근 수단`}>
        {(
          [
            ['transit', '대중교통', BusFront],
            ['car', '자차', CarFront],
          ] as const
        ).map(([v, label, Icon]) => (
          <button key={v} type="button" role="radio" aria-checked={c.mode === v} className={c.mode === v ? 'on' : undefined} onClick={() => onMode(v)}>
            <Icon aria-hidden size={18} strokeWidth={1.75} /> {label}
          </button>
        ))}
      </div>
      <button type="button" className="rq-work" onClick={onPick} disabled={!geo}>
        <span className="lbl">근무지</span>
        <span className="val">{c.work ? <WorkplaceText work={c.work} geo={geo} /> : <span className="ph">{geo ? '역이나 구를 골라 주세요' : '목록을 불러오는 중…'}</span>}</span>
        <ChevronRight aria-hidden size={18} strokeWidth={1.75} />
      </button>
    </div>
  )
}

/** 3/3 중요한 순서. 고른 카드(번호·손잡이)를 위에, 안 고른 카드를 아래에 둔다 */
function PrefStep({
  s,
  geo,
  onChange,
  onMoreRegions,
  onFull,
}: {
  s: RecommendSettings
  geo: GeoData | null
  onChange: (s: RecommendSettings) => void
  onMoreRegions: () => void
  onFull: () => void
}) {
  const commuters = activeCommuters(s)
  const canCommute = commuters.length > 0
  const order = s.order.filter((k) => k !== 'commute' || canCommute)
  const rest = PREF_KEYS.filter((k) => !order.includes(k))
  const { handlers: dragHandlers, setContainer: setDragBox } = useReorder(
    order.length,
    (from, to) => {
      const next = [...order]
      const [k] = next.splice(from, 1)
      next.splice(to, 0, k)
      onChange({ ...s, order: next })
    },
    'y',
    false,
  )

  // 선호 지역 추천 구: 고른 구 + 근무지 구와 그 옆 구(최대 5개 보이기)
  const suggest = useMemo(() => {
    const list = [...s.regions]
    if (geo) {
      for (const c of commuters) {
        const same = 'station' in c.work! ? geo.stations.get(c.work.station)?.sigungu : c.work!.sigungu
        if (!same) continue
        for (const code of [same, ...(geo.adjacency[same] ?? [])]) if (!list.includes(code)) list.push(code)
      }
    }
    return list.slice(0, Math.max(5, s.regions.length))
  }, [s.regions, commuters, geo])

  const sub = (k: PrefKey) => {
    if (k === 'commute') {
      if (!canCommute) return '근무지를 넣으면 고를 수 있어요'
      return commuters.map((c) => `${WHO_LABEL[c.who]} ${geo ? workShort(c, geo) : ''}`.trim()).join(' · ')
    }
    if (k === 'region') return `고른 구 안이면 앞으로 · 최대 ${MAX_REGIONS}개`
    return PREF_SUB[k]
  }

  const card = (k: PrefKey, rank: number | null, i: number) => {
    const disabled = k === 'commute' && !canCommute
    const on = rank !== null
    return (
      <li key={k} data-reorder-item={on ? i : undefined} className={`rq-pref${on ? ' on' : ''}${disabled ? ' disabled' : ''}`}>
        <button type="button" className="rq-pref-main" aria-pressed={on} disabled={disabled} onClick={() => onChange(pickPref(s, k))}>
          <span className="rq-num num" aria-hidden>
            {rank ?? ''}
          </span>
          <span className="txt">
            <b>{PREF_LABEL[k]}</b>
            <span className="caption">{sub(k)}</span>
          </span>
        </button>
        {on && order.length > 1 && (
          <button type="button" className="rq-grip" aria-label={`${PREF_LABEL[k]} 순서 옮기기(현재 ${rank}순위, 화살표 키로 이동)`} data-reorder-handle={i} {...dragHandlers}>
            <GripVertical aria-hidden size={20} strokeWidth={1.75} />
          </button>
        )}
        {k === 'region' && on && (
          <div className="rq-regions">
            {suggest.map((code) => {
              const sel = s.regions.includes(code)
              return (
                <button
                  key={code}
                  type="button"
                  className={sel ? 'rq-chip sm on' : 'rq-chip sm'}
                  aria-pressed={sel}
                  onClick={() => {
                    const r = toggleRegion(s, code)
                    if (r.full) onFull()
                    onChange(r.next)
                  }}
                >
                  {geo?.place.get(code)?.name ?? code}
                </button>
              )
            })}
            <button type="button" className="rq-chip sm ghost" onClick={onMoreRegions} disabled={!geo}>
              <Plus aria-hidden size={16} strokeWidth={2} /> 구 더 보기
            </button>
            {s.regions.length === 0 && <p className="caption rq-hint">구를 하나 이상 골라야 반영돼요.</p>}
          </div>
        )}
      </li>
    )
  }

  return (
    <section className="rq-body">
      <h2>무엇이 중요한가요?</h2>
      <p className="rq-lead">고른 것만, 누른 순서대로 반영해요.</p>
      <ul className="rq-prefs" ref={setDragBox}>
        {order.map((k, i) => card(k, i + 1, i))}
        {rest.map((k, i) => card(k, null, order.length + i))}
      </ul>
      <p className="rq-info">
        <ChartColumn aria-hidden size={16} strokeWidth={1.75} />
        <span>
          순서가 같으면 <b>시장 지표</b>(가격 방어 · 거래 회전율 · 주변 시설) 순으로 줄 세워요.
        </span>
      </p>
    </section>
  )
}

function workShort(c: Commuter, geo: GeoData): string {
  if (!c.work) return ''
  if ('station' in c.work) return geo.stations.get(c.work.station)?.name ?? '역'
  return geo.place.get(c.work.sigungu)?.name ?? ''
}
