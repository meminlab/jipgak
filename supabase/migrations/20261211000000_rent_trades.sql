-- 전월세 실거래(최근 7개월) + 평형별 전세가·전세가율·갭·월세수익률 — BANB-98 (BANB-92 확정 명세 v1 F6)
--
-- 이 마이그레이션이 만드는 것
--   1. rent_trades                     : 전월세 원본. 평형 id·계약일·보증금·월세·계약구분 + 같은 값 건수. 최근 7개월만 둔다.
--   2. area_types.jeonse_* / rent_*    : 평형별 요약(전세가·전세 건수·전세가율·갭·월세수익률·월세 건수·기준일). 지도·상세는 이 값만 읽는다.
--   3. median_floor / rent_yield_median / calc_rent_stats : 계산 정의(순수 함수). 정수 연산만 쓴다(표시값 = 판정값, 부동소수 오차 없음).
--      refresh_area_type_rent_stats()  : 평형 목록의 요약 재계산. 값이 바뀐 평형만 쓴다.
--   4. ingest_rent_trades()            : 수집 함수가 API 1회 응답분(시군구×월)을 넘기면 평형에 매칭해 upsert + 바뀐 평형 재계산.
--   5. refresh_rent_window()           : 매일 — 7개월 지난 원본 삭제 + 6개월 창이 밀려 바뀐 평형 재계산.
--   6. refresh_area_type_summary()     : (교체) 매매 요약 갱신 끝에 전월세 요약도 다시 계산(매매만 새로 들어와도 비율이 바뀜).
--
-- 계산 정의 (확정, 평형 단위)
--   창      : 최근 6개월 = (오늘 − 6개월, 오늘]. 매매 6개월 최저·최고(refresh_area_type_summary)와 같은 식(BANB-76).
--   거래    : 전세 = 월세 0, 월세 = 월세 > 0(반전세 포함). 계약구분 "갱신"(앞뒤 공백 정리 후)은 뺀다. 빈 값·신규·그 밖은 넣는다.
--   전세가  : 창 안 전세 보증금 중위값. 짝수 건이면 가운데 두 값 평균의 만원 미만 내림.
--   매매가  : 창 안 매매(해제 제외) 가격 중위값. 같은 방식.
--   전세가율: 전세가 × 100 ÷ 매매가, 정수 % 내림.            갭: 매매가 − 전세가(만원, 음수 = 마이너스 갭).
--   월세수익률: 월세 거래마다 (월세 × 12) ÷ (매매가 − 보증금) × 100, 그 중위값을 소수 첫째 자리 내림.
--             매매가 − 보증금 ≤ 0 인 거래는 뺀다. 저장은 0.1% 단위 정수(rent_yield_tenths, 33 = 3.3%).
--   미확인  : 창 안 전세(또는 계산에 쓸 월세) 0건, 또는 매매 0건이면 그 값은 null.
--   건수    : 계산에 쓴 건수(갱신·매매가 이하 보증금 등을 뺀 뒤). 0건이면 null 로 둔다(값이 없는 평형에 쓰기를 만들지 않음).

-- ---------------------------------------------------------------------------
-- 1. 전월세 원본
--   API 에 거래 고유 ID 가 없고 원본에 층을 두지 않으므로, 같은 (평형, 계약일, 보증금, 월세, 계약구분)은 1행으로 두고
--   trade_count 에 건수를 센다. 시군구×월 응답 1회분이 그 달의 전부이므로 다시 받을 때 건수를 그 값으로 덮어쓴다.
-- ---------------------------------------------------------------------------
create table public.rent_trades (
  area_type_id  integer  not null references public.area_types (id) on delete cascade,
  contract_date date     not null,                                   -- 계약일
  deposit       integer  not null check (deposit >= 0),             -- 보증금 만원
  monthly_rent  integer  not null check (monthly_rent >= 0),        -- 월세 만원 (0 = 전세)
  contract_kind smallint not null check (contract_kind in (0, 1, 2, 9)),  -- 계약구분 0 빈 값 / 1 신규 / 2 갱신 / 9 그 밖
  trade_count   smallint not null default 1 check (trade_count >= 1),     -- 같은 값 거래 건수
  check (deposit > 0 or monthly_rent > 0)
);
comment on table public.rent_trades is
  '전월세 실거래 원본(최근 7개월, BANB-98). 같은 (평형, 계약일, 보증금, 월세, 계약구분)은 1행 + trade_count. 7개월 지난 행은 매일 지운다.';
comment on column public.rent_trades.contract_kind is
  '계약구분(앞뒤 공백 정리 후): 0 빈 값 / 1 신규 / 2 갱신(계산에서 뺌) / 9 그 밖(원문 변형, 계산에 넣음).';

-- 유일한 인덱스: 중복 방지 + 평형별 조회(area_type_id 선두)
create unique index rent_trades_key
  on public.rent_trades (area_type_id, contract_date, deposit, monthly_rent, contract_kind);

alter table public.rent_trades enable row level security;
revoke all on public.rent_trades from anon, authenticated;
grant select on public.rent_trades to anon, authenticated;
create policy "public read" on public.rent_trades for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. 평형별 전월세 요약 (area_types)
-- ---------------------------------------------------------------------------
alter table public.area_types
  add column jeonse_price      integer,  -- 전세가: 6개월 전세 보증금 중위 만원
  add column jeonse_count      integer,  -- 전세가에 쓴 건수(갱신 제외)
  add column jeonse_ratio      integer,  -- 전세가율 정수 %(내림). 매매 0건이면 null
  add column jeonse_gap        integer,  -- 갭 = 매매 중위 − 전세가 만원(음수 가능). 매매 0건이면 null
  add column rent_yield_tenths integer,  -- 월세수익률 0.1% 단위(33 = 3.3%, 내림). 매매 0건·쓸 월세 0건이면 null
  add column rent_count        integer,  -- 월세수익률에 쓴 건수(갱신·매매가 이하 보증금 제외)
  add column rent_stats_on     date,     -- 위 값이 마지막으로 바뀐 계산 기준일(KST)
  add constraint area_types_jeonse_pair check ((jeonse_price is null) = (jeonse_count is null)),
  add constraint area_types_jeonse_ratio_gap check ((jeonse_ratio is null) = (jeonse_gap is null)),
  add constraint area_types_jeonse_ratio_needs_price check (jeonse_ratio is null or jeonse_price is not null),
  add constraint area_types_rent_pair check ((rent_yield_tenths is null) = (rent_count is null)),
  add constraint area_types_rent_counts_positive check (coalesce(jeonse_count, 1) > 0 and coalesce(rent_count, 1) > 0);
comment on column public.area_types.jeonse_price is
  '전세가(BANB-98): 최근 6개월 전세(월세 0, 갱신 제외) 보증금 중위값 만원. 짝수면 가운데 두 값 평균 내림. 0건이면 null.';
comment on column public.area_types.jeonse_ratio is
  '전세가율 정수 %: 전세가 × 100 ÷ 6개월 매매 중위값(해제 제외), 내림. 표시값 = 판정값.';
comment on column public.area_types.jeonse_gap is '갭가격 만원: 6개월 매매 중위값 − 전세가. 음수 = 마이너스 갭.';
comment on column public.area_types.rent_yield_tenths is
  '월세수익률 0.1% 단위 정수: 거래별 (월세 × 12) ÷ (매매 중위 − 보증금) × 100 의 중위값, 소수 첫째 자리 내림. 세전·비용 제외.';
comment on column public.area_types.rent_stats_on is '전월세 요약 값이 마지막으로 바뀐 계산 기준일(KST). 값이 같으면 다시 쓰지 않는다.';

-- ---------------------------------------------------------------------------
-- 3. 계산 (순수 함수)
-- ---------------------------------------------------------------------------
-- 중위값: 홀수 = 가운데, 짝수 = 가운데 두 값 평균의 만원 미만 내림(BANB-71 Q21 과 같음). 빈 배열·null = null.
create function public.median_floor(p_values integer[])
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $$
  with s as (
    select v, row_number() over (order by v) as i, count(*) over () as n
    from unnest(p_values) as u (v)
    where v is not null
  )
  select case
           when max(n) % 2 = 1 then max(v) filter (where i = (n + 1) / 2)
           else floor((sum(v::bigint) filter (where i in (n / 2, n / 2 + 1)))::numeric / 2)::integer
         end
  from s
$$;
comment on function public.median_floor is '정수 중위값. 짝수면 가운데 두 값 평균을 내림(정수 연산). 비면 null.';

-- 월세수익률 중위값(0.1% 단위, 내림) + 쓴 건수. 거래별 수익률 = (월세 × 12 × 1000) ÷ (매매가 − 보증금) 을
-- 분자·분모 정수로 들고, 정렬만 numeric 으로 한다. 짝수면 (a/b + c/d) / 2 = (a·d + c·b) / (2·b·d) 를 정수 나눗셈(= 내림, 모두 양수).
-- 매매가 − 보증금 ≤ 0 인 거래는 뺀다. 쓸 거래가 없거나 매매가가 null 이면 (null, null).
create function public.rent_yield_median(p_sale_median integer, p_deposits integer[], p_rents integer[])
returns table (yield_tenths integer, used_count integer)
language sql
immutable
parallel safe
set search_path = ''
as $$
  with y as (
    select r::bigint * 12 * 1000 as num, (p_sale_median - d)::bigint as den
    from unnest(p_deposits, p_rents) as u (d, r)
    where p_sale_median is not null and d is not null and r is not null and r > 0 and p_sale_median - d > 0
  ),
  o as (
    select num, den, row_number() over (order by num::numeric / den, num, den) as i, count(*) over () as n
    from y
  ),
  m as (
    select max(n) as n,
           max(num) filter (where i = (n + 1) / 2) as mid_num, max(den) filter (where i = (n + 1) / 2) as mid_den,
           max(num) filter (where i = n / 2) as a, max(den) filter (where i = n / 2) as b,
           max(num) filter (where i = n / 2 + 1) as c, max(den) filter (where i = n / 2 + 1) as d
    from o
  )
  select case when n is null then null
              when n % 2 = 1 then (mid_num / mid_den)::integer
              else ((a * d + c * b) / (2 * b * d))::integer
         end,
         n::integer
  from m
$$;
comment on function public.rent_yield_median is '월세수익률 중위값(0.1% 단위 내림)과 쓴 건수. 정수 연산.';

-- 평형 1개의 계산. 입력은 창 안 거래만(갱신은 이미 뺀 것). 월세는 보증금·월세 배열이 같은 순서.
create function public.calc_rent_stats(
  p_sale_prices     integer[],
  p_jeonse_deposits integer[],
  p_wolse_deposits  integer[],
  p_wolse_rents     integer[]
)
returns table (
  sale_median       integer,
  jeonse_price      integer,
  jeonse_count      integer,
  jeonse_ratio      integer,
  jeonse_gap        integer,
  rent_yield_tenths integer,
  rent_count        integer
)
language sql
immutable
parallel safe
set search_path = ''
as $$
  select s.sm,
         j.jp,
         j.jc,
         case when s.sm is not null and j.jp is not null then ((j.jp::bigint * 100) / s.sm)::integer end,  -- 양수끼리 정수 나눗셈 = 내림
         case when s.sm is not null and j.jp is not null then s.sm - j.jp end,
         y.yield_tenths,
         y.used_count
  from (select public.median_floor(p_sale_prices) as sm) s
  cross join (
    select public.median_floor(p_jeonse_deposits) as jp,
           nullif((select count(*) from unnest(p_jeonse_deposits) as u (v) where v is not null), 0)::integer as jc
  ) j
  cross join lateral public.rent_yield_median(s.sm, p_wolse_deposits, p_wolse_rents) y
$$;
comment on function public.calc_rent_stats is
  '전월세 계산 정의(BANB-92 F6). 입력: 창 안 매매가(해제 제외)·전세 보증금·월세 보증금/월세(갱신 제외). 정수 연산, 끝에서 한 번 내림.';

-- 7개월 보관 시작일: 이번 달 1일 − 6개월. 6개월 창의 시작(오늘 − 6개월)보다 항상 이르거나 같다.
create function public.rent_keep_from(p_today date)
returns date
language sql
immutable
parallel safe
set search_path = ''
as $$
  select (date_trunc('month', p_today) - interval '6 months')::date
$$;
comment on function public.rent_keep_from is '전월세 원본 보관 시작일(이번 달 1일 − 6개월 = 이번 달 포함 7개월). 그 전 원본은 매일 지운다.';

-- 평형 목록의 전월세 요약 재계산. 값이 바뀐 평형만 쓴다(기준일도 그때만 바뀜). 바뀐 행 수를 돌려준다.
create function public.refresh_area_type_rent_stats(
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
  return v_count;
end;
$$;
comment on function public.refresh_area_type_rent_stats is
  '평형 목록의 전월세 요약(전세가·전세가율·갭·월세수익률·건수)을 다시 계산. 값이 바뀐 평형만 쓴다.';

-- ---------------------------------------------------------------------------
-- 4. 전월세 적재 (API 응답 1회분 = 시군구 × 계약월)
--   p_rows 원소 키: apt_seq, exclusive_area, contract_date, deposit, monthly_rent, contract_kind, contract_type_raw
--   * 매칭은 매매와 같다: apt_seq → complexes, (단지, 전용면적 0.01㎡) → area_types. 단지·평형을 새로 만들지 않는다
--     (매칭 안 되는 거래는 버리고 건수만 돌려준다 — 매칭률 보고).
--   * 그 달 응답이 그 달의 전부이므로 같은 키 건수를 덮어쓰고, 응답에 나온 단지의 그 달 행 중 응답에 없는 행은 지운다.
--   * 보관 시작일(rent_keep_from) 전 거래는 넣지 않는다.
-- ---------------------------------------------------------------------------
create function public.ingest_rent_trades(
  p_sigungu_code text,
  p_ym           text,
  p_rows         jsonb,
  p_today        date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month_start date;
  v_month_end   date;
  v_keep_from   date := public.rent_keep_from(p_today);
  v_ids         integer[];
  v_upserted    integer;
  v_deleted     integer;
  v_refreshed   integer := 0;
  v_stats       jsonb;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'ingest_rent_trades: p_rows must be a json array' using errcode = '22023';
  end if;
  if p_ym is null or p_ym !~ '^[0-9]{4}(0[1-9]|1[0-2])$' then
    raise exception 'ingest_rent_trades: p_ym must be YYYYMM' using errcode = '22023';
  end if;
  v_month_start := to_date(p_ym || '01', 'YYYYMMDD');
  v_month_end := (v_month_start + interval '1 month')::date;

  drop table if exists pg_temp._r;
  create temp table _r on commit drop as
  select
    nullif(trim(r ->> 'apt_seq'), '')                 as apt_seq,
    round((r ->> 'exclusive_area')::numeric, 2)       as exclusive_area,
    (r ->> 'contract_date')::date                     as contract_date,
    (r ->> 'deposit')::integer                        as deposit,
    (r ->> 'monthly_rent')::integer                   as monthly_rent,
    coalesce((r ->> 'contract_kind')::smallint, 0)    as contract_kind,
    coalesce(trim(r ->> 'contract_type_raw'), '')     as contract_type_raw,
    null::integer                                     as complex_id,
    null::integer                                     as area_type_id
  from jsonb_array_elements(p_rows) as r;

  delete from _r
  where apt_seq is null or exclusive_area is null or exclusive_area <= 0 or contract_date is null
     or deposit is null or deposit < 0 or monthly_rent is null or monthly_rent < 0
     or (deposit = 0 and monthly_rent = 0) or contract_kind not in (0, 1, 2, 9);

  update _r set complex_id = c.id from public.complexes c where c.apt_seq = _r.apt_seq;
  update _r set area_type_id = a.id
  from public.area_types a
  where a.complex_id = _r.complex_id and a.exclusive_area = _r.exclusive_area;

  -- 보고용 집계(매칭률·계약구분 분포·전세/월세)
  select jsonb_build_object(
    'rows', count(*),
    'matched', count(*) filter (where area_type_id is not null),
    'unmatched_complex', count(*) filter (where complex_id is null),
    'unmatched_area', count(*) filter (where complex_id is not null and area_type_id is null),
    'before_keep', count(*) filter (where area_type_id is not null and contract_date < v_keep_from),
    'jeonse', count(*) filter (where monthly_rent = 0),
    'wolse', count(*) filter (where monthly_rent > 0),
    'kind_blank', count(*) filter (where contract_kind = 0),
    'kind_new', count(*) filter (where contract_kind = 1),
    'kind_renewal', count(*) filter (where contract_kind = 2),
    'kind_other', count(*) filter (where contract_kind = 9),
    'kind_other_values', coalesce((
      select jsonb_object_agg(v, n) from (
        select contract_type_raw as v, count(*) as n from _r where contract_kind = 9 group by 1 order by 2 desc limit 10
      ) o), '{}'::jsonb)
  ) into v_stats
  from _r;

  drop table if exists pg_temp._src;
  create temp table _src on commit drop as
  select area_type_id, contract_date, deposit, monthly_rent, contract_kind,
         least(count(*), 32767)::smallint as trade_count
  from _r
  where area_type_id is not null and contract_date >= v_keep_from
  group by area_type_id, contract_date, deposit, monthly_rent, contract_kind;

  with up as (
    insert into public.rent_trades as t (area_type_id, contract_date, deposit, monthly_rent, contract_kind, trade_count)
    select area_type_id, contract_date, deposit, monthly_rent, contract_kind, trade_count from _src
    on conflict (area_type_id, contract_date, deposit, monthly_rent, contract_kind) do update
      set trade_count = excluded.trade_count
      where t.trade_count is distinct from excluded.trade_count
    returning t.area_type_id
  ),
  -- 응답에 나온 단지의 그 달 행 중 이번 응답에 없는 행(정정·삭제된 신고)
  del as (
    delete from public.rent_trades t
    using public.area_types a
    where a.id = t.area_type_id
      and a.complex_id in (select distinct complex_id from _r where complex_id is not null)
      and t.contract_date >= v_month_start and t.contract_date < v_month_end
      and not exists (
        select 1 from _src s
        where s.area_type_id = t.area_type_id and s.contract_date = t.contract_date and s.deposit = t.deposit
          and s.monthly_rent = t.monthly_rent and s.contract_kind = t.contract_kind)
    returning t.area_type_id
  )
  select (select count(*) from up), (select count(*) from del),
         array(select area_type_id from up union select area_type_id from del)
  into v_upserted, v_deleted, v_ids;

  if cardinality(v_ids) > 0 then
    v_refreshed := public.refresh_area_type_rent_stats(v_ids, p_today);
  end if;

  return v_stats || jsonb_build_object('upserted', v_upserted, 'deleted', v_deleted, 'stats_changed', v_refreshed);
end;
$$;
comment on function public.ingest_rent_trades is
  '수집 함수 전용. 시군구×월 전월세 응답을 평형에 매칭해 upsert(같은 값은 건수로), 응답에서 사라진 행 삭제, 바뀐 평형 요약 갱신.';

-- ---------------------------------------------------------------------------
-- 5. 매일: 7개월 지난 원본 삭제 + 창이 밀려 바뀐 평형 재계산
--   대상 = 원본이 남아 있는 평형 + 요약 값이 있는 평형(원본이 모두 빠져 값이 null 로 돌아가야 하는 평형 포함).
--   매매 6개월 창도 날마다 밀리므로 비율·갭·수익률도 여기서 함께 맞춰진다.
-- ---------------------------------------------------------------------------
create function public.refresh_rent_window(p_today date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_keep_from date := public.rent_keep_from(p_today);
  v_deleted   integer;
  v_targets   integer[];
  v_changed   integer := 0;
begin
  delete from public.rent_trades where contract_date < v_keep_from;
  get diagnostics v_deleted = row_count;

  select array_agg(id) into v_targets
  from (
    select distinct area_type_id as id from public.rent_trades
    union
    select id from public.area_types where jeonse_count is not null or rent_count is not null
  ) s;

  if v_targets is not null then
    v_changed := public.refresh_area_type_rent_stats(v_targets, p_today);
  end if;

  return jsonb_build_object(
    'keep_from', v_keep_from,
    'deleted_rows', v_deleted,
    'targets', coalesce(cardinality(v_targets), 0),
    'stats_changed', v_changed
  );
end;
$$;
comment on function public.refresh_rent_window is
  '매일 pg_cron: 7개월 지난 전월세 원본 삭제 + 원본·요약이 있는 평형의 전월세 요약 재계산(창 밀림·매매 창 밀림 반영).';

-- ---------------------------------------------------------------------------
-- 6. 매매 요약 갱신 끝에 전월세 요약도 다시 계산 (20261205000000_refresh_lateral 본문 + 마지막 perform 1줄)
-- ---------------------------------------------------------------------------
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
  -- BANB-98: 매매가 바뀌면 전세가율·갭·월세수익률도 바뀐다(전월세 원본이 없는 평형은 값이 null 그대로라 쓰지 않음)
  perform public.refresh_area_type_rent_stats(p_area_type_ids, p_today);
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 권한: service_role 전용
-- ---------------------------------------------------------------------------
revoke all on function public.median_floor(integer[]) from public, anon, authenticated;
revoke all on function public.rent_yield_median(integer, integer[], integer[]) from public, anon, authenticated;
revoke all on function public.calc_rent_stats(integer[], integer[], integer[], integer[]) from public, anon, authenticated;
revoke all on function public.rent_keep_from(date) from public, anon, authenticated;
revoke all on function public.refresh_area_type_rent_stats(integer[], date) from public, anon, authenticated;
revoke all on function public.ingest_rent_trades(text, text, jsonb, date) from public, anon, authenticated;
revoke all on function public.refresh_rent_window(date) from public, anon, authenticated;
grant execute on function public.median_floor(integer[]) to service_role;
grant execute on function public.rent_yield_median(integer, integer[], integer[]) to service_role;
grant execute on function public.calc_rent_stats(integer[], integer[], integer[], integer[]) to service_role;
grant execute on function public.rent_keep_from(date) to service_role;
grant execute on function public.refresh_area_type_rent_stats(integer[], date) to service_role;
grant execute on function public.ingest_rent_trades(text, text, jsonb, date) to service_role;
grant execute on function public.refresh_rent_window(date) to service_role;
