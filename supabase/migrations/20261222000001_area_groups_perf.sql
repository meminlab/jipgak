-- 평형 그룹 갱신 성능 수정 — BANB-143 운영 적용 중 발견 (2026-12-09)
--
-- 증상: 20261222000000 적용 뒤 rebuild_area_groups(1,000단지)가 100~115초, 세 번째 배치는 5분 제한에 걸림.
-- 원인: refresh_area_groups 의 두 곳이 그룹마다 전체 집합을 다시 훑었다(그룹 수 × 반기 수).
--   ① 전고점·전전고점: 두 번 참조해 물리화된 CTE 를 그룹마다 lateral 로 거름
--   ② 원본 반기 최고가 날짜: 반기마다 타입별 최고가 CTE 를 상관 서브쿼리로 거름
--   일일 수집(ingest_trades, PostgREST 8초 제한) 경로에도 같은 함수가 붙어 있어 큰 호출이면 시간 초과가 날 수 있었다.
-- 수정: 둘 다 distinct on 한 번 + 조인으로 바꾼다. 계산 규칙·결과는 같다(같은 입력이면 같은 값).

create or replace function public.refresh_area_groups(
  p_complex_ids integer[],
  p_today       date default current_date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from    smallint := public.raw_half_from(p_today);
  v_changed integer;
  v_deleted integer;
begin
  if p_complex_ids is null or cardinality(p_complex_ids) = 0 then
    return 0;
  end if;

  drop table if exists pg_temp._ag_m;
  create temp table _ag_m on commit drop as
  select m.complex_id, m.group_id, m.area_type_id
  from public.area_group_members(p_complex_ids) m;

  -- 타입별 값 + 최근 7년 유효 거래 수(trades_7y 와 같은 범위, 해제 제외). 인덱스로 그 타입 행만 읽는다.
  drop table if exists pg_temp._ag_t;
  create temp table _ag_t on commit drop as
  select m.complex_id, m.group_id, a.id, a.exclusive_area, a.supply_area,
         a.latest_price, a.latest_date, a.min_price_6m, a.max_price_6m,
         (select count(*) from public.trades_recent r where r.area_type_id = a.id and r.cancelled_on is null)
         + coalesce((select count(*) from public.trades_archive x cross join lateral unnest(x.trades) as t (v)
                     where x.area_type_id = a.id and (t.v & 2) = 0), 0) as n
  from _ag_m m
  join public.area_types a on a.id = m.area_type_id;

  drop table if exists pg_temp._ag_g;
  create temp table _ag_g on commit drop as
  select t.group_id as id,
         min(t.complex_id) as complex_id,
         array_agg(t.id order by t.exclusive_area, t.id) as area_type_ids,
         (array_agg(t.id order by t.n desc, t.exclusive_area, t.id))[1] as rep_area_type_id,
         count(*)::smallint as type_count,
         min(t.exclusive_area) as exclusive_min,
         max(t.exclusive_area) as exclusive_max,
         min(t.supply_area) as supply_min,
         max(t.supply_area) as supply_max,
         -- 대표에 공급이 있으면 대표 값(대표가 같은 순서의 첫째), 없으면 공급 있는 타입 중 거래 수 최다
         (array_agg(t.supply_area order by t.n desc, t.exclusive_area, t.id) filter (where t.supply_area is not null))[1]
           as display_supply_area,
         sum(t.n)::integer as trade_count_7y,
         (array_agg(t.latest_price order by t.latest_date desc, t.latest_price desc) filter (where t.latest_date is not null))[1]
           as latest_price,
         max(t.latest_date) as latest_date,
         min(t.min_price_6m) as min_price_6m,
         max(t.max_price_6m) as max_price_6m
  from _ag_t t
  group by t.group_id;

  -- 반기 요약: 타입 1개 그룹은 그 타입 요약 그대로, 여러 타입은 합쳐서 다시 만든다
  drop table if exists pg_temp._ag_s;
  create temp table _ag_s on commit drop as
  with multi as (
    select m.group_id, m.area_type_id
    from _ag_m m
    join _ag_g g on g.id = m.group_id
    where g.type_count > 1
  ),
  -- 고정 반기(원본 없음): 저장된 타입별 요약을 합친다. 중앙값 = 건수 가중 평균 내림(근사).
  fixed as (
    select mu.group_id, u.half_no as h,
           sum(u.trade_count)::integer as cnt,
           max(u.max_price) as mx,
           min(u.min_price) as mn,
           floor(sum(u.median_price::numeric * u.trade_count) / sum(u.trade_count))::integer as med,  -- 근사값
           (array_agg(u.max_date order by u.max_price desc, u.max_date desc))[1] as mxd
    from multi mu
    join public.area_type_halves x on x.area_type_id = mu.area_type_id
    cross join lateral public.unpack_half_stats(x.stats) u
    where u.half_no < v_from
    group by mu.group_id, u.half_no
  ),
  -- 원본 반기: 합친 유효 거래(해제 제외)로 다시 계산
  raw_t as (
    select mu.group_id, mu.area_type_id, t.contract_date, t.price, public.half_of(t.contract_date) as h
    from multi mu
    cross join lateral public.area_type_valid_trades(mu.area_type_id, public.half_start(v_from)) t
  ),
  raw_type_max as (  -- 타입별 최고가와 그 날짜(같은 가격이면 먼저 도달한 날 — 타입 요약과 같은 규칙)
    select group_id, area_type_id, h, max(price) as mx,
           (array_agg(contract_date order by price desc, contract_date))[1] as mxd
    from raw_t
    group by group_id, area_type_id, h
  ),
  raw_agg as (
    select r.group_id, r.h, count(*)::integer as cnt, max(r.price) as mx, min(r.price) as mn,
           floor(percentile_cont(0.5) within group (order by r.price))::integer as med
    from raw_t r
    group by r.group_id, r.h
  ),
  raw_mxd as (  -- 두 타입이 같은 최고가면 늦은 날짜(AQ4)
    select distinct on (group_id, h) group_id, h, mxd
    from raw_type_max
    order by group_id, h, mx desc, mxd desc
  ),
  raw_slots as (
    select a.group_id, a.h, a.cnt, a.mx, a.mn, a.med, m.mxd
    from raw_agg a
    join raw_mxd m on m.group_id = a.group_id and m.h = a.h
  ),
  slots as (
    select group_id, h, cnt, mx, mn, med, mxd from fixed
    union all
    select group_id, h, cnt, mx, mn, med, mxd from raw_slots
  )
  select s.group_id as id, array_agg(p.e order by s.h, p.k) as stats
  from slots s
  cross join lateral unnest(public.pack_half_stats(s.h, s.cnt, s.mx, s.mxd, s.mn, s.med)) with ordinality as p (e, k)
  group by s.group_id
  union all
  select g.id, x.stats
  from _ag_g g
  join public.area_type_halves x on x.area_type_id = g.area_type_ids[1]
  where g.type_count = 1;

  -- 전고점(반기 14~ = 2013~)·전전고점(반기 0~13): 그룹 반기 요약에서. 같은 가격이면 먼저 도달한 날짜.
  drop table if exists pg_temp._ag_p;
  create temp table _ag_p on commit drop as
  with u as (
    select s.id, x.half_no, x.max_price, x.max_date
    from _ag_s s cross join lateral public.unpack_half_stats(s.stats) x
  ),
  late as (
    select distinct on (u.id) u.id, u.max_price, u.max_date from u where u.half_no >= 14
    order by u.id, u.max_price desc, u.max_date
  ),
  early as (
    select distinct on (u.id) u.id, u.max_price, u.max_date from u where u.half_no < 14
    order by u.id, u.max_price desc, u.max_date
  )
  select g.id,
         l.max_price as peak_price, l.max_date as peak_date,
         e.max_price as early_peak_price, e.max_date as early_peak_date
  from _ag_g g
  left join late l on l.id = g.id
  left join early e on e.id = g.id;

  -- 구성이 바뀌어 없어진 그룹
  delete from public.area_groups x
  where x.complex_id = any(p_complex_ids)
    and not exists (select 1 from _ag_g g where g.id = x.id);
  get diagnostics v_deleted = row_count;

  insert into public.area_groups as x (
    id, complex_id, area_type_ids, rep_area_type_id, type_count, exclusive_min, exclusive_max, supply_min, supply_max,
    display_supply_area, trade_count_7y, latest_price, latest_date, min_price_6m, max_price_6m,
    peak_price, peak_date, early_peak_price, early_peak_date, stats, computed_on)
  select g.id, g.complex_id, g.area_type_ids, g.rep_area_type_id, g.type_count, g.exclusive_min, g.exclusive_max,
         g.supply_min, g.supply_max, g.display_supply_area, g.trade_count_7y, g.latest_price, g.latest_date,
         g.min_price_6m, g.max_price_6m, p.peak_price, p.peak_date, p.early_peak_price, p.early_peak_date, s.stats, p_today
  from _ag_g g
  join _ag_p p on p.id = g.id
  left join _ag_s s on s.id = g.id
  on conflict (id) do update
    set complex_id = excluded.complex_id, area_type_ids = excluded.area_type_ids,
        rep_area_type_id = excluded.rep_area_type_id, type_count = excluded.type_count,
        exclusive_min = excluded.exclusive_min, exclusive_max = excluded.exclusive_max,
        supply_min = excluded.supply_min, supply_max = excluded.supply_max,
        display_supply_area = excluded.display_supply_area, trade_count_7y = excluded.trade_count_7y,
        latest_price = excluded.latest_price, latest_date = excluded.latest_date,
        min_price_6m = excluded.min_price_6m, max_price_6m = excluded.max_price_6m,
        peak_price = excluded.peak_price, peak_date = excluded.peak_date,
        early_peak_price = excluded.early_peak_price, early_peak_date = excluded.early_peak_date,
        stats = excluded.stats, computed_on = excluded.computed_on
    where (x.complex_id, x.area_type_ids, x.rep_area_type_id, x.type_count, x.exclusive_min, x.exclusive_max,
           x.supply_min, x.supply_max, x.display_supply_area, x.trade_count_7y, x.latest_price, x.latest_date,
           x.min_price_6m, x.max_price_6m, x.peak_price, x.peak_date, x.early_peak_price, x.early_peak_date, x.stats)
          is distinct from
          (excluded.complex_id, excluded.area_type_ids, excluded.rep_area_type_id, excluded.type_count,
           excluded.exclusive_min, excluded.exclusive_max, excluded.supply_min, excluded.supply_max,
           excluded.display_supply_area, excluded.trade_count_7y, excluded.latest_price, excluded.latest_date,
           excluded.min_price_6m, excluded.max_price_6m, excluded.peak_price, excluded.peak_date,
           excluded.early_peak_price, excluded.early_peak_date, excluded.stats);
  get diagnostics v_changed = row_count;

  return v_changed + v_deleted;
end;
$$;

revoke all on function public.refresh_area_groups(integer[], date) from public, anon, authenticated;
grant execute on function public.refresh_area_groups(integer[], date) to service_role;
