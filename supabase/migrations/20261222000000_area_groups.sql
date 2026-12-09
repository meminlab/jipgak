-- 평형 그룹(같은 평형 1줄) — BANB-143 (부모 BANB-141, 명세 = BANB-143 본문 "명세 (기획 확정 2026-12-09)")
--
-- 국토부 원문 전용면적 그대로 나뉜 area_types(59.99 / 60.00 …)를 단지 안에서 한 평형으로 묶어 보여 준다.
-- 원본(area_types·trades_*·area_type_halves·user_*)은 지우거나 다른 id 로 옮기지 않는다. 그룹은 원본에서 계산되는 값이다.
--
-- 이 마이그레이션이 만드는 것
--   1. area_groups                     : 그룹 1행(구성 타입 id, 대표 타입, 표시 면적, 합친 값). 공개 읽기. 지도·상세가 읽는다.
--   2. area_group_members(단지들)      : 묶기 기준(그룹 최소 전용과 1㎡ 미만이면 같은 그룹) — 순수 계산
--   3. refresh_area_groups(단지들, 오늘)    : 그룹 구성·대표·표시 면적·최근가·6개월 범위·반기 요약·전고점·거래 수 다시 계산
--      refresh_area_group_rent(단지들, 오늘): 그룹 전월세(전세가율·갭·월세수익률) — 합친 매매·전월세 거래로
--   4. 기존 갱신 경로에 연결(교체): refresh_area_type_summary(일일 수집·해제·월 이관) → 그룹,
--      refresh_area_type_rent_stats(전월세 적재·매일 창 밀림) → 그룹 전월세, save_supply_areas(공급면적) → 그룹 표시
--   5. area_group_half_series(타입 id) : 장기 차트(그룹의 합친 반기 시계열). 어느 타입 id 를 줘도 그 그룹. 공개.
--   6. rebuild_area_groups(이후 단지 id, 개수, 오늘) : 배포 직후 전체 그룹 계산을 나눠서(타임아웃 주의, 20261219 사례)
--
-- 그룹 id = 그룹에서 전용이 가장 작은 타입의 area_types.id. 새 타입이 들어와 구성이 바뀌면 행을 다시 쓴다(고정 ID 아님).
-- 저장된 area_type_id(스크랩·메모·비교·링크)는 area_type_ids 에 그 id 가 든 그룹으로 해석한다(area_type_ids @> array[id]).
--
-- 값 계산(명세 4절, 모든 타입 거래를 합쳐서)
--   대표 타입      : 최근 7년 유효 거래(해제 제외) 수 최다 → 전용 작은 것 → id 작은 것. 거래 수 기준일 = 그룹 계산 시점(AQ2).
--   ㎡ 표시        : exclusive_min(화면에서 정수 버림). 평 표시 = display_supply_area(대표 공급, 없으면 공급 있는 타입 중 위 순서 첫째).
--   최근가         : 타입별 최근가(해제 제외, 같은 날이면 높은 가격) 중 계약일 최대 → 같은 날이면 높은 가격 = 합친 거래의 최근가.
--   6개월 최저·최고: 타입별 값의 최저·최고(같은 창) = 합친 거래의 최저·최고.
--   반기 요약      : 건수 합, 최고·최저 = 그룹 최고·최저, 최고가 날짜 = 최고가를 낸 타입의 날짜(같은 값이면 늦은 날짜, AQ4).
--                    중앙값: 원본 반기(raw_half_from 이후) = 합친 원본으로 다시 계산,
--                            고정 반기(원본 없음) = 타입별 중앙값의 건수 가중 평균, 만원 내림 → **근사값**.
--   전고점·전전고점: 그룹 반기 요약에서(기존 refresh_area_type_peaks 와 같은 규칙: 최고가, 같으면 먼저 도달한 반기의 날짜).
--   전월세         : 합친 매매(6개월, 해제 제외)·전월세(갱신 제외) 거래로 calc_rent_stats.
--   타입 1개 그룹  : 반기 요약·전월세 값은 그 타입 값을 그대로 쓴다(회귀 없음).
-- 직거래·해제 처리는 바꾸지 않는다(반기 요약·최근가는 지금처럼 해제만 뺀다).

-- ---------------------------------------------------------------------------
-- 1. 그룹 테이블
-- ---------------------------------------------------------------------------
create table public.area_groups (
  id                  integer primary key,  -- 그룹에서 전용이 가장 작은 타입의 area_types.id
  complex_id          integer not null references public.complexes (id) on delete cascade,
  area_type_ids       integer[] not null check (cardinality(area_type_ids) >= 1),  -- 전용 오름차순
  rep_area_type_id    integer not null references public.area_types (id) on delete cascade,
  type_count          smallint not null check (type_count >= 1),
  exclusive_min       numeric(6,2) not null,
  exclusive_max       numeric(6,2) not null,
  supply_min          numeric(6,2),  -- 공급면적 있는 타입만으로(AQ3)
  supply_max          numeric(6,2),
  display_supply_area numeric(6,2),  -- 평 표시용 공급면적
  trade_count_7y      integer not null default 0,  -- 최근 7년 유효 거래(해제 제외) 수 합
  latest_price        integer,
  latest_date         date,
  min_price_6m        integer,
  max_price_6m        integer,
  peak_price          integer,
  peak_date           date,
  early_peak_price    integer,
  early_peak_date     date,
  stats               integer[],  -- 반기 요약(pack_half_stats 형식). 거래 없으면 null
  jeonse_price        integer,
  jeonse_count        integer,
  jeonse_ratio        integer,
  jeonse_gap          integer,
  rent_yield_tenths   integer,
  rent_count          integer,
  computed_on         date not null,  -- 그룹 값 계산 기준일(대표 타입 거래 수 기준일)
  check (exclusive_min <= exclusive_max),
  check ((latest_price is null) = (latest_date is null)),
  check ((min_price_6m is null) = (max_price_6m is null)),
  check ((peak_price is null) = (peak_date is null)),
  check ((early_peak_price is null) = (early_peak_date is null))
);
create index area_groups_complex_id on public.area_groups (complex_id);
create index area_groups_area_type_ids on public.area_groups using gin (area_type_ids);
comment on table public.area_groups is
  '평형 그룹(BANB-143): 같은 단지에서 그룹 최소 전용과 1㎡ 미만 차이인 타입을 한 평형으로 묶은 계산값. '
  '원본 area_types 는 그대로. refresh_area_groups()/refresh_area_group_rent() 가 다시 쓴다.';
comment on column public.area_groups.id is '그룹에서 전용이 가장 작은 타입의 area_types.id. 구성이 바뀌면 바뀐다(저장 키로 쓰지 않는다).';
comment on column public.area_groups.rep_area_type_id is
  '대표 타입: 최근 7년 유효 거래(해제 제외) 수 최다 → 전용 작은 것 → id 작은 것. 새로 스크랩하면 이 id 로 저장한다.';
comment on column public.area_groups.stats is
  '그룹 반기 요약(pack_half_stats 형식). 고정 반기(원본 없음) 중앙값은 타입별 중앙값의 건수 가중 평균(만원 내림) = 근사값.';

alter table public.area_groups enable row level security;
revoke all on public.area_groups from anon, authenticated;
grant select on public.area_groups to anon, authenticated, service_role;
create policy "public read" on public.area_groups for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. 묶기 기준: 단지마다 전용 오름차순으로 보면서, 그룹 최소 전용과 1㎡ 이상 차이 나면 새 그룹.
--    (이웃끼리 비교하는 연쇄가 아니라 그룹 최소값 기준 — 84.10·84.90·85.05 는 한 그룹, 85.20 은 새 그룹)
-- ---------------------------------------------------------------------------
create function public.area_group_members(p_complex_ids integer[])
returns table (complex_id integer, group_id integer, area_type_id integer)
language plpgsql
stable
set search_path = ''
as $$
declare
  r          record;
  v_complex  integer;
  v_min      numeric;
  v_group    integer;
begin
  for r in
    select a.complex_id, a.id, a.exclusive_area
    from public.area_types a
    where a.complex_id = any(p_complex_ids)
    order by a.complex_id, a.exclusive_area, a.id
  loop
    if v_complex is distinct from r.complex_id or r.exclusive_area - v_min >= 1 then
      v_complex := r.complex_id;
      v_min := r.exclusive_area;
      v_group := r.id;
    end if;
    complex_id := r.complex_id;
    group_id := v_group;
    area_type_id := r.id;
    return next;
  end loop;
end;
$$;
comment on function public.area_group_members is
  '단지들의 평형 그룹 구성(타입 → 그룹 id). 그룹 최소 전용과 차이 1㎡ 미만 = 같은 그룹, 1㎡ 이상 = 새 그룹.';

-- ---------------------------------------------------------------------------
-- 3. 그룹 다시 계산 (전월세 칸은 그대로 둔다 → refresh_area_group_rent)
-- ---------------------------------------------------------------------------
create function public.refresh_area_groups(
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
  raw_slots as (
    select a.group_id, a.h, a.cnt, a.mx, a.mn, a.med,
           (select (array_agg(tm.mxd order by tm.mx desc, tm.mxd desc))[1]
            from raw_type_max tm where tm.group_id = a.group_id and tm.h = a.h) as mxd  -- 두 타입이 같은 최고가면 늦은 날짜(AQ4)
    from raw_agg a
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
  )
  select g.id,
         l.max_price as peak_price, l.max_date as peak_date,
         e.max_price as early_peak_price, e.max_date as early_peak_date
  from _ag_g g
  left join lateral (
    select u.max_price, u.max_date from u where u.id = g.id and u.half_no >= 14
    order by u.max_price desc, u.max_date limit 1
  ) l on true
  left join lateral (
    select u.max_price, u.max_date from u where u.id = g.id and u.half_no < 14
    order by u.max_price desc, u.max_date limit 1
  ) e on true;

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
comment on function public.refresh_area_groups is
  '단지들의 평형 그룹 구성·대표·표시 면적·최근가·6개월 범위·반기 요약·고점·거래 수를 다시 계산(전월세 칸 제외). 바뀐 행 수.';

-- 그룹 전월세: 타입 1개 그룹은 타입 값 그대로, 여러 타입은 합친 거래로 calc_rent_stats(BANB-98 과 같은 창·규칙).
create function public.refresh_area_group_rent(
  p_complex_ids integer[],
  p_today       date default current_date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from  date := (p_today - interval '6 months')::date;
  v_count integer;
begin
  if p_complex_ids is null or cardinality(p_complex_ids) = 0 then
    return 0;
  end if;

  with g as (
    select x.id, x.area_type_ids, x.type_count
    from public.area_groups x
    where x.complex_id = any(p_complex_ids)
  ),
  calc as (
    select g.id, a.jeonse_price, a.jeonse_count, a.jeonse_ratio, a.jeonse_gap, a.rent_yield_tenths, a.rent_count
    from g
    join public.area_types a on a.id = g.area_type_ids[1]
    where g.type_count = 1
    union all
    select g.id, s.jeonse_price, s.jeonse_count, s.jeonse_ratio, s.jeonse_gap, s.rent_yield_tenths, s.rent_count
    from g
    cross join lateral public.calc_rent_stats(
      array(select r.price from public.trades_recent r
            where r.area_type_id = any(g.area_type_ids) and r.cancelled_on is null
              and r.contract_date > v_from and r.contract_date <= p_today),
      array(select t.deposit from public.rent_trades t
            cross join lateral generate_series(1, t.trade_count) gs
            where t.area_type_id = any(g.area_type_ids) and t.contract_kind <> 2 and t.monthly_rent = 0
              and t.contract_date > v_from and t.contract_date <= p_today),
      array(select t.deposit from public.rent_trades t
            cross join lateral generate_series(1, t.trade_count) gs
            where t.area_type_id = any(g.area_type_ids) and t.contract_kind <> 2 and t.monthly_rent > 0
              and t.contract_date > v_from and t.contract_date <= p_today
            order by t.area_type_id, t.contract_date, t.deposit, t.monthly_rent, t.contract_kind),
      array(select t.monthly_rent from public.rent_trades t
            cross join lateral generate_series(1, t.trade_count) gs
            where t.area_type_id = any(g.area_type_ids) and t.contract_kind <> 2 and t.monthly_rent > 0
              and t.contract_date > v_from and t.contract_date <= p_today
            order by t.area_type_id, t.contract_date, t.deposit, t.monthly_rent, t.contract_kind)
    ) s
    where g.type_count > 1
  )
  update public.area_groups x
  set jeonse_price      = c.jeonse_price,
      jeonse_count      = c.jeonse_count,
      jeonse_ratio      = c.jeonse_ratio,
      jeonse_gap        = c.jeonse_gap,
      rent_yield_tenths = c.rent_yield_tenths,
      rent_count        = c.rent_count
  from calc c
  where x.id = c.id
    and (x.jeonse_price, x.jeonse_count, x.jeonse_ratio, x.jeonse_gap, x.rent_yield_tenths, x.rent_count)
        is distinct from (c.jeonse_price, c.jeonse_count, c.jeonse_ratio, c.jeonse_gap, c.rent_yield_tenths, c.rent_count);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.refresh_area_group_rent is
  '단지들의 그룹 전월세 요약(전세가·전세가율·갭·월세수익률·건수). 타입 1개 그룹은 타입 값, 여러 타입은 합친 거래로. 바뀐 행 수.';

-- 평형 id 목록 → 그 단지 id 목록
create function public.complex_ids_of_area_types(p_area_type_ids integer[])
returns integer[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct a.complex_id), '{}'::integer[])
  from public.area_types a
  where a.id = any(p_area_type_ids)
$$;

-- ---------------------------------------------------------------------------
-- 4. 기존 갱신 경로에 연결
-- ---------------------------------------------------------------------------
-- 4-1. 매매 요약 갱신(20261211000000_rent_trades 본문) + 그룹 갱신 1줄. 그룹 전월세는 마지막 전월세 갱신(4-2)이 맞춘다.
create or replace function public.refresh_area_type_summary(
  p_area_type_ids integer[],
  p_today         date default current_date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with ids as (
    select distinct unnest(p_area_type_ids) as id
  ),
  latest as (
    select ids.id as area_type_id, l.price, l.contract_date
    from ids
    cross join lateral (
      select t.price, t.contract_date
      from public.area_type_valid_trades(ids.id, date '2000-01-01') t
      order by t.contract_date desc, t.price desc
      limit 1
    ) l
  ),
  six as (
    select ids.id as area_type_id, s.min_p, s.max_p
    from ids
    cross join lateral (
      select min(r.price) as min_p, max(r.price) as max_p
      from public.trades_recent r
      where r.area_type_id = ids.id
        and r.cancelled_on is null
        and r.contract_date > (p_today - interval '6 months')::date
        and r.contract_date <= p_today
    ) s
    where s.min_p is not null
  )
  update public.area_types a
  set latest_price       = l.price,
      latest_date        = l.contract_date,
      min_price_6m       = s.min_p,
      max_price_6m       = s.max_p,
      summary_updated_at = now()
  from ids
  left join latest l on l.area_type_id = ids.id
  left join six s on s.area_type_id = ids.id
  where a.id = ids.id;

  get diagnostics v_count = row_count;

  perform public.refresh_area_type_halves(p_area_type_ids, p_today);
  perform public.refresh_area_type_peaks(p_area_type_ids);
  -- BANB-143: 타입 값이 바뀐 단지의 평형 그룹(구성·대표·합친 값). 새 타입이 들어온 단지도 여기서 다시 묶인다.
  perform public.refresh_area_groups(public.complex_ids_of_area_types(p_area_type_ids), p_today);
  -- BANB-98: 매매가 바뀌면 전세가율·갭·월세수익률도 바뀐다(끝에서 그룹 전월세도 맞춘다)
  perform public.refresh_area_type_rent_stats(p_area_type_ids, p_today);
  return v_count;
end;
$$;

-- 4-2. 전월세 요약 갱신(20261211000000_rent_trades 본문) + 끝에 그룹 전월세. 전월세 적재·매일 창 밀림·매매 요약 갱신이 부른다.
create or replace function public.refresh_area_type_rent_stats(
  p_area_type_ids integer[],
  p_today         date default current_date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from  date := (p_today - interval '6 months')::date;
  v_count integer;
begin
  with ids as (
    select distinct a.id
    from unnest(p_area_type_ids) as u (id)
    join public.area_types a on a.id = u.id
  ),
  calc as (
    select ids.id, s.*
    from ids
    cross join lateral public.calc_rent_stats(
      array(select r.price from public.trades_recent r
            where r.area_type_id = ids.id and r.cancelled_on is null
              and r.contract_date > v_from and r.contract_date <= p_today),
      array(select t.deposit from public.rent_trades t
            cross join lateral generate_series(1, t.trade_count) g
            where t.area_type_id = ids.id and t.contract_kind <> 2 and t.monthly_rent = 0
              and t.contract_date > v_from and t.contract_date <= p_today),
      array(select t.deposit from public.rent_trades t
            cross join lateral generate_series(1, t.trade_count) g
            where t.area_type_id = ids.id and t.contract_kind <> 2 and t.monthly_rent > 0
              and t.contract_date > v_from and t.contract_date <= p_today
            order by t.contract_date, t.deposit, t.monthly_rent, t.contract_kind),
      array(select t.monthly_rent from public.rent_trades t
            cross join lateral generate_series(1, t.trade_count) g
            where t.area_type_id = ids.id and t.contract_kind <> 2 and t.monthly_rent > 0
              and t.contract_date > v_from and t.contract_date <= p_today
            order by t.contract_date, t.deposit, t.monthly_rent, t.contract_kind)
    ) s
  )
  update public.area_types a
  set jeonse_price      = c.jeonse_price,
      jeonse_count      = c.jeonse_count,
      jeonse_ratio      = c.jeonse_ratio,
      jeonse_gap        = c.jeonse_gap,
      rent_yield_tenths = c.rent_yield_tenths,
      rent_count        = c.rent_count,
      rent_stats_on     = p_today
  from calc c
  where a.id = c.id
    and (a.jeonse_price, a.jeonse_count, a.jeonse_ratio, a.jeonse_gap, a.rent_yield_tenths, a.rent_count)
        is distinct from (c.jeonse_price, c.jeonse_count, c.jeonse_ratio, c.jeonse_gap, c.rent_yield_tenths, c.rent_count);

  get diagnostics v_count = row_count;

  -- BANB-143: 그룹 전월세(합친 거래). 타입 값이 같아도 합친 결과는 바뀔 수 있어 대상 단지 전체를 다시 본다.
  perform public.refresh_area_group_rent(public.complex_ids_of_area_types(p_area_type_ids), p_today);
  return v_count;
end;
$$;

-- 4-3. 공급면적 저장(20261204000000_supply_area 본문) + 그 단지 그룹 표시(평·공급 범위) 갱신
create or replace function public.save_supply_areas(p_complex_id integer, p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with r as (
    select (e->>'id')::integer as id,
           nullif(e->>'supply_cm2', '')::integer as supply_cm2
    from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) e
  ),
  u as (
    update public.area_types a
    set supply_area = case when r.supply_cm2 > 0 then (r.supply_cm2 / 100.0)::numeric(6,2) end,
        supply_area_source = case when r.supply_cm2 > 0 then 'ledger' else 'not_found' end,
        supply_area_checked_at = now()
    from r
    where a.id = r.id
      and a.complex_id = p_complex_id
      and a.supply_area_source is null
    returning 1
  )
  select count(*)::integer into v_count from u;

  if v_count > 0 then
    perform public.refresh_area_groups(array[p_complex_id], (now() at time zone 'Asia/Seoul')::date);
  end if;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. 장기 차트 조회(공개): 타입 id → 그 타입이 든 그룹의 2006 상반기~현재 반기. 형식은 area_type_half_series 와 같다.
--    그룹이 없거나 거래가 없으면 빈 결과.
-- ---------------------------------------------------------------------------
create function public.area_group_half_series(p_area_type_id integer, p_today date default null)
returns table (
  period_start date,
  year         smallint,
  half         smallint,
  in_progress  boolean,
  trade_count  integer,
  max_price    integer,
  max_date     date,
  min_price    integer,
  median_price integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with x as (
    select g.stats from public.area_groups g
    where g.area_type_ids @> array[p_area_type_id] and g.stats is not null
    limit 1
  ),
  cur as (
    select public.half_of(coalesce(p_today, (now() at time zone 'Asia/Seoul')::date)) as h
  ),
  u as (
    select s.* from x cross join lateral public.unpack_half_stats(x.stats) s
  )
  select public.half_start(g::smallint),
         (2006 + g / 2)::smallint,
         (g % 2 + 1)::smallint,
         g = cur.h,
         coalesce(u.trade_count, 0),
         u.max_price,
         u.max_date,
         u.min_price,
         u.median_price
  from x
  cross join cur
  cross join generate_series(0, cur.h) as g
  left join u on u.half_no = g
  order by g
$$;
comment on function public.area_group_half_series is
  '장기 흐름 차트(BANB-143): 타입 id 가 든 평형 그룹의 2006 상반기~현재 반기 요약(해제 제외, 고정 반기 중앙값은 근사).';

-- ---------------------------------------------------------------------------
-- 6. 전체 다시 계산(배포 직후, 나눠서): 단지 id > p_after 인 단지 p_limit 개. next_after 가 null 이면 끝.
-- ---------------------------------------------------------------------------
create function public.rebuild_area_groups(
  p_after integer default 0,
  p_limit integer default 2000,
  p_today date default (now() at time zone 'Asia/Seoul')::date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids     integer[];
  v_changed integer := 0;
  v_rent    integer := 0;
  v_start   timestamptz := clock_timestamp();
begin
  select array_agg(id order by id) into v_ids
  from (
    select c.id from public.complexes c
    where c.id > p_after and exists (select 1 from public.area_types a where a.complex_id = c.id)
    order by c.id
    limit p_limit
  ) s;

  if v_ids is not null then
    v_changed := public.refresh_area_groups(v_ids, p_today);
    v_rent := public.refresh_area_group_rent(v_ids, p_today);
  end if;

  return jsonb_build_object(
    'complexes', coalesce(cardinality(v_ids), 0),
    'groups_changed', v_changed,
    'rent_changed', v_rent,
    'next_after', case when coalesce(cardinality(v_ids), 0) = p_limit then v_ids[p_limit] end,
    'ms', (extract(epoch from clock_timestamp() - v_start) * 1000)::integer);
end;
$$;
comment on function public.rebuild_area_groups is
  '평형 그룹 전체 다시 계산(배포 직후 1회, 단지 id 순으로 나눠서). next_after 를 다음 p_after 로 넘긴다. null 이면 끝.';

-- ---------------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------------
revoke all on function public.area_group_half_series(integer, date) from public;
grant execute on function public.area_group_half_series(integer, date) to anon, authenticated, service_role;

revoke all on function public.area_group_members(integer[]) from public, anon, authenticated;
revoke all on function public.refresh_area_groups(integer[], date) from public, anon, authenticated;
revoke all on function public.refresh_area_group_rent(integer[], date) from public, anon, authenticated;
revoke all on function public.complex_ids_of_area_types(integer[]) from public, anon, authenticated;
revoke all on function public.rebuild_area_groups(integer, integer, date) from public, anon, authenticated;
grant execute on function public.area_group_members(integer[]) to service_role;
grant execute on function public.refresh_area_groups(integer[], date) to service_role;
grant execute on function public.refresh_area_group_rent(integer[], date) to service_role;
grant execute on function public.complex_ids_of_area_types(integer[]) to service_role;
grant execute on function public.rebuild_area_groups(integer, integer, date) to service_role;
-- create or replace 는 기존 권한을 유지하지만, 명시해 둔다
revoke all on function public.refresh_area_type_summary(integer[], date) from public, anon, authenticated;
revoke all on function public.refresh_area_type_rent_stats(integer[], date) from public, anon, authenticated;
revoke all on function public.save_supply_areas(integer, jsonb) from public, anon, authenticated;
grant execute on function public.refresh_area_type_summary(integer[], date) to service_role;
grant execute on function public.refresh_area_type_rent_stats(integer[], date) to service_role;
grant execute on function public.save_supply_areas(integer, jsonb) to service_role;
