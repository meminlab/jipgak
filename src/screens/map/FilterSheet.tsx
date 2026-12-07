/**
 * 지도 상세 필터 시트(BANB-93, BANB-92 F1·F2, 시안 BANB-97 B안 — 칩 + 슬라이더 혼합형).
 * 한 장짜리 세로 스크롤: 금액 → 평형 → 세대수 → 입주년차 → 용적률·건폐율(BANB-108) → 전세(전세가율·갭가격) → 월세수익률(BANB-99) → 세대당 주차 → 복도유형 → 난방 방식(BANB-94).
 *   - 항목마다 제목 + 요약(슬라이더 위 크게) + 슬라이더 + 빠른 선택 칩. 맨 위 바로가기(금액·평형 / 단지 / 전월세 / 구조).
 *   - 값을 바꾸면 아래 [N곳 보기] 숫자만 바뀐다. 누르면 적용하고 닫힌다. 그냥 닫으면 바꾼 값은 버린다(적용 전엔 지도 그대로).
 *   - 하단 [초기화]는 시트 값만 되돌린다(적용은 [N곳 보기]).
 *   - 모바일 바텀시트(최대 85%), PC ≥768 오른쪽 400px 고정 패널(CSS).
 * 판정·선택지·요약은 lib/map/filter, 눈금 변환은 lib/map/range 의 순수 함수만 쓴다.
 */
import { CircleAlert, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import RangeSlider from '../../components/RangeSlider'
import type { AreaUnit } from '../../lib/areaUnit'
import {
  ageText,
  bucketSummary,
  buildingCoverageText,
  floorAreaRatioText,
  DEFAULT_FILTER,
  HALLWAY_TYPES,
  hallwaySummary,
  heatingChipLabel,
  heatingSummary,
  HEATING_TYPES,
  gapText,
  householdText,
  isAgeOn,
  isBuildingCoverageOn,
  isFloorAreaRatioOn,
  isGapOn,
  isHouseholdsOn,
  isJeonseOn,
  isJeonseRatioOn,
  isRatiosOn,
  isRentYieldOn,
  jeonseRatioText,
  jeonseSheetSummary,
  ratiosSheetSummary,
  rentYieldText,
  type HallwayType,
  type HeatingType,
  type MapFilter,
  type UnknownCounts,
  type UnknownKind,
} from '../../lib/map/filter'
import {
  AGE_PRESETS,
  AGE_SCALE,
  AGE_TICKS,
  agePosText,
  ageToPos,
  AREA_PRESETS,
  AREA_SCALE,
  areaPresetLabel,
  areaTicks,
  bucketsToPos,
  bucketText,
  BUILDING_COVERAGE_AXIS,
  BUILDING_COVERAGE_TICKS,
  buildingCoveragePosText,
  edgeToPos,
  FLOOR_AREA_RATIO_AXIS,
  FLOOR_AREA_RATIO_TICKS,
  floorAreaRatioPosText,
  GAP_AXIS,
  GAP_PRESETS,
  GAP_TICKS,
  gapPosText,
  HOUSEHOLD_PRESETS,
  HOUSEHOLD_SCALE,
  HOUSEHOLD_TICKS,
  householdPosText,
  householdsToPos,
  JEONSE_RATIO_AXIS,
  JEONSE_RATIO_PRESETS,
  JEONSE_RATIO_TICKS,
  jeonseRatioPosText,
  PARKING_SIZE,
  PARKING_TICKS,
  parkingPosText,
  parkingToPos,
  posToAge,
  posToBuckets,
  posToEdge,
  posToHouseholds,
  posToParking,
  posToPrice,
  PRICE_PRESETS,
  PRICE_SCALE,
  PRICE_TICKS,
  priceLowerText,
  pricePresetLabel,
  priceRangeText,
  priceToPos,
  priceUpperText,
  RENT_YIELD_AXIS,
  RENT_YIELD_PRESETS,
  RENT_YIELD_TICKS,
  rentYieldPosText,
} from '../../lib/map/range'

export type FilterSection = 'price' | 'area' | 'households' | 'age' | 'ratios' | 'jeonse' | 'rentYield' | 'parking' | 'hallway' | 'heating'

/** 시트의 지금 값으로 계산한 결과. 단지를 불러오는 중이면 null */
export interface SheetEval {
  count: number
  unknown: UnknownCounts
  many: boolean
}

interface Props {
  /** 적용 중인 값(시트는 이 값의 사본을 고친다) */
  filter: MapFilter
  unit: AreaUnit
  /** 내 자금이 있어 "내 예산까지"를 켤 수 있는지 */
  canJudge: boolean
  /** "내 예산까지" 아래 줄: "규제 N · 비규제 M" / "가용 현금 없음"(BANB-90). 없으면 null */
  budgetLine: string | null
  /** 열 때 스크롤할 항목(요약 칩을 눌러 열었을 때) */
  section: FilterSection | null
  /** 시트 값 → [N곳 보기]·미확인 N곳·"미확인이 많아요". 지금 불러온 영역 기준 */
  evaluate: (draft: MapFilter) => SheetEval | null
  onApply: (next: MapFilter) => void
  onClose: () => void
  onOpenConditions: () => void
}

const ANCHORS: { label: string; sections: FilterSection[] }[] = [
  { label: '금액·평형', sections: ['price', 'area'] },
  { label: '단지', sections: ['households', 'age', 'ratios'] },
  { label: '전월세', sections: ['jeonse', 'rentYield'] },
  { label: '구조', sections: ['parking', 'hallway', 'heating'] },
]
const ORDER: FilterSection[] = ['price', 'area', 'households', 'age', 'ratios', 'jeonse', 'rentYield', 'parking', 'hallway', 'heating']

/** 처음 그릴 시트 값: 내 자금이 없으면 "내 예산까지"는 끈 상태로 보여 준다(적용하면 꺼진 값으로 저장 — 기존 금액 시트와 같음) */
function initialDraft(f: MapFilter, canJudge: boolean): MapFilter {
  return f.priceMax === 'budget' && !canJudge ? { ...f, priceMax: null } : f
}

/** 적용할 값: 꺼진 조건의 미확인 토글은 끈다(기존 시트와 같은 저장 규칙) */
function finalize(d: MapFilter): MapFilter {
  return {
    ...d,
    includeUnknownHouseholds: isHouseholdsOn(d) ? d.includeUnknownHouseholds : false,
    includeUnknownAge: isAgeOn(d) ? d.includeUnknownAge : false,
    includeUnknownRatios: isRatiosOn(d) ? d.includeUnknownRatios : false,
    includeUnknownParking: d.minParking !== null ? d.includeUnknownParking : false,
    includeUnknownHallway: d.hallways.length > 0 ? d.includeUnknownHallway : false,
    hallways: HALLWAY_TYPES.filter((h) => d.hallways.includes(h)),
    includeUnknownHeating: d.heatings.length > 0 ? d.includeUnknownHeating : false,
    heatings: HEATING_TYPES.filter((h) => d.heatings.includes(h)),
    // 전세·월세(BANB-99). "마이너스 갭만"을 켜도 갭 슬라이더 값은 그대로 저장한다(F6 보충 Q12)
    includeUnknownJeonse: isJeonseOn(d) ? d.includeUnknownJeonse : false,
    includeUnknownRentYield: isRentYieldOn(d) ? d.includeUnknownRentYield : false,
  }
}

export default function FilterSheet({ filter, unit, canJudge, budgetLine, section, evaluate, onApply, onClose, onOpenConditions }: Props) {
  const titleId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const secRefs = useRef<Partial<Record<FilterSection, HTMLElement | null>>>({})
  const [draft, setDraft] = useState<MapFilter>(() => initialDraft(filter, canJudge))
  /** "내 예산까지"를 켠 동안 상한 슬라이더 값을 기억했다가 끄면 되돌린다 */
  const [keptUpper, setKeptUpper] = useState<number | null>(typeof filter.priceMax === 'number' ? filter.priceMax : null)
  const [anchor, setAnchor] = useState(0)
  const ev = useMemo(() => evaluate(draft), [evaluate, draft])
  const set = (patch: Partial<MapFilter>) => setDraft((d) => ({ ...d, ...patch }))

  // 열릴 때 한 번: 포커스 + Esc 닫기
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    sheetRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const scrollTo = (s: FilterSection, smooth: boolean) => {
    const body = bodyRef.current
    const el = secRefs.current[s]
    if (!body || !el) return
    body.scrollTo({ top: el.offsetTop - body.offsetTop, behavior: smooth ? 'smooth' : 'auto' })
  }
  // 요약 칩으로 열면 그 항목으로(QA S-04)
  useLayoutEffect(() => {
    if (section) scrollTo(section, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 바로가기 강조: 스크롤 위치에 있는 항목의 묶음
  const onScroll = () => {
    const body = bodyRef.current
    if (!body) return
    const top = body.scrollTop + 24
    let cur: FilterSection = 'price'
    for (const s of ORDER) {
      const el = secRefs.current[s]
      if (el && el.offsetTop - body.offsetTop <= top) cur = s
    }
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 2) cur = ORDER[ORDER.length - 1]
    setAnchor(ANCHORS.findIndex((a) => a.sections.includes(cur)))
  }

  const many = ev?.many ?? false
  const unknownLine = (kind: UnknownKind, label: string, on: boolean, include: boolean, toggle: (v: boolean) => void) =>
    on && (
      <UnknownRow label={label} count={ev ? ev.unknown[kind] : null} include={include} warn={many} onToggle={toggle} />
    )

  // ---- 금액
  const budget = draft.priceMax === 'budget'
  const priceUpperNum = typeof draft.priceMax === 'number' ? draft.priceMax : budget ? keptUpper : null
  const pricePos = priceToPos(draft.priceMin, priceUpperNum)
  const setPricePos = (p: { lo: number; hi: number }) => {
    const v = posToPrice(p)
    if (budget) {
      set({ priceMin: v.min })
      return
    }
    set({ priceMin: v.min, priceMax: v.max })
  }
  const toggleBudget = (on: boolean) => {
    if (on) {
      setKeptUpper(typeof draft.priceMax === 'number' ? draft.priceMax : null)
      set({ priceMax: 'budget' })
    } else set({ priceMax: keptUpper })
  }
  const priceOn = draft.priceMin !== null || draft.priceMax !== null

  // ---- 세대수·입주년차·주차
  const hhOn = isHouseholdsOn(draft)
  const ageOn = isAgeOn(draft)
  const ratiosOn = isRatiosOn(draft)
  const jeonseOn = isJeonseOn(draft)
  const rentOn = isRentYieldOn(draft)
  const negOnly = draft.gapNegativeOnly
  const toggleHallway = (h: HallwayType) =>
    set({ hallways: draft.hallways.includes(h) ? draft.hallways.filter((v) => v !== h) : [...draft.hallways, h] })
  const toggleHeating = (h: HeatingType) =>
    set({ heatings: draft.heatings.includes(h) ? draft.heatings.filter((v) => v !== h) : [...draft.heatings, h] })

  return createPortal(
    <div className="modal fs-wrap" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-sheet fs" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={sheetRef}>
        <div className="grab" aria-hidden />
        <div className="fs-head">
          <h2 id={titleId}>필터</h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="닫기">
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </div>
        <nav className="fs-anchors" aria-label="항목 바로가기">
          {ANCHORS.map((a, i) => (
            <button
              key={a.label}
              type="button"
              className={i === anchor ? 'on' : undefined}
              aria-current={i === anchor ? 'true' : undefined}
              onClick={() => {
                setAnchor(i)
                scrollTo(a.sections[0], true)
              }}
            >
              {a.label}
            </button>
          ))}
        </nav>

        <div className="fs-body" ref={bodyRef} onScroll={onScroll}>
          {many && (
            <p className="fs-note" role="status">
              <CircleAlert aria-hidden size={16} strokeWidth={2} />
              단지 정보를 모으는 중이라 미확인이 많아요. 켠 조건에서 이 지역 단지 절반 이상이 빠져요.
            </p>
          )}

          {/* 금액 */}
          <Section refCb={(el) => (secRefs.current.price = el)} title="금액" note="최근 실거래가 기준" summary={priceRangeText(draft.priceMin, priceUpperNum, budget)} on={priceOn}>
            <div className={`fs-switch${budget ? ' on' : ''}${canJudge ? '' : ' dis'}`}>
              <div className="t">
                <b>내 예산까지</b>
                {canJudge ? (
                  budgetLine && <span className="num">{budgetLine}{budgetLine.startsWith('규제') ? '까지' : ''}</span>
                ) : (
                  <span>
                    내 자금을 넣으면 켤 수 있어요 ·{' '}
                    <button
                      type="button"
                      className="linkbtn"
                      onClick={() => {
                        onClose()
                        onOpenConditions()
                      }}
                    >
                      내 자금 입력 ›
                    </button>
                  </span>
                )}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={budget}
                aria-label="내 예산까지"
                className={`toggle sm${budget ? ' on' : ''}`}
                disabled={!canJudge}
                onClick={() => toggleBudget(!budget)}
              />
            </div>
            <RangeSlider
              label="금액"
              scale={PRICE_SCALE}
              value={pricePos}
              onChange={setPricePos}
              ticks={PRICE_TICKS}
              upperDisabled={budget}
              valueText={(p, t) => (t === 'lo' ? priceLowerText(p) : budget ? '내 예산까지' : priceUpperText(p))}
            />
            <Presets>
              {PRICE_PRESETS.map((v) => (
                <Preset key={v} on={draft.priceMin === null && draft.priceMax === v} onClick={() => set({ priceMin: null, priceMax: v })}>
                  {pricePresetLabel(v)}
                </Preset>
              ))}
            </Presets>
          </Section>

          {/* 평형 */}
          <Section
            refCb={(el) => (secRefs.current.area = el)}
            title="평형"
            note={unit === 'm2' ? '전용면적' : '전용면적 어림'}
            summary={bucketSummary(draft.buckets, unit) ?? '전체'}
            on={draft.buckets.length > 0}
          >
            <RangeSlider
              label="평형"
              scale={AREA_SCALE}
              value={bucketsToPos(draft.buckets)}
              onChange={(p) => set({ buckets: posToBuckets(p) })}
              ticks={areaTicks(unit)}
              valueText={(p) => bucketText(p, unit)}
            />
            <Presets>
              {AREA_PRESETS.map((p) => (
                <Preset key={p.pyeong} on={draft.buckets.join() === p.keys.join()} onClick={() => set({ buckets: [...p.keys] })}>
                  {areaPresetLabel(p.keys, unit)}
                </Preset>
              ))}
            </Presets>
          </Section>

          {/* 세대수 */}
          <Section refCb={(el) => (secRefs.current.households = el)} title="세대수" summary={householdText(draft, 'long') ?? '전체'} on={hhOn}>
            <RangeSlider
              label="세대수"
              scale={HOUSEHOLD_SCALE}
              value={householdsToPos(draft.minHouseholds, draft.maxHouseholds)}
              onChange={(p) => {
                const v = posToHouseholds(p)
                set({ minHouseholds: v.min, maxHouseholds: v.max })
              }}
              ticks={HOUSEHOLD_TICKS}
              valueText={(p) => householdPosText(p)}
            />
            <Presets>
              {HOUSEHOLD_PRESETS.map((v) => (
                <Preset
                  key={v}
                  on={draft.minHouseholds === v && draft.maxHouseholds === null}
                  onClick={() => set({ minHouseholds: v, maxHouseholds: null })}
                >
                  {v.toLocaleString('ko-KR')}세대 이상
                </Preset>
              ))}
            </Presets>
            {unknownLine('households', '세대수', hhOn, draft.includeUnknownHouseholds, (v) => set({ includeUnknownHouseholds: v }))}
          </Section>

          {/* 입주년차 */}
          <Section refCb={(el) => (secRefs.current.age = el)} title="입주년차" note="사용승인 기준" summary={ageText(draft, 'long') ?? '전체'} on={ageOn}>
            <RangeSlider
              label="입주년차"
              scale={AGE_SCALE}
              value={ageToPos(draft.minAge, draft.maxAge)}
              onChange={(p) => {
                const v = posToAge(p)
                set({ minAge: v.min, maxAge: v.max })
              }}
              ticks={AGE_TICKS}
              valueText={(p) => agePosText(p)}
            />
            <Presets>
              {AGE_PRESETS.map((p) => (
                <Preset
                  key={p.label}
                  on={draft.minAge === p.min && draft.maxAge === p.max}
                  onClick={() => set({ minAge: p.min, maxAge: p.max })}
                >
                  {p.label}
                </Preset>
              ))}
            </Presets>
            {unknownLine('age', '입주년차', ageOn, draft.includeUnknownAge, (v) => set({ includeUnknownAge: v }))}
          </Section>

          {/* 용적률·건폐율(BANB-108): 단지 단위, 미확인 토글 1개(한 묶음) */}
          <Section
            refCb={(el) => (secRefs.current.ratios = el)}
            title="용적률·건폐율"
            note="건축물대장 기준"
            summary={ratiosSheetSummary(draft) ?? '전체'}
            on={ratiosOn}
          >
            <p className="fs-subhead">
              용적률 <span className={`v num${isFloorAreaRatioOn(draft) ? ' on' : ''}`}>{floorAreaRatioText(draft, 'long') ?? '전체'}</span>
            </p>
            <RangeSlider
              label="용적률"
              scale={FLOOR_AREA_RATIO_AXIS.scale}
              value={edgeToPos(FLOOR_AREA_RATIO_AXIS, draft.floorAreaRatioMin, draft.floorAreaRatioMax)}
              onChange={(p) => {
                const v = posToEdge(FLOOR_AREA_RATIO_AXIS, p)
                set({ floorAreaRatioMin: v.min, floorAreaRatioMax: v.max })
              }}
              ticks={FLOOR_AREA_RATIO_TICKS}
              valueText={(p) => floorAreaRatioPosText(p)}
            />
            <p className="fs-subhead next">
              건폐율 <span className={`v num${isBuildingCoverageOn(draft) ? ' on' : ''}`}>{buildingCoverageText(draft, 'long') ?? '전체'}</span>
            </p>
            <RangeSlider
              label="건폐율"
              scale={BUILDING_COVERAGE_AXIS.scale}
              value={edgeToPos(BUILDING_COVERAGE_AXIS, draft.buildingCoverageMin, draft.buildingCoverageMax)}
              onChange={(p) => {
                const v = posToEdge(BUILDING_COVERAGE_AXIS, p)
                set({ buildingCoverageMin: v.min, buildingCoverageMax: v.max })
              }}
              ticks={BUILDING_COVERAGE_TICKS}
              valueText={(p) => buildingCoveragePosText(p)}
            />
            <p className="fs-cap">오래된 단지는 값이 없는 경우가 많아요</p>
            {unknownLine('ratios', '용적률·건폐율', ratiosOn, draft.includeUnknownRatios, (v) => set({ includeUnknownRatios: v }))}
          </Section>

          {/* 전세(BANB-99): 전세가율·갭가격 한 묶음, 미확인 토글 1개 */}
          <Section
            refCb={(el) => (secRefs.current.jeonse = el)}
            title="전세"
            note="최근 6개월 실거래 기준"
            summary={jeonseSheetSummary(draft) ?? '전체'}
            on={jeonseOn}
          >
            <p className="fs-subhead">
              전세가율 <span className={`v num${isJeonseRatioOn(draft) ? ' on' : ''}`}>{jeonseRatioText(draft, 'long') ?? '전체'}</span>
            </p>
            <RangeSlider
              label="전세가율"
              scale={JEONSE_RATIO_AXIS.scale}
              value={edgeToPos(JEONSE_RATIO_AXIS, draft.jeonseRatioMin, draft.jeonseRatioMax)}
              onChange={(p) => {
                const v = posToEdge(JEONSE_RATIO_AXIS, p)
                set({ jeonseRatioMin: v.min, jeonseRatioMax: v.max })
              }}
              ticks={JEONSE_RATIO_TICKS}
              valueText={(p) => jeonseRatioPosText(p)}
            />
            <Presets>
              {JEONSE_RATIO_PRESETS.map((p) => (
                <Preset
                  key={p.label}
                  on={draft.jeonseRatioMin === p.min && draft.jeonseRatioMax === p.max}
                  onClick={() => set({ jeonseRatioMin: p.min, jeonseRatioMax: p.max })}
                >
                  {p.label}
                </Preset>
              ))}
            </Presets>
            <p className="fs-subhead next">
              갭가격 <span className={`v num${isGapOn(draft) ? ' on' : ''}`}>{gapText(draft, 'long') ?? '전체'}</span>
            </p>
            <RangeSlider
              label="갭가격"
              scale={GAP_AXIS.scale}
              value={edgeToPos(GAP_AXIS, draft.gapMin, draft.gapMax)}
              onChange={(p) => {
                const v = posToEdge(GAP_AXIS, p)
                set({ gapMin: v.min, gapMax: v.max })
              }}
              ticks={GAP_TICKS}
              valueText={(p) => gapPosText(p)}
              disabled={negOnly}
            />
            <Presets>
              {GAP_PRESETS.map((p) => (
                <Preset
                  key={p.label}
                  on={!negOnly && draft.gapMin === p.min && draft.gapMax === p.max}
                  disabled={negOnly}
                  onClick={() => set({ gapMin: p.min, gapMax: p.max })}
                >
                  {p.label}
                </Preset>
              ))}
            </Presets>
            <div className={`fs-switch${negOnly ? ' on' : ''}`}>
              <div className="t">
                <b>마이너스 갭만 보기</b>
                <span>전세가가 매매가보다 높은 평형만</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={negOnly}
                aria-label="마이너스 갭만 보기"
                className={`toggle sm${negOnly ? ' on' : ''}`}
                onClick={() => set({ gapNegativeOnly: !negOnly })}
              />
            </div>
            {unknownLine('jeonse', '전세', jeonseOn, draft.includeUnknownJeonse, (v) => set({ includeUnknownJeonse: v }))}
          </Section>

          {/* 월세수익률(BANB-99) */}
          <Section
            refCb={(el) => (secRefs.current.rentYield = el)}
            title="월세수익률"
            note="최근 6개월 실거래 기준"
            summary={rentYieldText(draft, 'long') ?? '전체'}
            on={rentOn}
          >
            <RangeSlider
              label="월세수익률"
              scale={RENT_YIELD_AXIS.scale}
              value={edgeToPos(RENT_YIELD_AXIS, draft.rentYieldMin, draft.rentYieldMax)}
              onChange={(p) => {
                const v = posToEdge(RENT_YIELD_AXIS, p)
                set({ rentYieldMin: v.min, rentYieldMax: v.max })
              }}
              ticks={RENT_YIELD_TICKS}
              valueText={(p) => rentYieldPosText(p)}
            />
            <Presets>
              {RENT_YIELD_PRESETS.map((p) => (
                <Preset
                  key={p.label}
                  on={draft.rentYieldMin === p.min && draft.rentYieldMax === p.max}
                  onClick={() => set({ rentYieldMin: p.min, rentYieldMax: p.max })}
                >
                  {p.label}
                </Preset>
              ))}
            </Presets>
            <p className="fs-cap">연 월세 ÷ (매매가 − 보증금), 세전·비용 제외</p>
            {unknownLine('rentYield', '월세', rentOn, draft.includeUnknownRentYield, (v) => set({ includeUnknownRentYield: v }))}
          </Section>

          {/* 세대당 주차 */}
          <Section
            refCb={(el) => (secRefs.current.parking = el)}
            title="세대당 주차"
            note="주차대수 ÷ 세대수"
            summary={parkingPosText(parkingToPos(draft.minParking))}
            on={draft.minParking !== null}
          >
            <RangeSlider
              single
              label="세대당 주차 최소"
              scale={{ size: PARKING_SIZE, loMax: PARKING_SIZE - 1, hiMin: 0 }}
              value={{ lo: parkingToPos(draft.minParking), hi: parkingToPos(draft.minParking) }}
              onChange={(p) => set({ minParking: posToParking(p.lo) })}
              ticks={PARKING_TICKS}
              valueText={(p) => parkingPosText(p)}
            />
            {unknownLine('parking', '주차', draft.minParking !== null, draft.includeUnknownParking, (v) => set({ includeUnknownParking: v }))}
          </Section>

          {/* 복도유형 */}
          <Section
            refCb={(el) => (secRefs.current.hallway = el)}
            title="복도유형"
            note="여러 개"
            summary={hallwaySummary(draft) ?? '전체'}
            on={draft.hallways.length > 0}
          >
            <div className="fs-chips" role="group" aria-label="복도유형">
              {HALLWAY_TYPES.map((h) => (
                <Preset key={h} role="checkbox" on={draft.hallways.includes(h)} onClick={() => toggleHallway(h)}>
                  {h}
                </Preset>
              ))}
            </div>
            {unknownLine('hallway', '복도유형', draft.hallways.length > 0, draft.includeUnknownHallway, (v) => set({ includeUnknownHallway: v }))}
          </Section>

          {/* 난방 방식(BANB-94) */}
          <Section
            refCb={(el) => (secRefs.current.heating = el)}
            title="난방 방식"
            note="여러 개"
            summary={heatingSummary(draft) ?? '전체'}
            on={draft.heatings.length > 0}
          >
            <div className="fs-chips" role="group" aria-label="난방 방식">
              {HEATING_TYPES.map((h) => (
                <Preset key={h} role="checkbox" on={draft.heatings.includes(h)} onClick={() => toggleHeating(h)}>
                  {heatingChipLabel(h)}
                </Preset>
              ))}
            </div>
            {unknownLine('heating', '난방', draft.heatings.length > 0, draft.includeUnknownHeating, (v) => set({ includeUnknownHeating: v }))}
          </Section>
        </div>

        <div className="fs-foot">
          <button type="button" className="btn secondary fs-reset" onClick={() => setDraft(DEFAULT_FILTER)}>
            초기화
          </button>
          <button type="button" className="btn primary fs-apply" onClick={() => onApply(finalize(draft))}>
            {ev === null ? '적용' : `${ev.count.toLocaleString('ko-KR')}곳 보기`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Section({
  refCb,
  title,
  note,
  summary,
  on,
  children,
}: {
  refCb: (el: HTMLElement | null) => void
  title: string
  note?: string
  summary: string
  on: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="fs-sec" ref={refCb} aria-labelledby={id}>
      <h3 id={id}>
        {title}
        {note && <small>{note}</small>}
      </h3>
      <p className={`fs-sum num${on ? ' on' : ''}`} aria-live="polite">
        {summary}
      </p>
      {children}
    </section>
  )
}

function Presets({ children }: { children: ReactNode }) {
  return <div className="fs-chips presets">{children}</div>
}

function Preset({
  on,
  onClick,
  role,
  disabled,
  children,
}: {
  on: boolean
  onClick: () => void
  role?: 'checkbox'
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={`fs-chip${on ? ' on' : ''}`}
      role={role}
      aria-checked={role ? on : undefined}
      aria-pressed={role ? undefined : on}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** "세대수 미확인 12곳 제외 · 미확인도 보기" — 조건을 켠 항목에만 */
function UnknownRow({
  label,
  count,
  include,
  warn,
  onToggle,
}: {
  label: string
  count: number | null
  include: boolean
  warn: boolean
  onToggle: (v: boolean) => void
}) {
  return (
    <div className={`fs-unk${warn ? ' warn' : ''}`}>
      <span className="num">
        {label} 미확인 <b>{count === null ? '—' : `${count.toLocaleString('ko-KR')}곳`}</b> {include ? '포함' : '제외'}
      </span>
      <label className="r">
        미확인도 보기
        <button
          type="button"
          role="switch"
          aria-checked={include}
          aria-label={`${label} 미확인 단지도 보기`}
          className={`toggle xs${include ? ' on' : ''}`}
          onClick={() => onToggle(!include)}
        />
      </label>
    </div>
  )
}
