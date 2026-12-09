-- 시장 지표 재계산: 임시 공간 줄이기 + 바뀐 행만 갱신 — BANB-152 (부모 BANB-151 DB 용량 확보)
--
-- 증상: refresh_area_market_metrics 가 도는 동안 DB 크기가 평소 + 110~170MB(운영 ops_metrics 316~374MB, 12-04 406MB).
--   원인은 재계산용 임시 표. 운영 데이터 사본(2026-12-09)으로 재현: 실행 중 +116MB
--   (_mv 유효 거래 146만 행 93MB + 인덱스 31MB, _mr 11MB …). 임시 표도 pg_database_size 에 들어가고,
--   같은 트랜잭션에서 DROP 한 표의 파일은 커밋 때 지워져서 다 쓴 표를 DROP 해도 실행 중 크기는 줄지 않는다.
--
-- 바꾼 것(함수 1개 create or replace, 인자·반환 형식 같음. 계산 규칙·결과 값은 그대로):
--   1. 단지 id 를 8묶음(complex_id % 8)으로 나눠 묶음마다 유효 거래(_mv)·최근 판정(_mr)·전고점 판정(_rd…)을 만든다.
--      평형 그룹 계산은 그룹 안에서만, 회전율은 단지 안에서만 합치므로 단지 단위로 나누면 값이 같다.
--      임시 표는 함수 시작에 한 번 만들고 묶음마다 TRUNCATE 한다. 같은 (서브)트랜잭션에서 만든 표의 TRUNCATE 는
--      파일을 그 자리에서 0으로 줄여 공간이 바로 돌아온다(PG ExecuteTruncateGuts 의 rd_createSubid 경로).
--      묶음 결과는 작은 누적 표(_mrc 최근 집계, _mp 7년 안 전고점)에만 모으고, 마지막 계산식은 예전과 같다.
--   2. 결과(_mres)와 지금 행을 비교해 값(현재가·전고점·방어율·12개월 거래 수·회전율)이 바뀐 행만 UPDATE,
--      새 그룹만 INSERT, 그룹 id 가 아닌 행만 DELETE 한다(IS DISTINCT FROM). 안 바뀐 행은 쓰지 않는다.
--      computed_at = 그 행의 값이 마지막으로 바뀐 시각(기획 결정, BANB-152). 실행 시각은 ops_metrics 에 남는다.
--      추천 RPC 의 metricsAt(= max(computed_at), 화면 "기준일")은 '마지막으로 값이 바뀐 시각'이 된다.
--      6·12개월 창이 매일 하루씩 밀려 매 실행 바뀌는 행이 있어 보통 그날 날짜다.
--   3. 반환 detail 추가: rows_updated·rows_inserted·rows_unchanged, batches, db_start_bytes(시작 때 DB 크기),
--      db_peak_bytes(묶음마다·저장 뒤 잰 pg_database_size 최댓값). rows_written = 바뀐 행 + 새 행(cron 의 upserted_count).
--      log_ops_metric 이 크기를 재는 시점(같은 트랜잭션, 함수 끝난 뒤)은 그대로다.
--
-- 운영 적용(QA 통과 후 머지 직전): 이 파일 적용만 하면 된다(cron 명령·함수 인자 같음). 적용 직후 수동으로 한 번 돌려 확인해도 된다:
--   set statement_timeout = '10min';
--   select public.log_ops_metric('market_metrics', null, (r ->> 'rows_written')::integer, 0, r)
--   from (select public.refresh_area_market_metrics((now() at time zone 'Asia/Seoul')::date) as r) x;
-- 되돌리기: 20261223000000_area_group_market.sql 의 refresh_area_market_metrics 본문·주석으로 다시 만든다(표 구조 변경 없음).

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
  -- 임시 공간 상한: 유효 거래(운영 146만 행, 표+인덱스 124MB)를 단지 id 로 8묶음 → 묶음당 약 16MB
  v_batches   constant integer := 8;
  v_b         integer;
  v_raw_from  date;
  v_base_from date;
  v_valid     integer := 0;
  v_recent    integer := 0;
  v_judged    integer := 0;
  v_rounds    integer := 0;
  v_area      integer;
  v_round     integer;
  v_below     integer;
  v_d         date;
  v_p         integer;
  v_med       numeric;
  v_groups    integer;
  v_updated   integer;
  v_inserted  integer;
  v_deleted   integer;
  v_db_start  bigint := pg_database_size(current_database());
  v_db_peak   bigint := v_db_start;
  v_t0        timestamptz := clock_timestamp();
  v_t         timestamptz;
  v_ms_build  interval := interval '0';
  v_ms_recent interval := interval '0';
  v_ms_peak   interval := interval '0';
  v_t_loop    timestamptz;
begin
  v_raw_from := greatest(public.half_start(v_raw_half), v_peak_from);
  v_base_from := (least(v_raw_from, v_thin_from) - make_interval(months => v_out_m))::date;
  -- 윈도 틀: 직전 out_m 개월(경계 날 제외) ~ 전날. 날짜라 "− (out_m 개월 − 1일)" 이 "계약일 − out_m 개월 초과"와 같다
  v_win := make_interval(months => v_out_m) - interval '1 day';

  -- 타입 → 평형 그룹(BANB-144). 그룹 id = area_groups.id(그룹에서 전용이 가장 작은 타입 id).
  -- b = 묶음 번호(단지 단위: 그룹·회전율 계산이 단지를 넘지 않는다)
  drop table if exists pg_temp._gm;
  create temp table _gm on commit drop as
  select g.id as group_id, u.id as area_type_id, (g.complex_id % v_batches)::smallint as b
  from public.area_groups g
  cross join lateral unnest(g.area_type_ids) as u (id);
  create index on _gm (b, area_type_id);
  analyze _gm;

  -- 묶음마다 비우는 표는 여기서 한 번 만든다(같은 트랜잭션에서 만든 표라 TRUNCATE 하면 공간이 바로 돌아온다)
  drop table if exists pg_temp._mv;
  drop table if exists pg_temp._mr;
  drop table if exists pg_temp._rd;
  drop table if exists pg_temp._rd2;
  drop table if exists pg_temp._open;
  drop table if exists pg_temp._mp;
  drop table if exists pg_temp._mrc;
  drop table if exists pg_temp._mres;
  create temp table _mv (group_id integer, d date, p integer) on commit drop;
  create index on _mv (group_id, d);
  create temp table _mr (group_id integer, d date, p integer, ok boolean) on commit drop;
  create temp table _rd (group_id integer, d date, p integer, ok boolean) on commit drop;
  create temp table _rd2 (group_id integer, d date, p integer, ok boolean) on commit drop;
  create temp table _open (group_id integer, below integer) on commit drop;
  -- 묶음을 넘어 모으는 작은 표: 7년 안 전고점 후보, 최근 12개월 집계(그룹 1행)
  create temp table _mp (group_id integer, p integer) on commit drop;
  create temp table _mrc (group_id integer, n12 integer, med6 integer, last_p integer) on commit drop;

  for v_b in 0 .. v_batches - 1 loop
    v_t_loop := clock_timestamp();
    truncate _mv, _mr, _rd, _rd2, _open;

    -- 유효 거래 후보(직거래·해제 제외). 그룹 안 모든 타입 거래를 그룹 id 로 모은다(이 묶음 단지만)
    insert into _mv
    select gm.group_id, r.contract_date, r.price
    from public.trades_recent r
    join _gm gm on gm.area_type_id = r.area_type_id and gm.b = v_b
    where r.cancelled_on is null and not r.is_direct
      and r.contract_date >= v_base_from and r.contract_date <= p_today
    union all
    select gm.group_id, x.d, x.p
    from public.trades_archive a
    join _gm gm on gm.area_type_id = a.area_type_id and gm.b = v_b
    cross join lateral unnest(a.trades) as t (v)
    cross join lateral (select make_date(a.year, 1, 1) + ((t.v >> 10) & 511)::int as d, (t.v >> 19)::integer as p) x
    where a.year >= extract(year from v_base_from)::int
      and (t.v & 3) = 0
      and x.d >= v_base_from and x.d <= p_today;
    analyze _mv;
    v_valid := v_valid + (select count(*) from _mv);
    v_t := clock_timestamp();
    v_ms_build := v_ms_build + (v_t - v_t_loop);

    -- ① 최근 12개월 판정
    insert into _mr
    select z.group_id, z.d, z.p,
           public.recommend_outlier_ok(z.p, case when z.cnt >= v_out_min
             then (select percentile_cont(0.5) within group (order by x) from unnest(z.arr) x)::numeric end, v_out_pct)
    from (
      select v.group_id, v.d, v.p, count(*) over w as cnt, array_agg(v.p) over w as arr
      from _mv v
      where v.d > (v_thin_from - make_interval(months => v_out_m))::date
      window w as (partition by v.group_id order by v.d range between v_win preceding and interval '1 day' preceding)
    ) z
    where z.d > v_thin_from;
    v_recent := v_recent + (select count(*) from _mr);
    insert into _mrc
    select group_id,
           count(*) filter (where ok)::integer,
           floor(percentile_cont(0.5) within group (order by p) filter (where ok and d > v_cur_from))::integer,
           (array_agg(p order by d desc, p desc) filter (where ok))[1]
    from _mr
    group by group_id;
    v_ms_recent := v_ms_recent + (clock_timestamp() - v_t);
    v_t := clock_timestamp();

    -- ② 전고점 후보 판정
    --   1회차(집합): 평형마다 7년 안 최고가 거래(같은 가격 모두)를 판정. 하나라도 이상치가 아니면 그 가격이 7년 안 전고점
    --   넘어간 평형(최고가 거래가 모두 이상치, 운영 약 18%)만 가격 높은 순(같은 가격이면 함께)으로
    --   이상치 아닌 거래가 나올 때까지 판정한다(2~3회차는 집합, 그 뒤는 평형별 반복)
    insert into _rd
    select v.group_id, v.d, v.p, public.recommend_outlier_ok(v.p, o.med, v_out_pct)
    from (select m.group_id, max(m.p) as mp from _mv m where m.d >= v_raw_from group by m.group_id) n
    join _mv v on v.group_id = n.group_id and v.p = n.mp and v.d >= v_raw_from
    cross join lateral (
      select case when count(*) >= v_out_min then percentile_cont(0.5) within group (order by s.p)::numeric end as med
      from _mv s
      where s.group_id = v.group_id and s.d < v.d and s.d > (v.d - make_interval(months => v_out_m))::date
    ) o;
    v_judged := v_judged + (select count(*) from _rd);
    analyze _rd;
    insert into _mp
    select r.group_id, max(r.p) from _rd r where r.ok group by r.group_id;

    -- 2~3회차(집합): 넘어간 평형만 그다음 최고가 거래를 판정. 그래도 남은 평형은 아래 평형별 반복
    insert into _open
    select r.group_id, min(r.p) from _rd r group by r.group_id having not bool_or(r.ok);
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
    v_ms_peak := v_ms_peak + (clock_timestamp() - v_t);

    -- 이 묶음의 임시 표가 가장 찬 때(다음 묶음에서 비우기 전) DB 크기
    v_db_peak := greatest(v_db_peak, pg_database_size(current_database()));
  end loop;
  truncate _mv, _mr, _rd, _rd2, _open;
  v_t := clock_timestamp();

  create temp table _mres on commit drop as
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
  per_area as (
    select g.id as group_id, g.complex_id,
           coalesce(rc.n12, 0) as n12,
           case when rc.med6 is not null then rc.med6
                when coalesce(rc.n12, 0) >= v_thin_min then rc.last_p end as cur,
           nullif(greatest(coalesce(rp.p, 0), coalesce(hp.p, 0)), 0) as peak
    from public.area_groups g
    left join _mrc rc on rc.group_id = g.id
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
  )
  -- 저장 형식(numeric(5,4)·numeric(8,6)·smallint)으로 맞춰 두어야 지금 행과 값 비교가 정확하다
  select pa.group_id,
         pa.cur::integer as current_price,
         pa.peak::integer as peak_price,
         (case when pa.n12 >= v_thin_min and pa.cur is not null and pa.peak is not null
               then least(round(pa.cur::numeric / pa.peak, 4), 1) end)::numeric(5,4) as defense_ratio,
         least(pa.n12, 32767)::smallint as valid_trades_12m,
         t.t::numeric(8,6) as complex_turnover
  from per_area pa
  left join turnover t on t.complex_id = pa.complex_id;
  get diagnostics v_groups = row_count;

  -- 바뀐 행만 쓴다. computed_at = 값이 바뀐 시각
  update public.area_market_metrics m set
    current_price = f.current_price,
    peak_price = f.peak_price,
    defense_ratio = f.defense_ratio,
    valid_trades_12m = f.valid_trades_12m,
    complex_turnover = f.complex_turnover,
    computed_at = now()
  from _mres f
  where m.area_type_id = f.group_id
    and (m.current_price, m.peak_price, m.defense_ratio, m.valid_trades_12m, m.complex_turnover)
        is distinct from (f.current_price, f.peak_price, f.defense_ratio, f.valid_trades_12m, f.complex_turnover);
  get diagnostics v_updated = row_count;
  insert into public.area_market_metrics
    (area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover, computed_at)
  select f.group_id, f.current_price, f.peak_price, f.defense_ratio, f.valid_trades_12m, f.complex_turnover, now()
  from _mres f
  where not exists (select 1 from public.area_market_metrics m where m.area_type_id = f.group_id);
  get diagnostics v_inserted = row_count;
  -- 그룹 id 가 아닌 행(그룹 적용 전 타입 행, 구성이 바뀌어 없어진 그룹)은 지운다. 추천은 그룹 id 로만 읽는다
  delete from public.area_market_metrics m
  where not exists (select 1 from public.area_groups g where g.id = m.area_type_id);
  get diagnostics v_deleted = row_count;
  -- 추천 RPC 가 바로 좋은 실행 계획을 쓰도록 통계를 새로 만든다(6만 행 표본, 1초 안)
  analyze public.area_market_metrics;
  v_db_peak := greatest(v_db_peak, pg_database_size(current_database()));

  return jsonb_build_object(
    'today', p_today,
    'raw_from', v_raw_from,
    'valid_trades', v_valid,
    'recent_judged', v_recent,
    'peak_judged', v_judged,
    'peak_fallback_areas', v_rounds,
    'rows_written', v_updated + v_inserted,
    'rows_updated', v_updated,
    'rows_inserted', v_inserted,
    'rows_unchanged', v_groups - v_updated - v_inserted,
    'rows_deleted', v_deleted,
    'batches', v_batches,
    'db_start_bytes', v_db_start,
    'db_peak_bytes', v_db_peak,
    'table_bytes', pg_total_relation_size('public.area_market_metrics'),
    'ms', round(extract(epoch from clock_timestamp() - v_t0) * 1000),
    'ms_steps', jsonb_build_object(
      'build', round(extract(epoch from v_ms_build) * 1000),
      'recent', round(extract(epoch from v_ms_recent) * 1000),
      'peak', round(extract(epoch from v_ms_peak) * 1000),
      'save', round(extract(epoch from clock_timestamp() - v_t) * 1000))
  );
end;
$$;
comment on function public.refresh_area_market_metrics is
  '평형 그룹별 시장 지표 일일 재계산(BANB-128, 그룹 단위 BANB-144). 단지 id 8묶음으로 나눠 임시 표를 묶음마다 비우고(BANB-152), '
  '값이 바뀐 그룹 행만 고치고 새 그룹은 넣고 그룹 id 가 아닌 행은 지운다. '
  'pg_cron 이 실거래 일일 수집 뒤 부르고 결과를 ops_metrics(job=market_metrics)에 남긴다(detail.db_peak_bytes = 실행 중 최대 DB 크기).';

comment on column public.area_market_metrics.computed_at is
  '이 행의 값이 마지막으로 바뀐 시각(BANB-152: 값이 같으면 다시 쓰지 않는다). 재계산 실행 시각은 ops_metrics(job=market_metrics).recorded_at.';
