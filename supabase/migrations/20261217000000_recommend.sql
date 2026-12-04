-- 추천 R1 (BANB-128, 명세 BANB-109 "A2. 추천 — 확정 명세 v4" + 명세 보충 RQ1~RQ17) — 최종 형태 1개
--
-- 이 마이그레이션이 만드는 것
--   1. policy_rules `recommend.scoring` 1행 : 점수 구간·가중치·이상치 기준 등 설정값(코드에 박지 않음)
--   2. area_market_metrics (평형 1행)       : 현재가·전고점(직거래·해제·이상치 제외)·가격 방어 비율·12개월 유효 거래 수·단지 회전율
--      refresh_area_market_metrics(오늘)    : 매일 실거래 수집 뒤 pg_cron 이 부른다(supabase/scripts/schedule_market_metrics.sql)
--   3. user_preferences (사용자 1행)        : 거르기·출퇴근·선호 순서·뺀 단지. 본인만(RLS), anon 권한 없음, 계정 삭제 시 함께 삭제
--   4. recommend_complexes(...)             : 추천 RPC. 거르기 → 선호 점수 → 10점 구간 → 시장 지표 정렬, 상위 100개 + 항목별 점수·근거 값
--
-- 기존 테이블·RLS 는 바꾸지 않는다(QA RS-10).
--
-- 한계(명세 보충 "한계 문구 확인됨"):
--   7년 밖 전고점은 반기 요약(area_type_halves)에서 읽는다. 반기 요약은 해제만 빼고 직거래는 포함해 만든다
--   (refresh_area_type_halves·finalize_history_half 의 집계, 백필 임시 보관 trades_history_staging 에는 직거래 칸이 없음).
--   원본이 지워져 다시 거를 수 없으므로 7년 밖 전고점에는 직거래가 섞일 수 있다. 화면 설명에 같은 문구를 쓴다.

-- ---------------------------------------------------------------------------
-- 1. 설정값 recommend.scoring
--    checked_on 은 비워 둔다: 지도의 "규제 기준일"(policy_rules 행의 checked_on 최댓값)이 바뀌지 않게.
--    기준일은 effective_from, 출처는 note·source_url.
-- ---------------------------------------------------------------------------
insert into public.policy_rules (key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note)
values (
  'recommend.scoring', 'all',
  $json$
  {
    "market": {
      "current_months": 6,
      "thin_months": 12,
      "thin_min_trades": 2,
      "outlier": { "months": 12, "min_samples": 3, "pct": 20 },
      "peak_from": "2013-01-01",
      "peak_half_cap_pct": 130
    },
    "turnover_min_group": 10,
    "facility": {
      "elementary": [{ "max_m": 300, "score": 100 }, { "max_m": 500, "score": 60 }],
      "mart":       [{ "max_m": 1000, "score": 100 }, { "max_m": 2000, "score": 50 }],
      "park":       [{ "max_m": 500, "score": 100 }, { "max_m": 1000, "score": 50 }]
    },
    "station": {
      "walk": [{ "max_min": 5, "score": 100 }, { "max_min": 10, "score": 70 }, { "max_min": 15, "score": 40 }],
      "detour": 1.3,
      "m_per_min": 67
    },
    "commute": { "same": 100, "adjacent": 60 },
    "region": { "inside": 100 },
    "weights": [4, 3, 2, 1],
    "band": 10,
    "limit": 100
  }
  $json$::jsonb,
  date '2026-12-04', null,
  null, null, false,
  '추천 점수 설정(BANB-109 A2 명세 v4 + 명세 보충 RQ1~RQ17, 기준일 2026-12-04). 구간·이상치 기준은 [추정 기준]이라 verified=false. '
  || '경계는 모두 포함(≤). 도보 = max(1, ceil(거리 × detour ÷ m_per_min))분(입지 지표 src/lib/location/geo.ts walkMinutes 와 같음).'
);

-- 오늘(KST) 적용 중인 recommend.scoring 값. 없으면 오류(조용히 기본값을 쓰지 않는다).
create function public.recommend_scoring(p_today date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb;
begin
  select r.value into v
  from public.policy_rules r
  where r.key = 'recommend.scoring' and r.region_scope = 'all'
    and r.effective_from <= p_today and (r.effective_to is null or r.effective_to >= p_today)
  order by r.effective_from desc
  limit 1;
  if v is null then
    raise exception 'recommend_scoring: policy_rules recommend.scoring 이 없어요(%)', p_today using errcode = 'P0002';
  end if;
  return v;
end;
$$;
comment on function public.recommend_scoring is '그날 적용 중인 policy_rules recommend.scoring 값(없으면 오류).';
revoke all on function public.recommend_scoring(date) from public, anon;
grant execute on function public.recommend_scoring(date) to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 2. 평형별 시장 지표 (매일 미리 계산)
-- ---------------------------------------------------------------------------
create table public.area_market_metrics (
  area_type_id     integer primary key references public.area_types (id) on delete cascade,
  current_price    integer check (current_price > 0),        -- 현재가 만원: 최근 6개월 유효 거래 중앙값(짝수면 평균 내림)
  peak_price       integer check (peak_price > 0),           -- 전고점 만원: 2013 이후, 7년 안 원본(직거래·해제·이상치 제외) + 7년 밖 반기 요약
  defense_ratio    numeric(5,4) check (defense_ratio > 0 and defense_ratio <= 1),  -- 현재가 ÷ 전고점. 거래 적음이면 null
  valid_trades_12m smallint not null default 0 check (valid_trades_12m >= 0),      -- 최근 12개월 유효 거래 수(이 평형)
  complex_turnover numeric(8,6) check (complex_turnover >= 0),                    -- 단지 전체 12개월 유효 거래 수 ÷ 세대수. 세대수 없으면 null
  computed_at      timestamptz not null default now()
);
comment on table public.area_market_metrics is
  '평형별 추천 시장 지표(BANB-128). 유효 거래 = 직거래·해제 제외 + 이상치(직전 12개월 중앙값 ±20% 넘게) 제외. '
  'refresh_area_market_metrics() 가 매일 다시 계산한다. 백분위는 저장하지 않고 추천 RPC 가 그때의 후보 안에서 낸다.';
comment on column public.area_market_metrics.peak_price is
  '전고점(2013-01-01 이후). 7년 안(raw_half_from 반기부터)은 원본에서 직거래·해제·이상치를 빼고, 그 앞 반기는 반기 요약 최고가'
  '(그 반기 중앙값의 130% 를 넘으면 중앙값). 반기 요약은 직거래를 포함해 만들어져 7년 밖 값에는 직거래가 섞일 수 있다.';
comment on column public.area_market_metrics.defense_ratio is
  '가격 방어 = 현재가 ÷ 전고점(소수 4자리 반올림). 최근 12개월 유효 거래 2건 미만(거래 적음)이면 null.';

alter table public.area_market_metrics enable row level security;
revoke all on public.area_market_metrics from anon, authenticated;
grant select on public.area_market_metrics to anon, authenticated, service_role;
create policy "public read" on public.area_market_metrics for select to anon, authenticated using (true);

-- 이상치 판정 기준값: 거래마다 계약일 직전 12개월(계약일 − 12개월 < d < 계약일, 그날 거래는 비교 대상 아님)의
--   직거래·해제를 뺀 거래 중앙값. 비교 대상이 min_samples 건 미만이면 판정하지 않는다(null).
create function public.recommend_outlier_ok(p_price integer, p_median numeric, p_pct numeric)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  -- 중앙값보다 pct% 넘게 낮거나 높으면 이상치(정확히 ±pct% 는 남김). 판정 안 함(null)은 남김
  select p_median is null or (p_price * 100 >= p_median * (100 - p_pct) and p_price * 100 <= p_median * (100 + p_pct))
$$;
comment on function public.recommend_outlier_ok is '이상치가 아니면 true(정확히 ±pct% 는 남김, 기준 중앙값 null = 판정 안 함 → true).';
revoke all on function public.recommend_outlier_ok(integer, numeric, numeric) from public, anon;
grant execute on function public.recommend_outlier_ok(integer, numeric, numeric) to authenticated, service_role;

-- 매일 갱신. 모든 평형 행을 다시 쓴다(computed_at = 오늘 계산함, QA RM-X7. 약 6만 행). 돌려주는 값은 ops_metrics.detail 로 남긴다.
--   유효 거래 후보 = trades_recent·trades_archive 의 직거래·해제 아닌 거래(오늘까지)
--   판정은 필요한 거래만 한다(운영 실측: 146만 건을 다 판정하면 33초):
--     ① 최근 12개월 거래 전부 — 윈도 함수(직전 12개월 가격 배열)로 한 번에
--     ② 전고점(7년 안 원본) — 평형마다 최고가 거래(같은 가격 모두)만 판정하고, 모두 이상치인 평형만 그다음 최고가로 넘어간다
--        (운영 첫 회에 약 18% 평형이 넘어감). 처음 찾은 이상치 아닌 최고가 = 7년 안 전고점
create function public.refresh_area_market_metrics(p_today date default (now() at time zone 'Asia/Seoul')::date)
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
  v_t0        timestamptz := clock_timestamp();
  v_t_build   timestamptz;
  v_t_recent  timestamptz;
  v_t_peak    timestamptz;
begin
  v_raw_from := greatest(public.half_start(v_raw_half), v_peak_from);
  v_base_from := (least(v_raw_from, v_thin_from) - make_interval(months => v_out_m))::date;
  -- 윈도 틀: 직전 out_m 개월(경계 날 제외) ~ 전날. 날짜라 "− (out_m 개월 − 1일)" 이 "계약일 − out_m 개월 초과"와 같다
  v_win := make_interval(months => v_out_m) - interval '1 day';

  -- 유효 거래 후보(직거래·해제 제외)
  drop table if exists pg_temp._mv;
  create temp table _mv on commit drop as
  select r.area_type_id, r.contract_date as d, r.price as p
  from public.trades_recent r
  where r.cancelled_on is null and not r.is_direct
    and r.contract_date >= v_base_from and r.contract_date <= p_today
  union all
  select a.area_type_id, x.d, x.p
  from public.trades_archive a
  cross join lateral unnest(a.trades) as t (v)
  cross join lateral (select make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int as d, (t.v >> 19)::integer as p) x
  where a.year >= extract(year from v_base_from)::int
    and (t.v & 3) = 0
    and x.d >= v_base_from and x.d <= p_today;
  create index on _mv (area_type_id, d);
  analyze _mv;
  select count(*) into v_valid from _mv;
  v_t_build := clock_timestamp();

  -- ① 최근 12개월 판정
  drop table if exists pg_temp._mr;
  create temp table _mr on commit drop as
  select z.area_type_id, z.d, z.p,
         public.recommend_outlier_ok(z.p, case when z.cnt >= v_out_min
           then (select percentile_cont(0.5) within group (order by x) from unnest(z.arr) x)::numeric end, v_out_pct) as ok
  from (
    select v.area_type_id, v.d, v.p, count(*) over w as cnt, array_agg(v.p) over w as arr
    from _mv v
    where v.d > (v_thin_from - make_interval(months => v_out_m))::date
    window w as (partition by v.area_type_id order by v.d range between v_win preceding and interval '1 day' preceding)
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
  select v.area_type_id, v.d, v.p, public.recommend_outlier_ok(v.p, o.med, v_out_pct) as ok
  from (select m.area_type_id, max(m.p) as mp from _mv m where m.d >= v_raw_from group by m.area_type_id) n
  join _mv v on v.area_type_id = n.area_type_id and v.p = n.mp and v.d >= v_raw_from
  cross join lateral (
    select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end as med
    from _mv s
    where s.area_type_id = v.area_type_id and s.d < v.d and s.d > (v.d - make_interval(months => v_out_m))::date
  ) o;
  select count(*) into v_judged from _rd;
  analyze _rd;
  create temp table _mp on commit drop as
  select r.area_type_id, max(r.p) as p from _rd r where r.ok group by r.area_type_id;

  -- 2~3회차(집합): 넘어간 평형만 그다음 최고가 거래를 판정. 그래도 남은 평형은 아래 평형별 반복
  drop table if exists pg_temp._open;
  drop table if exists pg_temp._rd2;
  create temp table _open on commit drop as
  select r.area_type_id, min(r.p) as below from _rd r group by r.area_type_id having not bool_or(r.ok);
  create temp table _rd2 (area_type_id integer, d date, p integer, ok boolean) on commit drop;
  for v_round in 1 .. 2 loop
    exit when not exists (select 1 from _open);
    analyze _open;
    truncate _rd2;
    insert into _rd2
    select v.area_type_id, v.d, v.p, public.recommend_outlier_ok(v.p, o.med, v_out_pct)
    from (
      select m.area_type_id, max(m.p) as mp
      from _mv m join _open op on op.area_type_id = m.area_type_id
      where m.d >= v_raw_from and m.p < op.below
      group by m.area_type_id
    ) n
    join _mv v on v.area_type_id = n.area_type_id and v.p = n.mp and v.d >= v_raw_from
    cross join lateral (
      select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end as med
      from _mv s
      where s.area_type_id = v.area_type_id and s.d < v.d and s.d > (v.d - make_interval(months => v_out_m))::date
    ) o;
    v_judged := v_judged + (select count(*) from _rd2);
    analyze _rd2;
    insert into _mp select r.area_type_id, max(r.p) from _rd2 r where r.ok group by r.area_type_id;
    truncate _open;
    insert into _open select r.area_type_id, min(r.p) from _rd2 r group by r.area_type_id having not bool_or(r.ok);
  end loop;

  for v_area, v_below in
    select op.area_type_id, op.below from _open op
  loop
    v_rounds := v_rounds + 1;
    for v_d, v_p in
      select m.d, m.p from _mv m
      where m.area_type_id = v_area and m.d >= v_raw_from and m.p < v_below
      order by m.p desc, m.d
    loop
      select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end
        into v_med
      from _mv s
      where s.area_type_id = v_area and s.d < v_d and s.d > (v_d - make_interval(months => v_out_m))::date;
      v_judged := v_judged + 1;
      if public.recommend_outlier_ok(v_p, v_med, v_out_pct) then
        insert into _mp values (v_area, v_p);
        exit;
      end if;
    end loop;
  end loop;
  v_t_peak := clock_timestamp();

  with raw_peak as (
    select area_type_id, max(p) as p from _mp group by area_type_id
  ),
  -- 7년 밖 반기(2013 이후 ~ raw_half_from 앞): 반기 최고가, 그 반기 중앙값의 130% 를 넘으면 중앙값
  --   stats 반기 4칸 = [meta(반기 번호 하위 7비트), 최고가, 최저가, 중앙값] (pack_half_stats)
  half_peak as (
    select x.area_type_id,
           max(case when x.stats[i + 1] * 100 > x.stats[i + 3] * v_cap_pct then x.stats[i + 3] else x.stats[i + 1] end) as p
    from public.area_type_halves x
    cross join lateral generate_series(1, cardinality(x.stats), 4) as i
    where (x.stats[i] & 127) >= public.half_of(v_peak_from) and (x.stats[i] & 127) < v_raw_half
    group by x.area_type_id
  ),
  recent as (
    select area_type_id,
           count(*) filter (where ok)::integer as n12,
           floor(percentile_cont(0.5) within group (order by p) filter (where ok and d > v_cur_from))::integer as med6,
           (array_agg(p order by d desc, p desc) filter (where ok))[1] as last_p
    from _mr
    group by area_type_id
  ),
  per_area as (
    select a.id as area_type_id, a.complex_id,
           coalesce(rc.n12, 0) as n12,
           case when rc.med6 is not null then rc.med6
                when coalesce(rc.n12, 0) >= v_thin_min then rc.last_p end as cur,
           nullif(greatest(coalesce(rp.p, 0), coalesce(hp.p, 0)), 0) as peak
    from public.area_types a
    left join recent rc on rc.area_type_id = a.id
    left join raw_peak rp on rp.area_type_id = a.id
    left join half_peak hp on hp.area_type_id = a.id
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
    select pa.area_type_id,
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
    select area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover, now()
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
  '평형별 시장 지표 일일 재계산(BANB-128). 평형마다 1행을 다시 쓴다. pg_cron 이 실거래 일일 수집 뒤 부르고 결과를 ops_metrics(job=market_metrics)에 남긴다.';
revoke all on function public.refresh_area_market_metrics(date) from public, anon, authenticated;
grant execute on function public.refresh_area_market_metrics(date) to service_role;


-- ---------------------------------------------------------------------------
-- 3. 사용자 추천 설정 (사용자 1행)
--   filters     {"buckets": ["p20","p30"], "budget": true}
--   commuters   [{"who":"me"|"spouse", "mode":"transit"|"car", "work": {"station":"D004"} | {"sigungu":"11680"} | {"sigungu":"11680","umd":"10100"}}] 최대 2
--               근무지는 역 ID(국가철도공단 역번호) 또는 구·동 코드만. 주소·직장명 같은 자유 문자열은 DB 가 거부한다(QA RS-06).
--   preferences {"order": ["station","school","region","commute"], "off": [...], "regions": ["11680", …]}
--               order = 켜진 선호(순서대로), off = 칩으로 끈 선호, regions = 선호 구(최대 5)
-- ---------------------------------------------------------------------------
create function public.recommend_filters_ok(p jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('buckets', 'budget'))
     and (not p ? 'budget' or jsonb_typeof(p -> 'budget') = 'boolean')
     and (not p ? 'buckets' or (
           jsonb_typeof(p -> 'buckets') = 'array'
           and jsonb_array_length(p -> 'buckets') <= 5
           and not exists (select 1 from jsonb_array_elements(p -> 'buckets') b
                           where jsonb_typeof(b) <> 'string' or (b #>> '{}') not in ('u10', 'p20', 'p30', 'p40', 'o50'))
           and (select count(distinct b) = count(*) from jsonb_array_elements_text(p -> 'buckets') b)))
$$;

create function public.recommend_work_ok(w jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select jsonb_typeof(w) = 'object' and (
    -- 역: 역번호(영문 대문자·숫자 2~8자)
    ((select array_agg(k order by k) from jsonb_object_keys(w) k) = array['station']
      and jsonb_typeof(w -> 'station') = 'string' and (w ->> 'station') ~ '^[A-Z0-9]{2,8}$')
    -- 구, 또는 구 + 동(법정동 코드 뒤 5자리)
    or ((select array_agg(k order by k) from jsonb_object_keys(w) k) = array['sigungu']
      and jsonb_typeof(w -> 'sigungu') = 'string' and (w ->> 'sigungu') ~ '^[0-9]{5}$')
    or ((select array_agg(k order by k) from jsonb_object_keys(w) k) = array['sigungu', 'umd']
      and jsonb_typeof(w -> 'sigungu') = 'string' and (w ->> 'sigungu') ~ '^[0-9]{5}$'
      and jsonb_typeof(w -> 'umd') = 'string' and (w ->> 'umd') ~ '^[0-9]{5}$'))
$$;

create function public.recommend_commuters_ok(p jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) <= 2
     and not exists (
       select 1 from jsonb_array_elements(p) c
       where jsonb_typeof(c) <> 'object'
          or (select array_agg(k order by k) from jsonb_object_keys(c) k) <> array['mode', 'who', 'work']
          or jsonb_typeof(c -> 'who') <> 'string' or (c ->> 'who') not in ('me', 'spouse')
          or jsonb_typeof(c -> 'mode') <> 'string' or (c ->> 'mode') not in ('transit', 'car')
          or not public.recommend_work_ok(c -> 'work'))
     and (select count(distinct c ->> 'who') = count(*) from jsonb_array_elements(p) c)
$$;

create function public.recommend_preferences_ok(p jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k where k not in ('order', 'off', 'regions'))
     and (select bool_and(
            not p ? f or (
              jsonb_typeof(p -> f) = 'array'
              and not exists (select 1 from jsonb_array_elements(p -> f) e
                              where jsonb_typeof(e) <> 'string' or (e #>> '{}') not in ('station', 'school', 'region', 'commute'))))
          from unnest(array['order', 'off']) f)
     -- 켜진 것·끈 것을 합쳐 겹치지 않음(최대 4)
     and (select count(distinct e) = count(*)
          from (select jsonb_array_elements_text(coalesce(p -> 'order', '[]')) e
                union all
                select jsonb_array_elements_text(coalesce(p -> 'off', '[]'))) s)
     and (not p ? 'regions' or (
           jsonb_typeof(p -> 'regions') = 'array'
           and jsonb_array_length(p -> 'regions') <= 5
           and not exists (select 1 from jsonb_array_elements(p -> 'regions') e
                           where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[0-9]{5}$')
           and (select count(distinct e) = count(*) from jsonb_array_elements_text(p -> 'regions') e)))
$$;

revoke all on function public.recommend_filters_ok(jsonb) from public, anon;
revoke all on function public.recommend_work_ok(jsonb) from public, anon;
revoke all on function public.recommend_commuters_ok(jsonb) from public, anon;
revoke all on function public.recommend_preferences_ok(jsonb) from public, anon;
grant execute on function public.recommend_filters_ok(jsonb) to authenticated, service_role;
grant execute on function public.recommend_work_ok(jsonb) to authenticated, service_role;
grant execute on function public.recommend_commuters_ok(jsonb) to authenticated, service_role;
grant execute on function public.recommend_preferences_ok(jsonb) to authenticated, service_role;

create table public.user_preferences (
  user_id              uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  filters              jsonb not null default '{}'::jsonb check (public.recommend_filters_ok(filters)),
  commuters            jsonb not null default '[]'::jsonb check (public.recommend_commuters_ok(commuters)),
  preferences          jsonb not null default '{}'::jsonb check (public.recommend_preferences_ok(preferences)),
  excluded_complex_ids integer[] not null default '{}'
                       check (cardinality(excluded_complex_ids) <= 100 and array_position(excluded_complex_ids, null) is null),
  version              smallint not null default 1 check (version >= 1),
  updated_at           timestamptz not null default now()
);
comment on table public.user_preferences is
  '추천 설정(BANB-128). 사용자 1행. 근무지는 역 ID 또는 구·동 코드만(주소·직장명 안 받음). 행이 없으면 추천 질문 화면부터.';
comment on column public.user_preferences.excluded_complex_ids is '뺀 단지(단지 id, 최대 100). 점수 계산 뒤에 빼므로 다른 후보의 상위 % 는 바뀌지 않는다.';
comment on column public.user_preferences.version is '저장 형식 버전(지금 1). 형식을 바꾸면 올리고 앱이 옮긴다.';

create trigger user_preferences_set_updated_at
  before update on public.user_preferences
  for each row execute function public.set_updated_at();

alter table public.user_preferences enable row level security;
revoke all on public.user_preferences from anon, authenticated;
grant select, insert, update, delete on public.user_preferences to authenticated;
create policy "own rows select" on public.user_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own rows insert" on public.user_preferences for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "own rows update" on public.user_preferences for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows delete" on public.user_preferences for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 4. 추천 RPC
--   인자(사용자 id 는 받지 않는다 — 다른 사용자 설정을 읽을 길이 없음, QA RS-09)
--     p_buckets   평형 구간 키(u10·p20·p30·p40·o50). 빈 배열 = 평형 거르기 없음(다섯 개 전부도 앱이 빈 배열로 보냄)
--     p_budget    null = 예산 거르기 없음. {"area_over": 85, "limits": {"11680": [s, l], …}}
--                 s·l = 그 시군구에서 전용 area_over㎡ 이하·초과 평형의 "살 수 있는 최대 매수가"(만원).
--                 앱이 지도 "내 예산까지"와 같은 계산 엔진(src/lib/calc)으로 만원 단위까지 구해 넘긴다
--                 (필요 자금은 가격에 대해 줄지 않으므로 최근 1건 가격 ≤ 최대 매수가 ⇔ 필요 자금 ≤ 가용 현금).
--                 limits 에 없는 시군구·거래 없는 평형은 뺀다.
--     p_prefs     켜진 선호(순서대로): station·school·region·commute. 가중치 = recommend.scoring weights(1위 4 …)
--     p_regions   선호 구(최대 5)
--     p_commuters [{"same": "11680", "adjacent": ["11650", …]}] 최대 2. 앱이 인접 구 정적 파일로 만든다
--     p_excluded  뺀 단지 id. 점수·백분위 계산 뒤에 뺀다
--   돌려주는 값 {"candidates": N, "metricsAt": …, "items": [상위 limit 개]}
--   정렬: 1차 선호 점수 10점 구간(높은 순, 선호 없으면 없음) → 2차 시장 지표(높은 순, 없으면 맨 뒤) → 3차 평형 id
--   성능: 후보(최대 약 6만 평형)는 숫자 열만 임시 테이블에 두고, 백분위는 정렬한 배열에서 이분 탐색(width_bucket)으로,
--         정렬은 상위 limit 개만(top-N) 한다. 이름·근거 값은 고른 limit 개에만 붙인다. 임시 테이블을 써서 volatile.
create function public.recommend_complexes(
  p_buckets   text[]    default '{}',
  p_budget    jsonb     default null,
  p_prefs     text[]    default '{}',
  p_regions   text[]    default '{}',
  p_commuters jsonb     default '[]'::jsonb,
  p_excluded  integer[] default '{}'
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
  if p_budget is not null and (jsonb_typeof(p_budget -> 'limits') is distinct from 'object'
                               or jsonb_typeof(p_budget -> 'area_over') is distinct from 'number') then
    raise exception 'recommend_complexes: 예산 값이 잘못됐어요' using errcode = '22023';
  end if;

  v_cfg := public.recommend_scoring(v_today);
  v_band := (v_cfg ->> 'band')::float8;
  v_limit := (v_cfg ->> 'limit')::integer;
  v_min_grp := (v_cfg ->> 'turnover_min_group')::integer;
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
  select a.id, a.complex_id,
         case when a.exclusive_area < 50 then 1 when a.exclusive_area < 75 then 2
              when a.exclusive_area < 100 then 3 when a.exclusive_area < 125 then 4 else 5 end as bucket,
         m.defense_ratio::float8 as defense,
         m.complex_turnover::float8 as turnover,
         x.walk, x.st_done, x.el_d, x.ma_d, x.pa_d, x.acad, x.hosp,
         x.s_station, x.s_elem, x.s_mart, x.s_park, x.s_region, x.s_c1, x.s_c2
  from public.area_types a
  join cx x on x.id = a.complex_id
  left join public.area_market_metrics m on m.area_type_id = a.id
  left join lim on lim.code = x.sigungu_code
  where (cardinality(p_buckets) = 0 or
         (case when a.exclusive_area < 50 then 'u10' when a.exclusive_area < 75 then 'p20'
               when a.exclusive_area < 100 then 'p30' when a.exclusive_area < 125 then 'p40' else 'o50' end) = any (p_buckets))
    and (p_budget is null or (
          a.latest_price is not null
          and a.latest_price <= case when a.exclusive_area > v_area_over then lim.large else lim.small end));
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
         (coalesce(y.p_def, 0) + coalesce(y.p_turn, 0) + coalesce(y.p_fac, 0))
           / nullif((y.p_def is not null)::int + (y.p_turn is not null)::int + (y.p_fac is not null)::int, 0) as market,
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
  select array_agg(market order by market) into a_mkt from _rs where market is not null;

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
    'metricsAt', (select max(computed_at) from public.area_market_metrics),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'complexId', p.complex_id,
      'name', c.name,
      'sigunguCode', c.sigungu_code,
      'umdName', c.umd_name,
      'exclusiveArea', a.exclusive_area,
      'supplyArea', a.supply_area,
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
                     then ((1 + cardinality(a_mkt) - width_bucket(p.market, a_mkt)) * 100 + v_n - 1) / v_n end,
      'defense', jsonb_build_object('ratio', m.defense_ratio, 'pct', round(p.p_def::numeric, 4),
                                    'current', m.current_price, 'peak', m.peak_price, 'trades12', m.valid_trades_12m),
      'turnover', jsonb_build_object('value', m.complex_turnover, 'pct', round(p.p_turn::numeric, 4), 'trades12', m.valid_trades_12m),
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
    join public.area_types a on a.id = p.id
    join public.complexes c on c.id = p.complex_id
    left join public.area_market_metrics m on m.area_type_id = p.id
    left join public.complex_location_metrics l on l.complex_id = p.complex_id), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
comment on function public.recommend_complexes is
  '추천(BANB-128): 거르기(평형·예산) → 선호 점수(가중 평균) → 10점 구간 → 시장 지표(가격 방어·회전율·주변 시설 백분위 평균) 정렬. '
  '후보 전체 기준 백분위, 뺀 단지는 계산 뒤 제외, 상위 limit 개. 로그인 필요.';
revoke all on function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[]) from public, anon;
grant execute on function public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[]) to authenticated;
