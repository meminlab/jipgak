-- 반기 요약(2006~) + 전고점·전전고점 (명세 docs/spec-mvp.md v0.4 4·5·7절) — BANB-71
--
-- 이 마이그레이션이 만드는 것
--   1. area_types.early_peak_*            : 전전고점(2006-01-01~2012-12-31). peak_* 는 전고점(2013-01-01~)으로 뜻을 좁힌다.
--   2. area_type_halves                   : 평형 1행, 반기 배열(int[]) 압축 저장. 공개 읽기.
--   3. half_of / half_start / pack_half_stats / unpack_half_stats / raw_half_from : 반기 번호·인코딩 도우미
--   4. refresh_area_type_halves()         : 원본(trades_7y)이 6개월 모두 남은 반기를 다시 계산. 원본이 없는 반기(고정)는 그대로 둔다.
--      refresh_area_type_peaks()          : 반기 요약에서 전고점·전전고점 계산
--      refresh_area_type_summary()        : (교체) 기존 요약 + 위 두 함수 호출 → 일일 수집·해제 반영 시 자동 갱신
--   5. trades_history_staging + ingest_history_trades() + finalize_history_half() : 2006~2019 백필(원본은 반기 요약만 남기고 버림)
--   6. archive_trades()                   : (교체) 7년 넘은 원본은 그 반기 요약이 있을 때만 지운다
--   7. area_type_half_series()            : 장기 차트 조회 함수(평형 id → 2006 상반기~현재 반기 시계열). 공개.
--
-- 반기 번호: 2006 상반기 = 0, 2006 하반기 = 1, … (연도 − 2006) × 2 + (7월 이후면 1). 0~127 사용(2069년까지).
--   전전고점 = 반기 0~13(2006~2012), 전고점 = 반기 14 이후(2013~).
--
-- 저장 형식 (용량 실측 BANB-71: 평형마다 타입별 배열 5개로 저장하면 약 46MB, 이 형식은 약 24MB [6만 평형 기준 추정])
--   area_type_halves.stats = 거래가 있는 반기만, 반기 오름차순, 반기마다 int 4개
--     [meta, 최고가, 최저가, 중앙값]  (가격은 만원)
--     meta = (건수 << 15) | (최고가 계약일 − 반기 시작일 << 7) | 반기 번호
--            건수 0~65535(넘으면 65535), 일수 0~183, 반기 번호 0~127
--   인코딩은 pack_half_stats(), 디코딩은 unpack_half_stats() 가 맡는다. 화면은 area_type_half_series() 만 쓴다.
--
-- 고정 반기와 원본 반기
--   7년 보관 시작일(keep_from = 이번 달 1일 − 83개월)부터 6개월이 모두 원본에 있는 첫 반기 = raw_half_from(오늘).
--   그 반기부터는 원본에서 다시 계산할 수 있고(값 맞춤 대상), 그 앞 반기는 고정값이다(백필 결과 또는 원본이 지워지기 전 마지막 계산값).
--   월 삭제 작업은 지울 원본의 반기 요약이 있는지 확인하고 지운다(없으면 남기고 보고).

-- ---------------------------------------------------------------------------
-- 1. 전전고점 컬럼
-- ---------------------------------------------------------------------------
alter table public.area_types
  add column early_peak_price integer,
  add column early_peak_date  date,
  add constraint area_types_early_peak_pair check ((early_peak_price is null) = (early_peak_date is null));
comment on column public.area_types.peak_price is
  '전고점: 계약일 2013-01-01 이후 유효 거래(해제 제외) 최고가 만원. 같은 가격이면 먼저 도달한 날짜. 반기 요약에서 계산.';
comment on column public.area_types.early_peak_price is
  '전전고점: 계약일 2006-01-01~2012-12-31 유효 거래 최고가 만원. 같은 가격이면 먼저 도달한 날짜. 반기 요약에서 계산.';

-- ---------------------------------------------------------------------------
-- 2. 반기 번호·인코딩 도우미 (immutable, 공개 실행)
-- ---------------------------------------------------------------------------
create function public.half_of(p_date date)
returns smallint
language sql
immutable
parallel safe
set search_path = ''
as $$
  select ((extract(year from p_date)::int - 2006) * 2 + (extract(month from p_date)::int >= 7)::int)::smallint
$$;
comment on function public.half_of is '계약일 → 반기 번호(2006 상반기 = 0).';

create function public.half_start(p_half smallint)
returns date
language sql
immutable
parallel safe
set search_path = ''
as $$
  select make_date(2006 + p_half / 2, case when p_half % 2 = 0 then 1 else 7 end, 1)
$$;
comment on function public.half_start is '반기 번호 → 반기 시작일(1월 1일 또는 7월 1일).';

-- 6개월 원본이 모두 남아 있는 첫 반기. 그 앞 반기는 고정값(원본 없음)이다.
create function public.raw_half_from(p_today date)
returns smallint
language sql
immutable
parallel safe
set search_path = ''
as $$
  select (public.half_of(k) + (public.half_start(public.half_of(k)) < k)::int)::smallint
  from (select (date_trunc('month', p_today) - interval '83 months')::date as k) s
$$;
comment on function public.raw_half_from is
  '7년 보관 시작일(이번 달 1일 − 83개월) 이후 6개월이 모두 원본에 있는 첫 반기 번호. 이 반기부터 원본에서 다시 계산한다.';

create function public.pack_half_stats(
  p_half         smallint,
  p_count        integer,
  p_max_price    integer,
  p_max_date     date,
  p_min_price    integer,
  p_median_price integer
)
returns integer[]
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_day integer;
begin
  if p_half is null or p_half < 0 or p_half > 127 then
    raise exception 'pack_half_stats: half % out of range (0..127)', p_half using errcode = '22003';
  end if;
  if p_count is null or p_count < 1 or p_max_price is null or p_min_price is null or p_median_price is null then
    raise exception 'pack_half_stats: count >= 1 and prices are required' using errcode = '22023';
  end if;
  if p_max_date is null or p_max_date < public.half_start(p_half)
     or p_max_date >= public.half_start((p_half + 1)::smallint) then
    raise exception 'pack_half_stats: max_date % is not in half %', p_max_date, p_half using errcode = '22023';
  end if;
  v_day := p_max_date - public.half_start(p_half);
  return array[(least(p_count, 65535) << 15) | (v_day << 7) | p_half, p_max_price, p_min_price, p_median_price];
end;
$$;
comment on function public.pack_half_stats is 'area_type_halves.stats 의 반기 1개(int 4개) 인코딩.';

create function public.unpack_half_stats(p_stats integer[])
returns table (
  half_no      smallint,
  trade_count  integer,
  max_price    integer,
  max_date     date,
  min_price    integer,
  median_price integer
)
language sql
immutable
parallel safe
set search_path = ''
as $$
  select (p_stats[i] & 127)::smallint,
         p_stats[i] >> 15,
         p_stats[i + 1],
         public.half_start((p_stats[i] & 127)::smallint) + ((p_stats[i] >> 7) & 255),
         p_stats[i + 2],
         p_stats[i + 3]
  from generate_series(1, coalesce(cardinality(p_stats), 0), 4) as i
$$;
comment on function public.unpack_half_stats is 'area_type_halves.stats 디코딩(반기마다 1행).';

-- ---------------------------------------------------------------------------
-- 3. 반기 요약 테이블 (평형 1행)
-- ---------------------------------------------------------------------------
create table public.area_type_halves (
  area_type_id integer primary key references public.area_types (id) on delete cascade,
  stats        integer[] not null
               check (array_ndims(stats) = 1 and cardinality(stats) > 0 and cardinality(stats) % 4 = 0)
);
comment on table public.area_type_halves is
  '평형별 반기 요약(2006 상반기~). 해제 거래 제외. stats 형식은 pack_half_stats() 참고. 거래가 없는 평형은 행이 없다.';

alter table public.area_type_halves enable row level security;
revoke all on public.area_type_halves from anon, authenticated;
grant select on public.area_type_halves to anon, authenticated, service_role;
create policy "public read" on public.area_type_halves for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- 4. 원본 반기 재계산 + 고점 계산
-- ---------------------------------------------------------------------------
-- 중앙값: 짝수 건이면 가운데 두 값의 평균, 만원 미만 내림(Q21). percentile_cont 는 두 값의 평균을 돌려준다.
-- 최고가 계약일: 같은 가격이면 먼저 도달한 날짜.
create function public.refresh_area_type_halves(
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
    select t.area_type_id,
           public.half_of(t.contract_date) as h,
           count(*)::integer as cnt,
           max(t.price) as mx,
           min(t.price) as mn,
           floor(percentile_cont(0.5) within group (order by t.price))::integer as med,
           (array_agg(t.contract_date order by t.price desc, t.contract_date))[1] as mxd
    from public.trades_7y t
    join ids on ids.id = t.area_type_id
    where not t.is_cancelled
      and t.contract_date >= public.half_start(v_from)
    group by t.area_type_id, public.half_of(t.contract_date)
  ),
  slots as (
    -- 고정 반기(원본이 6개월 다 남아 있지 않은 반기)는 저장된 값을 그대로 쓴다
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
comment on function public.refresh_area_type_halves is
  '평형의 원본 반기(raw_half_from 이후)를 trades_7y 에서 다시 계산(해제 제외). 고정 반기는 그대로. 바뀐 행 수를 돌려준다.';

create function public.refresh_area_type_peaks(p_area_type_ids integer[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with ids as (
    select distinct a.id
    from unnest(p_area_type_ids) as u (id)
    join public.area_types a on a.id = u.id
  ),
  slots as (
    select x.area_type_id, u.half_no, u.max_price, u.max_date
    from public.area_type_halves x
    join ids on ids.id = x.area_type_id
    cross join lateral public.unpack_half_stats(x.stats) u
  ),
  early as (
    select distinct on (area_type_id) area_type_id, max_price, max_date
    from slots where half_no < 14
    order by area_type_id, max_price desc, max_date
  ),
  late as (
    select distinct on (area_type_id) area_type_id, max_price, max_date
    from slots where half_no >= 14
    order by area_type_id, max_price desc, max_date
  )
  update public.area_types a
  set peak_price       = l.max_price,
      peak_date        = l.max_date,
      early_peak_price = e.max_price,
      early_peak_date  = e.max_date
  from ids
  left join early e on e.area_type_id = ids.id
  left join late l on l.area_type_id = ids.id
  where a.id = ids.id
    and (a.peak_price, a.peak_date, a.early_peak_price, a.early_peak_date)
        is distinct from (l.max_price, l.max_date, e.max_price, e.max_date);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.refresh_area_type_peaks is
  '반기 요약에서 전전고점(반기 0~13 = 2006~2012)·전고점(반기 14~ = 2013~)을 계산. 거래가 없으면 null.';

-- 기존 요약 갱신(BANB-66)에 반기 요약·고점 갱신을 붙인다. ingest_trades(일일 수집·해제 반영)와 archive_trades 가 부른다.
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
    select distinct on (t.area_type_id) t.area_type_id, t.price, t.contract_date
    from public.trades_7y t
    join ids on ids.id = t.area_type_id
    where not t.is_cancelled
    order by t.area_type_id, t.contract_date desc, t.price desc
  ),
  six as (
    select r.area_type_id, min(r.price) as min_p, max(r.price) as max_p
    from public.trades_recent r
    join ids on ids.id = r.area_type_id
    where r.cancelled_on is null
      and r.contract_date > (p_today - interval '6 months')::date
      and r.contract_date <= p_today
    group by r.area_type_id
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
comment on function public.refresh_area_type_summary is
  '평형 요약(최근가·6개월 최저/최고) + 반기 요약(원본 반기) + 전고점·전전고점 재계산. 해제 거래 제외.';

-- 배포 직후 1회(그리고 필요할 때) 전체 평형의 원본 반기·고점을 다시 계산한다.
create function public.rebuild_area_type_halves(p_today date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids     integer[];
  v_halves  integer;
  v_peaks   integer;
begin
  select array_agg(id) into v_ids from public.area_types;
  v_halves := public.refresh_area_type_halves(v_ids, p_today);
  v_peaks := public.refresh_area_type_peaks(v_ids);
  return jsonb_build_object('area_types', coalesce(cardinality(v_ids), 0), 'halves_rows_changed', v_halves,
                            'peaks_changed', v_peaks, 'raw_half_from', public.raw_half_from(p_today));
end;
$$;
comment on function public.rebuild_area_type_halves is '전체 평형의 원본 반기 요약·고점 재계산(배포 직후 1회).';

-- ---------------------------------------------------------------------------
-- 5. 2006~2019 백필: 반기 단위로 모았다가 요약만 남기고 원본은 지운다
-- ---------------------------------------------------------------------------
create table public.trades_history_staging (
  area_type_id  integer  not null references public.area_types (id) on delete cascade,
  contract_date date     not null,
  price         integer  not null check (price > 0),
  floor         smallint,
  dong          text,
  is_cancelled  boolean  not null
);
comment on table public.trades_history_staging is
  '백필 임시 보관. 반기의 모든 시군구·월을 받으면 finalize_history_half() 가 요약으로 옮기고 지운다. trades_recent 와 같은 키로 중복을 막아 같은 달을 다시 받아도 두 번 세지 않는다.';
create unique index trades_history_staging_dedup_key
  on public.trades_history_staging (area_type_id, contract_date, price, floor, dong)
  nulls not distinct;
alter table public.trades_history_staging enable row level security;
revoke all on public.trades_history_staging from anon, authenticated;

-- 백필 범위(고정): 2006-01-01 ~ 2019-12-31 = 반기 0~27. 2020-01 이후는 7년 원본에서 계산한다.
--   p_rows 원소 키: apt_seq, exclusive_area, build_year, contract_date, price, floor, dong, is_cancelled
--   * 기존 평형(apt_seq + 전용면적 0.01㎡)에 매칭되는 거래만 남긴다. 단지·평형을 새로 만들지 않는다.
--   * 재건축 전 건물 거래 제외: 거래 buildYear 와 complexes.build_year 가 둘 다 있고 다르면 뺀다.
--     둘 중 하나라도 비어 있으면 포함하고 build_year_unknown 으로 센다(Q20).
--   * 같은 키(평형·계약일·가격·층·동) 거래가 유효·해제로 함께 오면 유효 거래를 남긴다(ingest_trades 와 같은 규칙).
create function public.ingest_history_trades(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total      integer;
  v_range      integer;
  v_unmatched  integer;
  v_rebuild    integer;
  v_unknown    integer;
  v_cancelled  integer;
  v_staged     integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'ingest_history_trades: p_rows must be a json array' using errcode = '22023';
  end if;

  drop table if exists pg_temp._h;
  create temp table _h on commit drop as
  select
    nullif(trim(r ->> 'apt_seq'), '')               as apt_seq,
    round((r ->> 'exclusive_area')::numeric, 2)     as exclusive_area,
    (r ->> 'build_year')::smallint                  as build_year,
    (r ->> 'contract_date')::date                   as contract_date,
    (r ->> 'price')::integer                        as price,
    (r ->> 'floor')::smallint                       as floor,
    nullif(trim(r ->> 'dong'), '')                  as dong,
    coalesce((r ->> 'is_cancelled')::boolean, false) as is_cancelled
  from jsonb_array_elements(p_rows) as r;

  delete from _h where apt_seq is null or exclusive_area is null or exclusive_area <= 0
                    or contract_date is null or price is null or price <= 0;
  select count(*) into v_total from _h;

  delete from _h where contract_date < date '2006-01-01' or contract_date > date '2019-12-31';
  get diagnostics v_range = row_count;

  alter table _h add column area_type_id integer, add column complex_build_year smallint;
  update _h
  set area_type_id = a.id, complex_build_year = c.build_year
  from public.complexes c
  join public.area_types a on a.complex_id = c.id
  where c.apt_seq = _h.apt_seq and a.exclusive_area = _h.exclusive_area;

  delete from _h where area_type_id is null;
  get diagnostics v_unmatched = row_count;

  delete from _h where build_year is not null and complex_build_year is not null and build_year <> complex_build_year;
  get diagnostics v_rebuild = row_count;

  select count(*) filter (where build_year is null or complex_build_year is null),
         count(*) filter (where is_cancelled)
  into v_unknown, v_cancelled
  from _h;

  with src as (
    select distinct on (area_type_id, contract_date, price, floor, dong)
      area_type_id, contract_date, price, floor, dong, is_cancelled
    from _h
    order by area_type_id, contract_date, price, floor, dong, is_cancelled
  ),
  ins as (
    insert into public.trades_history_staging as s (area_type_id, contract_date, price, floor, dong, is_cancelled)
    select area_type_id, contract_date, price, floor, dong, is_cancelled from src
    on conflict (area_type_id, contract_date, price, floor, dong) do update
      set is_cancelled = s.is_cancelled and excluded.is_cancelled
      where s.is_cancelled and not excluded.is_cancelled
    returning 1
  )
  select count(*) into v_staged from ins;

  return jsonb_build_object(
    'rows', v_total,
    'out_of_range', v_range,
    'unmatched', v_unmatched,
    'rebuild_excluded', v_rebuild,
    'build_year_unknown', v_unknown,
    'cancelled', v_cancelled,
    'staged', v_staged
  );
end;
$$;
comment on function public.ingest_history_trades is
  '백필 전용. 시군구×월 응답을 기존 평형에 매칭해 임시 보관(재건축 전 거래·미매칭·범위 밖 제외). 건수를 돌려준다.';

-- 반기 하나의 모든 시군구·월을 받은 뒤 부른다. 그 반기를 요약으로 옮기고 임시 보관분을 지운 뒤 고점을 다시 계산한다.
create function public.finalize_history_half(p_half smallint, p_today date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids     integer[];
  v_deleted integer;
  v_peaks   integer;
begin
  if p_half is null or p_half < 0 or p_half >= public.raw_half_from(p_today) then
    raise exception 'finalize_history_half: half % is not a fixed half (0..%)', p_half, public.raw_half_from(p_today) - 1
      using errcode = '22023';
  end if;

  with agg as (
    select s.area_type_id,
           count(*)::integer as cnt,
           max(s.price) as mx,
           min(s.price) as mn,
           floor(percentile_cont(0.5) within group (order by s.price))::integer as med,
           (array_agg(s.contract_date order by s.price desc, s.contract_date))[1] as mxd
    from public.trades_history_staging s
    where not s.is_cancelled
      and s.contract_date >= public.half_start(p_half)
      and s.contract_date < public.half_start((p_half + 1)::smallint)
    group by s.area_type_id
  ),
  slots as (
    select x.area_type_id, u.half_no as h, u.trade_count as cnt, u.max_price as mx, u.min_price as mn,
           u.median_price as med, u.max_date as mxd
    from public.area_type_halves x
    join agg on agg.area_type_id = x.area_type_id
    cross join lateral public.unpack_half_stats(x.stats) u
    where u.half_no <> p_half
    union all
    select area_type_id, p_half, cnt, mx, mn, med, mxd from agg
  ),
  packed as (
    select s.area_type_id, array_agg(p.e order by s.h, p.k) as stats
    from slots s
    cross join lateral unnest(public.pack_half_stats(s.h, s.cnt, s.mx, s.mxd, s.mn, s.med)) with ordinality as p (e, k)
    group by s.area_type_id
  ),
  up as (
    insert into public.area_type_halves as x (area_type_id, stats)
    select area_type_id, stats from packed
    on conflict (area_type_id) do update
      set stats = excluded.stats
      where x.stats is distinct from excluded.stats
    returning x.area_type_id
  )
  select array_agg(area_type_id) into v_ids from up;

  delete from public.trades_history_staging s
  where s.contract_date >= public.half_start(p_half)
    and s.contract_date < public.half_start((p_half + 1)::smallint);
  get diagnostics v_deleted = row_count;

  v_peaks := coalesce(public.refresh_area_type_peaks(v_ids), 0);

  return jsonb_build_object(
    'half', p_half,
    'area_types', coalesce(cardinality(v_ids), 0),
    'staging_deleted', v_deleted,
    'peaks_changed', v_peaks
  );
end;
$$;
comment on function public.finalize_history_half is
  '백필 반기 마감: 임시 보관 거래(해제 제외)를 반기 요약으로 옮기고 지운 뒤 고점 재계산. 고정 반기만 허용.';

-- ---------------------------------------------------------------------------
-- 6. 월 이관·삭제 (교체): 7년 넘은 원본은 그 반기 요약이 있을 때만 지운다
--   BANB-66 과 달라진 점
--   * 24개월 지난 거래는 7년 기준과 상관없이 모두 배열로 옮긴 뒤, 7년 넘은 원소를 아래 확인을 거쳐 지운다.
--   * (평형, 연도) 행에 7년 넘은 유효 거래가 있는데 그 반기 요약이 없으면 그 행은 지우지도 다듬지도 않는다
--     (kept_without_summary 로 보고. 요약이 생기면 다음 달 작업이 지운다).
-- ---------------------------------------------------------------------------
create or replace function public.archive_trades(p_today date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent_from  date := (date_trunc('month', p_today) - interval '23 months')::date;
  v_keep_from    date := (date_trunc('month', p_today) - interval '83 months')::date;
  v_keep_year    smallint := extract(year from v_keep_from)::smallint;
  v_moved        bigint;
  v_kept         integer;
  v_purged_rows  integer;
  v_trimmed_rows integer;
  v_relatest     integer;
begin
  -- 1) 24개월 지난 거래 → 배열
  drop table if exists pg_temp._moved;
  create temp table _moved on commit drop as
  with del as (
    delete from public.trades_recent r
    where r.contract_date < v_recent_from
    returning r.area_type_id, r.contract_date, r.price, r.floor, r.is_direct, r.cancelled_on
  )
  select * from del;

  insert into public.trades_archive as a (area_type_id, year, trades)
  select m.area_type_id,
         extract(year from m.contract_date)::smallint,
         array_agg(public.pack_archived_trade(m.contract_date, m.price, m.floor, m.is_direct,
                                              m.cancelled_on is not null)
                   order by m.contract_date, m.price)
  from _moved m
  group by m.area_type_id, extract(year from m.contract_date)
  on conflict (area_type_id, year) do update
    set trades = a.trades || excluded.trades;

  select count(*) into v_moved from _moved;

  -- 2) 7년 넘은 유효 거래가 있는데 그 반기 요약이 없는 (평형, 연도) 행은 이번 달에 지우지 않는다
  drop table if exists pg_temp._keep;
  create temp table _keep on commit drop as
  select distinct o.area_type_id, o.year
  from (
    select a.area_type_id, a.year, public.half_of(make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int) as h
    from public.trades_archive a
    cross join lateral unnest(a.trades) as t (v)
    where a.year <= v_keep_year
      and (t.v & 2) = 0
      and make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int < v_keep_from
  ) o
  where not exists (
    select 1
    from public.area_type_halves x
    cross join lateral public.unpack_half_stats(x.stats) u
    where x.area_type_id = o.area_type_id and u.half_no = o.h
  );
  select count(*) into v_kept from _keep;

  -- 3) 7년 지난 연도 행 삭제 + 경계 연도에서 모든 원소가 기준일 이전인 행 삭제
  delete from public.trades_archive a
  where (a.year < v_keep_year
         or (a.year = v_keep_year
             and not exists (
               select 1 from unnest(a.trades) as t (v)
               where make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int >= v_keep_from)))
    and not exists (select 1 from _keep k where k.area_type_id = a.area_type_id and k.year = a.year);
  get diagnostics v_purged_rows = row_count;

  -- 4) 경계 연도: 기준일 이전 원소만 제거 (남는 원소가 있는 행만 남아 있음)
  update public.trades_archive a
  set trades = (
    select array_agg(t.v order by t.ord)
    from unnest(a.trades) with ordinality as t (v, ord)
    where make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int >= v_keep_from
  )
  where a.year = v_keep_year
    and exists (
      select 1 from unnest(a.trades) as t (v)
      where make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int < v_keep_from)
    and not exists (select 1 from _keep k where k.area_type_id = a.area_type_id and k.year = a.year);
  get diagnostics v_trimmed_rows = row_count;

  -- 5) 7년 삭제로 최근 거래가 사라진 평형은 최근가를 다시 계산
  select public.refresh_area_type_summary(array_agg(id), p_today) into v_relatest
  from public.area_types where latest_date < v_keep_from;

  return jsonb_build_object(
    'recent_from', v_recent_from,
    'keep_from', v_keep_from,
    'moved_trades', v_moved,
    'deleted_archive_rows', v_purged_rows,
    'trimmed_archive_rows', v_trimmed_rows,
    'kept_without_summary', v_kept,
    'latest_refreshed', coalesce(v_relatest, 0)
  );
end;
$$;
comment on function public.archive_trades is
  '24개월 지난 실거래를 trades_archive 로 이관, 84개월 지난 실거래는 반기 요약이 있을 때만 삭제. 매월 pg_cron + 최초 적재 중 수시 호출.';

-- ---------------------------------------------------------------------------
-- 7. 장기 차트 조회 (공개): 평형 id → 2006 상반기 ~ 현재 반기, 시간순
--   거래 없는 반기는 trade_count 0, 가격 null(화면은 비움). 진행 중 반기는 in_progress = true.
--   요약이 없는 평형(없는 id 포함)은 빈 결과.
-- ---------------------------------------------------------------------------
create function public.area_type_half_series(p_area_type_id integer, p_today date default null)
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
    select stats from public.area_type_halves where area_type_id = p_area_type_id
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
comment on function public.area_type_half_series is
  '장기 흐름 차트: 평형의 2006 상반기~현재 반기 요약(해제 제외). half 1 = 상반기, 2 = 하반기. 요약 없는 평형은 빈 결과.';

-- ---------------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------------
-- 공개 실행: 반기 계산 도우미와 조회 함수
revoke all on function public.half_of(date) from public;
revoke all on function public.half_start(smallint) from public;
revoke all on function public.raw_half_from(date) from public;
revoke all on function public.unpack_half_stats(integer[]) from public;
revoke all on function public.area_type_half_series(integer, date) from public;
grant execute on function public.half_of(date) to anon, authenticated, service_role;
grant execute on function public.half_start(smallint) to anon, authenticated, service_role;
grant execute on function public.raw_half_from(date) to anon, authenticated, service_role;
grant execute on function public.unpack_half_stats(integer[]) to anon, authenticated, service_role;
grant execute on function public.area_type_half_series(integer, date) to anon, authenticated, service_role;

-- service_role 전용: 쓰기 함수
revoke all on function public.pack_half_stats(smallint, integer, integer, date, integer, integer) from public, anon, authenticated;
revoke all on function public.refresh_area_type_halves(integer[], date) from public, anon, authenticated;
revoke all on function public.refresh_area_type_peaks(integer[]) from public, anon, authenticated;
revoke all on function public.rebuild_area_type_halves(date) from public, anon, authenticated;
revoke all on function public.ingest_history_trades(jsonb) from public, anon, authenticated;
revoke all on function public.finalize_history_half(smallint, date) from public, anon, authenticated;
grant execute on function public.pack_half_stats(smallint, integer, integer, date, integer, integer) to service_role;
grant execute on function public.refresh_area_type_halves(integer[], date) to service_role;
grant execute on function public.refresh_area_type_peaks(integer[]) to service_role;
grant execute on function public.rebuild_area_type_halves(date) to service_role;
grant execute on function public.ingest_history_trades(jsonb) to service_role;
grant execute on function public.finalize_history_half(smallint, date) to service_role;
-- create or replace 는 기존 권한을 유지하지만, 명시해 둔다
revoke all on function public.refresh_area_type_summary(integer[], date) from public, anon, authenticated;
revoke all on function public.archive_trades(date) from public, anon, authenticated;
grant execute on function public.refresh_area_type_summary(integer[], date) to service_role;
grant execute on function public.archive_trades(date) to service_role;
