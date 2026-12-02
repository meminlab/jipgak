-- 평형 요약 갱신 성능 수정 — BANB-71 운영 장애 대응 (2026-12-02)
--
-- 증상: 20261203000000 배포 뒤 운영 7년 적재의 ingest_trades 가 statement timeout 으로 실패.
-- 원인: refresh_area_type_halves / refresh_area_type_summary 가 trades_7y 뷰를 평형 id 목록과 조인할 때
--   플래너가 해시 조인을 골라 trades_recent 전체(50만 행)와 trades_archive 전체(12만 행 → 65만 원소)를 매번 풀었다.
--   운영에서 평형 737개 갱신에 반기 2.7초 + 최근가 0.6초 → 시군구×월 1회 적재가 시간 초과.
-- 수정: 평형마다 LATERAL 로 trades_recent 유니크 인덱스(area_type_id 선두)와 trades_archive PK(area_type_id, year)를
--   타게 한다. 계산 규칙·결과는 바뀌지 않는다(같은 입력이면 같은 값).
-- 운영에는 2026-12-02 09:05 KST 에 이 파일 내용이 먼저 반영됐다(테스트 스크립트 실수로 트랜잭션 없이 실행). 그래서 모두 create or replace 로 둔다.

-- 평형 1개의 유효 거래(해제 제외), p_from 이후. 두 갱신 함수가 같이 쓴다.
create or replace function public.area_type_valid_trades(p_area_type_id integer, p_from date)
returns table (contract_date date, price integer)
language sql
stable
set search_path = ''
as $$
  select r.contract_date, r.price
  from public.trades_recent r
  where r.area_type_id = p_area_type_id and r.cancelled_on is null and r.contract_date >= p_from
  union all
  select x.d, x.p
  from public.trades_archive a
  cross join lateral unnest(a.trades) as t (v)
  cross join lateral (select make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int as d, (t.v >> 19)::integer as p) x
  where a.area_type_id = p_area_type_id
    and a.year >= extract(year from p_from)::int
    and (t.v & 2) = 0
    and x.d >= p_from
$$;
comment on function public.area_type_valid_trades is
  '평형 1개의 유효 거래(해제 제외) — 인덱스로 그 평형 행만 읽는다. 요약 갱신 함수 내부용.';
revoke all on function public.area_type_valid_trades(integer, date) from public, anon, authenticated;
grant execute on function public.area_type_valid_trades(integer, date) to service_role;

create or replace function public.refresh_area_type_halves(
  p_area_type_ids integer[],
  p_today         date default current_date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from  smallint := public.raw_half_from(p_today);
  v_count integer;
begin
  with ids as (
    select distinct a.id
    from unnest(p_area_type_ids) as u (id)
    join public.area_types a on a.id = u.id
  ),
  agg as (
    select ids.id as area_type_id,
           public.half_of(t.contract_date) as h,
           count(*)::integer as cnt,
           max(t.price) as mx,
           min(t.price) as mn,
           floor(percentile_cont(0.5) within group (order by t.price))::integer as med,
           (array_agg(t.contract_date order by t.price desc, t.contract_date))[1] as mxd
    from ids
    cross join lateral public.area_type_valid_trades(ids.id, public.half_start(v_from)) t
    group by ids.id, public.half_of(t.contract_date)
  ),
  slots as (
    select x.area_type_id, u.half_no as h, u.trade_count as cnt, u.max_price as mx, u.min_price as mn,
           u.median_price as med, u.max_date as mxd
    from public.area_type_halves x
    join ids on ids.id = x.area_type_id
    cross join lateral public.unpack_half_stats(x.stats) u
    where u.half_no < v_from
    union all
    select area_type_id, h, cnt, mx, mn, med, mxd from agg
  ),
  packed as (
    select s.area_type_id, array_agg(p.e order by s.h, p.k) as stats
    from slots s
    cross join lateral unnest(public.pack_half_stats(s.h, s.cnt, s.mx, s.mxd, s.mn, s.med)) with ordinality as p (e, k)
    group by s.area_type_id
  ),
  del as (
    delete from public.area_type_halves x
    using ids
    where x.area_type_id = ids.id
      and not exists (select 1 from packed p where p.area_type_id = ids.id)
    returning 1
  ),
  up as (
    insert into public.area_type_halves as x (area_type_id, stats)
    select area_type_id, stats from packed
    on conflict (area_type_id) do update
      set stats = excluded.stats
      where x.stats is distinct from excluded.stats
    returning 1
  )
  select (select count(*) from del) + (select count(*) from up) into v_count;

  return v_count;
end;
$$;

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
  return v_count;
end;
$$;
