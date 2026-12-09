-- 추천 금액 범위(하한·상한) — BANB-149 (부모 BANB-145, 명세 = BANB-149 본문, QA tc-recommend-v1 RR 묶음)
--
-- 바꾸는 것(테이블 구조·데이터·policy_rules 는 그대로)
--   1. recommend_price_ok(금액): 지도 금액 눈금(src/lib/map/filter.ts PRICE_*) = 5,000~300,000 만원, 5,000 단위 정수.
--   2. recommend_filters_ok(검사 제약 함수): filters 에 키 price_min(null | 금액) · price_max(null | "budget" | 금액) 허용.
--      둘 다 금액이면 price_min ≤ price_max(하한 > 상한 저장 거부, 지도 priceRangeError 와 같은 규칙). 상한이 "budget" 이면 비교 안 함.
--      옛 키 budget(boolean)은 옛 행 호환으로 계속 허용(앱은 새로 저장할 때 쓰지 않는다. 읽을 때 새 키 우선).
--      검사 제약 함수만 바꾸므로 기존 행을 다시 검사하지 않는다(옛 행은 원래 새 규칙도 통과: 새 키가 없음).
--   3. recommend_complexes 에 인자 p_price_min · p_price_max integer 추가(null = 그쪽 제한 없음).
--      판정 가격 = 평형 그룹 최근가(예산과 같음). 하한은 가격 ≥ 하한, 상한은 가격 ≤ 상한, 거래 없는 평형은 빠짐.
--      상한 "내 예산까지"는 지금처럼 p_budget(시군구별 최대 매수가)으로 넘기고 p_price_max 는 null.
--      기존 7인자 함수는 지우고 9인자로 1-step 교체(오버로드를 남기지 않는다). 본문의 나머지는 20261223000000 그대로.
--
-- 운영 적용: QA 통과 후 머지 직전(동시 1개 규칙). 데이터 변경 없음.
-- 되돌리기: recommend_filters_ok 는 20261221000000 본문, recommend_complexes 는 20261223000000 본문(7인자)으로 다시 만들기.

-- ---------------------------------------------------------------------------
-- 1. 금액 눈금 검사(정수 jsonb·integer 공용)
-- ---------------------------------------------------------------------------
create function public.recommend_price_ok(v integer)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select v between 5000 and 300000 and v % 5000 = 0
$$;
comment on function public.recommend_price_ok(integer) is
  '추천 금액 하한·상한 눈금(BANB-149) = 지도 금액 필터 눈금(0.5억~30억, 5천만 단위, 만원).';
revoke all on function public.recommend_price_ok(integer) from public, anon;
grant execute on function public.recommend_price_ok(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. 저장 형식 검사(user_preferences.filters 검사 제약이 이 함수를 부른다)
--    jsonb 값 캐스트는 CASE 로 형식을 먼저 확인한 뒤에만 한다(AND 는 평가 순서를 보장하지 않음)
-- ---------------------------------------------------------------------------
create or replace function public.recommend_filters_ok(p jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when jsonb_typeof(p) is distinct from 'object' then false else
       not exists (select 1 from jsonb_object_keys(p) k where k not in ('buckets', 'budget', 'price_min', 'price_max', 'min_households'))
     and (not p ? 'budget' or jsonb_typeof(p -> 'budget') = 'boolean')
     and (not p ? 'min_households' or (
           jsonb_typeof(p -> 'min_households') = 'number'
           and (p ->> 'min_households') in ('0', '100', '300', '500', '1000', '2000')))
     and (not p ? 'price_min' or case jsonb_typeof(p -> 'price_min')
           when 'null' then true
           when 'number' then (p ->> 'price_min') ~ '^[0-9]{4,6}$' and public.recommend_price_ok((p ->> 'price_min')::integer)
           else false end)
     and (not p ? 'price_max' or case jsonb_typeof(p -> 'price_max')
           when 'null' then true
           when 'string' then (p ->> 'price_max') = 'budget'
           when 'number' then (p ->> 'price_max') ~ '^[0-9]{4,6}$' and public.recommend_price_ok((p ->> 'price_max')::integer)
           else false end)
     -- 하한 > 상한(둘 다 금액) 거부. 위에서 형식을 통과한 경우에만 비교한다
     and case when jsonb_typeof(p -> 'price_min') = 'number' and jsonb_typeof(p -> 'price_max') = 'number'
                   and (p ->> 'price_min') ~ '^[0-9]{4,6}$' and (p ->> 'price_max') ~ '^[0-9]{4,6}$'
              then (p ->> 'price_min')::integer <= (p ->> 'price_max')::integer
              else true end
     and (not p ? 'buckets' or (
           jsonb_typeof(p -> 'buckets') = 'array'
           and jsonb_array_length(p -> 'buckets') <= 5
           and not exists (select 1 from jsonb_array_elements(p -> 'buckets') b
                           where jsonb_typeof(b) <> 'string' or (b #>> '{}') not in ('u10', 'p20', 'p30', 'p40', 'o50'))
           and (select count(distinct b) = count(*) from jsonb_array_elements_text(p -> 'buckets') b)))
  end
$$;

-- ---------------------------------------------------------------------------
-- 3. 추천 RPC 교체(9인자). 옛 7인자 함수는 지운다
-- ---------------------------------------------------------------------------
drop function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer);

create function public.recommend_complexes(
  p_buckets   text[]    default '{}',
  p_budget    jsonb     default null,
  p_prefs     text[]    default '{}',
  p_regions   text[]    default '{}',
  p_commuters jsonb     default '[]'::jsonb,
  p_excluded  integer[] default '{}',
  p_min_households integer default null,
  p_price_min integer default null,
  p_price_max integer default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
set work_mem = '32MB'
as $$
declare
  v_today   date := (now() at time zone 'Asia/Seoul')::date;
  v_cfg     jsonb;
  v_band    float8;
  v_limit   integer;
  v_min_grp integer;
  v_min_hh  integer;
  v_nm      integer;
  v_detour  numeric;
  v_mpm     numeric;
  v_same    float8;
  v_adj     float8;
  v_inside  float8;
  v_area_over numeric;
  -- 구간표(최대 4구간): 상한·점수
  st_max float8[]; st_sc float8[];
  el_max float8[]; el_sc float8[];
  ma_max float8[]; ma_sc float8[];
  pa_max float8[]; pa_sc float8[];
  -- 선호 가중치(고르지 않은 항목 0)
  w_st float8 := 0; w_sc float8 := 0; w_rg float8 := 0; w_cm float8 := 0; w_sum float8 := 0;
  c1_same text; c1_adj text[]; c2_same text; c2_adj text[];
  v_ncomm integer;
  v_n      integer;
  v_picked integer[];
  v_result jsonb;
  i integer;
  -- 후보 안 백분위용 오름차순 배열
  a_hosp float8[]; a_acad float8[]; a_def float8[]; a_turn float8[]; a_fac float8[]; a_mkt float8[];
  a_t1 float8[]; a_t2 float8[]; a_t3 float8[]; a_t4 float8[]; a_t5 float8[];
begin
  if (select auth.uid()) is null then
    raise exception 'recommend_complexes: 로그인이 필요해요' using errcode = '42501';
  end if;
  p_buckets := coalesce(p_buckets, '{}');
  p_prefs := coalesce(p_prefs, '{}');
  p_regions := coalesce(p_regions, '{}');
  p_commuters := coalesce(p_commuters, '[]'::jsonb);
  p_excluded := coalesce(p_excluded, '{}');
  if not (p_buckets <@ array['u10', 'p20', 'p30', 'p40', 'o50']) then
    raise exception 'recommend_complexes: 평형 구간 키가 잘못됐어요' using errcode = '22023';
  end if;
  if not (p_prefs <@ array['station', 'school', 'region', 'commute'])
     or cardinality(p_prefs) <> (select count(distinct x) from unnest(p_prefs) x) then
    raise exception 'recommend_complexes: 선호 항목이 잘못됐어요' using errcode = '22023';
  end if;
  if cardinality(p_regions) > 5 then
    raise exception 'recommend_complexes: 선호 지역은 5개까지예요' using errcode = '22023';
  end if;
  if jsonb_typeof(p_commuters) <> 'array' or jsonb_array_length(p_commuters) > 2
     or exists (select 1 from jsonb_array_elements(p_commuters) x
                where jsonb_typeof(x -> 'same') is distinct from 'string'
                   or jsonb_typeof(coalesce(x -> 'adjacent', '[]'::jsonb)) <> 'array') then
    raise exception 'recommend_complexes: 출퇴근 값이 잘못됐어요(최대 2명)' using errcode = '22023';
  end if;
  v_ncomm := jsonb_array_length(p_commuters);
  if 'commute' = any (p_prefs) and v_ncomm = 0 then
    raise exception 'recommend_complexes: 출퇴근 선호에는 근무지가 필요해요' using errcode = '22023';
  end if;
  if cardinality(p_excluded) > 100 then
    raise exception 'recommend_complexes: 뺀 단지는 100곳까지예요' using errcode = '22023';
  end if;
  -- 최소 세대수(BANB-138): null·0 = 거르기 없음, 그 밖에는 지도 세대수 하한 눈금 값만
  p_min_households := coalesce(p_min_households, 0);
  if p_min_households <> all (array[0, 100, 300, 500, 1000, 2000]) then
    raise exception 'recommend_complexes: 최소 세대수 값이 잘못됐어요' using errcode = '22023';
  end if;
  -- 금액 하한·상한(BANB-149): 지도 금액 눈금(0.5억~30억, 5천만 단위)만. 하한 > 상한은 거부(지도 priceRangeError 와 같은 규칙)
  if (p_price_min is not null and not public.recommend_price_ok(p_price_min))
     or (p_price_max is not null and not public.recommend_price_ok(p_price_max)) then
    raise exception 'recommend_complexes: 금액 범위 값이 잘못됐어요' using errcode = '22023';
  end if;
  if p_price_min > p_price_max then
    raise exception 'recommend_complexes: 최소 금액이 최대 금액보다 커요' using errcode = '22023';
  end if;
  if p_budget is not null and (jsonb_typeof(p_budget -> 'limits') is distinct from 'object'
                               or jsonb_typeof(p_budget -> 'area_over') is distinct from 'number') then
    raise exception 'recommend_complexes: 예산 값이 잘못됐어요' using errcode = '22023';
  end if;

  v_cfg := public.recommend_scoring(v_today);
  v_band := (v_cfg ->> 'band')::float8;
  v_limit := (v_cfg ->> 'limit')::integer;
  v_min_grp := (v_cfg ->> 'turnover_min_group')::integer;
  v_min_hh := (v_cfg ->> 'turnover_min_households')::integer;
  if v_min_hh is null then
    raise exception 'recommend_complexes: recommend.scoring turnover_min_households 가 없어요' using errcode = '22023';
  end if;
  v_detour := (v_cfg #>> '{station,detour}')::numeric;
  v_mpm := (v_cfg #>> '{station,m_per_min}')::numeric;
  v_same := (v_cfg #>> '{commute,same}')::float8;
  v_adj := (v_cfg #>> '{commute,adjacent}')::float8;
  v_inside := (v_cfg #>> '{region,inside}')::float8;
  v_area_over := (p_budget ->> 'area_over')::numeric;

  select array_agg((b ->> 'max_min')::float8 order by o), array_agg((b ->> 'score')::float8 order by o)
    into st_max, st_sc from jsonb_array_elements(v_cfg #> '{station,walk}') with ordinality as e (b, o);
  select array_agg((b ->> 'max_m')::float8 order by o), array_agg((b ->> 'score')::float8 order by o)
    into el_max, el_sc from jsonb_array_elements(v_cfg #> '{facility,elementary}') with ordinality as e (b, o);
  select array_agg((b ->> 'max_m')::float8 order by o), array_agg((b ->> 'score')::float8 order by o)
    into ma_max, ma_sc from jsonb_array_elements(v_cfg #> '{facility,mart}') with ordinality as e (b, o);
  select array_agg((b ->> 'max_m')::float8 order by o), array_agg((b ->> 'score')::float8 order by o)
    into pa_max, pa_sc from jsonb_array_elements(v_cfg #> '{facility,park}') with ordinality as e (b, o);
  if greatest(cardinality(st_max), cardinality(el_max), cardinality(ma_max), cardinality(pa_max)) > 4 then
    raise exception 'recommend_complexes: 구간은 4개까지만 지원해요(recommend.scoring)' using errcode = '22023';
  end if;

  for i in 1 .. cardinality(p_prefs) loop
    case p_prefs[i]
      when 'station' then w_st := (v_cfg -> 'weights' ->> (i - 1))::float8;
      when 'school' then w_sc := (v_cfg -> 'weights' ->> (i - 1))::float8;
      when 'region' then w_rg := (v_cfg -> 'weights' ->> (i - 1))::float8;
      when 'commute' then w_cm := (v_cfg -> 'weights' ->> (i - 1))::float8;
    end case;
  end loop;
  w_sum := w_st + w_sc + w_rg + w_cm;
  if cardinality(p_prefs) > 0 and (w_sum is null or w_sum <= 0) then
    raise exception 'recommend_complexes: 가중치 설정이 모자라요(recommend.scoring weights)' using errcode = '22023';
  end if;

  if v_ncomm >= 1 then
    c1_same := p_commuters -> 0 ->> 'same';
    c1_adj := array(select jsonb_array_elements_text(coalesce(p_commuters -> 0 -> 'adjacent', '[]'::jsonb)));
  end if;
  if v_ncomm = 2 then
    c2_same := p_commuters -> 1 ->> 'same';
    c2_adj := array(select jsonb_array_elements_text(coalesce(p_commuters -> 1 -> 'adjacent', '[]'::jsonb)));
  end if;

  -- (1) 후보 + 후보와 무관한 항목 점수(숫자 열만). 입지 점수는 단지 단위(약 1.9만)로 먼저 계산해 평형(약 6만)에 붙인다
  drop table if exists pg_temp._rc;
  create temp table _rc on commit drop as
  with lim as (
    select e.key as code, (e.value ->> 0)::numeric as small, (e.value ->> 1)::numeric as large
    from jsonb_each(coalesce(p_budget -> 'limits', '{}'::jsonb)) e
  ),
  cx0 as (
    select c.id, c.sigungu_code,
           coalesce(c.households, c.ledger_households) as hh,
           -- 역 도보(분): 계산함 + 3km 안 역 있음일 때만. 경계 오차가 없게 numeric 으로 올림
           case when c.lat is not null and l.source_dates ? 'station' and l.station_distance_m is not null
                then greatest(1, ceil(l.station_distance_m * v_detour / v_mpm))::int end as walk,
           (c.lat is not null and coalesce(l.source_dates ? 'station', false)) as st_done,
           -- 3km 안에 없음은 99999m 로 넣어 0점, 계산 전·좌표 없음은 null
           case when c.lat is not null and l.source_dates ? 'school' then coalesce(l.elementary_distance_m, 99999) end as el_d,
           case when c.lat is not null and l.source_dates ? 'mart' then coalesce(l.mart_distance_m, 99999) end as ma_d,
           case when c.lat is not null and l.source_dates ? 'park' then coalesce(l.park_distance_m, 99999) end as pa_d,
           case when c.lat is not null and l.source_dates ? 'store' then l.academies_1km::float8 end as acad,
           case when c.lat is not null and l.source_dates ? 'store' then l.hospitals_1km::float8 end as hosp
    from public.complexes c
    left join public.complex_location_metrics l on l.complex_id = c.id
  ),
  cx as materialized (
    select c.*,
           -- 구간 점수(경계 포함 ≤, 첫 구간부터, 밖이면 0)
           case when c.st_done then case
                  when c.walk is null then 0
                  when c.walk <= st_max[1] then st_sc[1] when c.walk <= st_max[2] then st_sc[2]
                  when c.walk <= st_max[3] then st_sc[3] when c.walk <= st_max[4] then st_sc[4] else 0 end end as s_station,
           case when c.el_d is null then null
                when c.el_d <= el_max[1] then el_sc[1] when c.el_d <= el_max[2] then el_sc[2]
                when c.el_d <= el_max[3] then el_sc[3] when c.el_d <= el_max[4] then el_sc[4] else 0 end as s_elem,
           case when c.ma_d is null then null
                when c.ma_d <= ma_max[1] then ma_sc[1] when c.ma_d <= ma_max[2] then ma_sc[2]
                when c.ma_d <= ma_max[3] then ma_sc[3] when c.ma_d <= ma_max[4] then ma_sc[4] else 0 end as s_mart,
           case when c.pa_d is null then null
                when c.pa_d <= pa_max[1] then pa_sc[1] when c.pa_d <= pa_max[2] then pa_sc[2]
                when c.pa_d <= pa_max[3] then pa_sc[3] when c.pa_d <= pa_max[4] then pa_sc[4] else 0 end as s_park,
           case when c.sigungu_code = any (p_regions) then v_inside else 0 end as s_region,
           case when v_ncomm >= 1 then
             case when c.sigungu_code = c1_same then v_same when c.sigungu_code = any (c1_adj) then v_adj else 0 end end as s_c1,
           case when v_ncomm = 2 then
             case when c.sigungu_code = c2_same then v_same when c.sigungu_code = any (c2_adj) then v_adj else 0 end end as s_c2
    from cx0 c
  )
  select a.rep_area_type_id as id, a.id as gid, a.complex_id,
         case when a.exclusive_min < 50 then 1 when a.exclusive_min < 75 then 2
              when a.exclusive_min < 100 then 3 when a.exclusive_min < 125 then 4 else 5 end as bucket,
         m.defense_ratio::float8 as defense,
         -- 세대수가 turnover_min_households 미만(또는 없음)인 단지는 회전율 빠짐(R1b): 거래 몇 건으로 값이 크게 튐
         case when x.hh >= v_min_hh then m.complex_turnover::float8 end as turnover,
         x.walk, x.st_done, x.el_d, x.ma_d, x.pa_d, x.acad, x.hosp,
         x.s_station, x.s_elem, x.s_mart, x.s_park, x.s_region, x.s_c1, x.s_c2
  -- 후보 = 평형 그룹 1개당 1개(BANB-144). 시장 지표도 그룹 id 로(refresh_area_market_metrics 가 그룹의 합친 거래로 계산)
  from public.area_groups a
  join cx x on x.id = a.complex_id
  left join public.area_market_metrics m on m.area_type_id = a.id
  left join lim on lim.code = x.sigungu_code
  -- 최소 세대수: 단지 단위(hh = K-apt 세대수, 없으면 건축물대장). 미확인(null)·0 은 켜져 있으면 빠진다
  where (p_min_households = 0 or x.hh >= p_min_households)
    and (cardinality(p_buckets) = 0 or
         (case when a.exclusive_min < 50 then 'u10' when a.exclusive_min < 75 then 'p20'
               when a.exclusive_min < 100 then 'p30' when a.exclusive_min < 125 then 'p40' else 'o50' end) = any (p_buckets))
    and (p_budget is null or (
          a.latest_price is not null
          and a.latest_price <= case when a.exclusive_min > v_area_over then lim.large else lim.small end))
    -- 금액 하한(≥)·상한 금액(≤): 예산과 같은 가격(그룹 최근가). 거래 없는 평형은 판정 불가 → 빠짐(RF-12와 같음)
    and (p_price_min is null or (a.latest_price is not null and a.latest_price >= p_price_min))
    and (p_price_max is null or (a.latest_price is not null and a.latest_price <= p_price_max));
  get diagnostics v_n = row_count;

  -- (2) 후보 안 백분위 = (값 ≤ v 인 후보 수) ÷ (값 있는 후보 수) × 100 = cume_dist() × 100.
  --     정렬한 배열에서 width_bucket(v, 배열)(이분 탐색) = 값 ≤ v 개수. 값 없는 후보는 배열에서 빠진다(모집단 제외), 동점은 같은 값
  select array_agg(hosp order by hosp) filter (where hosp is not null),
         array_agg(acad order by acad) filter (where acad is not null),
         array_agg(defense order by defense) filter (where defense is not null),
         array_agg(turnover order by turnover) filter (where turnover is not null),
         array_agg(turnover order by turnover) filter (where turnover is not null and bucket = 1),
         array_agg(turnover order by turnover) filter (where turnover is not null and bucket = 2),
         array_agg(turnover order by turnover) filter (where turnover is not null and bucket = 3),
         array_agg(turnover order by turnover) filter (where turnover is not null and bucket = 4),
         array_agg(turnover order by turnover) filter (where turnover is not null and bucket = 5)
    into a_hosp, a_acad, a_def, a_turn, a_t1, a_t2, a_t3, a_t4, a_t5
  from _rc;
  -- 회전율은 같은 평형 구간 후보끼리(값 있는 후보가 turnover_min_group 개 미만이면 전체 후보 기준)
  if coalesce(cardinality(a_t1), 0) < v_min_grp then a_t1 := a_turn; end if;
  if coalesce(cardinality(a_t2), 0) < v_min_grp then a_t2 := a_turn; end if;
  if coalesce(cardinality(a_t3), 0) < v_min_grp then a_t3 := a_turn; end if;
  if coalesce(cardinality(a_t4), 0) < v_min_grp then a_t4 := a_turn; end if;
  if coalesce(cardinality(a_t5), 0) < v_min_grp then a_t5 := a_turn; end if;

  -- 주변 시설 평균(있는 하위 항목만) → 다시 후보 안 백분위
  select array_agg(f order by f) into a_fac
  from (
    select (coalesce(r.s_elem, 0) + coalesce(100::float8 * width_bucket(r.hosp, a_hosp) / cardinality(a_hosp), 0)
            + coalesce(r.s_mart, 0) + coalesce(r.s_park, 0))
           / nullif((r.s_elem is not null)::int + (r.hosp is not null)::int + (r.s_mart is not null)::int + (r.s_park is not null)::int, 0) as f
    from _rc r
  ) x
  where f is not null;

  -- (3) 항목 백분위·시장 지표·선호 점수. 정렬에 쓰는 값만 임시 테이블에 두고, 근거 값은 고른 limit 개만 아래에서 다시 계산한다
  drop table if exists pg_temp._rs;
  create temp table _rs on commit drop as
  select y.id, y.complex_id,
         -- 시장 점수: 세 항목 중 2개 이상 값이 있을 때만 있는 항목 평균(R1b). 1개 이하는 null(구간 맨 뒤·칩 없음)
         case when (y.p_def is not null)::int + (y.p_turn is not null)::int + (y.p_fac is not null)::int >= 2 then
           (coalesce(y.p_def, 0) + coalesce(y.p_turn, 0) + coalesce(y.p_fac, 0))
             / ((y.p_def is not null)::int + (y.p_turn is not null)::int + (y.p_fac is not null)::int) end as market,
         -- 선호 점수: 값이 없는 선호 항목은 0점(명세 보충 RQ10)
         case when w_sum > 0 then
           (w_st * coalesce(y.s_station, 0) + w_sc * coalesce(y.s_school, 0)
            + w_rg * y.s_region + w_cm * coalesce(least(y.s_c1, coalesce(y.s_c2, y.s_c1)), 0)) / w_sum end as pref
  from (
    select x.*,
           case when x.fac_avg is not null then 100::float8 * width_bucket(x.fac_avg, a_fac) / cardinality(a_fac) end as p_fac,
           -- 학군 = 초등학교 거리 점수와 학원 수 백분위의 평균(있는 것만)
           (coalesce(x.s_elem, 0) + coalesce(x.p_acad, 0))
             / nullif((x.s_elem is not null)::int + (x.p_acad is not null)::int, 0) as s_school
    from (
      select r.*,
             case when r.hosp is not null then 100::float8 * width_bucket(r.hosp, a_hosp) / cardinality(a_hosp) end as p_hosp,
             case when r.acad is not null then 100::float8 * width_bucket(r.acad, a_acad) / cardinality(a_acad) end as p_acad,
             case when r.defense is not null then 100::float8 * width_bucket(r.defense, a_def) / cardinality(a_def) end as p_def,
             case when r.turnover is null then null
                  when r.bucket = 1 then 100::float8 * width_bucket(r.turnover, a_t1) / cardinality(a_t1)
                  when r.bucket = 2 then 100::float8 * width_bucket(r.turnover, a_t2) / cardinality(a_t2)
                  when r.bucket = 3 then 100::float8 * width_bucket(r.turnover, a_t3) / cardinality(a_t3)
                  when r.bucket = 4 then 100::float8 * width_bucket(r.turnover, a_t4) / cardinality(a_t4)
                  else 100::float8 * width_bucket(r.turnover, a_t5) / cardinality(a_t5) end as p_turn,
             (coalesce(r.s_elem, 0) + coalesce(100::float8 * width_bucket(r.hosp, a_hosp) / cardinality(a_hosp), 0)
              + coalesce(r.s_mart, 0) + coalesce(r.s_park, 0))
               / nullif((r.s_elem is not null)::int + (r.hosp is not null)::int + (r.s_mart is not null)::int + (r.s_park is not null)::int, 0)
               as fac_avg
      from _rc r
    ) x
  ) y;
  -- 상위 % 용: 시장 지표 오름차순 배열(순위 = 1 + 더 높은 후보 수 = 1 + 값 있는 후보 수 − (값 ≤ v 인 수))
  --   N = 시장 점수가 있는 후보 수(R1b). 화면 `후보 N개 중` 도 이 값(marketCandidates)
  select array_agg(market order by market) into a_mkt from _rs where market is not null;
  v_nm := coalesce(cardinality(a_mkt), 0);

  select array_agg(z.id) into v_picked
  from (
    select r.id from _rs r
    where not (r.complex_id = any (p_excluded))
    order by floor(r.pref / v_band + 1e-9) desc nulls last, r.market desc nulls last, r.id
    limit v_limit
  ) z;

  -- (4) 정렬: 1차 10점 구간(높은 순) → 2차 시장 지표(높은 순, 없으면 맨 뒤) → 3차 평형 id. 뺀 단지는 여기서(점수 계산 뒤) 뺀다
  select jsonb_build_object(
    'candidates', v_n,
    'marketCandidates', v_nm,
    'metricsAt', (select max(computed_at) from public.area_market_metrics),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'complexId', p.complex_id,
      'name', c.name,
      'sigunguCode', c.sigungu_code,
      'umdName', c.umd_name,
      'exclusiveArea', a.exclusive_min,
      'exclusiveMax', a.exclusive_max,
      'typeIds', to_jsonb(a.area_type_ids),
      'supplyArea', a.display_supply_area,
      'latestPrice', a.latest_price,
      'latestDate', a.latest_date,
      'households', coalesce(c.households, c.ledger_households),
      'approvedOn', c.approved_on,
      'buildYear', c.build_year,
      'jeonseRatio', a.jeonse_ratio,
      'hasCoord', c.lat is not null,
      'pref', round(p.pref::numeric, 4),
      'band', p.band_no,
      'station', jsonb_build_object('score', p.s_station, 'done', p.st_done, 'walk', p.walk,
                                    'name', l.station_name, 'lines', l.station_lines, 'distance', l.station_distance_m),
      'school', jsonb_build_object('score', round(p.s_school::numeric, 4), 'elementaryScore', p.s_elem,
                                   'academyPct', round(p.p_acad::numeric, 4), 'academies', p.acad,
                                   'elementary', l.elementary_name, 'elementaryDistance', l.elementary_distance_m),
      'region', p.s_region,
      'commute', jsonb_build_object('score', least(p.s_c1, coalesce(p.s_c2, p.s_c1)),
                                    'each', case when v_ncomm = 0 then '[]'::jsonb
                                                 when v_ncomm = 1 then jsonb_build_array(p.s_c1)
                                                 else jsonb_build_array(p.s_c1, p.s_c2) end),
      'market', round(p.market::numeric, 4),
      'topPct', case when p.market is not null
                     then ((1 + v_nm - width_bucket(p.market, a_mkt)) * 100 + v_nm - 1) / v_nm end,
      'defense', jsonb_build_object('ratio', m.defense_ratio, 'pct', round(p.p_def::numeric, 4),
                                    'current', m.current_price, 'peak', m.peak_price, 'trades12', m.valid_trades_12m),
      'turnover', jsonb_build_object('value', p.turnover, 'pct', round(p.p_turn::numeric, 4), 'trades12', m.valid_trades_12m),
      'facility', jsonb_build_object('avg', round(p.fac_avg::numeric, 4), 'pct', round(p.p_fac::numeric, 4),
                                     'elementary', p.s_elem, 'hospital', round(p.p_hosp::numeric, 4), 'mart', p.s_mart, 'park', p.s_park,
                                     'elementaryDistance', case when p.el_d is not null then l.elementary_distance_m end,
                                     'martDistance', case when p.ma_d is not null then l.mart_distance_m end,
                                     'parkDistance', case when p.pa_d is not null then l.park_distance_m end,
                                     'hospitals', p.hosp)
    ) order by p.ord)
    from (
      select d.*, s.market, s.pref, s.band_no, s.ord
      from (
        select t.*, row_number() over (order by t.band_no desc nulls last, t.market desc nulls last, t.id) as ord
        from (
          -- 10점 구간. 부동소수 오차(69.9999…)로 아래 구간에 떨어지지 않게 1e-9 를 더한다(QA RP-W2)
          select r.*, floor(r.pref / v_band + 1e-9)::int as band_no
          from _rs r
          where not (r.complex_id = any (p_excluded))
          order by floor(r.pref / v_band + 1e-9) desc nulls last, r.market desc nulls last, r.id
          limit v_limit
        ) t
      ) s
      join (
    select x.*,
           case when x.fac_avg is not null then 100::float8 * width_bucket(x.fac_avg, a_fac) / cardinality(a_fac) end as p_fac,
           -- 학군 = 초등학교 거리 점수와 학원 수 백분위의 평균(있는 것만)
           (coalesce(x.s_elem, 0) + coalesce(x.p_acad, 0))
             / nullif((x.s_elem is not null)::int + (x.p_acad is not null)::int, 0) as s_school
    from (
      select r.*,
             case when r.hosp is not null then 100::float8 * width_bucket(r.hosp, a_hosp) / cardinality(a_hosp) end as p_hosp,
             case when r.acad is not null then 100::float8 * width_bucket(r.acad, a_acad) / cardinality(a_acad) end as p_acad,
             case when r.defense is not null then 100::float8 * width_bucket(r.defense, a_def) / cardinality(a_def) end as p_def,
             case when r.turnover is null then null
                  when r.bucket = 1 then 100::float8 * width_bucket(r.turnover, a_t1) / cardinality(a_t1)
                  when r.bucket = 2 then 100::float8 * width_bucket(r.turnover, a_t2) / cardinality(a_t2)
                  when r.bucket = 3 then 100::float8 * width_bucket(r.turnover, a_t3) / cardinality(a_t3)
                  when r.bucket = 4 then 100::float8 * width_bucket(r.turnover, a_t4) / cardinality(a_t4)
                  else 100::float8 * width_bucket(r.turnover, a_t5) / cardinality(a_t5) end as p_turn,
             (coalesce(r.s_elem, 0) + coalesce(100::float8 * width_bucket(r.hosp, a_hosp) / cardinality(a_hosp), 0)
              + coalesce(r.s_mart, 0) + coalesce(r.s_park, 0))
               / nullif((r.s_elem is not null)::int + (r.hosp is not null)::int + (r.s_mart is not null)::int + (r.s_park is not null)::int, 0)
               as fac_avg
      from _rc r
      join unnest(v_picked) as u (id) on u.id = r.id
    ) x
  ) d on d.id = s.id
    ) p
    join public.area_groups a on a.id = p.gid
    join public.complexes c on c.id = p.complex_id
    left join public.area_market_metrics m on m.area_type_id = p.gid
    left join public.complex_location_metrics l on l.complex_id = p.complex_id), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
comment on function public.recommend_complexes is
  '추천(BANB-128, R1b BANB-131, 최소 세대수 BANB-138, 평형 그룹 BANB-144, 금액 범위 BANB-149): 후보 = 평형 그룹 1개당 1개. '
  '거르기(평형·예산·금액 하한·상한·최소 세대수, 면적 = 그룹 최소 전용, 가격 = 그룹 최근가) → 선호 점수(가중 평균) → 10점 구간 → '
  '시장 지표(가격 방어·회전율·주변 시설 백분위 평균) 정렬. 최소 세대수는 단지 단위(K-apt, 없으면 대장 세대수), null·0 = 거르기 없음, 미확인은 빠짐. '
  '금액 하한·상한(p_price_min·p_price_max)은 지도 금액 눈금 값만, 하한 > 상한은 22023. 상한 "내 예산까지"는 p_budget(시군구별 한도)으로만. '
  '시장 점수는 세 항목 중 2개 이상일 때만, 세대수 turnover_min_households 미만 단지는 회전율 제외. '
  '항목 백분위는 후보 전체 기준, 상위 % 는 시장 점수 있는 후보 기준. 뺀 단지는 계산 뒤 제외, 상위 limit 개. 결과 id = 대표 타입 id. 로그인 필요.';

revoke all on function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer) from public, anon;
grant execute on function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer) to authenticated;
