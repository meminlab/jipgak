-- 평형 묶기 ②: 추천(시장 지표·후보)을 평형 그룹 기준으로 — BANB-144 (부모 BANB-141, 명세 = BANB-144 본문 "명세 (기획 확정 2026-12-09)" 4절)
--
-- BANB-143 이 만든 평형 그룹(area_groups)을 추천에도 쓴다. 원본(area_types·trades_*·area_type_halves·user_*)과
-- 테이블 구조는 그대로 두고, 함수 2개만 바꾼다(create or replace, 인자·반환 형식 같음).
--
--   1. refresh_area_market_metrics(오늘): 평형 그룹 1개당 1행. 그룹 안 모든 타입의 거래를 합쳐
--      현재가(6개월 유효 거래 중앙값)·전고점·방어율·12개월 유효 거래 수·단지 회전율을 계산한다.
--      유효 거래·이상치 규칙은 그대로(직거래·해제 제외, 직전 12개월 중앙값 ±pct% — 비교 대상도 그룹의 합친 거래).
--      7년 밖 반기 전고점은 그룹 반기 요약(area_groups.stats)에서 같은 규칙(반기 최고가, 중앙값 130% 넘으면 중앙값).
--        고정 반기 그룹 중앙값은 타입별 중앙값의 건수 가중 평균(근사, BANB-143)이라 상한 판정도 그 근사값 기준이다.
--      area_market_metrics.area_type_id 에는 **그룹 id(area_groups.id = 그룹에서 전용이 가장 작은 타입 id)** 를 쓴다.
--      그룹 id 가 아닌 행(적용 전 타입 행, 구성이 바뀌어 없어진 그룹)은 갱신 끝에서 지운다(매일 다시 계산되는 값).
--      타입 1개 그룹은 거래·반기 요약이 그 타입과 같아 값이 변경 전과 같다.
--   2. recommend_complexes(7인자 그대로): 후보 = 평형 그룹 1개당 1개.
--      평형 구간·예산 판정 면적 = 그룹 최소 전용(지도·필요 자금과 같은 값, BANB-143), 예산 판정 가격 = 그룹 최근가.
--      백분위·`후보 N개`·최소 세대수·회전율 규칙은 그대로, 모집단만 그룹 단위. 결과 id = 대표 타입 id(스크랩·비교·상세가 쓰는 그룹 id),
--      카드 값(전용·공급·최근가·전세가율) = 그룹 값. typeIds(구성 타입)·exclusiveMax 를 더 돌려준다.
--
-- 운영 적용(QA 통과 후 머지 직전): 이 파일 적용 → 바로 refresh_area_market_metrics 한 번(약 2분, statement_timeout 10분으로).
--   적용 ~ 재계산 사이에는 그룹 id 와 같은 타입의 옛 타입 지표가 잠깐 쓰인다(재계산하면 바로 그룹 값).
-- 되돌리기: 20261217000000(refresh_area_market_metrics)·20261221000000(recommend_complexes) 본문으로 다시 만들고 재계산.

-- ---------------------------------------------------------------------------
-- 1. 시장 지표 일일 재계산 — 평형 그룹 단위
-- ---------------------------------------------------------------------------
create or replace function public.refresh_area_market_metrics(p_today date default (now() at time zone 'Asia/Seoul')::date)
returns jsonb
language plpgsql
security definer
set search_path = ''
set work_mem = '64MB'
as $$
declare
  v_cfg       jsonb := public.recommend_scoring(p_today) -> 'market';
  v_out_m     integer := (v_cfg #>> '{outlier,months}')::integer;
  v_out_min   integer := (v_cfg #>> '{outlier,min_samples}')::integer;
  v_out_pct   numeric := (v_cfg #>> '{outlier,pct}')::numeric;
  v_win       interval;
  v_cur_from  date := (p_today - make_interval(months => (v_cfg ->> 'current_months')::integer))::date;
  v_thin_from date := (p_today - make_interval(months => (v_cfg ->> 'thin_months')::integer))::date;
  v_thin_min  integer := (v_cfg ->> 'thin_min_trades')::integer;
  v_peak_from date := (v_cfg ->> 'peak_from')::date;
  v_cap_pct   numeric := (v_cfg ->> 'peak_half_cap_pct')::numeric;
  v_raw_half  smallint := public.raw_half_from(p_today);
  v_raw_from  date;
  v_base_from date;
  v_valid     integer;
  v_recent    integer;
  v_judged    integer := 0;
  v_rounds    integer := 0;
  v_area      integer;
  v_round     integer;
  v_below     integer;
  v_d         date;
  v_p         integer;
  v_med       numeric;
  v_written   integer;
  v_deleted   integer;
  v_t0        timestamptz := clock_timestamp();
  v_t_build   timestamptz;
  v_t_recent  timestamptz;
  v_t_peak    timestamptz;
begin
  v_raw_from := greatest(public.half_start(v_raw_half), v_peak_from);
  v_base_from := (least(v_raw_from, v_thin_from) - make_interval(months => v_out_m))::date;
  -- 윈도 틀: 직전 out_m 개월(경계 날 제외) ~ 전날. 날짜라 "− (out_m 개월 − 1일)" 이 "계약일 − out_m 개월 초과"와 같다
  v_win := make_interval(months => v_out_m) - interval '1 day';

  -- 타입 → 평형 그룹(BANB-144). 그룹 id = area_groups.id(그룹에서 전용이 가장 작은 타입 id)
  drop table if exists pg_temp._gm;
  create temp table _gm on commit drop as
  select g.id as group_id, u.id as area_type_id
  from public.area_groups g
  cross join lateral unnest(g.area_type_ids) as u (id);
  create index on _gm (area_type_id);
  analyze _gm;

  -- 유효 거래 후보(직거래·해제 제외). 그룹 안 모든 타입 거래를 그룹 id 로 모은다
  drop table if exists pg_temp._mv;
  create temp table _mv on commit drop as
  select gm.group_id, r.contract_date as d, r.price as p
  from public.trades_recent r
  join _gm gm on gm.area_type_id = r.area_type_id
  where r.cancelled_on is null and not r.is_direct
    and r.contract_date >= v_base_from and r.contract_date <= p_today
  union all
  select gm.group_id, x.d, x.p
  from public.trades_archive a
  join _gm gm on gm.area_type_id = a.area_type_id
  cross join lateral unnest(a.trades) as t (v)
  cross join lateral (select make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int as d, (t.v >> 19)::integer as p) x
  where a.year >= extract(year from v_base_from)::int
    and (t.v & 3) = 0
    and x.d >= v_base_from and x.d <= p_today;
  create index on _mv (group_id, d);
  analyze _mv;
  select count(*) into v_valid from _mv;
  v_t_build := clock_timestamp();

  -- ① 최근 12개월 판정
  drop table if exists pg_temp._mr;
  create temp table _mr on commit drop as
  select z.group_id, z.d, z.p,
         public.recommend_outlier_ok(z.p, case when z.cnt >= v_out_min
           then (select percentile_cont(0.5) within group (order by x) from unnest(z.arr) x)::numeric end, v_out_pct) as ok
  from (
    select v.group_id, v.d, v.p, count(*) over w as cnt, array_agg(v.p) over w as arr
    from _mv v
    where v.d > (v_thin_from - make_interval(months => v_out_m))::date
    window w as (partition by v.group_id order by v.d range between v_win preceding and interval '1 day' preceding)
  ) z
  where z.d > v_thin_from;
  select count(*) into v_recent from _mr;

  -- ② 전고점 후보 판정
  --   1회차(집합): 평형마다 7년 안 최고가 거래(같은 가격 모두)를 판정. 하나라도 이상치가 아니면 그 가격이 7년 안 전고점
  --   넘어간 평형(최고가 거래가 모두 이상치, 운영 약 18%)만 가격 높은 순(같은 가격이면 함께)으로
  --   이상치 아닌 거래가 나올 때까지 판정한다(2~3회차는 집합, 그 뒤는 평형별 반복)
  v_t_recent := clock_timestamp();
  drop table if exists pg_temp._rd;
  drop table if exists pg_temp._mp;
  create temp table _rd on commit drop as
  select v.group_id, v.d, v.p, public.recommend_outlier_ok(v.p, o.med, v_out_pct) as ok
  from (select m.group_id, max(m.p) as mp from _mv m where m.d >= v_raw_from group by m.group_id) n
  join _mv v on v.group_id = n.group_id and v.p = n.mp and v.d >= v_raw_from
  cross join lateral (
    select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end as med
    from _mv s
    where s.group_id = v.group_id and s.d < v.d and s.d > (v.d - make_interval(months => v_out_m))::date
  ) o;
  select count(*) into v_judged from _rd;
  analyze _rd;
  create temp table _mp on commit drop as
  select r.group_id, max(r.p) as p from _rd r where r.ok group by r.group_id;

  -- 2~3회차(집합): 넘어간 평형만 그다음 최고가 거래를 판정. 그래도 남은 평형은 아래 평형별 반복
  drop table if exists pg_temp._open;
  drop table if exists pg_temp._rd2;
  create temp table _open on commit drop as
  select r.group_id, min(r.p) as below from _rd r group by r.group_id having not bool_or(r.ok);
  create temp table _rd2 (group_id integer, d date, p integer, ok boolean) on commit drop;
  for v_round in 1 .. 2 loop
    exit when not exists (select 1 from _open);
    analyze _open;
    truncate _rd2;
    insert into _rd2
    select v.group_id, v.d, v.p, public.recommend_outlier_ok(v.p, o.med, v_out_pct)
    from (
      select m.group_id, max(m.p) as mp
      from _mv m join _open op on op.group_id = m.group_id
      where m.d >= v_raw_from and m.p < op.below
      group by m.group_id
    ) n
    join _mv v on v.group_id = n.group_id and v.p = n.mp and v.d >= v_raw_from
    cross join lateral (
      select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end as med
      from _mv s
      where s.group_id = v.group_id and s.d < v.d and s.d > (v.d - make_interval(months => v_out_m))::date
    ) o;
    v_judged := v_judged + (select count(*) from _rd2);
    analyze _rd2;
    insert into _mp select r.group_id, max(r.p) from _rd2 r where r.ok group by r.group_id;
    truncate _open;
    insert into _open select r.group_id, min(r.p) from _rd2 r group by r.group_id having not bool_or(r.ok);
  end loop;

  for v_area, v_below in
    select op.group_id, op.below from _open op
  loop
    v_rounds := v_rounds + 1;
    for v_d, v_p in
      select m.d, m.p from _mv m
      where m.group_id = v_area and m.d >= v_raw_from and m.p < v_below
      order by m.p desc, m.d
    loop
      select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end
        into v_med
      from _mv s
      where s.group_id = v_area and s.d < v_d and s.d > (v_d - make_interval(months => v_out_m))::date;
      v_judged := v_judged + 1;
      if public.recommend_outlier_ok(v_p, v_med, v_out_pct) then
        insert into _mp values (v_area, v_p);
        exit;
      end if;
    end loop;
  end loop;
  v_t_peak := clock_timestamp();

  with raw_peak as (
    select group_id, max(p) as p from _mp group by group_id
  ),
  -- 7년 밖 반기(2013 이후 ~ raw_half_from 앞): 반기 최고가, 그 반기 중앙값의 130% 를 넘으면 중앙값
  --   stats 반기 4칸 = [meta(반기 번호 하위 7비트), 최고가, 최저가, 중앙값] (pack_half_stats)
  half_peak as (
    select x.id as group_id,
           max(case when x.stats[i + 1] * 100 > x.stats[i + 3] * v_cap_pct then x.stats[i + 3] else x.stats[i + 1] end) as p
    from public.area_groups x
    cross join lateral generate_series(1, cardinality(x.stats), 4) as i
    where x.stats is not null
      and (x.stats[i] & 127) >= public.half_of(v_peak_from) and (x.stats[i] & 127) < v_raw_half
    group by x.id
  ),
  recent as (
    select group_id,
           count(*) filter (where ok)::integer as n12,
           floor(percentile_cont(0.5) within group (order by p) filter (where ok and d > v_cur_from))::integer as med6,
           (array_agg(p order by d desc, p desc) filter (where ok))[1] as last_p
    from _mr
    group by group_id
  ),
  per_area as (
    select g.id as group_id, g.complex_id,
           coalesce(rc.n12, 0) as n12,
           case when rc.med6 is not null then rc.med6
                when coalesce(rc.n12, 0) >= v_thin_min then rc.last_p end as cur,
           nullif(greatest(coalesce(rp.p, 0), coalesce(hp.p, 0)), 0) as peak
    from public.area_groups g
    left join recent rc on rc.group_id = g.id
    left join raw_peak rp on rp.group_id = g.id
    left join half_peak hp on hp.group_id = g.id
  ),
  turnover as (
    select pa.complex_id,
           case when coalesce(c.households, c.ledger_households) > 0
                then round(sum(pa.n12)::numeric / coalesce(c.households, c.ledger_households), 6) end as t
    from per_area pa
    join public.complexes c on c.id = pa.complex_id
    group by pa.complex_id, c.households, c.ledger_households
  ),
  final as (
    select pa.group_id,
           pa.cur as current_price,
           pa.peak as peak_price,
           case when pa.n12 >= v_thin_min and pa.cur is not null and pa.peak is not null
                then least(round(pa.cur::numeric / pa.peak, 4), 1) end as defense_ratio,
           least(pa.n12, 32767)::smallint as valid_trades_12m,
           t.t as complex_turnover
    from per_area pa
    left join turnover t on t.complex_id = pa.complex_id
  ),
  up as (
    insert into public.area_market_metrics as m
      (area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover, computed_at)
    select group_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover, now()
    from final
    on conflict (area_type_id) do update set
      current_price = excluded.current_price,
      peak_price = excluded.peak_price,
      defense_ratio = excluded.defense_ratio,
      valid_trades_12m = excluded.valid_trades_12m,
      complex_turnover = excluded.complex_turnover,
      computed_at = excluded.computed_at
    returning 1
  )
  select count(*) into v_written from up;
  -- 그룹 id 가 아닌 행(그룹 적용 전 타입 행, 구성이 바뀌어 없어진 그룹)은 지운다. 추천은 그룹 id 로만 읽는다
  delete from public.area_market_metrics m
  where not exists (select 1 from public.area_groups g where g.id = m.area_type_id);
  get diagnostics v_deleted = row_count;
  -- 추천 RPC 가 바로 좋은 실행 계획을 쓰도록 통계를 새로 만든다(6만 행 표본, 1초 안)
  analyze public.area_market_metrics;

  return jsonb_build_object(
    'today', p_today,
    'raw_from', v_raw_from,
    'valid_trades', v_valid,
    'recent_judged', v_recent,
    'peak_judged', v_judged,
    'peak_fallback_areas', v_rounds,
    'rows_written', v_written,
    'rows_deleted', v_deleted,
    'table_bytes', pg_total_relation_size('public.area_market_metrics'),
    'ms', round(extract(epoch from clock_timestamp() - v_t0) * 1000),
    'ms_steps', jsonb_build_object(
      'build', round(extract(epoch from v_t_build - v_t0) * 1000),
      'recent', round(extract(epoch from v_t_recent - v_t_build) * 1000),
      'peak', round(extract(epoch from v_t_peak - v_t_recent) * 1000),
      'save', round(extract(epoch from clock_timestamp() - v_t_peak) * 1000))
  );
end;
$$;
comment on function public.refresh_area_market_metrics is
  '평형 그룹별 시장 지표 일일 재계산(BANB-128, 그룹 단위 BANB-144). 그룹마다 1행(area_type_id = 그룹 id)을 다시 쓰고 그룹 id 가 아닌 행은 지운다. '
  'pg_cron 이 실거래 일일 수집 뒤 부르고 결과를 ops_metrics(job=market_metrics)에 남긴다.';
revoke all on function public.refresh_area_market_metrics(date) from public, anon, authenticated;
grant execute on function public.refresh_area_market_metrics(date) to service_role;

comment on table public.area_market_metrics is
  '평형 그룹별 추천 시장 지표(BANB-128, 그룹 단위 BANB-144). area_type_id = 평형 그룹 id(area_groups.id). '
  '유효 거래 = 직거래·해제 제외 + 이상치(직전 12개월 중앙값 ±20% 넘게) 제외, 그룹 안 모든 타입 거래를 합쳐서. '
  'refresh_area_market_metrics() 가 매일 다시 계산한다. 백분위는 저장하지 않고 추천 RPC 가 그때의 후보 안에서 낸다.';
comment on column public.area_market_metrics.area_type_id is
  '평형 그룹 id(area_groups.id = 그룹에서 전용이 가장 작은 타입의 area_types.id, BANB-144).';

-- ---------------------------------------------------------------------------
-- 2. 추천 RPC — 후보 = 평형 그룹 1개당 1개
-- ---------------------------------------------------------------------------
create or replace function public.recommend_complexes(
  p_buckets   text[]    default '{}',
  p_budget    jsonb     default null,
  p_prefs     text[]    default '{}',
  p_regions   text[]    default '{}',
  p_commuters jsonb     default '[]'::jsonb,
  p_excluded  integer[] default '{}',
  p_min_households integer default null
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
          and a.latest_price <= case when a.exclusive_min > v_area_over then lim.large else lim.small end));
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
  '추천(BANB-128, R1b BANB-131, 최소 세대수 BANB-138, 평형 그룹 BANB-144): 후보 = 평형 그룹 1개당 1개. '
  '거르기(평형·예산·최소 세대수, 면적 = 그룹 최소 전용, 가격 = 그룹 최근가) → 선호 점수(가중 평균) → 10점 구간 → '
  '시장 지표(가격 방어·회전율·주변 시설 백분위 평균) 정렬. 최소 세대수는 단지 단위(K-apt, 없으면 대장 세대수), null·0 = 거르기 없음, 미확인은 빠짐. '
  '시장 점수는 세 항목 중 2개 이상일 때만, 세대수 turnover_min_households 미만 단지는 회전율 제외. '
  '항목 백분위는 후보 전체 기준, 상위 % 는 시장 점수 있는 후보 기준. 뺀 단지는 계산 뒤 제외, 상위 limit 개. 결과 id = 대표 타입 id. 로그인 필요.';
revoke all on function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer) from public, anon;
grant execute on function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer) to authenticated;
